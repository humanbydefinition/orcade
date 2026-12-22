import { describe, expect, it } from 'vitest';
import { inflateBytes, u32le } from '../../../../src/shared/binary';

async function compress(bytes: Uint8Array, format: 'deflate' | 'gzip'): Promise<Uint8Array> {
	const stream = new CompressionStream(format);
	const writer = stream.writable.getWriter();
	const read = new Response(stream.readable).arrayBuffer();
	const write = writer.write(bytes as BufferSource).then(() => writer.close());
	const [buffer] = await Promise.all([read, write]);
	return new Uint8Array(buffer);
}

describe('binary helpers', () => {
	it('u32le reads unsigned 32-bit little-endian values', () => {
		const bytes = new Uint8Array([0x78, 0x56, 0x34, 0x12, 0xff, 0xff, 0xff, 0xff]);
		expect(u32le(bytes, 0)).toBe(0x12345678);
		expect(u32le(bytes, 4)).toBe(0xffffffff);
	});

	it('inflateBytes decodes deflate and gzip within its byte limit', async () => {
		const payload = new Uint8Array(256).map((_, index) => index);
		expect(await inflateBytes(await compress(payload, 'deflate'), 'deflate', payload.length)).toEqual(payload);
		expect(await inflateBytes(await compress(payload, 'gzip'), 'gzip', payload.length)).toEqual(payload);
	});

	it.each(['deflate', 'gzip'] as const)('rejects %s output exceeding its byte limit', async (format) => {
		const packed = await compress(new Uint8Array(80_000), format);
		await expect(inflateBytes(packed, format, 32_000)).rejects.toThrow(/too large after decompression/);
	});

	it('inflateBytes rejects corrupted streams without unhandled writer rejections', async () => {
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown): void => {
			unhandled.push(reason);
		};
		const nodeProcess = (
			globalThis as unknown as {
				process: {
					on(event: string, listener: (reason: unknown) => void): void;
					off(event: string, listener: (reason: unknown) => void): void;
				};
			}
		).process;
		nodeProcess.on('unhandledRejection', onUnhandled);
		try {
			const junk = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);
			await expect(inflateBytes(junk, 'gzip', 1024)).rejects.toThrow();
			await expect(inflateBytes(junk, 'deflate', 1024)).rejects.toThrow();
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(unhandled).toEqual([]);
		} finally {
			nodeProcess.off('unhandledRejection', onUnhandled);
		}
	});
});
