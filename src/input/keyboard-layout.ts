// One shared keyboard layout for every system, with a primary and an optional
// secondary physical key per action. Directions default to Arrows + WASD;
// face and shoulder keys avoid WASD so both movement sets work together.
// Users can rebind any primary or secondary slot in the Controls tab; the
// layout persists in panel storage and applies to all systems at once.
import type { RomSystem } from '../shared/systems';

/** Logical controller action supported across Orcade's shared input layout. */
export type ControlAction = 'up' | 'down' | 'left' | 'right' | 'a' | 'b' | 'x' | 'y' | 'l' | 'r' | 'start' | 'select';

/** Ordered list of all logical controller actions. */
export const CONTROL_ACTIONS: readonly ControlAction[] = [
	'up',
	'down',
	'left',
	'right',
	'a',
	'b',
	'x',
	'y',
	'l',
	'r',
	'start',
	'select',
];

/** Human-readable display labels for each logical controller action. */
export const ACTION_LABELS: Record<ControlAction, string> = {
	up: 'D-pad up',
	down: 'D-pad down',
	left: 'D-pad left',
	right: 'D-pad right',
	a: 'A — confirm',
	b: 'B — cancel',
	x: 'X',
	y: 'Y',
	l: 'L shoulder',
	r: 'R shoulder',
	start: 'Start',
	select: 'Select',
};

/** Slot position for an action's keyboard binding. */
export type KeySlot = 'primary' | 'secondary';

/** Ordered binding slots checked during layout deduplication and UI rendering. */
export const KEY_SLOTS: readonly KeySlot[] = ['primary', 'secondary'];

/** Two optional physical keys (`KeyboardEvent.code`) bound to one action. */
export type KeyBinding = {
	primary: string | null;
	secondary: string | null;
};

/** A bound layout: every action maps to a primary and secondary key code. */
export type KeyboardLayout = Record<ControlAction, KeyBinding>;

/** Built-in default keyboard layout shared across all emulated systems. */
export const DEFAULT_LAYOUT: KeyboardLayout = {
	up: { primary: 'ArrowUp', secondary: 'KeyW' },
	down: { primary: 'ArrowDown', secondary: 'KeyS' },
	left: { primary: 'ArrowLeft', secondary: 'KeyA' },
	right: { primary: 'ArrowRight', secondary: 'KeyD' },
	a: { primary: 'KeyX', secondary: null },
	b: { primary: 'KeyZ', secondary: null },
	x: { primary: 'KeyV', secondary: null },
	y: { primary: 'KeyC', secondary: null },
	l: { primary: 'KeyQ', secondary: null },
	r: { primary: 'KeyE', secondary: null },
	start: { primary: 'Enter', secondary: null },
	select: { primary: 'ShiftRight', secondary: null },
};

const BASE_ACTIONS: readonly ControlAction[] = ['up', 'down', 'left', 'right', 'a', 'b', 'start', 'select'];

/**
 * Create a deep copy of a keyboard layout.
 *
 * @param layout - Keyboard layout to clone.
 * @returns Independent copy of the layout.
 */
export function cloneLayout(layout: KeyboardLayout): KeyboardLayout {
	const copy = {} as KeyboardLayout;
	for (const action of CONTROL_ACTIONS) {
		copy[action] = {
			primary: layout[action].primary,
			secondary: layout[action].secondary,
		};
	}
	return copy;
}

/**
 * Collect the non-null, deduplicated physical key codes bound to a single action.
 *
 * @param binding - Primary and secondary key binding for one action.
 * @returns Array of zero to two unique `KeyboardEvent.code` values.
 */
export function actionCodes(binding: KeyBinding): string[] {
	const codes: string[] = [];
	if (binding.primary) codes.push(binding.primary);
	if (binding.secondary && binding.secondary !== binding.primary) {
		codes.push(binding.secondary);
	}
	return codes;
}

/**
 * Return the subset of control actions supported by a given emulated system.
 *
 * @param system - Target emulated console system.
 * @returns Ordered list of control actions applicable to the system.
 */
export function actionsFor(system: RomSystem): readonly ControlAction[] {
	if (system === 'snes' || system === 'nds') return CONTROL_ACTIONS;
	if (system === 'gba') return [...BASE_ACTIONS, 'l', 'r'];
	return BASE_ACTIONS;
}

/**
 * Build the SDK `setControls` key map for one emulated system. Every action on
 * the system is included (unbound actions map to `[]`) so defaults are cleanly replaced.
 *
 * @param system - Target emulated console system.
 * @param layout - Shared keyboard layout to project.
 * @returns Map of system action names to arrays of bound `KeyboardEvent.code` strings.
 */
export function controlsFor(system: RomSystem, layout: KeyboardLayout): Record<string, string[]> {
	const keys: Record<string, string[]> = {};
	for (const action of actionsFor(system)) {
		keys[action] = actionCodes(layout[action]);
	}
	return keys;
}

/**
 * Bind an action slot to a physical key code, clearing that code from any other slot.
 *
 * @param layout - Current keyboard layout.
 * @param action - Control action to bind.
 * @param slot - Binding slot (`primary` or `secondary`) to update.
 * @param code - Physical `KeyboardEvent.code` to assign.
 * @returns New keyboard layout with the updated binding.
 */
export function withKeyBinding(
	layout: KeyboardLayout,
	action: ControlAction,
	slot: KeySlot,
	code: string
): KeyboardLayout {
	const next = cloneLayout(layout);
	for (const other of CONTROL_ACTIONS) {
		for (const otherSlot of KEY_SLOTS) {
			if (other === action && otherSlot === slot) continue;
			if (next[other][otherSlot] === code) next[other][otherSlot] = null;
		}
	}
	next[action][slot] = code;
	return next;
}

/**
 * Clear a single action binding slot without modifying its sibling slot.
 *
 * @param layout - Current keyboard layout.
 * @param action - Control action to modify.
 * @param slot - Binding slot (`primary` or `secondary`) to unbind.
 * @returns New keyboard layout with the target slot set to `null`.
 */
export function withKeyUnbound(layout: KeyboardLayout, action: ControlAction, slot: KeySlot): KeyboardLayout {
	const next = cloneLayout(layout);
	next[action][slot] = null;
	return next;
}

function normalizeSlot(raw: unknown, fallback: string | null): string | null {
	if (raw === null) return null;
	if (typeof raw === 'string' && raw.length > 0) return raw;
	return fallback;
}

/**
 * Validate and normalize a stored keyboard layout. Missing actions or slots fall
 * back to defaults, explicit `null` slots remain unbound, and duplicate key codes
 * keep primaries first in `CONTROL_ACTIONS` order while clearing later duplicates.
 *
 * @param raw - Untrusted value loaded from storage.
 * @returns Validated, deduplicated keyboard layout.
 */
export function normalizeLayout(raw: unknown): KeyboardLayout {
	const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
	const layout = cloneLayout(DEFAULT_LAYOUT);
	for (const action of CONTROL_ACTIONS) {
		const entry = source[action];
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Record<string, unknown>;
		if ('primary' in record) {
			layout[action].primary = normalizeSlot(record.primary, DEFAULT_LAYOUT[action].primary);
		}
		if ('secondary' in record) {
			layout[action].secondary = normalizeSlot(record.secondary, DEFAULT_LAYOUT[action].secondary);
		}
	}
	const seen = new Set<string>();
	for (const slot of KEY_SLOTS) {
		for (const action of CONTROL_ACTIONS) {
			const code = layout[action][slot];
			if (!code) continue;
			if (seen.has(code)) layout[action][slot] = null;
			else seen.add(code);
		}
	}
	return layout;
}

/**
 * Collect all unique physical key codes bound in a layout for the input boundary.
 *
 * @param layout - Active keyboard layout.
 * @returns Read-only set of bound `KeyboardEvent.code` values.
 */
export function boundaryCodes(layout: KeyboardLayout): ReadonlySet<string> {
	const codes = new Set<string>();
	for (const action of CONTROL_ACTIONS) {
		for (const code of actionCodes(layout[action])) codes.add(code);
	}
	return codes;
}

const FRIENDLY_CODES: Record<string, string> = {
	ArrowUp: '↑',
	ArrowDown: '↓',
	ArrowLeft: '←',
	ArrowRight: '→',
	Enter: 'Enter',
	NumpadEnter: 'Numpad Enter',
	ShiftRight: 'Right Shift',
	ShiftLeft: 'Left Shift',
	ControlRight: 'Right Ctrl',
	ControlLeft: 'Left Ctrl',
	AltRight: 'Right Alt',
	AltLeft: 'Left Alt',
	Space: 'Space',
	Escape: 'Esc',
	Backspace: 'Backspace',
	Tab: 'Tab',
	CapsLock: 'Caps Lock',
	Backquote: '`',
	Minus: '-',
	Equal: '=',
	BracketLeft: '[',
	BracketRight: ']',
	Backslash: '\\',
	Semicolon: ';',
	Quote: "'",
	Comma: ',',
	Period: '.',
	Slash: '/',
};

const COMPACT_CODES: Record<string, string> = {
	ShiftRight: 'R Shift',
	ShiftLeft: 'L Shift',
	ControlRight: 'R Ctrl',
	ControlLeft: 'L Ctrl',
	AltRight: 'R Alt',
	AltLeft: 'L Alt',
	Backspace: 'Bksp',
	CapsLock: 'Caps',
	NumpadEnter: 'Num ↵',
};

/**
 * Format a physical `KeyboardEvent.code` into a user-facing keycap label.
 *
 * @param code - Physical `KeyboardEvent.code` string, or `null` when unbound.
 * @param options - Formatting options (`compact` uses shorter modifier/numpad names).
 * @returns Human-readable key label, or `'—'` when unbound.
 */
export function friendlyCode(code: string | null, options: { compact?: boolean } = {}): string {
	if (!code) return '—';
	if (options.compact) {
		const compact = COMPACT_CODES[code];
		if (compact) return compact;
		if (code.startsWith('Numpad') && code.length > 6) return `Num ${code.slice(6)}`;
	}
	const friendly = FRIENDLY_CODES[code];
	if (friendly) return friendly;
	if (code.startsWith('Key') && code.length === 4) return code.slice(3);
	if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
	if (code.startsWith('Numpad') && code.length > 6) return `Numpad ${code.slice(6)}`;
	return code;
}
