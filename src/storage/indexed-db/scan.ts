// Atomic folder-scan commit with optimistic concurrency checks.
import type { ContentRecord, LibrarySource, LocationRecord, ScannedLocation } from '../../library/catalog/types';
import type { RomSystem } from '../../shared/systems';
import { requestValue, withTx } from './connection';
import { preserveContentStats, restoreContentStats } from './records';
import { STORE_BLOBS, STORE_CONTENTS, STORE_LOCATIONS, STORE_SOURCES, STORE_STATS } from './schema';

/** Summary counts and first imported content ID returned after committing a folder scan. */
export type ScanCommitResult = {
	addedGames: number;
	addedLocations: number;
	linked: number;
	unchanged: number;
	moved: number;
	missing: number;
	firstId: string | null;
};

/** Optimistic concurrency snapshot checked before committing a folder scan transaction. */
export type ScanExpectation = {
	sourceExists: boolean;
	locations: LocationRecord[];
	knownContentIds: string[];
};

function locationIdentity(location: LocationRecord): string {
	return JSON.stringify([
		location.id,
		location.contentId,
		location.sourceId,
		location.relativePath,
		location.fileName,
		location.size,
		location.modifiedAt,
		location.missing,
	]);
}

/**
 * Atomically commit a folder scan snapshot, updating contents, locations, blobs, and source metadata.
 * Throws if the library state diverged from `args.expected` during scanning.
 *
 * @param args Scan commit payload including source, scanned locations, blobs, fingerprint, concurrency snapshot, and content factory.
 * @returns Summary counts of added, linked, unchanged, moved, and missing entries.
 */
export async function commitScan(args: {
	source: LibrarySource;
	scanned: ScannedLocation[];
	blobs: Map<string, ArrayBuffer | Blob>;
	fingerprint: string | null;
	expected: ScanExpectation;
	createContent: (item: ScannedLocation) => ContentRecord;
	/** Archive-relative paths that could not be inspected, so prior entries under them stay untouched. */
	unreadablePaths?: readonly string[];
	/** Optional callback invoked after each scanned file is committed. */
	onProgress?: (done: number, total: number, current: string) => void;
}): Promise<ScanCommitResult> {
	return withTx(
		[STORE_CONTENTS, STORE_LOCATIONS, STORE_BLOBS, STORE_SOURCES, STORE_STATS],
		'readwrite',
		async (tx) => {
			const contentStore = tx.objectStore(STORE_CONTENTS);
			const locationStore = tx.objectStore(STORE_LOCATIONS);
			const blobStore = tx.objectStore(STORE_BLOBS);
			const scannedIds = [...new Set(args.scanned.flatMap((item) => (item.contentId ? [item.contentId] : [])))];
			const [rawCurrentLocations, storedSource, fetchedContents] = await Promise.all([
				requestValue(locationStore.index('sourceId').getAll(args.source.id) as IDBRequest<LocationRecord[]>),
				requestValue(
					tx.objectStore(STORE_SOURCES).get(args.source.id) as IDBRequest<LibrarySource | undefined>
				),
				Promise.all(
					scannedIds.map((id) => requestValue(contentStore.get(id) as IDBRequest<ContentRecord | undefined>))
				),
			]);
			const contents = new Map<string, ContentRecord>();
			for (const content of fetchedContents) {
				if (content) contents.set(content.contentId, content);
			}
			const current = new Map(rawCurrentLocations.map((location) => [location.id, location]));
			const expectedLocations = new Map(args.expected.locations.map((location) => [location.id, location]));
			const knownContentIds = new Set(args.expected.knownContentIds);
			const stale =
				Boolean(storedSource) !== args.expected.sourceExists ||
				expectedLocations.size !== current.size ||
				[...current].some(([id, location]) => {
					const expected = expectedLocations.get(id);
					return !expected || locationIdentity(expected) !== locationIdentity(location);
				}) ||
				contents.size !== knownContentIds.size ||
				[...contents.keys()].some((id) => !knownContentIds.has(id));
			if (stale) throw new Error('The library changed while scanning. Please rescan the folder.');

			const seenPaths = new Map<string, number>();
			const seenContents = new Set<string>();
			const replaced = new Set<string>();
			const result: ScanCommitResult = {
				addedGames: 0,
				addedLocations: 0,
				linked: 0,
				unchanged: 0,
				moved: 0,
				missing: 0,
				firstId: null,
			};
			const now = Date.now();
			let committed = 0;
			for (const item of args.scanned) {
				const contentId = item.contentId;
				if (!contentId) continue;
				const id = `${args.source.id}::${item.relativePath}`;
				const previous = current.get(id);
				let content = contents.get(contentId);
				let created = false;
				if (!content) {
					if (!item.header)
						throw new Error('A scanned cartridge is missing its metadata. Please rescan the folder.');
					content = await restoreContentStats(tx, args.createContent(item));
					contentStore.put(content);
					contents.set(contentId, content);
					result.addedGames += 1;
					created = true;
				}
				const blob = args.blobs.get(contentId);
				// Await each write so progress counts completed copies, not queued ones.
				// Without this the loop races to 100% while the transaction flushes.
				if (blob && !seenContents.has(contentId)) await requestValue(blobStore.put(blob, contentId));
				seenPaths.set(item.relativePath, item.size);
				seenContents.add(contentId);
				args.onProgress?.(++committed, args.scanned.length, item.fileName);
				result.firstId ??= contentId;
				if (
					!item.changed &&
					(!previous ||
						previous.contentId !== contentId ||
						previous.size !== item.size ||
						previous.modifiedAt !== item.modifiedAt)
				) {
					throw new Error('The library changed while scanning. Please rescan the folder.');
				}
				if (previous?.contentId === contentId) {
					if (item.changed || previous.missing) {
						locationStore.put({
							...previous,
							size: item.size,
							modifiedAt: item.modifiedAt,
							missing: false,
							lastSeenAt: now,
						});
					}
					if (!item.changed) result.unchanged += 1;
					continue;
				}
				if (previous) replaced.add(previous.contentId);
				locationStore.put({
					id,
					contentId,
					sourceId: args.source.id,
					relativePath: item.relativePath,
					fileName: item.fileName,
					size: item.size,
					modifiedAt: item.modifiedAt,
					missing: false,
					lastSeenAt: now,
				} satisfies LocationRecord);
				result.addedLocations += 1;
				if (!created) result.linked += 1;
			}
			const unreadablePrefixes = (args.unreadablePaths ?? []).map((path) =>
				path.endsWith('/') ? path : `${path}/`
			);
			const inUnreadablePath = (relativePath: string): boolean =>
				unreadablePrefixes.some(
					(prefix) => relativePath === prefix.slice(0, -1) || relativePath.startsWith(prefix)
				);
			const availableContents = new Set(seenContents);
			for (const location of current.values()) {
				if (seenPaths.has(location.relativePath)) continue;
				if (inUnreadablePath(location.relativePath)) {
					if (!location.missing) {
						seenPaths.set(location.relativePath, location.size);
						availableContents.add(location.contentId);
					}
					continue;
				}
				if (seenContents.has(location.contentId)) {
					locationStore.delete(location.id);
					result.moved += 1;
				} else if (!location.missing) {
					locationStore.put({ ...location, missing: true });
					result.missing += 1;
				}
			}
			const contentIndex = locationStore.index('contentId');
			for (const contentId of replaced) {
				if ((await requestValue(contentIndex.count(contentId))) === 0) {
					await preserveContentStats(tx, contentId);
					contentStore.delete(contentId);
					blobStore.delete(contentId);
				}
			}
			const counts: Partial<Record<RomSystem, number>> = {};
			for (const contentId of availableContents) {
				const content =
					contents.get(contentId) ??
					(await requestValue(contentStore.get(contentId) as IDBRequest<ContentRecord | undefined>));
				if (content) counts[content.system] = (counts[content.system] ?? 0) + 1;
			}
			tx.objectStore(STORE_SOURCES).put({
				...args.source,
				...storedSource,
				counts,
				fingerprint: unreadablePrefixes.length ? null : args.fingerprint,
				fileCount: seenPaths.size,
				totalSize: [...seenPaths.values()].reduce((sum, size) => sum + size, 0),
				lastScanAt: now,
			} satisfies LibrarySource);
			return result;
		}
	);
}
