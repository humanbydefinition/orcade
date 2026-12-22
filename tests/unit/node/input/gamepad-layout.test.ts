import { describe, expect, it } from 'vitest';
import {
	buttonsForConnectedPads,
	clearPadProfile,
	deviceKey,
	emptyPadStore,
	normalizePadStore,
	selectPadProfile,
	withPadBinding,
	withPadUnbound,
} from '../../../../src/input/gamepad-layout';

const DUALSENSE = 'Sony Interactive Entertainment Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';

describe('gamepad layout store', () => {
	it('device keys prefer vendor and product, then fall back to the cleaned id', () => {
		expect(deviceKey(DUALSENSE)).toBe('054c:0ce6');
		expect(deviceKey('  Weird   Pad  ')).toBe('weird pad');
		expect(deviceKey('')).toBe('unknown');
	});

	it('normalize drops invalid entries and caps button indices', () => {
		const store = normalizePadStore({
			global: { a: 0, b: 99, x: -1, y: 1.5, bogus: 2 },
			devices: { '054c:0ce6': { a: 3 }, bad: 'nope', empty: {} },
		});
		expect(store.global).toEqual({ a: 0 });
		expect(store.devices).toEqual({ '054c:0ce6': { a: 3 } });
		expect(normalizePadStore(null)).toEqual(emptyPadStore());
	});

	it('selection merges device profile over the global profile', () => {
		let store = emptyPadStore();
		store = withPadBinding(store, null, 'a', 1);
		store = withPadBinding(store, '054c:0ce6', 'b', 2);
		const selected = selectPadProfile(store, [DUALSENSE]);
		expect(selected.key).toBe('054c:0ce6');
		expect(selected.profile).toEqual({ a: 1, b: 2 });
		const fallback = selectPadProfile(store, ['Other Pad']);
		expect(fallback.key).toBeNull();
		expect(fallback.profile).toEqual({ a: 1 });
		expect(selectPadProfile(emptyPadStore(), [DUALSENSE]).profile).toBeNull();
	});

	it('binding a button clears it from other actions in the same scope', () => {
		let store = withPadBinding(emptyPadStore(), null, 'a', 2);
		store = withPadBinding(store, null, 'b', 2);
		expect(store.global).toEqual({ b: 2 });
	});

	it('buttonsForConnectedPads skips disconnected pads and copies the profile', () => {
		let store = emptyPadStore();
		store = withPadBinding(store, null, 'a', 1);
		store = withPadBinding(store, '054c:0ce6', 'b', 2);
		const buttons = buttonsForConnectedPads(store, [
			{ id: DUALSENSE, connected: false },
			{ id: 'Other Pad', connected: true },
		]);
		expect(buttons).toEqual({ a: 1 });
		const deviceButtons = buttonsForConnectedPads(store, [{ id: DUALSENSE, connected: true }]);
		expect(deviceButtons).toEqual({ a: 1, b: 2 });
		expect(buttonsForConnectedPads(emptyPadStore(), [{ id: DUALSENSE, connected: true }])).toBeUndefined();
	});

	it('unbinding falls back to the wider scope and clearing resets to defaults', () => {
		let store = withPadBinding(emptyPadStore(), null, 'a', 1);
		store = withPadBinding(store, '054c:0ce6', 'a', 0);
		expect(selectPadProfile(store, [DUALSENSE]).profile?.a).toBe(0);
		store = withPadUnbound(store, '054c:0ce6', 'a');
		expect(selectPadProfile(store, [DUALSENSE]).profile?.a).toBe(1);
		store = clearPadProfile(store, '054c:0ce6');
		expect(store.devices).toEqual({});
		store = clearPadProfile(store, null);
		expect(store.global).toBeNull();
	});
});
