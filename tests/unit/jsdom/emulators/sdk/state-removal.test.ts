// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The vendored helper has no TypeScript declarations.
import { removeStoredState } from '../../../../../vendor/sdk/orcade-state-removal.js';
import { createFakeOpfs } from '../../../../harness/fake-opfs';
import '../../../../setup/jsdom';

afterEach(() => vi.unstubAllGlobals());

describe('SDK save-state removal', () => {
	it.each(['mgba', 'snes9x'])('preserves the state when %s storage refuses deletion', async (engine) => {
		const opfs = createFakeOpfs();
		const dir = opfs.seedDir(`${engine}/game`, {
			'slot_0.state': new Uint8Array([1]),
			'slot_0.png': new Uint8Array([2]),
		});
		vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs.root.handle } });
		const original = dir.handle.removeEntry.bind(dir.handle);
		vi.spyOn(dir.handle, 'removeEntry').mockImplementation(async (name) => {
			if (name.endsWith('.state')) throw new Error('Storage denied');
			return original(name);
		});
		const files = new Map([
			['slot_0.state', {}],
			['slot_0.png', {}],
		]);
		await expect(removeStoredState(files, `${engine}/game`, true, 'slot_0.state', 'slot_0.png')).rejects.toThrow(
			'Storage denied'
		);
		expect(files.has('slot_0.state')).toBe(true);
		expect(dir.files.has('slot_0.state')).toBe(true);
		expect(files.has('slot_0.png')).toBe(false);
		await removeStoredState(files, `${engine}/game`, false, 'slot_0.state', 'slot_0.png');
		expect(files.size).toBe(0);
	});
});
