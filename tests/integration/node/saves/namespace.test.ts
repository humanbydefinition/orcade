import { describe, expect, it } from 'vitest';
import { saveNamespace } from '../../../../src/saves/namespace';

describe('save namespaces', () => {
	it('namespaces saves by system and full SHA-1', () => {
		const sha1 = 'A'.repeat(40);
		expect(saveNamespace('gba', sha1)).toBe(`gba.${'a'.repeat(40)}`);
		expect(saveNamespace('snes', 'b'.repeat(40))).toBe(`snes.${'b'.repeat(40)}`);
		expect(() => saveNamespace('gba', 'abc')).toThrow();
	});
});
