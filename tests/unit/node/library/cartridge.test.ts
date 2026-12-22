import { describe, expect, it } from 'vitest';
import { cartridgeChecksums, sha1Hex } from '../../../../src/shared/hash';
import { inspectCartridge, verifyCartridge } from '../../../../src/library/catalog/cartridge';

describe('cartridge', () => {
	it('keeps raw identity consistent during inspection', async () => {
		const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
		const result = await inspectCartridge(bytes, 'homebrew.gba');
		expect(result?.sha1).toBe(await sha1Hex(bytes));
		expect(result?.crc32).toBe((await cartridgeChecksums(bytes)).crc32);
		expect(result?.header.system).toBe('gba');
	});

	it('returns null for unknown headers', async () => {
		const bytes = new Uint8Array([1, 2, 3]).buffer;
		expect(await inspectCartridge(bytes, 'unknown.bin')).toBeNull();
	});

	it('keeps raw identity and canonical DAT hashes for headered SNES images', async () => {
		const raw = new Uint8Array(0x10000);
		const base = 0xffc0;
		raw.set(new TextEncoder().encode('EARTH BOUND'), base);
		raw[base + 0x1c] = 0xcb;
		raw[base + 0x1d] = 0xed;
		raw[base + 0x1e] = 0x34;
		raw[base + 0x1f] = 0x12;
		const headered = new Uint8Array(raw.length + 512);
		headered.set(raw, 512);
		const result = await inspectCartridge(headered.buffer, 'game.smc');
		expect(result?.headerBytes).toBe(512);
		expect(result?.canonicalSha1).toBe(await sha1Hex(raw));
		expect(result?.canonicalCrc32).toBe((await cartridgeChecksums(raw)).crc32);
		expect(result?.sha1).not.toBe(result?.canonicalSha1);
	});

	it('accepts matching bytes and rejects mismatches or empty hashes in verifyCartridge', async () => {
		const wanted = new Uint8Array([1, 2, 3]).buffer;
		const wrong = new Uint8Array([3, 2, 1]).buffer;
		const sha1 = await sha1Hex(wanted);
		expect(await verifyCartridge(wanted, sha1)).toBe(sha1);
		expect(await verifyCartridge(wrong, sha1)).toBeNull();
		expect(await verifyCartridge(wanted, '')).toBeNull();
	});
});
