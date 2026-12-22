import { Decompress } from '../../vendor/fzstd/fzstd.js';

const CORRUPT_ZSTD = 'This RetroArch compressed save is corrupt.';
const MAX_WINDOW = 64 * 1024 * 1024;
const MASK = (1n << 64n) - 1n;
const P1 = 11400714785074694791n;
const P2 = 14029467366897019727n;
const P3 = 1609587929392839161n;
const P4 = 9650029242287828579n;
const P5 = 2870177450012600261n;

function rotate(value: bigint, bits: bigint): bigint {
	return ((value << bits) | (value >> (64n - bits))) & MASK;
}

function round(acc: bigint, value: bigint): bigint {
	return (rotate((acc + value * P2) & MASK, 31n) * P1) & MASK;
}

// Zstandard stores the low 32 bits of XXH64 of the decoded frame.
function checksum(bytes: Uint8Array): number {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 0;
	let hash: bigint;
	if (bytes.length >= 32) {
		let a = (P1 + P2) & MASK;
		let b = P2;
		let c = 0n;
		let d = -P1 & MASK;
		while (offset <= bytes.length - 32) {
			a = round(a, view.getBigUint64(offset, true));
			b = round(b, view.getBigUint64(offset + 8, true));
			c = round(c, view.getBigUint64(offset + 16, true));
			d = round(d, view.getBigUint64(offset + 24, true));
			offset += 32;
		}
		hash = (rotate(a, 1n) + rotate(b, 7n) + rotate(c, 12n) + rotate(d, 18n)) & MASK;
		for (const value of [a, b, c, d]) hash = ((hash ^ round(0n, value)) * P1 + P4) & MASK;
	} else hash = P5;
	hash = (hash + BigInt(bytes.length)) & MASK;
	while (offset + 8 <= bytes.length) {
		hash = (rotate(hash ^ round(0n, view.getBigUint64(offset, true)), 27n) * P1 + P4) & MASK;
		offset += 8;
	}
	if (offset + 4 <= bytes.length) {
		hash = (rotate(hash ^ ((BigInt(view.getUint32(offset, true)) * P1) & MASK), 23n) * P2 + P3) & MASK;
		offset += 4;
	}
	while (offset < bytes.length) hash = (rotate(hash ^ ((BigInt(bytes[offset++]) * P5) & MASK), 11n) * P1) & MASK;
	hash ^= hash >> 33n;
	hash = (hash * P2) & MASK;
	hash ^= hash >> 29n;
	hash = (hash * P3) & MASK;
	hash ^= hash >> 32n;
	return Number(hash & 0xffffffffn);
}

// Check the frame envelope before fzstd allocates its window or skips the checksum.
function frameChecksum(input: Uint8Array, outputLength: number): number | undefined {
	const fail = () => {
		throw new Error(CORRUPT_ZSTD);
	};
	if (input.length < 6 || input[0] !== 0x28 || input[1] !== 0xb5 || input[2] !== 0x2f || input[3] !== 0xfd)
		return fail();
	const flags = input[4];
	if (flags & 0x18) return fail();
	const single = !!(flags & 0x20);
	let offset = 5;
	if (!single) {
		const descriptor = input[offset++];
		const base = 2 ** (10 + (descriptor >> 3));
		if (base + (base / 8) * (descriptor & 7) > MAX_WINDOW) return fail();
	}
	const dictFlag = flags & 3;
	const dictBytes = dictFlag === 3 ? 4 : dictFlag;
	const sizeFlag = flags >> 6;
	const sizeBytes = sizeFlag ? 1 << sizeFlag : single ? 1 : 0;
	if (offset + dictBytes + sizeBytes > input.length) return fail();
	for (let i = 0; i < dictBytes; i++) if (input[offset + i]) return fail();
	offset += dictBytes;
	let frameSize = 0n;
	for (let i = 0; i < sizeBytes; i++) frameSize |= BigInt(input[offset++]) << BigInt(i * 8);
	if (sizeFlag === 1) frameSize += 256n;
	if (sizeBytes && frameSize !== BigInt(outputLength)) return fail();
	if (single && frameSize > BigInt(MAX_WINDOW)) return fail();
	let last = false;
	while (!last) {
		if (offset + 3 > input.length) return fail();
		const block = input[offset] | (input[offset + 1] << 8) | (input[offset + 2] << 16);
		offset += 3;
		last = !!(block & 1);
		const type = (block >> 1) & 3;
		const size = block >>> 3;
		if (type === 3 || size > 128 * 1024) return fail();
		offset += type === 1 ? 1 : size;
		if (offset > input.length) return fail();
	}
	const hasChecksum = !!(flags & 4);
	if (offset + (hasChecksum ? 4 : 0) !== input.length) return fail();
	return hasChecksum ? new DataView(input.buffer, input.byteOffset + offset, 4).getUint32(0, true) : undefined;
}

/**
 * Decode a single Zstandard frame into the exact expected output size.
 *
 * @param input - Compressed frame bytes.
 * @param output - Destination slice with the expected decoded length.
 * @returns A promise that resolves after decoding.
 */
export async function decodeZstdChunk(input: Uint8Array, output: Uint8Array): Promise<void> {
	try {
		const expectedChecksum = frameChecksum(input, output.length);
		let written = 0;
		const decoder = new Decompress((chunk) => {
			if (chunk.length > output.length - written) throw new Error(CORRUPT_ZSTD);
			output.set(chunk, written);
			written += chunk.length;
		});
		decoder.push(input, true);
		if (written !== output.length || (expectedChecksum !== undefined && checksum(output) !== expectedChecksum)) {
			throw new Error(CORRUPT_ZSTD);
		}
	} catch (error) {
		throw new Error(CORRUPT_ZSTD, { cause: error });
	}
}
