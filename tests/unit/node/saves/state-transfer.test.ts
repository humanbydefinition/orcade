import { describe, expect, it } from 'vitest';
import {
	checkSnesSnapshot,
	exportStateFileName,
	isSaveStateBytes,
	snesSnapshotVersion,
	unwrapSaveState,
} from '../../../../src/saves/state-transfer';

const enc = new TextEncoder();

async function compress(bytes: Uint8Array, format: 'deflate' | 'gzip'): Promise<Uint8Array> {
	const stream = new CompressionStream(format);
	const writer = stream.writable.getWriter();
	void writer.write(new Uint8Array(bytes));
	void writer.close();
	return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

function block(name: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(8 + Math.ceil(data.length / 8) * 8);
	out.set(enc.encode(name), 0);
	new DataView(out.buffer).setUint32(4, data.length, true);
	out.set(data, 8);
	return out;
}

function rastate(blocks: Uint8Array[]): Uint8Array {
	const head = new Uint8Array(8);
	head.set(enc.encode('RASTATE'), 0);
	head[7] = 1;
	return concat([head, ...blocks, block('END ', new Uint8Array(0))]);
}

async function rzip(payload: Uint8Array, chunkSize: number, version = 1): Promise<Uint8Array> {
	const head = new Uint8Array(20);
	head.set(enc.encode('#RZIPv\x00#'), 0);
	head[6] = version;
	new DataView(head.buffer).setUint32(8, chunkSize, true);
	new DataView(head.buffer).setBigUint64(12, BigInt(payload.length), true);
	const parts: Uint8Array[] = [head];
	for (let at = 0; at < payload.length; at += chunkSize) {
		const compressed = await compress(payload.slice(at, at + chunkSize), 'deflate');
		const size = new Uint8Array(4);
		new DataView(size.buffer).setUint32(0, compressed.length, true);
		parts.push(size, compressed);
	}
	return concat(parts);
}

function pngWithChunks(chunks: Array<{ type: string; data: Uint8Array }>): Uint8Array {
	const parts: Uint8Array[] = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
	for (const chunk of chunks) {
		const head = new Uint8Array(8);
		new DataView(head.buffer).setUint32(0, chunk.data.length, false);
		head.set(enc.encode(chunk.type), 4);
		parts.push(head, chunk.data, new Uint8Array(4));
	}
	return concat(parts);
}

describe('save state transfer', () => {
	it('passes a bare payload through unchanged', async () => {
		const payload = new Uint8Array([1, 2, 3, 4, 5]);
		const out = await unwrapSaveState(payload);
		expect(out.format).toBe('raw');
		expect(out.payload).toEqual(payload);
	});

	it('slices the MEM block out of a RASTATE container', async () => {
		const payload = new Uint8Array([9, 9, 9]);
		const file = rastate([block('RPLY', new Uint8Array([1, 2])), block('MEM ', payload)]);
		const out = await unwrapSaveState(file);
		expect(out.format).toBe('retroarch-rastate');
		expect(out.payload).toEqual(payload);
	});

	it('rejects truncated and MEM-less RASTATE files', async () => {
		const payload = new Uint8Array([1, 2, 3]);
		const good = rastate([block('MEM ', payload)]);
		await expect(unwrapSaveState(good.subarray(0, 18))).rejects.toThrow(/truncated/);
		await expect(unwrapSaveState(rastate([block('CHEV', new Uint8Array([1]))]))).rejects.toThrow(
			/no core data block/
		);
	});

	it('inflates RZIP-deflate chunks and then unwraps RASTATE', async () => {
		const payload = new Uint8Array(1000).map((_, index) => index % 251);
		const inner = rastate([block('MEM ', payload)]);
		const file = await rzip(inner, 100);
		const out = await unwrapSaveState(file);
		expect(out.format).toBe('retroarch-rzip');
		expect(out.payload).toEqual(payload);
	});

	it('rejects unknown RZIP compression versions', async () => {
		const file = await rzip(new Uint8Array([1, 2, 3]), 128, 3);
		await expect(unwrapSaveState(file)).rejects.toThrow(/unsupported RetroArch compression version/i);
	});

	it('extracts the gbAs chunk from a desktop mGBA PNG state', async () => {
		const payload = new Uint8Array([5, 4, 3, 2, 1, 0, 255]);
		const file = pngWithChunks([
			{ type: 'IHDR', data: new Uint8Array(13) },
			{ type: 'gbAs', data: await compress(payload, 'deflate') },
			{ type: 'gbAx', data: new Uint8Array([1, 2, 3]) },
			{ type: 'IEND', data: new Uint8Array(0) },
		]);
		const out = await unwrapSaveState(file);
		expect(out.format).toBe('mgba-png');
		expect(out.payload).toEqual(payload);
	});

	it('rejects a PNG without mGBA state data', async () => {
		const file = pngWithChunks([{ type: 'IHDR', data: new Uint8Array(13) }]);
		await expect(unwrapSaveState(file)).rejects.toThrow(/not an mGBA save state/);
	});

	it('inflates a gzip Snes9x snapshot', async () => {
		const payload = enc.encode('#!s9xsnp:0012\nNAM:000008:Removed');
		const file = await compress(payload, 'gzip');
		const out = await unwrapSaveState(file);
		expect(out.format).toBe('snes9x-gzip');
		expect(out.payload).toEqual(payload);
	});

	it('parses and gates the Snes9x snapshot version', () => {
		expect(snesSnapshotVersion(enc.encode('#!s9xsnp:0012\n'))).toBe(12);
		expect(snesSnapshotVersion(new Uint8Array([0, 1, 2]))).toBeNull();
		expect(() => checkSnesSnapshot(enc.encode('#!s9xsnp:0012\nblocks'))).not.toThrow();
		expect(() => checkSnesSnapshot(enc.encode('#!s9xsnp:0014\nblocks'))).toThrow(/newer Snes9x/);
		expect(() => checkSnesSnapshot(new Uint8Array([1, 2, 3]))).toThrow(/not an Snes9x/);
	});

	it('names exported slots in RetroArch slot naming', () => {
		expect(exportStateFileName('Pokémon Emerald', 0)).toBe('Pokémon Emerald.state');
		expect(exportStateFileName('Pokémon Emerald', 1)).toBe('Pokémon Emerald.state1');
		expect(exportStateFileName('Pokémon Emerald', 7)).toBe('Pokémon Emerald.state7');
		expect(exportStateFileName('Pokémon Emerald', 9)).toBe('Pokémon Emerald.state.auto');
		expect(exportStateFileName('a/b:c', 0)).toBe('abc.state');
		expect(exportStateFileName('', 0)).toBe('game.state');
	});

	it('rejects an empty file', async () => {
		await expect(unwrapSaveState(new Uint8Array(0))).rejects.toThrow(/empty/);
	});

	it('isSaveStateBytes detects known state signatures and ignores raw SRAM', () => {
		expect(isSaveStateBytes(enc.encode('RASTATE\x01'))).toBe(true);
		expect(isSaveStateBytes(enc.encode('#RZIPv\x01#'))).toBe(false);
		expect(isSaveStateBytes(enc.encode('#!s9xsnp:0012'))).toBe(true);
		expect(isSaveStateBytes(enc.encode('MELN'))).toBe(true);
		expect(isSaveStateBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
		expect(isSaveStateBytes(new Uint8Array([0x1f, 0x8b, 0x08]))).toBe(true);
		expect(isSaveStateBytes(new Uint8Array([0x42, 0x00, 0x01, 0x02]))).toBe(false);
		expect(isSaveStateBytes(new Uint8Array(0))).toBe(false);
	});
});
