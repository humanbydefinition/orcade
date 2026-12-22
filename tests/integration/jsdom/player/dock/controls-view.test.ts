// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { mountControlsView } from '../../../../../src/player/ui/dock/controls-view';
import {
	cloneLayout,
	DEFAULT_LAYOUT,
	type ControlAction,
	type KeyboardLayout,
	type KeySlot,
} from '../../../../../src/input/keyboard-layout';
import '../../../../setup/jsdom';

afterEach(() => {
	Reflect.deleteProperty(navigator, 'getGamepads');
});

function keydown(code: string, key: string): void {
	const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key });
	window.dispatchEvent(event);
}

function keyButtons(): HTMLButtonElement[] {
	return Array.from(document.querySelectorAll<HTMLButtonElement>('.controls-key'));
}

function slotButton(action: ControlAction, slot: KeySlot): HTMLButtonElement {
	const node = document.querySelector<HTMLButtonElement>(
		`.controls-key[data-action="${action}"][data-slot="${slot}"]`
	);
	if (!node) throw new Error(`Missing button for ${action}.${slot}`);
	return node;
}

describe('controls view', () => {
	it('binding primary and secondary keys clears conflicts across both slots', () => {
		document.body.innerHTML = '<div id="controls"></div>';
		const changes: KeyboardLayout[] = [];
		const view = mountControlsView(document.getElementById('controls')!, cloneLayout(DEFAULT_LAYOUT), (layout) =>
			changes.push(layout)
		);
		expect(keyButtons()).toHaveLength(24);

		// Bind b.primary to M.
		slotButton('b', 'primary').click();
		keydown('KeyM', 'm');
		expect(changes.at(-1)?.b.primary).toBe('KeyM');

		// Bind b.secondary to Backspace (must be bindable, not swallowed as clear).
		slotButton('b', 'secondary').click();
		keydown('Backspace', 'Backspace');
		expect(changes.at(-1)?.b.secondary).toBe('Backspace');

		// Steal X (a.primary) onto b.primary: a.primary unbinds, b.primary takes X.
		slotButton('b', 'primary').click();
		keydown('KeyX', 'x');
		expect(changes.at(-1)?.b.primary).toBe('KeyX');
		expect(changes.at(-1)?.a.primary).toBeNull();

		// Steal W (up.secondary) onto a.secondary: up.secondary unbinds.
		slotButton('a', 'secondary').click();
		keydown('KeyW', 'w');
		expect(changes.at(-1)?.a.secondary).toBe('KeyW');
		expect(changes.at(-1)?.up.secondary).toBeNull();

		// Clicking the active slot again cancels capture without emitting.
		const beforeToggle = changes.length;
		slotButton('a', 'primary').click();
		slotButton('a', 'primary').click();
		keydown('KeyP', 'p');
		expect(changes).toHaveLength(beforeToggle);

		// Esc cancels a capture without changing anything.
		const before = changes.length;
		slotButton('a', 'primary').click();
		keydown('Escape', 'Escape');
		expect(changes).toHaveLength(before);

		// Space and Tab are rejected and capture continues.
		slotButton('a', 'primary').click();
		keydown('Space', ' ');
		keydown('Tab', 'Tab');
		expect(changes).toHaveLength(before);
		keydown('KeyP', 'p');
		expect(changes.at(-1)?.a.primary).toBe('KeyP');

		// Hiding the tab cancels a pending capture; disposing removes the listener.
		const settled = changes.length;
		slotButton('a', 'primary').click();
		view.setActive(false);
		keydown('KeyQ', 'q');
		expect(changes).toHaveLength(settled);
		view.setActive(true);
		slotButton('a', 'primary').click();
		keydown('KeyQ', 'q');
		expect(changes.at(-1)?.a.primary).toBe('KeyQ');
		expect(changes.at(-1)?.l.primary).toBeNull();
		view.dispose();
		slotButton('a', 'primary').click();
		keydown('KeyW', 'w');
		expect(changes.at(-1)?.a.primary).toBe('KeyQ');
	});

	it('unbind per slot and reset emit the updated layout', () => {
		document.body.innerHTML = '<div id="controls"></div>';
		const changes: KeyboardLayout[] = [];
		const padStores: unknown[] = [];
		const view = mountControlsView(
			document.getElementById('controls')!,
			cloneLayout(DEFAULT_LAYOUT),
			(layout) => changes.push(layout),
			{
				padLayout: { version: 1, global: { a: 3 }, devices: {} },
				onPadLayoutChange: (store) => padStores.push(store),
			}
		);
		const rows = document.querySelectorAll('.controls-row');
		expect(rows).toHaveLength(24);
		expect(document.querySelectorAll('.controls-key')).toHaveLength(24);
		expect(document.querySelectorAll('.controls-pad-key')).toHaveLength(12);
		expect(document.querySelector('.controls-reset')).toBeNull();
		expect(document.querySelector('.controls-subhead button')).toBeNull();
		const rootText = document.getElementById('controls')!.textContent ?? '';
		expect(rootText.indexOf('Click a primary or secondary key')).toBeGreaterThanOrEqual(0);
		expect(rootText.indexOf('Click a primary or secondary key')).toBeLessThan(rootText.indexOf('D-pad up'));

		// Clear up.primary while leaving up.secondary (KeyW) bound.
		const clearPrimary = document.querySelector<HTMLButtonElement>('[aria-label="Unbind D-pad up primary key"]')!;
		clearPrimary.click();
		expect(changes.at(-1)?.up.primary).toBeNull();
		expect(changes.at(-1)?.up.secondary).toBe('KeyW');

		// Clear up.secondary as well.
		const clearSecondary = document.querySelector<HTMLButtonElement>(
			'[aria-label="Unbind D-pad up secondary key"]'
		)!;
		clearSecondary.click();
		expect(changes.at(-1)?.up.secondary).toBeNull();

		view.reset();
		expect(changes.at(-1)).toEqual(DEFAULT_LAYOUT);
		expect((padStores.at(-1) as { global: unknown }).global).toBeNull();
		view.dispose();
	});

	it('gamepad status reflects polling state and connected pads', () => {
		document.body.innerHTML = '<div id="controls"></div>';
		let enabled = false;
		const view = mountControlsView(document.getElementById('controls')!, cloneLayout(DEFAULT_LAYOUT), () => {}, {
			gamepadsEnabled: () => enabled,
		});
		const status = document.querySelector<HTMLElement>('.controls-status')!;
		const text = document.querySelector('.controls-status-text')!;
		expect(status.textContent).toContain('Gamepad input is off.');
		expect(status.dataset.connected).toBe('false');
		enabled = true;
		const pad = { connected: true, id: 'Test Pad (STANDARD GAMEPAD Vendor: 1234)', index: 0 } as Gamepad;
		Object.defineProperty(navigator, 'getGamepads', {
			value: () => [pad],
			configurable: true,
		});
		view.setActive(true);
		expect(text.textContent).toContain('Test Pad connected');
		expect(status.dataset.connected).toBe('true');
		view.dispose();
	});

	it('capturing a controller button stores it in the connected device profile', async () => {
		document.body.innerHTML = '<div id="controls"></div>';
		const buttons = [{ pressed: true }, { pressed: false }, { pressed: false }];
		const pad = {
			connected: true,
			id: 'Test Pad (Vendor: 1111 Product: 2222)',
			index: 0,
			buttons,
		} as unknown as Gamepad;
		Object.defineProperty(navigator, 'getGamepads', {
			value: () => [pad],
			configurable: true,
		});
		const stores: unknown[] = [];
		const view = mountControlsView(document.getElementById('controls')!, cloneLayout(DEFAULT_LAYOUT), () => {}, {
			onPadLayoutChange: (store) => stores.push(store),
		});
		try {
			// Button 0 is already held when capture starts, so it must be released first.
			document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4].click();
			await new Promise((resolve) => setTimeout(resolve, 130));
			expect(stores).toHaveLength(0);
			buttons[0].pressed = false;
			await new Promise((resolve) => setTimeout(resolve, 130));
			buttons[2].pressed = true;
			await new Promise((resolve) => setTimeout(resolve, 160));
			const store = stores.at(-1) as { devices: Record<string, { a?: number }> };
			expect(store.devices['1111:2222']?.a).toBe(2);
		} finally {
			view.dispose();
		}
	});

	it('dispose removes the visibilitychange listener', () => {
		document.body.innerHTML = '<div id="controls"></div>';
		let polls = 0;
		Object.defineProperty(navigator, 'getGamepads', {
			value: () => {
				polls += 1;
				return [];
			},
			configurable: true,
		});
		const view = mountControlsView(document.getElementById('controls')!, cloneLayout(DEFAULT_LAYOUT), () => {});
		const afterMount = polls;
		view.dispose();
		document.dispatchEvent(new Event('visibilitychange'));
		expect(polls).toBe(afterMount);
	});

	it('updates keyboard and controller rows in place while preserving DOM identity and focus', () => {
		document.body.innerHTML = '<div id="controls"></div>';
		const view = mountControlsView(document.getElementById('controls')!, cloneLayout(DEFAULT_LAYOUT), () => {}, {
			padLayout: { version: 1, global: { a: 3 }, devices: {} },
		});
		try {
			const bPrimary = slotButton('b', 'primary');
			const upPrimary = slotButton('up', 'primary');
			const clearUpPrimary = document.querySelector<HTMLButtonElement>(
				'[aria-label="Unbind D-pad up primary key"]'
			)!;
			const padA = document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4];
			const clearPadA = document.querySelector<HTMLButtonElement>(
				'[aria-label="Clear A — confirm controller binding"]'
			)!;

			// Click to enter capture and rebind: node identity and focus stay on b.primary.
			bPrimary.focus();
			bPrimary.click();
			expect(slotButton('b', 'primary')).toBe(bPrimary);
			expect(bPrimary.classList.contains('btn-primary')).toBe(true);
			expect(document.activeElement).toBe(bPrimary);
			keydown('KeyM', 'm');
			expect(slotButton('b', 'primary')).toBe(bPrimary);
			expect(bPrimary.classList.contains('btn-default')).toBe(true);
			expect(bPrimary.textContent).toBe('M');
			expect(document.activeElement).toBe(bPrimary);

			// Unbinding via the focused clear button keeps the slot button intact and moves focus to it.
			clearUpPrimary.focus();
			clearUpPrimary.click();
			expect(slotButton('up', 'primary')).toBe(upPrimary);
			expect(clearUpPrimary.hidden).toBe(true);
			expect(document.activeElement).toBe(upPrimary);

			// Controller capture + cancel and clear preserve the pad button node and focus.
			padA.focus();
			padA.click();
			expect(document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4]).toBe(padA);
			expect(padA.classList.contains('btn-primary')).toBe(true);
			expect(document.activeElement).toBe(padA);
			keydown('Escape', 'Escape');
			expect(document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4]).toBe(padA);
			expect(padA.classList.contains('btn-default')).toBe(true);
			expect(document.activeElement).toBe(padA);

			clearPadA.focus();
			clearPadA.click();
			expect(document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4]).toBe(padA);
			expect(clearPadA.hidden).toBe(true);
			expect(document.activeElement).toBe(padA);

			// Reset updates bindings in place without replacing buttons.
			view.reset();
			expect(slotButton('b', 'primary')).toBe(bPrimary);
			expect(slotButton('up', 'primary')).toBe(upPrimary);
			expect(document.querySelectorAll<HTMLButtonElement>('.controls-pad-key')[4]).toBe(padA);
			expect(clearUpPrimary.hidden).toBe(false);
		} finally {
			view.dispose();
		}
	});
});
