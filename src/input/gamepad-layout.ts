// Per-controller gamepad button profiles, mirroring the shared keyboard
// layout: one mapping per action, captured from a physical pad. Profiles
// are keyed by device (vendor/product when the browser reports them) with
// one global fallback; an empty/absent profile means "vendor defaults".
import { CONTROL_ACTIONS, type ControlAction } from './keyboard-layout';

/** Button index per action (standard-mapping indices). Missing = unbound-by-profile (vendor default). */
export type PadLayout = Partial<Record<ControlAction, number>>;

/** Persisted gamepad profiles containing an optional global fallback and per-device overrides. */
export type PadLayoutStore = {
	version: 1;
	global: PadLayout | null;
	devices: Record<string, PadLayout>;
};

const MAX_BUTTON = 63;

/**
 * Create an empty version-1 gamepad layout store with no global or device overrides.
 *
 * @returns An initialized empty gamepad layout store.
 */
export function emptyPadStore(): PadLayoutStore {
	return { version: 1, global: null, devices: {} };
}

/**
 * Derive a stable hardware key from a browser `Gamepad.id` string.
 * Extracts `vendor:product` hex IDs when present, otherwise normalizes the string.
 *
 * @param id - Raw `Gamepad.id` string reported by the browser.
 * @returns Normalized `vendor:product` key, trimmed ID string, or `'unknown'`.
 */
export function deviceKey(id: string): string {
	const vendor = /vendor:\s*([0-9a-f]{4})/i.exec(id)?.[1]?.toLowerCase();
	const product = /product:\s*([0-9a-f]{4})/i.exec(id)?.[1]?.toLowerCase();
	if (vendor && product) return `${vendor}:${product}`;
	const cleaned = id.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
	return cleaned || 'unknown';
}

function normalizePad(raw: unknown): PadLayout | null {
	if (!raw || typeof raw !== 'object') return null;
	const out: PadLayout = {};
	for (const action of CONTROL_ACTIONS) {
		const value = (raw as Record<string, unknown>)[action];
		if (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_BUTTON) {
			out[action] = value as number;
		}
	}
	return Object.keys(out).length > 0 ? out : null;
}

/**
 * Validate and normalize an untrusted gamepad layout store value.
 * Drops invalid button indices and empty device profiles.
 *
 * @param raw - Untrusted value loaded from storage.
 * @returns Normalized gamepad layout store.
 */
export function normalizePadStore(raw: unknown): PadLayoutStore {
	const store = emptyPadStore();
	if (!raw || typeof raw !== 'object') return store;
	const source = raw as { global?: unknown; devices?: unknown };
	store.global = normalizePad(source.global);
	if (source.devices && typeof source.devices === 'object') {
		for (const [key, value] of Object.entries(source.devices as Record<string, unknown>)) {
			const pad = normalizePad(value);
			if (pad && key) store.devices[key] = pad;
		}
	}
	return store;
}

function clonePad(pad: PadLayout | null): PadLayout | null {
	return pad ? { ...pad } : null;
}

function cloneStore(store: PadLayoutStore): PadLayoutStore {
	const devices: Record<string, PadLayout> = {};
	for (const [key, pad] of Object.entries(store.devices)) devices[key] = { ...pad };
	return { version: 1, global: clonePad(store.global), devices };
}

/**
 * Select the active gamepad profile for the given connected controller IDs.
 * Uses the first connected device with a custom profile merged over the global
 * profile, falling back to the global profile or `null` for vendor defaults.
 *
 * @param store - Persisted gamepad layout store.
 * @param connectedIds - Connected `Gamepad.id` values in priority order.
 * @returns The matched device key (or `null`) and resolved profile (or `null`).
 */
export function selectPadProfile(
	store: PadLayoutStore,
	connectedIds: readonly string[]
): { key: string | null; profile: PadLayout | null } {
	for (const id of connectedIds) {
		const key = deviceKey(id);
		const device = store.devices[key];
		if (device) return { key, profile: { ...(store.global ?? {}), ...device } };
	}
	return { key: null, profile: clonePad(store.global) };
}

/**
 * Bind an action to a gamepad button index in the chosen scope, clearing any
 * conflicting action bound to the same button within that scope.
 *
 * @param store - Current gamepad layout store.
 * @param scopeKey - Device key to update, or `null` for the global profile.
 * @param action - Control action to bind.
 * @param buttonIndex - Standard-mapping gamepad button index.
 * @returns New gamepad layout store with the updated binding.
 */
export function withPadBinding(
	store: PadLayoutStore,
	scopeKey: string | null,
	action: ControlAction,
	buttonIndex: number
): PadLayoutStore {
	const next = cloneStore(store);
	const current: PadLayout = { ...(scopeKey ? (next.devices[scopeKey] ?? {}) : (next.global ?? {})) };
	for (const other of CONTROL_ACTIONS) {
		if (other !== action && current[other] === buttonIndex) delete current[other];
	}
	current[action] = buttonIndex;
	if (scopeKey) next.devices[scopeKey] = current;
	else next.global = current;
	return next;
}

/**
 * Remove an action's gamepad binding from the chosen scope, deleting the scope
 * entry if no bindings remain.
 *
 * @param store - Current gamepad layout store.
 * @param scopeKey - Device key to update, or `null` for the global profile.
 * @param action - Control action to unbind.
 * @returns New gamepad layout store without the binding.
 */
export function withPadUnbound(store: PadLayoutStore, scopeKey: string | null, action: ControlAction): PadLayoutStore {
	const next = cloneStore(store);
	const current: PadLayout = { ...(scopeKey ? (next.devices[scopeKey] ?? {}) : (next.global ?? {})) };
	delete current[action];
	if (Object.keys(current).length === 0) {
		if (scopeKey) delete next.devices[scopeKey];
		else next.global = null;
	} else if (scopeKey) next.devices[scopeKey] = current;
	else next.global = current;
	return next;
}

/**
 * Clear a device profile or the global profile back to vendor defaults.
 *
 * @param store - Current gamepad layout store.
 * @param scopeKey - Device key to clear, or `null` to clear the global profile.
 * @returns New gamepad layout store with the target scope removed.
 */
export function clearPadProfile(store: PadLayoutStore, scopeKey: string | null): PadLayoutStore {
	const next = cloneStore(store);
	if (scopeKey) delete next.devices[scopeKey];
	else next.global = null;
	return next;
}

/**
 * Resolve the button-map override to pass to the emulator engine for the
 * currently connected gamepads.
 *
 * @param store - Persisted gamepad layout store.
 * @param pads - Snapshot of browser gamepad entries.
 * @returns Map of action names to button indices, or `undefined` for vendor defaults.
 */
export function buttonsForConnectedPads(
	store: PadLayoutStore,
	pads: readonly { id: string; connected: boolean }[]
): Record<string, number> | undefined {
	const ids = pads.filter((pad) => pad?.connected).map((pad) => pad.id);
	const { profile } = selectPadProfile(store, ids);
	return profile ? { ...profile } : undefined;
}

const PAD_BUTTON_NAMES: Record<number, string> = {
	0: 'Bottom button',
	1: 'Right button',
	2: 'Left button',
	3: 'Top button',
	4: 'Left shoulder',
	5: 'Right shoulder',
	6: 'Left trigger',
	7: 'Right trigger',
	8: 'Select',
	9: 'Start',
	10: 'Left stick click',
	11: 'Right stick click',
	12: 'D-pad up',
	13: 'D-pad down',
	14: 'D-pad left',
	15: 'D-pad right',
	16: 'Home',
};

/**
 * Format a standard gamepad button index into a human-readable label.
 *
 * @param index - Standard gamepad button index, or `null`/`undefined` when unbound.
 * @returns Friendly button name, `'Button <index>'` for unmapped indices, or `'—'` when unset.
 */
export function friendlyPadButton(index: number | null | undefined): string {
	if (index === null || index === undefined) return '—';
	return PAD_BUTTON_NAMES[index] ?? `Button ${index}`;
}
