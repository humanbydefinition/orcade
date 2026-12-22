// NES input adapter: keyboard bindings and gamepad polling for one joypad.
// The bit order matches the bridge input mask (A, B, Select, Start, then the
// D-pad), not the internal action order used by the shared layout.
import type { ControlKeyMap } from '../engine';

const BUTTONS = ['a', 'b', 'select', 'start', 'up', 'down', 'left', 'right'];
const PAD_DEFAULTS = [0, 1, 8, 9, 12, 13, 14, 15];

/** Configuration for {@link FceummInput}. */
export type FceummInputOptions = {
	canvas: HTMLCanvasElement;
	gamepads: boolean;
	/** True while the game is paused by its owner token. */
	isPaused: () => boolean;
	/** Called on keyboard or canvas activity so audio can start or resume. */
	onActivity: () => void;
};

/** Keyboard and gamepad input state for one NES joypad. */
export class FceummInput {
	private readonly canvas: HTMLCanvasElement;
	private readonly gamepads: boolean;
	private readonly isPaused: () => boolean;
	private readonly onActivity: () => void;
	private readonly abort = new AbortController();
	private readonly held = new Set<string>();
	private keys: ControlKeyMap = {};
	private padButtons = PAD_DEFAULTS;
	private previous: number | null = null;

	constructor(options: FceummInputOptions) {
		this.canvas = options.canvas;
		this.gamepads = options.gamepads;
		this.isPaused = options.isPaused;
		this.onActivity = options.onActivity;
	}

	/** Abort signal shared with frame-level lifecycle listeners if needed. */
	get signal(): AbortSignal {
		return this.abort.signal;
	}

	/**
	 * Replace keyboard and gamepad button mappings and clear held inputs.
	 *
	 * @param controls Keyboard bindings and optional gamepad button indices.
	 */
	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void {
		this.keys = controls.keys;
		this.padButtons = BUTTONS.map((button, index) => controls.buttons?.[button] ?? PAD_DEFAULTS[index]);
		this.release();
	}

	/** Release all currently held keyboard keys. */
	release(): void {
		this.held.clear();
	}

	private buttonMask(): number {
		const pad = this.gamepads
			? Array.from(navigator.getGamepads?.() ?? []).find((entry) => entry?.connected)
			: null;
		let mask = 0;
		for (const [index, action] of BUTTONS.entries()) {
			const value = this.keys[action];
			const codes = typeof value === 'string' ? [value] : (value ?? []);
			if (codes.some((code) => this.held.has(code)) || pad?.buttons[this.padButtons[index]]?.pressed) {
				mask |= 1 << index;
			}
		}
		return mask;
	}

	/**
	 * Return changed input state for the worker, or null when unchanged.
	 *
	 * @returns `{buttons}` payload when a change occurred.
	 */
	syncPayload(): { buttons: number } | null {
		const buttons = this.buttonMask();
		if (this.previous === buttons) return null;
		this.previous = buttons;
		return { buttons };
	}

	/** Attach keyboard, click, and blur listeners until disposed. */
	install(): void {
		const { signal } = this.abort;
		window.addEventListener(
			'keydown',
			(event) => {
				if (document.activeElement !== this.canvas || this.isPaused()) return;
				this.onActivity();
				if (
					Object.values(this.keys).some((codes) =>
						typeof codes === 'string' ? codes === event.code : codes?.includes(event.code)
					)
				) {
					this.held.add(event.code);
					event.preventDefault();
				}
			},
			{ signal }
		);
		window.addEventListener('keyup', (event) => this.held.delete(event.code), { signal });
		const releaseInput = (): void => this.release();
		window.addEventListener('blur', releaseInput, { signal });
		this.canvas.addEventListener('blur', releaseInput, { signal });
		this.canvas.addEventListener('click', this.onActivity, { signal });
	}

	/** Remove all input listeners and release held inputs. */
	dispose(): void {
		this.abort.abort();
		this.release();
	}
}
