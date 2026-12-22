import { describe, expect, it } from 'vitest';
import {
	decodeBatterySave,
	validateBatterySaveBytes,
	type StoredBatterySave,
} from '../../../../src/saves/battery-codec';

describe('battery-save codec', () => {
	it('validates sizes and rejects save-state and compressed containers', () => {
		expect(validateBatterySaveBytes(new Uint8Array([1, 2]), 'gba')).toEqual(new Uint8Array([1, 2]));
		expect(() => validateBatterySaveBytes(new Uint8Array(0))).toThrow(/empty/);
		expect(() => validateBatterySaveBytes(new Uint8Array(1024 * 1024 + 1), 'gba')).toThrow(/too large/);
		expect(validateBatterySaveBytes(new Uint8Array(1024 * 1024 + 1), 'nds').length).toBe(1024 * 1024 + 1);
		expect(() => validateBatterySaveBytes(new TextEncoder().encode('RASTATE1'))).toThrow(/save state/);
		expect(() => validateBatterySaveBytes(new Uint8Array([0x1f, 0x8b, 0x08]))).toThrow(/save state/);
		expect(() => validateBatterySaveBytes(new TextEncoder().encode('#RZIPv#'))).toThrow(/decompressed/);
	});

	it('decodes an uncompressed payload through the same validation path', async () => {
		const input = new Uint8Array([9, 8, 7]);
		expect(await decodeBatterySave(input, 'snes')).toEqual(input);
		expect(await decodeBatterySave(input.buffer, 'snes')).toEqual(input);
	});

	it('keeps the stored battery save shape', () => {
		const sample: StoredBatterySave = { bytes: new Uint8Array([1]), savedAt: 10 };
		expect(sample).toMatchObject({ savedAt: 10 });
	});
});
