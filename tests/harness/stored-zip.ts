/** Build an uncompressed ZIP fixture from named byte arrays. */
export function storedZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array<ArrayBuffer> {
	const enc = new TextEncoder();
	const parts: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const entry of entries) {
		const name = enc.encode(entry.name);
		const local = new Uint8Array(30 + name.length + entry.data.length);
		const view = new DataView(local.buffer);
		view.setUint32(0, 0x04034b50, true);
		view.setUint16(4, 20, true);
		view.setUint32(18, entry.data.length, true);
		view.setUint32(22, entry.data.length, true);
		view.setUint16(26, name.length, true);
		local.set(name, 30);
		local.set(entry.data, 30 + name.length);
		parts.push(local);
		const central = new Uint8Array(46 + name.length);
		const cview = new DataView(central.buffer);
		cview.setUint32(0, 0x02014b50, true);
		cview.setUint16(4, 20, true);
		cview.setUint16(6, 20, true);
		cview.setUint32(20, entry.data.length, true);
		cview.setUint32(24, entry.data.length, true);
		cview.setUint16(28, name.length, true);
		cview.setUint32(42, offset, true);
		central.set(name, 46);
		centrals.push(central);
		offset += local.length;
	}
	const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
	const eocd = new Uint8Array(22);
	const eview = new DataView(eocd.buffer);
	eview.setUint32(0, 0x06054b50, true);
	eview.setUint16(8, entries.length, true);
	eview.setUint16(10, entries.length, true);
	eview.setUint32(12, centralSize, true);
	eview.setUint32(16, offset, true);
	const bytes = new Uint8Array(offset + centralSize + eocd.length);
	let at = 0;
	for (const part of [...parts, ...centrals, eocd]) {
		bytes.set(part, at);
		at += part.length;
	}
	return bytes;
}
