// Content identity helpers. SHA-1 is the game identity and CRC32 is for
// No-Intro lookups.

function asBytes(input: ArrayBuffer | Uint8Array): Uint8Array {
	return input instanceof Uint8Array ? input : new Uint8Array(input);
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let index = 0; index < 256; index += 1) {
		let value = index;
		for (let bit = 0; bit < 8; bit += 1) {
			value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
		}
		table[index] = value >>> 0;
	}
	return table;
})();

function toHex(bytes: Uint8Array): string {
	let out = '';
	for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
	return out;
}

/**
 * Compute the lowercase hexadecimal SHA-1 digest of a byte buffer.
 *
 * @param input Raw cartridge or payload bytes.
 * @returns 40-character lowercase SHA-1 hex string.
 */
export async function sha1Hex(input: ArrayBuffer | Uint8Array): Promise<string> {
	const bytes = asBytes(input);
	// WebCrypto accepts offset views directly; copying a canonical body
	// subrange would allocate nearly a second full cartridge buffer.
	const digest = await globalThis.crypto.subtle.digest('SHA-1', bytes as BufferSource);
	return toHex(new Uint8Array(digest));
}

/**
 * Compute the lowercase hexadecimal SHA-256 digest of a byte buffer.
 *
 * @param input Bytes to verify.
 * @returns 64-character lowercase SHA-256 hex string.
 */
export async function sha256Hex(input: ArrayBuffer | Uint8Array): Promise<string> {
	const bytes = asBytes(input);
	const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return toHex(new Uint8Array(digest));
}

// A timer is clamped in a hidden Orca frame, making large ROM checksums take
// minutes. A message still yields to the UI without depending on that timer.
function yieldToHost(): Promise<void> {
	return new Promise((resolve) => {
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			channel.port1.close();
			channel.port2.close();
			resolve();
		};
		channel.port2.postMessage(null);
	});
}

/**
 * Compute CRC32 checksums in bounded 1 MiB chunks so large cartridges do not
 * monopolize the panel thread.
 *
 * @param input Raw cartridge bytes.
 * @param headerBytes Optional leading copier header length to skip for the canonical checksum.
 * @returns Full-file `crc32` and optional header-stripped `canonicalCrc32` hex strings.
 */
export async function cartridgeChecksums(
	input: ArrayBuffer | Uint8Array,
	headerBytes = 0
): Promise<{ crc32: string; canonicalCrc32: string | null }> {
	const bytes = asBytes(input);
	const canonicalStart =
		Number.isFinite(headerBytes) && headerBytes > 0 && headerBytes < bytes.length ? headerBytes : 0;
	let crc = 0xffffffff;
	let canonicalCrc = 0xffffffff;
	const chunkSize = 1024 * 1024;
	for (let start = 0; start < bytes.length; start += chunkSize) {
		const end = Math.min(start + chunkSize, bytes.length);
		if (!canonicalStart || end <= canonicalStart) {
			for (let index = start; index < end; index += 1) {
				crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
			}
		} else {
			const split = Math.max(start, canonicalStart);
			for (let index = start; index < split; index += 1) {
				crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
			}
			for (let index = split; index < end; index += 1) {
				const byte = bytes[index];
				crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
				canonicalCrc = CRC_TABLE[(canonicalCrc ^ byte) & 0xff] ^ (canonicalCrc >>> 8);
			}
		}
		if (end < bytes.length) await yieldToHost();
	}
	return {
		crc32: ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0'),
		canonicalCrc32: canonicalStart ? ((canonicalCrc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0') : null,
	};
}
