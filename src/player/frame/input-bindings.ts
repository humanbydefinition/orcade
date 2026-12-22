// Frame input bindings: persisted keyboard/gamepad layouts, active control
// mapping, and the document-level focus/input boundary.
import { getPref } from '../../storage/indexed-db/preferences';
import {
	buttonsForConnectedPads,
	normalizePadStore,
	emptyPadStore,
	type PadLayoutStore,
} from '../../input/gamepad-layout';
import { boundaryCodes, controlsFor, normalizeLayout, type KeyboardLayout } from '../../input/keyboard-layout';
import { installInputBoundary, type InputBoundary } from '../../input/input-boundary';
import type { SessionController } from '../../session/controller';
import type { RomSystem } from '../../shared/systems';

/**
 * Load and normalize persisted keyboard and gamepad layouts from frame preferences.
 *
 * @returns Normalized keyboard layout and gamepad layout store.
 */
export async function loadFrameLayouts(): Promise<{
	keyboardLayout: KeyboardLayout;
	padLayoutStore: PadLayoutStore;
}> {
	const [storedLayout, storedPads] = await Promise.all([
		getPref<unknown>('keyboardLayout', null),
		getPref<unknown>('gamepadLayout', null),
	]);
	return {
		keyboardLayout: normalizeLayout(storedLayout),
		padLayoutStore: normalizePadStore(storedPads),
	};
}

/**
 * Return connected gamepad button mappings for the active layout store.
 *
 * @param padLayoutStore Stored per-device gamepad mappings.
 * @returns Button index map, or undefined when gamepads are unavailable.
 */
export function selectedPadButtons(padLayoutStore: PadLayoutStore): Record<string, number> | undefined {
	if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return undefined;
	const pads = [...navigator.getGamepads()].filter((pad): pad is Gamepad => !!pad);
	return buttonsForConnectedPads(padLayoutStore, pads);
}

/**
 * Apply the current system and device bindings to a running session controller.
 *
 * @param controller Active session controller, or null.
 * @param system Active console system.
 * @param keyboardLayout Current keyboard layout.
 * @param padLayoutStore Current gamepad layout store.
 */
export function applyControlBindings(
	controller: SessionController | null,
	system: RomSystem | null,
	keyboardLayout: KeyboardLayout,
	padLayoutStore: PadLayoutStore
): void {
	if (system && controller) {
		controller.setControls({
			keys: controlsFor(system, keyboardLayout),
			buttons: selectedPadButtons(padLayoutStore),
		});
	}
}

/**
 * Install the document/window input boundary for a frame.
 *
 * @param doc Document owning keyboard/focus events.
 * @param win Window owning keyboard/focus events.
 * @param getBoundaryCodes Reader for currently mapped shortcut codes.
 * @param isInteractive Detector for interactive event targets.
 * @returns Installed boundary handle for disposal.
 */
export function installFrameInputBoundary(
	doc: Document,
	win: Window,
	getBoundaryCodes: () => ReadonlySet<string>,
	isInteractive: (target: unknown) => boolean
): InputBoundary {
	return installInputBoundary(doc, win, isInteractive, getBoundaryCodes);
}

export { boundaryCodes, emptyPadStore };
