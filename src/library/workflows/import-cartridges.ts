// Loose-file import workflow: ZIP expansion, inspection, record construction,
// and one atomic batch commit, independent of DOM dialogs and file inputs.
import { inspectCartridge, type CartridgeInspection } from '../catalog/cartridge';
import { buildCartridgeContent } from '../catalog/content-metadata';
import { locationIdFor } from '../catalog/locations';
import type { LibrarySource } from '../catalog/types';
import type { DatIndex } from '../dat/types';
import {
	ensureImportsSource as ensureImportsSourceDefault,
	importCartridges as importCartridgesDefault,
	type CartridgeImport,
	type ImportResult,
} from '../../storage/indexed-db/catalog';
import { checkRomSize, expandZipFiles, isRomFileName, sniffRomFile } from './scan-files';

/** Location ID policy for a cartridge import surface. */
export type LocationIdentityPolicy = 'source-path' | 'editor-content';

/** Summary of a loose-file cartridge import batch. */
export type CartridgeImportSummary = {
	/** False when the input contained no recognised cartridge files. */
	found: boolean;
	addedGames: number;
	linked: number;
	duplicates: number;
	firstId: string | null;
};

/** Typed read progress for a loose-file import batch. */
export type CartridgeImportProgress = {
	done: number;
	total: number;
	fileName: string;
};

/** Dependencies for {@link importCartridgeFiles}, primarily for tests and composition. */
export type ImportCartridgeFilesOptions = {
	datIndex: DatIndex;
	/** Override the imports source lookup. */
	ensureSource?: () => Promise<LibrarySource>;
	/** Override the atomic batch commit. */
	commit?: (imports: CartridgeImport[]) => Promise<ImportResult[]>;
	/** Called after ZIP expansion/filtering, before reading files, with candidate count. */
	onCandidates?: (count: number) => void;
	/** Called after each candidate is inspected. */
	onProgress?: (progress: CartridgeImportProgress) => void;
};

/** Inputs required to construct one cartridge content record and location. */
export type BuildCartridgeImportArgs = {
	inspection: CartridgeInspection;
	blob: ArrayBuffer | Blob;
	fileName: string;
	size: number;
	sourceId: string;
	datIndex: DatIndex;
	relativePath?: string;
	/** `source-path` keeps `<sourceId>::<path>`; `editor-content` qualifies the path with the content hash. */
	locationPolicy?: LocationIdentityPolicy;
	modifiedAt?: number;
	lastSeenAt?: number;
};

/**
 * Construct a normalized content record and location with an explicit location
 * identity policy shared by loose-file imports and the raw ROM editor.
 *
 * @param args Cartridge inspection, payload, source, and identity policy.
 * @returns Content, blob, and location ready to commit.
 */
export function buildCartridgeImport(args: BuildCartridgeImportArgs): CartridgeImport {
	const relativePath = args.relativePath ?? args.fileName;
	const identityPath =
		args.locationPolicy === 'editor-content' ? `${args.inspection.sha1}::${relativePath}` : relativePath;
	const modifiedAt = args.modifiedAt ?? Date.now();
	return {
		content: buildCartridgeContent(args.inspection, args.size, args.fileName, args.datIndex),
		blob: args.blob,
		location: {
			id: locationIdFor(args.sourceId, identityPath),
			contentId: args.inspection.sha1,
			sourceId: args.sourceId,
			relativePath,
			fileName: args.fileName,
			size: args.size,
			modifiedAt,
			missing: false,
			lastSeenAt: args.lastSeenAt ?? Date.now(),
		},
	};
}

/**
 * Expand and inspect selected ROM files, then commit all imports in one transaction.
 *
 * @param files Picked or dropped files (ROMs and/or ZIP archives).
 * @param options DAT index, optional dependency overrides, and progress callbacks.
 * @returns Counts of added, linked, and duplicate entries.
 */
export async function importCartridgeFiles(
	files: File[],
	options: ImportCartridgeFilesOptions
): Promise<CartridgeImportSummary> {
	const expanded = await expandZipFiles(files, { strict: true });
	const candidates: File[] = [];
	for (const file of expanded) {
		if (isRomFileName(file.name) || (await sniffRomFile(file))) candidates.push(file);
	}
	if (candidates.length === 0) {
		return { found: false, addedGames: 0, linked: 0, duplicates: 0, firstId: null };
	}
	options.onCandidates?.(candidates.length);
	for (const file of candidates) checkRomSize(file);

	const ensureSource = options.ensureSource ?? (() => ensureImportsSourceDefault());
	const commit = options.commit ?? importCartridgesDefault;
	const source = await ensureSource();
	const imports: CartridgeImport[] = [];
	let firstId: string | null = null;
	for (let index = 0; index < candidates.length; index += 1) {
		const file = candidates[index];
		const bytes = await file.arrayBuffer();
		const inspection = await inspectCartridge(bytes, file.name);
		if (!inspection) throw new Error('The cartridge could not be read.');
		const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
		imports.push(
			buildCartridgeImport({
				inspection,
				blob: file,
				fileName: file.name,
				size: bytes.byteLength,
				sourceId: source.id,
				relativePath,
				datIndex: options.datIndex,
				modifiedAt: file.lastModified,
			})
		);
		firstId ??= inspection.sha1;
		options.onProgress?.({ done: index + 1, total: candidates.length, fileName: file.name });
	}

	let addedGames = 0;
	let linked = 0;
	let duplicates = 0;
	for (const result of await commit(imports)) {
		if (result === 'added') addedGames += 1;
		else if (result === 'linked') linked += 1;
		else if (result === 'duplicate') duplicates += 1;
	}
	return { found: true, addedGames, linked, duplicates, firstId };
}
