import { describe, expect, it } from 'vitest';
import { installInputBoundary, type InputBoundaryHost } from '../../../../src/input/input-boundary';
import { actionCodes, boundaryCodes, CONTROL_ACTIONS, DEFAULT_LAYOUT } from '../../../../src/input/keyboard-layout';

const TEST_CODES = new Set(['KeyX', 'ArrowUp', 'KeyW']);

type FakeEvent = {
	type: string;
	code?: string;
	target: unknown;
	stopped: boolean;
	stopPropagation(): void;
};

function fakeHost() {
	const listeners = new Map<string, Array<(event: never) => void>>();
	const host: InputBoundaryHost = {
		addEventListener(type, listener) {
			const list = listeners.get(type) ?? [];
			list.push(listener as (event: never) => void);
			listeners.set(type, list);
		},
		removeEventListener(type, listener) {
			listeners.set(
				type,
				(listeners.get(type) ?? []).filter((entry) => entry !== listener)
			);
		},
	};
	const fire = (event: FakeEvent): void => {
		for (const listener of listeners.get(event.type) ?? []) listener(event as never);
	};
	return { host, fire, listeners };
}

function fakeEvent(type: string, code: string | undefined, target: unknown): FakeEvent {
	return {
		type,
		code,
		target,
		stopped: false,
		stopPropagation() {
			this.stopped = true;
		},
	};
}

describe('input boundary', () => {
	it('boundary codes cover all primary and secondary keys in the layout', () => {
		const codes = boundaryCodes(DEFAULT_LAYOUT);
		for (const action of CONTROL_ACTIONS) {
			for (const code of actionCodes(DEFAULT_LAYOUT[action])) {
				expect(codes.has(code), code).toBe(true);
			}
		}
		expect(codes.has('KeyW')).toBe(true);
		expect(codes.has('KeyA')).toBe(true);
		expect(codes.has('KeyS')).toBe(true);
		expect(codes.has('KeyD')).toBe(true);
	});

	it('mapped keys stop at the boundary only over interactive targets', () => {
		const { host, fire } = fakeHost();
		const released: string[] = [];
		const interactive = { name: 'input' };
		const canvas = { name: 'canvas' };
		const boundary = installInputBoundary(
			host,
			{
				dispatchEvent: (event) => {
					released.push((event as { code: string }).code);
					return true;
				},
			},
			(target) => target === interactive,
			() => TEST_CODES,
			(code) => ({ code })
		);
		try {
			const typed = fakeEvent('keydown', 'KeyX', interactive);
			fire(typed);
			expect(typed.stopped).toBe(true);
			// A guarded key also releases anything the core still holds, so a key
			// pressed on the canvas and released over a control cannot stick.
			expect(released).toHaveLength(TEST_CODES.size);
			released.length = 0;

			const played = fakeEvent('keydown', 'KeyX', canvas);
			fire(played);
			expect(played.stopped).toBe(false);

			const unmapped = fakeEvent('keydown', 'KeyM', interactive);
			fire(unmapped);
			expect(unmapped.stopped).toBe(false);

			const keyUp = fakeEvent('keyup', 'ArrowUp', interactive);
			fire(keyUp);
			expect(keyUp.stopped).toBe(true);

			released.length = 0;
			fire(fakeEvent('focusin', undefined, interactive));
			expect(released).toHaveLength(TEST_CODES.size);
			expect(released).toContain('KeyX');

			released.length = 0;
			fire(fakeEvent('focusin', undefined, canvas));
			expect(released).toHaveLength(0);

			fire(fakeEvent('pointerdown', undefined, interactive));
			expect(released).toHaveLength(TEST_CODES.size);

			released.length = 0;
			fire(fakeEvent('pointerdown', undefined, canvas));
			expect(released).toHaveLength(0);
		} finally {
			boundary.dispose();
		}
		const afterDispose = fakeEvent('keydown', 'KeyX', interactive);
		fire(afterDispose);
		expect(afterDispose.stopped).toBe(false);
	});

	it('releaseAll dispatches a keyup for every mapped code', () => {
		const { host } = fakeHost();
		const released: string[] = [];
		const boundary = installInputBoundary(
			host,
			{
				dispatchEvent: (event) => {
					released.push((event as { code: string }).code);
					return true;
				},
			},
			() => false,
			() => TEST_CODES,
			(code) => ({ code })
		);
		boundary.releaseAll();
		boundary.dispose();
		expect(new Set(released)).toEqual(TEST_CODES);
	});
});
