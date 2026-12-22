// Scanning. Picked folders are read through the ordinary file chooser, so their
// bytes are copied into the plugin library and hashed for content identity.
import { sha1Hex } from '../../shared/hash';
import { ALL_ROM_EXTENSIONS, identifyHeader, type HeaderInfo } from '../../shared/systems';
import { unzipEntries } from '../../shared/zip';
import { inspectCartridge } from '../catalog/cartridge';
import type { LocationRecord, ScannedLocation } from '../catalog/types';
import { messageOf } from '../../shared/message';

/** Diagnostic reported for a folder-scan entry that could not be inspected. */
export type ScanDiagnostic = {
	relativePath: string;
	/** Alias for {@link relativePath}. */
	path: string;
	fileName: string;
	kind: 'unreadable-archive';
	message: string;
};

/** Result of scanning picked folder files, pairing scanned locations with blobs for changed contents. */
export type PickedScan = {
	locations: ScannedLocation[];
	blobs: Map<string, Blob>;
	diagnostics: ScanDiagnostic[];
	/** Archive-relative paths whose contents are unknown because the archive could not be read. */
	unreadablePaths: string[];
};

/** Directories that hold saves, art, videos or OS junk, never cartridges. */
const SKIPPED_DIRECTORIES = new Set([
	'bios',
	'box',
	'covers',
	'downloaded media',
	'images',
	'imgs',
	'manuals',
	'media',
	'saves',
	'screenshots',
	'states',
	'videos',
	'__macosx',
	'.git',
	'node_modules',
]);

/** Maximum supported cartridge image size in MiB, including oversized homebrew dumps. */
export const MAX_ROM_MIB = 512;

/** Maximum supported cartridge image size in bytes. */
export const MAX_ROM_BYTES = MAX_ROM_MIB * 1024 * 1024;
const MAX_ZIP_BYTES = 2 * MAX_ROM_BYTES;

async function readRomZip(file: File) {
	if (file.size > MAX_ZIP_BYTES) throw new Error(`${file.name} exceeds the ${2 * MAX_ROM_MIB} MiB ZIP size limit.`);
	return unzipEntries(new Uint8Array(await file.arrayBuffer()), MAX_ROM_BYTES);
}

/**
 * Validate that a ROM file does not exceed {@link MAX_ROM_BYTES}.
 *
 * @param file File metadata containing `name` and `size`.
 */
export function checkRomSize(file: Pick<File, 'name' | 'size'>): void {
	if (file.size > MAX_ROM_BYTES) {
		throw new Error(`${file.name} exceeds the ${MAX_ROM_MIB} MiB cartridge size limit.`);
	}
}

/**
 * Check whether a directory name should be ignored during folder scans (hidden, media, save, or OS directories).
 *
 * @param name Single directory segment name.
 * @returns `true` if files beneath this directory should be skipped.
 */
export function shouldSkipDirectory(name: string): boolean {
	const value = name.trim().toLowerCase();
	return !value || value.startsWith('.') || SKIPPED_DIRECTORIES.has(value);
}

function hasSkippedDirectorySegment(relativePath: string): boolean {
	const parts = relativePath.split('/').filter(Boolean);
	for (let i = 0; i < parts.length - 1; i += 1) {
		if (shouldSkipDirectory(parts[i])) return true;
	}
	return false;
}

/**
 * Check whether a file name ends with a supported cartridge extension.
 *
 * @param name File name or path to inspect.
 * @returns `true` if the extension matches a known ROM format.
 */
export function isRomFileName(name: string): boolean {
	const dot = name.lastIndexOf('.');
	return dot > 0 && ALL_ROM_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * Check whether a file name has a `.zip` extension (case-insensitive).
 *
 * @param name File name or path to inspect.
 * @returns `true` if `name` ends with `.zip`.
 */
export function isZipFileName(name: string): boolean {
	return /\.zip$/i.test(name);
}

/** Bytes read to sniff a header: covers the SNES ExHiROM header at 0x40ffc0. */
const SNIFF_PEEK_BYTES = 0x410000;

/**
 * Check whether a file is a supported ROM by extension or by peeking its header bytes.
 *
 * @param file Candidate file to inspect.
 * @returns `true` if the file has a known ROM extension or an unmistakable cartridge header.
 */
export async function sniffRomFile(file: File): Promise<boolean> {
	if (isRomFileName(file.name)) return true;
	if (file.size < 256 || file.size > MAX_ROM_BYTES) return false;
	const peek = await file.slice(0, Math.min(file.size, SNIFF_PEEK_BYTES)).arrayBuffer();
	return identifyHeader(new Uint8Array(peek), file.name, file.size) !== null;
}

function zipEntryFile(zipFile: File, entryName: string, bytes: Uint8Array, relativeDir: string): File {
	const base = entryName.split('/').filter(Boolean).pop() ?? zipFile.name;
	const file = new File([bytes as BlobPart], base, { lastModified: zipFile.lastModified });
	const value = relativeDir ? `${relativeDir}/${entryName}` : entryName;
	Object.defineProperty(file, 'webkitRelativePath', { value });
	return file;
}

/**
 * Replace each ZIP file with synthetic `File` instances for every valid cartridge entry inside it.
 *
 * @param files Input list of ROM and/or ZIP files.
 * @param options Expansion options; set `strict` to rethrow errors from unreadable archives instead of skipping them.
 * @returns Flat list of non-ZIP files and extracted cartridge entry files.
 */
export async function expandZipFiles(files: File[], options: { strict?: boolean } = {}): Promise<File[]> {
	const out: File[] = [];
	for (const file of files) {
		if (!isZipFileName(file.name)) {
			out.push(file);
			continue;
		}
		try {
			const entries = await readRomZip(file);
			for (const entry of entries) {
				if (entry.bytes.length < 256) continue;
				if (identifyHeader(entry.bytes, entry.name) === null) continue;
				out.push(zipEntryFile(file, entry.name, entry.bytes, pathInFolder(file)));
			}
		} catch (error) {
			if (options.strict) throw error;
		}
	}
	return out;
}

/**
 * Extract the top-level folder name from a list of directory-picked files.
 *
 * @param files Files returned by a directory chooser (`webkitRelativePath`).
 * @returns Root directory name, or `'Folder'` when no relative path is present.
 */
export function folderRoot(files: File[]): string {
	for (const file of files) {
		const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
		if (!path) continue;
		return path.split('/')[0] || 'Folder';
	}
	return 'Folder';
}

/**
 * Compute a file's path relative to the picked folder root, falling back to `file.name`.
 *
 * @param file File object with an optional `webkitRelativePath`.
 * @returns Relative path with the leading folder segment stripped, or `file.name`.
 */
export function pathInFolder(file: File): string {
	const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
	const parts = path.split('/').filter(Boolean);
	return parts.length > 1 ? parts.slice(1).join('/') : file.name;
}

function ownedBuffer(bytes: Uint8Array): ArrayBuffer {
	if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
		return bytes.buffer;
	}
	return bytes.slice().buffer;
}

async function inspectBytes(
	bytes: ArrayBuffer,
	meta: { relativePath: string; fileName: string; size: number; modifiedAt: number },
	previous: LocationRecord | undefined,
	header?: HeaderInfo
): Promise<ScannedLocation | null> {
	const sha1 = await sha1Hex(bytes);
	const unchanged =
		previous &&
		previous.size === meta.size &&
		previous.modifiedAt === meta.modifiedAt &&
		previous.contentId === sha1;
	if (unchanged) {
		return {
			relativePath: meta.relativePath,
			fileName: meta.fileName,
			size: meta.size,
			modifiedAt: meta.modifiedAt,
			header: null,
			sha1: null,
			crc32: null,
			canonicalSha1: null,
			canonicalCrc32: null,
			canonicalSize: null,
			headerBytes: 0,
			contentId: sha1,
			changed: false,
		};
	}
	const inspection = await inspectCartridge(bytes, meta.fileName, { sha1, header });
	if (!inspection) return null;
	return {
		relativePath: meta.relativePath,
		fileName: meta.fileName,
		size: meta.size,
		modifiedAt: meta.modifiedAt,
		...inspection,
		contentId: sha1,
		changed: true,
	};
}

async function inspectPickedFile(
	file: File,
	relativePath: string,
	previous: LocationRecord | undefined
): Promise<ScannedLocation | null> {
	checkRomSize(file);
	let bytes: ArrayBuffer;
	let header: HeaderInfo | undefined;
	if (isRomFileName(file.name)) {
		bytes = await file.arrayBuffer();
	} else {
		if (file.size < 256) return null;
		if (file.size <= SNIFF_PEEK_BYTES) {
			// Small enough to read once and reuse for hashing/inspection.
			bytes = await file.arrayBuffer();
			header = identifyHeader(bytes, file.name) ?? undefined;
			if (!header) return null;
		} else {
			const peek = await file.slice(0, SNIFF_PEEK_BYTES).arrayBuffer();
			header = identifyHeader(new Uint8Array(peek), file.name, file.size) ?? undefined;
			if (!header) return null;
			bytes = await file.arrayBuffer();
		}
	}
	return inspectBytes(
		bytes,
		{ relativePath, fileName: file.name, size: file.size, modifiedAt: file.lastModified },
		previous,
		header
	);
}

/**
 * Scan files from a picked folder, hashing cartridges to detect changes and streaming ZIP entries one archive at a time.
 *
 * @param files Files selected from a folder picker.
 * @param existing Previously stored locations for the source, used to detect unchanged files.
 * @param onProgress Optional callback invoked after each candidate file is processed.
 * @returns Sorted scanned locations and a map of blobs for changed contents.
 */
export async function scanPickedFiles(
	files: File[],
	existing: LocationRecord[],
	onProgress?: (done: number, total: number, current: string) => void
): Promise<PickedScan> {
	const byPath = new Map(existing.map((location) => [location.relativePath, location]));
	const locations: ScannedLocation[] = [];
	const blobs = new Map<string, Blob>();
	const diagnostics: ScanDiagnostic[] = [];
	const unreadablePaths: string[] = [];
	const candidates = files.filter((file) => {
		if (hasSkippedDirectorySegment(pathInFolder(file))) return false;
		return isZipFileName(file.name) || isRomFileName(file.name) || (file.size >= 256 && file.size <= MAX_ROM_BYTES);
	});
	for (const file of candidates) {
		if (!isZipFileName(file.name)) checkRomSize(file);
	}

	for (let index = 0; index < candidates.length; index += 1) {
		const file = candidates[index];
		const relativePath = pathInFolder(file);
		if (isZipFileName(file.name)) {
			try {
				const entries = await readRomZip(file);
				for (const entry of entries) {
					if (entry.bytes.length < 256 || hasSkippedDirectorySegment(entry.name)) continue;
					const header = identifyHeader(entry.bytes, entry.name);
					if (!header) continue;
					const entryPath = `${relativePath}/${entry.name}`;
					const entryFileName = entry.name.split('/').filter(Boolean).pop() ?? file.name;
					const buffer = ownedBuffer(entry.bytes);
					const location = await inspectBytes(
						buffer,
						{
							relativePath: entryPath,
							fileName: entryFileName,
							size: entry.bytes.length,
							modifiedAt: file.lastModified,
						},
						byPath.get(entryPath),
						header
					);
					if (!location) continue;
					if (location.changed && location.contentId && !blobs.has(location.contentId)) {
						blobs.set(
							location.contentId,
							new File([buffer], entryFileName, { lastModified: file.lastModified })
						);
					}
					locations.push(location);
				}
			} catch (error) {
				// Keep scanning valid files, but report this archive as unknown rather
				// than letting commit mark its previously imported entries missing.
				diagnostics.push({
					relativePath,
					path: relativePath,
					fileName: file.name,
					kind: 'unreadable-archive',
					message: messageOf(error),
				});
				unreadablePaths.push(relativePath);
			}
			onProgress?.(index + 1, candidates.length, relativePath);
			continue;
		}

		const location = await inspectPickedFile(file, relativePath, byPath.get(relativePath));
		if (location) {
			if (location.changed && location.contentId && !blobs.has(location.contentId)) {
				blobs.set(location.contentId, file);
			}
			locations.push(location);
		}
		onProgress?.(index + 1, candidates.length, relativePath);
	}

	locations.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
	return { locations, blobs, diagnostics, unreadablePaths };
}

/**
 * Compute a deterministic v3 fingerprint for a scan from its sorted relative paths and content IDs.
 *
 * @param locations Scanned locations to fingerprint.
 * @returns Versioned SHA-1 fingerprint string (`v3:<sha1>`).
 */
export async function fingerprintScan(locations: ScannedLocation[]): Promise<string> {
	const text = locations
		.map((location) => JSON.stringify([location.relativePath, location.contentId]))
		.sort()
		.join('\n');
	return `v3:${await sha1Hex(new TextEncoder().encode(text))}`;
}
