// Minimal ZIP reader for ROM archives: central-directory walk plus
// stored/deflate entries. ROM Zips in retro handheld sets hold one raw
// cartridge dump per entry, usually deflated. Unsupported here:
// encrypted entries, bzip2/lzma methods, and multi-disk archives.
import { u32le } from './binary';

/** Extracted file entry from a ZIP archive. */
export type ZipEntry = {
	name: string;
	bytes: Uint8Array;
};

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ENTRIES = 512;
const utf8 = new TextDecoder();

function u16le(bytes: Uint8Array, offset: number): number {
	return bytes[offset] | (bytes[offset + 1] << 8);
}

function u64le(bytes: Uint8Array, offset: number): number {
	const low = u32le(bytes, offset);
	const high = u32le(bytes, offset + 4);
	return high * 0x100000000 + low;
}

type CentralEntry = {
	name: string;
	flags: number;
	method: number;
	compressedSize: number;
	uncompressedSize: number;
	localOffset: number;
};

function centralEntries(bytes: Uint8Array): CentralEntry[] {
	const windowStart = Math.max(0, bytes.length - 0x10000 - 22);
	let eocd = -1;
	for (let at = bytes.length - 22; at >= windowStart; at -= 1) {
		if (u32le(bytes, at) === EOCD_SIGNATURE) {
			const commentLength = u16le(bytes, at + 20);
			if (at + 22 + commentLength === bytes.length) {
				eocd = at;
				break;
			}
		}
	}
	if (eocd < 0) throw new Error('This ZIP file is damaged or not a ZIP archive.');

	const total = u16le(bytes, eocd + 10);
	let offset = u32le(bytes, eocd + 16);
	if (total === 0xffff || offset === 0xffffffff) {
		throw new Error('This ZIP file uses ZIP64, which Orcade cannot read yet.');
	}
	if (total > MAX_ENTRIES) {
		throw new Error(`This ZIP file has too many entries (limit ${MAX_ENTRIES}).`);
	}

	const entries: CentralEntry[] = [];
	for (let index = 0; index < total; index += 1) {
		if (offset + 46 > bytes.length || u32le(bytes, offset) !== CENTRAL_SIGNATURE) {
			throw new Error('This ZIP file is damaged or not a ZIP archive.');
		}
		const flags = u16le(bytes, offset + 8);
		const method = u16le(bytes, offset + 10);
		let compressedSize = u32le(bytes, offset + 20);
		let uncompressedSize = u32le(bytes, offset + 24);
		let localOffset = u32le(bytes, offset + 42);
		const nameLength = u16le(bytes, offset + 28);
		const extraLength = u16le(bytes, offset + 30);
		const commentLength = u16le(bytes, offset + 32);
		const nameStart = offset + 46;
		const name = utf8.decode(bytes.subarray(nameStart, nameStart + nameLength));

		// ZIP64 extra field (0x0001) carries the real values for any
		// field the central header capped at 0xffffffff.
		let extraAt = nameStart + nameLength;
		const extraEnd = Math.min(extraAt + extraLength, bytes.length);
		while (extraAt + 4 <= extraEnd) {
			const fieldId = u16le(bytes, extraAt);
			const fieldSize = u16le(bytes, extraAt + 2);
			let fieldAt = extraAt + 4;
			if (fieldId === 0x0001) {
				if (uncompressedSize === 0xffffffff) {
					uncompressedSize = u64le(bytes, fieldAt);
					fieldAt += 8;
				}
				if (compressedSize === 0xffffffff) {
					compressedSize = u64le(bytes, fieldAt);
					fieldAt += 8;
				}
				if (localOffset === 0xffffffff) {
					localOffset = u64le(bytes, fieldAt);
				}
			}
			extraAt += 4 + fieldSize;
		}

		entries.push({ name, flags, method, compressedSize, uncompressedSize, localOffset });
		offset = nameStart + nameLength + extraLength + commentLength;
	}
	return entries;
}

async function inflateEntry(compressed: Uint8Array, size: number): Promise<Uint8Array> {
	const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
		start(controller) {
			controller.enqueue(compressed as Uint8Array<ArrayBuffer>);
			controller.close();
		},
	});
	const stream = source.pipeThrough(new DecompressionStream('deflate-raw'));
	const reader = stream.getReader();
	const output = new Uint8Array(size);
	let written = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			if (value.length > size - written) throw new Error('This ZIP entry is larger than its declared size.');
			output.set(value, written);
			written += value.length;
		}
		if (written !== size) throw new Error('This ZIP file is damaged or not a ZIP archive.');
		return output;
	} catch (error) {
		await reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}
}

/**
 * Extract every file entry from a ZIP archive. Entries larger than
 * `maxEntryBytes` (uncompressed) are refused before inflation.
 *
 * @param bytes Raw ZIP archive bytes.
 * @param maxEntryBytes Maximum allowed uncompressed size in bytes per entry.
 * @returns Extracted non-directory entries with normalized forward-slash names.
 */
export async function unzipEntries(bytes: Uint8Array, maxEntryBytes: number): Promise<ZipEntry[]> {
	const entries: CentralEntry[] = centralEntries(bytes);
	const out: ZipEntry[] = [];
	let extractedBytes = 0;
	for (const entry of entries) {
		const name = entry.name.replace(/\\/g, '/');
		if (!name || name.endsWith('/')) continue;
		if (entry.flags & 0x1) {
			throw new Error(`The ZIP entry “${name}” is encrypted. Orcade can only read plain entries.`);
		}
		if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize > maxEntryBytes) {
			throw new Error(
				`“${name}” in the ZIP exceeds the ${maxEntryBytes / (1024 * 1024)} MiB cartridge size limit.`
			);
		}
		extractedBytes += entry.uncompressedSize;
		if (extractedBytes > Math.max(bytes.length, maxEntryBytes) + maxEntryBytes) {
			throw new Error('The ZIP expands to too much data. Split it into smaller archives.');
		}
		const at = entry.localOffset;
		if (at + 30 > bytes.length || u32le(bytes, at) !== LOCAL_SIGNATURE) {
			throw new Error('This ZIP file is damaged or not a ZIP archive.');
		}
		const dataStart = at + 30 + u16le(bytes, at + 26) + u16le(bytes, at + 28);
		const dataEnd = dataStart + entry.compressedSize;
		if (dataEnd > bytes.length) {
			throw new Error('This ZIP file is truncated.');
		}
		const compressed = bytes.subarray(dataStart, dataEnd);
		let inflated: Uint8Array;
		if (entry.method === 0) {
			inflated = bytes.slice(dataStart, dataEnd);
		} else if (entry.method === 8) {
			inflated = await inflateEntry(compressed, entry.uncompressedSize);
		} else {
			throw new Error(`The ZIP entry “${name}” uses a compression Orcade cannot read.`);
		}
		if (inflated.length !== entry.uncompressedSize) {
			throw new Error('This ZIP file is damaged or not a ZIP archive.');
		}
		out.push({ name, bytes: inflated });
	}
	return out;
}
