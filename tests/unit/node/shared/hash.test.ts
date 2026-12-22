import { describe, expect, it } from 'vitest';
import { cartridgeChecksums, sha1Hex } from '../../../../src/shared/hash';

describe('hash helpers', () => {
	it('SHA-1 matches the known vector', async () => {
		const digest = await sha1Hex(new TextEncoder().encode('abc'));
		expect(digest).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
	});

	it('CRC32 matches the known vector', async () => {
		const result = await cartridgeChecksums(new TextEncoder().encode('123456789'));
		expect(result.crc32).toBe('cbf43926');
		expect(result.canonicalCrc32).toBeNull();
	});

	it('chunked checksums compute full and canonical CRCs and yield between chunks', async () => {
		const bytes = new Uint8Array(2 * 1024 * 1024 + 17);
		for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
		let yielded = false;
		setTimeout(() => {
			yielded = true;
		}, 0);
		const result = await cartridgeChecksums(bytes, 512);
		expect(yielded).toBe(true);
		const bodyOnly = await cartridgeChecksums(bytes.subarray(512));
		expect(result.canonicalCrc32).toBe(bodyOnly.crc32);
		expect((await cartridgeChecksums(new Uint8Array())).crc32).toBe('00000000');
	});
});
