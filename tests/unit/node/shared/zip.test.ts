import { describe, expect, it } from 'vitest';
import { unzipEntries } from '../../../../src/shared/zip';

type ZipEntrySpec = {
	name: string;
	data: Uint8Array;
	method?: number;
	flags?: number;
};

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new CompressionStream('deflate-raw');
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

const u16 = (value: number): Uint8Array => {
	const out = new Uint8Array(2);
	new DataView(out.buffer).setUint16(0, value, true);
	return out;
};

const u32 = (value: number): Uint8Array => {
	const out = new Uint8Array(4);
	new DataView(out.buffer).setUint32(0, value, true);
	return out;
};

async function buildZip(specs: ZipEntrySpec[]): Promise<Uint8Array> {
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const spec of specs) {
		const method = spec.method ?? 0;
		const data = method === 8 ? await deflateRaw(spec.data) : spec.data;
		const name = new TextEncoder().encode(spec.name);
		const local = concat([
			u32(0x04034b50),
			u16(20),
			u16(spec.flags ?? 0),
			u16(method),
			u16(0),
			u16(0),
			u32(0),
			u32(data.length),
			u32(spec.data.length),
			u16(name.length),
			u16(0),
			name,
			data,
		]);
		centrals.push(
			concat([
				u32(0x02014b50),
				u16(20),
				u16(20),
				u16(spec.flags ?? 0),
				u16(method),
				u16(0),
				u16(0),
				u32(0),
				u32(data.length),
				u32(spec.data.length),
				u16(name.length),
				u16(0),
				u16(0),
				u16(0),
				u16(0),
				u32(0),
				u32(offset),
				name,
			])
		);
		locals.push(local);
		offset += local.length;
	}
	const central = concat(centrals);
	return concat([
		...locals,
		central,
		u32(0x06054b50),
		u16(0),
		u16(0),
		u16(specs.length),
		u16(specs.length),
		u32(central.length),
		u32(offset),
		u16(0),
	]);
}

describe('unzipEntries', () => {
	it('extracts stored and deflated entries', async () => {
		const zip = await buildZip([
			{ name: 'plain.gb', data: new Uint8Array([1, 2, 3]) },
			{ name: 'folder/packed.gba', data: new Uint8Array(500).map((_, i) => i % 7), method: 8 },
		]);
		const out = await unzipEntries(zip, 1024 * 1024);
		expect(out.map((entry) => entry.name)).toEqual(['plain.gb', 'folder/packed.gba']);
		expect(out[0].bytes).toEqual(new Uint8Array([1, 2, 3]));
		expect(out[1].bytes).toHaveLength(500);
	});

	it('skips directory entries', async () => {
		const zip = await buildZip([
			{ name: 'folder/', data: new Uint8Array(0) },
			{ name: 'folder/game.gb', data: new Uint8Array([9]) },
		]);
		const out = await unzipEntries(zip, 1024);
		expect(out.map((entry) => entry.name)).toEqual(['folder/game.gb']);
	});

	it('refuses encrypted and unsupported entries', async () => {
		const encrypted = await buildZip([{ name: 'game.gb', data: new Uint8Array([1]), flags: 1 }]);
		await expect(unzipEntries(encrypted, 1024)).rejects.toThrow(/encrypted/);
		const bzip2 = await buildZip([{ name: 'game.gb', data: new Uint8Array([1]), method: 12 }]);
		await expect(unzipEntries(bzip2, 1024)).rejects.toThrow(/compression Orcade cannot read/);
	});

	it('refuses entries over the size limit before inflation', async () => {
		const zip = await buildZip([{ name: 'big.gba', data: new Uint8Array(2048), method: 8 }]);
		await expect(unzipEntries(zip, 1024)).rejects.toThrow(/exceeds/);
	});

	it('refuses truncated archives', async () => {
		const zip = await buildZip([{ name: 'game.gb', data: new Uint8Array([1, 2, 3]) }]);
		await expect(unzipEntries(zip.subarray(0, zip.length - 5), 1024)).rejects.toThrow(/damaged|truncated/);
	});

	it('stops inflation when output exceeds the entry size declared by the ZIP', async () => {
		const zip = await buildZip([{ name: 'game.nds', data: new Uint8Array(2048), method: 8 }]);
		const view = new DataView(zip.buffer);
		const central = view.getUint32(zip.length - 22 + 16, true);
		view.setUint32(central + 24, 4, true);
		await expect(unzipEntries(zip, 1024)).rejects.toThrow(/larger than its declared size/);
	});
});
