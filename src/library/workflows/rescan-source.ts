// Folder scan planning and atomic commit workflow, separated from picker and
// confirmation DOM bindings.
import { buildCartridgeContent } from '../catalog/content-metadata';
import type { LibrarySource, LocationRecord } from '../catalog/types';
import { commitScan as commitScanDefault } from '../../storage/indexed-db/scan';
import type { ScanCommitResult, ScanExpectation } from '../../storage/indexed-db/scan';
import {
	listContents as listContentsDefault,
	listLocationsForSource as listLocationsForSourceDefault,
} from '../../storage/indexed-db/catalog';
import { randomId } from '../../shared/id';
import { fingerprintScan, folderRoot, scanPickedFiles, type PickedScan } from './scan-files';

/** Dependencies for {@link planFolderScan}. */
export type PlanFolderScanDeps = {
	listLocationsForSource?: typeof listLocationsForSourceDefault;
	listContents?: typeof listContentsDefault;
	onScanProgress?: (done: number, total: number, current: string) => void;
};

/** Planned folder import or refresh derived from a prior snapshot and a fresh scan. */
export type FolderScanPlan = {
	root: string;
	scan: PickedScan;
	fingerprint: string | null;
	target: LibrarySource | null;
	finalName: string;
	source: LibrarySource;
	existingLocations: LocationRecord[];
	expected: ScanExpectation;
	newIds: Set<string>;
	linked: number;
	unchanged: number;
	moved: number;
	summary: string;
};

function isSubPath(relativePath: string, prefix: string): boolean {
	const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`;
	return relativePath === prefix || relativePath.startsWith(normalized);
}

/**
 * Scan picked folder files, match an existing source when possible, and build
 * the complete source record and optimistic-concurrency expectation for commit.
 *
 * @param args Picked files, optional refresh target, known sources, and scan dependencies.
 * @returns A plan ready for confirmation and {@link commitFolderScan}.
 */
export async function planFolderScan(args: {
	files: File[];
	target: LibrarySource | null;
	sources: LibrarySource[];
	deps?: PlanFolderScanDeps;
}): Promise<FolderScanPlan> {
	const deps = args.deps ?? {};
	const listLocations = deps.listLocationsForSource ?? listLocationsForSourceDefault;
	const listContents = deps.listContents ?? listContentsDefault;
	const root = folderRoot(args.files);
	let target = args.target;
	const reuse = target ? await listLocations(target.id) : [];
	const scan = await scanPickedFiles(args.files, reuse, deps.onScanProgress);
	const fingerprint = scan.unreadablePaths.length ? null : await fingerprintScan(scan.locations);
	if (fingerprint !== null) {
		target ??=
			args.sources.find((source) => source.kind === 'folder' && source.fingerprint === fingerprint) ?? null;
	}

	if (!target && fingerprint !== null) {
		const named = args.sources.find((source) => source.kind === 'folder' && source.name === root);
		if (named) {
			const previous = await listLocations(named.id);
			const prevByPath = new Map(previous.map((location) => [location.relativePath, location]));
			const overlap = scan.locations.filter(
				(location) => prevByPath.get(location.relativePath)?.contentId === location.contentId
			).length;
			const ratio = prevByPath.size === 0 ? 0 : overlap / Math.max(prevByPath.size, scan.locations.length);
			if (ratio >= 0.5) target = named;
		}
	}

	let finalName = target?.name ?? root;
	if (!target && args.sources.some((source) => source.kind === 'folder' && source.name === finalName)) {
		let suffix = 2;
		while (args.sources.some((source) => source.kind === 'folder' && source.name === finalName)) {
			finalName = `${root} (${suffix++})`;
		}
	}

	const contents = new Map((await listContents()).map((content) => [content.contentId, content]));
	const existingLocations = target ? (target.id === args.target?.id ? reuse : await listLocations(target.id)) : [];
	const seen = new Set(
		scan.locations.map((location) => location.contentId).filter((id): id is string => Boolean(id))
	);
	const newIds = new Set([...seen].filter((id) => !contents.has(id)));
	const linked = scan.locations.filter((location) => location.contentId && contents.has(location.contentId)).length;
	const unchanged = scan.locations.filter((location) => !location.changed).length;
	const unreadable = scan.unreadablePaths;
	const moved = existingLocations.filter(
		(location) =>
			!scan.locations.some((entry) => entry.relativePath === location.relativePath) &&
			!unreadable.some((prefix) => isSubPath(location.relativePath, prefix)) &&
			Boolean(location.contentId) &&
			seen.has(location.contentId)
	).length;
	const summary = [
		`${scan.locations.length} files`,
		`${newIds.size} new ${newIds.size === 1 ? 'game' : 'games'}`,
		linked ? `${linked} already in library` : '',
		unchanged ? `${unchanged} unchanged` : '',
		moved ? `${moved} moved` : '',
	]
		.filter(Boolean)
		.join(' · ');
	const source: LibrarySource = target
		? { ...target, name: finalName }
		: {
				id: `src-${randomId()}`,
				name: finalName,
				kind: 'folder',
				addedAt: Date.now(),
				lastScanAt: null,
				counts: {},
				fingerprint,
				fileCount: 0,
				totalSize: 0,
			};
	return {
		root,
		scan,
		fingerprint,
		target,
		finalName,
		source,
		existingLocations,
		expected: {
			sourceExists: Boolean(target),
			locations: existingLocations,
			knownContentIds: [...seen].filter((id) => contents.has(id)),
		},
		newIds,
		linked,
		unchanged,
		moved,
		summary,
	};
}

/**
 * Commit a previously planned folder scan in one transaction, reconstructing
 * content records from inspected metadata and the current DAT index.
 *
 * @param plan Plan returned by {@link planFolderScan}.
 * @param datIndex Current DAT index used for content metadata.
 * @param options Progress callback and optional commit override.
 * @returns Commit summary for the assigned game and location counts.
 */
export async function commitFolderScan(
	plan: FolderScanPlan,
	datIndex: Parameters<typeof buildCartridgeContent>[3],
	options: {
		onProgress?: (done: number, total: number, current: string) => void;
		commit?: typeof commitScanDefault;
	} = {}
): Promise<ScanCommitResult> {
	const commit = options.commit ?? commitScanDefault;
	return commit({
		source: plan.source,
		scanned: plan.scan.locations,
		blobs: plan.scan.blobs as Map<string, ArrayBuffer | Blob>,
		fingerprint: plan.fingerprint,
		expected: plan.expected,
		unreadablePaths: plan.scan.unreadablePaths,
		onProgress: options.onProgress,
		createContent: (item) =>
			buildCartridgeContent(
				{
					sha1: item.sha1 ?? item.contentId!,
					crc32: item.crc32 ?? '',
					header: item.header!,
					canonicalSha1: item.canonicalSha1,
					canonicalCrc32: item.canonicalCrc32,
					canonicalSize: item.canonicalSize,
					headerBytes: item.headerBytes,
				},
				item.size,
				item.fileName,
				datIndex
			),
	});
}
