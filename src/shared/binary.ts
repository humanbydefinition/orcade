// Shared little-endian decoding and Web Streams decompression helpers.

/**
 * Read an unsigned 32-bit little-endian integer from a byte array.
 *
 * @param bytes Source byte buffer.
 * @param offset Starting byte offset in `bytes`.
 * @returns Decoded unsigned 32-bit integer.
 */
export function u32le(bytes: Uint8Array, offset: number): number {
	return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/**
 * Inflate one stream within a limit on the bytes it produces.
 *
 * @param bytes Compressed input bytes.
 * @param format Compression format.
 * @param maxOutputBytes Maximum decoded size.
 * @returns Decompressed bytes.
 */
export async function inflateBytes(
	bytes: Uint8Array,
	format: 'deflate' | 'gzip',
	maxOutputBytes: number
): Promise<Uint8Array> {
	const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
		start(controller) {
			controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
			controller.close();
		},
	});
	const reader = source.pipeThrough(new DecompressionStream(format)).getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > maxOutputBytes) throw new Error('The save state is too large after decompression.');
			chunks.push(value);
		}
	} catch (error) {
		await reader.cancel().catch(() => {});
		throw error;
	} finally {
		reader.releaseLock();
	}

	const result = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		result.set(chunk, offset);
		offset += chunk.length;
	}
	return result;
}
