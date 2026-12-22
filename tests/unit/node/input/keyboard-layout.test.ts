import { describe, expect, it } from 'vitest';
import {
	actionCodes,
	actionsFor,
	boundaryCodes,
	cloneLayout,
	CONTROL_ACTIONS,
	controlsFor,
	DEFAULT_LAYOUT,
	friendlyCode,
	normalizeLayout,
	withKeyBinding,
	withKeyUnbound,
} from '../../../../src/input/keyboard-layout';

describe('keyboard layout', () => {
	it('canonical layout is shared across systems with WASD secondary d-pad', () => {
		for (const system of ['gba', 'gb', 'gbc', 'snes', 'nes'] as const) {
			const keys = controlsFor(system, DEFAULT_LAYOUT);
			expect(keys.up, system).toEqual(['ArrowUp', 'KeyW']);
			expect(keys.down, system).toEqual(['ArrowDown', 'KeyS']);
			expect(keys.left, system).toEqual(['ArrowLeft', 'KeyA']);
			expect(keys.right, system).toEqual(['ArrowRight', 'KeyD']);
			expect(keys.a, system).toEqual(['KeyX']);
			expect(keys.b, system).toEqual(['KeyZ']);
			expect(keys.start, system).toEqual(['Enter']);
			expect(keys.select, system).toEqual(['ShiftRight']);
		}
		const snes = controlsFor('snes', DEFAULT_LAYOUT);
		expect(snes.x).toEqual(['KeyV']);
		expect(snes.y).toEqual(['KeyC']);
		expect(snes.l).toEqual(['KeyQ']);
		expect(snes.r).toEqual(['KeyE']);
		const gba = controlsFor('gba', DEFAULT_LAYOUT);
		expect(gba.l).toEqual(['KeyQ']);
		expect(gba.r).toEqual(['KeyE']);
		// NES pads have no X/Y/L/R: only the eight base actions are bound.
		expect(actionsFor('nes')).toEqual(['up', 'down', 'left', 'right', 'a', 'b', 'start', 'select']);
		expect(Object.keys(controlsFor('nes', DEFAULT_LAYOUT))).toHaveLength(8);
	});

	it('default layout has unique codes and avoids reserved keys', () => {
		const seen = new Set<string>();
		const reserved = new Set(['Escape', 'Space', 'Tab', 'Slash']);
		for (const action of CONTROL_ACTIONS) {
			for (const code of actionCodes(DEFAULT_LAYOUT[action])) {
				expect(seen.has(code), `duplicate default code: ${code}`).toBe(false);
				expect(reserved.has(code), `reserved code in defaults: ${code}`).toBe(false);
				seen.add(code);
			}
		}
		// Only the d-pad has secondary defaults; all other actions start unbound.
		for (const action of ['a', 'b', 'x', 'y', 'l', 'r', 'start', 'select'] as const) {
			expect(DEFAULT_LAYOUT[action].secondary, action).toBeNull();
		}
	});

	it('system projections include only the buttons each system has', () => {
		expect(Object.keys(controlsFor('gb', DEFAULT_LAYOUT)).sort()).toEqual([
			'a',
			'b',
			'down',
			'left',
			'right',
			'select',
			'start',
			'up',
		]);
		expect(Object.keys(controlsFor('gba', DEFAULT_LAYOUT)).sort()).toEqual([
			'a',
			'b',
			'down',
			'l',
			'left',
			'r',
			'right',
			'select',
			'start',
			'up',
		]);
		expect(Object.keys(controlsFor('snes', DEFAULT_LAYOUT))).toHaveLength(12);
		expect(actionsFor('gbc')).toEqual(actionsFor('gb'));
	});

	it('unbound actions stay explicit empty arrays for authoritative core updates', () => {
		const layout = normalizeLayout({
			a: { primary: null, secondary: null },
			up: { primary: null, secondary: 'KeyW' },
		});
		const keys = controlsFor('snes', layout);
		expect(keys.a).toEqual([]);
		expect(keys.up).toEqual(['KeyW']);
		expect(keys.x).toEqual(['KeyV']);
	});

	it('normalizeLayout falls back to defaults and prioritizes primaries over secondaries', () => {
		expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT);
		expect(normalizeLayout('nope')).toEqual(DEFAULT_LAYOUT);
		const layout = normalizeLayout({
			// Secondary on up collides with primary on a; primary wins.
			up: { primary: 'ArrowUp', secondary: 'KeyM' },
			a: { primary: 'KeyM', secondary: 'KeyL' },
			// Duplicate primary on b clears b.primary; duplicate secondary on b clears b.secondary.
			b: { primary: 'KeyM', secondary: 'KeyL' },
			down: { primary: 42, secondary: null },
			left: { primary: null, secondary: 'KeyA' },
		});
		expect(layout.a.primary).toBe('KeyM');
		expect(layout.a.secondary).toBe('KeyL');
		expect(layout.up.secondary).toBeNull();
		expect(layout.b.primary).toBeNull();
		expect(layout.b.secondary).toBeNull();
		expect(layout.down.primary).toBe('ArrowDown');
		expect(layout.down.secondary).toBeNull();
		expect(layout.left.primary).toBeNull();
		expect(layout.left.secondary).toBe('KeyA');
	});

	it('withKeyBinding clears conflicts across actions and sibling slots', () => {
		let layout = cloneLayout(DEFAULT_LAYOUT);
		// Bind KeyW (up.secondary) onto a.secondary -> clears up.secondary.
		layout = withKeyBinding(layout, 'a', 'secondary', 'KeyW');
		expect(layout.a.secondary).toBe('KeyW');
		expect(layout.up.secondary).toBeNull();
		// Move KeyW to a.primary -> clears a.secondary.
		layout = withKeyBinding(layout, 'a', 'primary', 'KeyW');
		expect(layout.a.primary).toBe('KeyW');
		expect(layout.a.secondary).toBeNull();
		// Unbinding primary keeps secondary intact.
		layout = withKeyBinding(layout, 'a', 'secondary', 'KeyL');
		layout = withKeyUnbound(layout, 'a', 'primary');
		expect(layout.a.primary).toBeNull();
		expect(layout.a.secondary).toBe('KeyL');
	});

	it('boundary codes include all primary and secondary keys', () => {
		const codes = boundaryCodes(DEFAULT_LAYOUT);
		for (const action of CONTROL_ACTIONS) {
			for (const code of actionCodes(DEFAULT_LAYOUT[action])) {
				expect(codes.has(code), code).toBe(true);
			}
		}
		const custom = boundaryCodes(
			normalizeLayout({
				a: { primary: 'KeyM', secondary: 'KeyL' },
				b: { primary: null, secondary: null },
			})
		);
		expect(custom.has('KeyM')).toBe(true);
		expect(custom.has('KeyL')).toBe(true);
		expect(custom.has('KeyZ')).toBe(false);
	});

	it('friendly names stay short and support compact labels', () => {
		expect(friendlyCode(null)).toBe('—');
		expect(friendlyCode('KeyX')).toBe('X');
		expect(friendlyCode('ArrowUp')).toBe('↑');
		expect(friendlyCode('ShiftRight')).toBe('Right Shift');
		expect(friendlyCode('ShiftRight', { compact: true })).toBe('R Shift');
		expect(friendlyCode('Backspace')).toBe('Backspace');
		expect(friendlyCode('Backspace', { compact: true })).toBe('Bksp');
		expect(friendlyCode('Digit1')).toBe('1');
		expect(friendlyCode('Numpad2')).toBe('Numpad 2');
		expect(friendlyCode('Numpad2', { compact: true })).toBe('Num 2');
		expect(friendlyCode('Semicolon')).toBe(';');
		expect(friendlyCode('F5')).toBe('F5');
	});
});
