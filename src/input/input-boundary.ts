// Gameplay keys belong to the running core only while the canvas (or no
// control) has focus. The vendored cores listen on `window` in the bubble
// phase and preventDefault mapped keys, so a keydown meant for a search
// field, a menu, or a focused button would both reach the gamepad state and
// swallow the control's own action. This boundary sits on `document` in the
// bubble phase: stopping propagation there keeps the event from the cores'
// window listeners while same-node panel handlers and default actions
// (typing, button activation) still run.

/** The mapped-code set is supplied by the caller (see keyboard-layout). */

type BoundaryEvent = Event & { code?: string };

/** Minimal event-target host interface required to attach input boundary listeners. */
export type InputBoundaryHost = {
	addEventListener(type: string, listener: (event: BoundaryEvent) => void): void;
	removeEventListener(type: string, listener: (event: BoundaryEvent) => void): void;
};

/** Handle for controlling and tearing down an installed keyboard input boundary. */
export type InputBoundary = {
	/** Release every gameplay key in the core, as if its keyup had arrived. */
	releaseAll(): void;
	dispose(): void;
};

/**
 * Install document-level listeners that prevent mapped gameplay key events from
 * reaching emulator `window` listeners while an interactive UI control has focus,
 * and synthetically release held keys when focus or pointer input enters a control.
 *
 * @param document - Document-like event host where bubble-phase guard listeners are attached.
 * @param window - Window-like target receiving synthetic `keyup` events to release stuck keys.
 * @param isInteractiveTarget - Predicate identifying UI controls that should capture keyboard input.
 * @param mappedCodes - Returns the current set of `KeyboardEvent.code` values bound to gameplay.
 * @param createKeyUp - Factory creating the synthetic `keyup` event for a given key code.
 * @returns Handle to manually release all mapped keys or remove the listeners.
 */
export function installInputBoundary(
	document: InputBoundaryHost,
	window: { dispatchEvent(event: unknown): boolean },
	isInteractiveTarget: (target: unknown) => boolean,
	mappedCodes: () => ReadonlySet<string>,
	createKeyUp: (code: string) => unknown = (code) => new KeyboardEvent('keyup', { code })
): InputBoundary {
	const releaseAll = (): void => {
		for (const code of mappedCodes()) {
			window.dispatchEvent(createKeyUp(code));
		}
	};
	const guard = (event: BoundaryEvent): void => {
		if (event.code && mappedCodes().has(event.code) && isInteractiveTarget(event.target)) {
			event.stopPropagation();
			// The real keyup will be swallowed here too, so a key pressed on the
			// canvas and released over a control would stick in the core. Release
			// every mapped key synthetically instead. `focusin` alone is not
			// reliable: an unfocused frame may not fire it when focus() moves.
			releaseAll();
		}
	};
	const onFocusIn = (event: BoundaryEvent): void => {
		if (isInteractiveTarget(event.target)) releaseAll();
	};
	const onPointerDown = (event: BoundaryEvent): void => {
		if (isInteractiveTarget(event.target)) releaseAll();
	};
	document.addEventListener('keydown', guard);
	document.addEventListener('keyup', guard);
	document.addEventListener('focusin', onFocusIn);
	document.addEventListener('pointerdown', onPointerDown);
	return {
		releaseAll,
		dispose(): void {
			document.removeEventListener('keydown', guard);
			document.removeEventListener('keyup', guard);
			document.removeEventListener('focusin', onFocusIn);
			document.removeEventListener('pointerdown', onPointerDown);
		},
	};
}
