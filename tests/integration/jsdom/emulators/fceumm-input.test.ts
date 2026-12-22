// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FceummInput } from '../../../../src/emulators/fceumm/input';
import '../../../setup/jsdom';

function makeInput(options: { gamepads?: boolean; isPaused?: () => boolean } = {}) {
	const canvas = document.createElement('canvas');
	canvas.tabIndex = 0;
	document.body.appendChild(canvas);
	const onActivity = vi.fn();
	const input = new FceummInput({
		canvas,
		gamepads: options.gamepads ?? false,
		isPaused: options.isPaused ?? (() => false),
		onActivity,
	});
	input.install();
	return { canvas, input, onActivity };
}

afterEach(() => {
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

describe('FCEUmm input', () => {
	it('maps keyboard codes to the bridge button mask and dedupes unchanged payloads', () => {
		const { canvas, input } = makeInput();
		input.setControls({ keys: { a: ['KeyX'], b: ['KeyZ'], up: ['ArrowUp'] } });
		canvas.focus();

		window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
		expect(input.syncPayload()).toEqual({ buttons: 0b0000_0001 });
		expect(input.syncPayload()).toBeNull();

		window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
		expect(input.syncPayload()).toEqual({ buttons: 0b0001_0001 });

		window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyX', bubbles: true }));
		expect(input.syncPayload()).toEqual({ buttons: 0b0001_0000 });
		input.dispose();
	});

	it('uses standard gamepad defaults and profile overrides', () => {
		const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
		buttons[1] = { pressed: true }; // standard-mapping B by default
		vi.stubGlobal('navigator', {
			...navigator,
			getGamepads: () => [{ connected: true, id: 'pad', buttons }],
		});
		const { input } = makeInput({ gamepads: true });
		input.setControls({ keys: {} });
		expect(input.syncPayload()).toEqual({ buttons: 0b0000_0010 });

		buttons[1] = { pressed: false };
		buttons[5] = { pressed: true };
		input.setControls({ keys: {}, buttons: { b: 5 } });
		// Mask unchanged (still B) because the override now reads button 5.
		expect(input.syncPayload()).toBeNull();
		buttons[5] = { pressed: false };
		expect(input.syncPayload()).toEqual({ buttons: 0 });
		input.dispose();
	});

	it('releases held keys on canvas blur and ignores input while paused', () => {
		const { canvas, input } = makeInput();
		input.setControls({ keys: { a: ['KeyX'] } });
		canvas.focus();
		window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
		expect(input.syncPayload()).toEqual({ buttons: 1 });
		canvas.dispatchEvent(new Event('blur'));
		expect(input.syncPayload()).toEqual({ buttons: 0 });
		input.dispose();

		const paused = makeInput({ isPaused: () => true });
		paused.input.setControls({ keys: { a: ['KeyX'] } });
		expect(paused.input.syncPayload()).toEqual({ buttons: 0 });
		paused.canvas.focus();
		window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', bubbles: true }));
		expect(paused.input.syncPayload()).toBeNull();
		expect(paused.onActivity).not.toHaveBeenCalled();
		paused.input.dispose();
	});
});
