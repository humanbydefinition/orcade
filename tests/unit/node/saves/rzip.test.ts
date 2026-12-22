// @ts-expect-error Node builtins are available when tests run in Node.
import { constants, deflateSync, zstdCompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeBatterySave, MAX_BATTERY_SAVE_BYTES } from '../../../../src/saves/battery-save';
import { decodeRzip } from '../../../../src/saves/rzip';
import { decodeZstdChunk } from '../../../../src/saves/zstd';
import { unwrapSaveState } from '../../../../src/saves/state-transfer';

const CHUNK_BYTES = 128 * 1024;
const encoder = new TextEncoder();

function pack(payload: Uint8Array, version: 1 | 2): Uint8Array<ArrayBuffer> {
	const header = new Uint8Array(20);
	header.set(encoder.encode('#RZIPv\x00#'));
	header[6] = version;
	const view = new DataView(header.buffer);
	view.setUint32(8, CHUNK_BYTES, true);
	view.setBigUint64(12, BigInt(payload.length), true);
	const parts: Uint8Array[] = [header];
	for (let offset = 0; offset < payload.length; offset += CHUNK_BYTES) {
		const chunk = payload.subarray(offset, offset + CHUNK_BYTES);
		const compressed = version === 1 ? deflateSync(chunk) : zstdCompressSync(chunk);
		const length = new Uint8Array(4);
		new DataView(length.buffer).setUint32(0, compressed.length, true);
		parts.push(length, compressed);
	}
	const file = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		file.set(part, offset);
		offset += part.length;
	}
	return file;
}

describe('RetroArch compressed saves', () => {
	it.each([1, 2] as const)('decodes v%i SRAM across a full chunk and a short final chunk', async (version) => {
		const bytes = new Uint8Array(CHUNK_BYTES + 17);
		bytes[0] = 42;
		bytes[CHUNK_BYTES] = 10;
		expect(await decodeBatterySave(pack(bytes, version), 'gba')).toEqual(bytes);
	});

	it('extracts Zstandard-compressed RASTATE core data and keeps it out of the battery slot', async () => {
		const bytes = new Uint8Array(48);
		const view = new DataView(bytes.buffer);
		bytes.set(encoder.encode('RASTATE\x01RPLY'));
		view.setUint32(12, 3, true);
		bytes.set(encoder.encode('MEM '), 24);
		view.setUint32(28, 4, true);
		const payload = new Uint8Array([1, 2, 3, 4]);
		bytes.set(payload, 32);
		bytes.set(encoder.encode('END '), 40);
		const file = pack(bytes, 2);

		await expect(unwrapSaveState(file)).resolves.toEqual({ format: 'retroarch-rzip', payload });
		await expect(decodeBatterySave(file, 'gb')).rejects.toThrow(/import save states into a slot/i);
	});

	it('applies the target system limit to decoded SRAM', async () => {
		const bytes = new Uint8Array(MAX_BATTERY_SAVE_BYTES + 1);
		const file = pack(bytes, 2);
		await expect(decodeBatterySave(file, 'gba')).rejects.toThrow(/too large/);
		await expect(decodeBatterySave(file, 'nds')).resolves.toHaveLength(bytes.length);
	});

	it.each([1, 2] as const)('rejects truncated or mis-sized v%i chunks', async (version) => {
		const file = pack(new Uint8Array(CHUNK_BYTES + 17), version);
		await expect(decodeRzip(file.subarray(0, -1), 2 * CHUNK_BYTES)).rejects.toThrow(/corrupt/);
		await expect(decodeRzip(new Uint8Array([...file, 0]), 2 * CHUNK_BYTES)).rejects.toThrow(/corrupt/);
		new DataView(file.buffer).setBigUint64(12, BigInt(CHUNK_BYTES + 16), true);
		await expect(decodeRzip(file, 2 * CHUNK_BYTES)).rejects.toThrow(/corrupt/);
	});

	it('validates Zstandard frame content sizes and output bounds', async () => {
		const compressed = new Uint8Array(zstdCompressSync(encoder.encode('hello')));
		compressed[5] = 10;
		await expect(decodeZstdChunk(compressed, new Uint8Array(10))).rejects.toThrow(/corrupt/);
		const unknownSize = new Uint8Array(
			zstdCompressSync(new Uint8Array(1000), {
				params: { [constants.ZSTD_c_contentSizeFlag]: 0 },
			})
		);
		await expect(decodeZstdChunk(unknownSize, new Uint8Array(5))).rejects.toThrow(/corrupt/);
	});

	it.each([5, 40, 1000])('validates Zstandard checksums for %i bytes', async (size) => {
		const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
		const compressed = new Uint8Array(
			zstdCompressSync(bytes, {
				params: { [constants.ZSTD_c_checksumFlag]: 1 },
			})
		);
		const output = new Uint8Array(size);
		await decodeZstdChunk(compressed, output);
		expect(output).toEqual(bytes);
		await expect(decodeZstdChunk(compressed.subarray(0, -1), output)).rejects.toThrow(/corrupt/);
		compressed[compressed.length - 1] ^= 1;
		await expect(decodeZstdChunk(compressed, output)).rejects.toThrow(/corrupt/);
	});

	it('rejects oversized headers and invalid Zstandard data', async () => {
		const file = pack(new Uint8Array(16), 2);
		const view = new DataView(file.buffer);
		view.setBigUint64(12, 1n << 63n, true);
		await expect(decodeRzip(file, 1024)).rejects.toThrow(/too large/);
		view.setBigUint64(12, 16n, true);
		view.setUint32(8, 0xffffffff, true);
		await expect(decodeRzip(file, 1024)).rejects.toThrow(/corrupt/);
		view.setUint32(8, CHUNK_BYTES, true);
		file[24] = 0;
		await expect(decodeRzip(file, 1024)).rejects.toThrow(/corrupt/);
	});
});
