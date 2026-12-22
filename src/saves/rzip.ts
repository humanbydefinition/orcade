import { u32le } from '../shared/binary';
import { decodeZstdChunk } from './zstd';

const MAGIC = new TextEncoder().encode('#RZIPv');
const HEADER_BYTES = 20;
const MAX_CHUNK_BYTES = 64 * 1024 * 1024;
const INVALID_RZIP = 'This RetroArch compressed save is corrupt.';

/**
 * Detect a RetroArch RZIP header, including unsupported versions.
 *
 * @param bytes - Leading bytes of a save file.
 * @returns Whether the bytes start with the RZIP identifier.
 */
export function hasRzipHeader(bytes: Uint8Array): boolean {
	return MAGIC.every((byte, index) => byte === bytes[index]);
}

async function decodeDeflateChunk(input: Uint8Array, output: Uint8Array): Promise<void> {
	const stream = new Blob([input as Uint8Array<ArrayBuffer>])
		.stream()
		.pipeThrough(new DecompressionStream('deflate'));
	const reader = stream.getReader();
	let offset = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			if (value.length > output.length - offset) throw new Error(INVALID_RZIP);
			output.set(value, offset);
			offset += value.length;
		}
	} catch (error) {
		await reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}
	if (offset !== output.length) throw new Error(INVALID_RZIP);
}

/**
 * Decode a RetroArch RZIP file. Each chunk holds a complete zlib stream (v1)
 * or Zstandard frame (v2).
 *
 * @param bytes - Compressed save or save state.
 * @param maxOutputBytes - Maximum allowed decoded size for this import.
 * @returns The decoded bytes.
 */
export async function decodeRzip(bytes: Uint8Array, maxOutputBytes: number): Promise<Uint8Array> {
	if (bytes.length < HEADER_BYTES || !hasRzipHeader(bytes) || bytes[7] !== 0x23) {
		throw new Error('This RetroArch compressed save has an invalid header.');
	}
	const version = bytes[6];
	if (version !== 1 && version !== 2) throw new Error(`Unsupported RetroArch compression version ${version}.`);

	const chunkSize = u32le(bytes, 8);
	const header = new DataView(bytes.buffer, bytes.byteOffset, HEADER_BYTES);
	const totalSize = header.getBigUint64(12, true);
	if (totalSize > BigInt(maxOutputBytes)) throw new Error('This RetroArch save is too large after decompression.');
	if (chunkSize === 0 || chunkSize > MAX_CHUNK_BYTES || totalSize === 0n) throw new Error(INVALID_RZIP);

	const size = Number(totalSize);
	// Each chunk needs at least a four-byte length and one byte of data.
	if (Math.ceil(size / chunkSize) * 5 > bytes.length - HEADER_BYTES) throw new Error(INVALID_RZIP);
	const output = new Uint8Array(size);
	let offset = HEADER_BYTES;
	for (let written = 0; written < size; written += chunkSize) {
		if (bytes.length - offset < 4) throw new Error(INVALID_RZIP);
		const compressedSize = u32le(bytes, offset);
		offset += 4;
		if (compressedSize === 0 || compressedSize > chunkSize * 2 || compressedSize > bytes.length - offset) {
			throw new Error(INVALID_RZIP);
		}
		const input = bytes.subarray(offset, offset + compressedSize);
		const target = output.subarray(written, written + chunkSize);
		if (version === 1) {
			try {
				await decodeDeflateChunk(input, target);
			} catch (error) {
				throw new Error(INVALID_RZIP, { cause: error });
			}
		} else {
			await decodeZstdChunk(input, target);
		}
		offset += compressedSize;
	}
	if (offset !== bytes.length) throw new Error(INVALID_RZIP);
	return output;
}
