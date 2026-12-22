// Nintendo DS input adapter: keyboard bindings, gamepad polling, and bottom
// screen stylus capture for the 2D canvas.
import type { ControlKeyMap } from '../engine';

const BUTTONS = ['a', 'b', 'select', 'start', 'right', 'left', 'up', 'down', 'r', 'l', 'x', 'y'];
const PAD_DEFAULTS = [0, 1, 8, 9, 15, 14, 12, 13, 5, 4, 2, 3];
const WIDTH = 256;
const HEIGHT = 384;

/** Configuration for {@link MelonDsInput}. */
export type MelonDsInputOptions = {
	canvas: HTMLCanvasElement;
	gamepads: boolean;
	/** True while the game is paused by its owner token. */
	isPaused: () => boolean;
	/** Called on the first key or pointer interaction so audio can start. */
	onActivity: () => void;
};

/** Keyboard, gamepad, and pointer/stylus input state for one melonDS canvas. */
export class MelonDsInput {
	private readonly canvas: HTMLCanvasElement;
	private readonly gamepads: boolean;
	private readonly isPaused: () => boolean;
	private readonly onActivity: () => void;
	private readonly abort = new AbortController();
	private readonly held = new Set<string>();
	private keys: ControlKeyMap = {};
	private padButtons = PAD_DEFAULTS;
	private x = -1;
	private y = -1;
	private stylus: number | null = null;
	private previous: { buttons: number; x: number; y: number } | null = null;

	constructor(options: MelonDsInputOptions) {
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

	/** Release all currently held keyboard keys and the active stylus pointer. */
	release(): void {
		this.held.clear();
		this.releaseStylus();
	}

	private releaseStylus(): void {
		const pointer = this.stylus;
		this.stylus = null;
		this.x = this.y = -1;
		if (pointer !== null && this.canvas.hasPointerCapture(pointer)) this.canvas.releasePointerCapture(pointer);
	}

	private updateStylus(event: PointerEvent): void {
		const rect = this.canvas.getBoundingClientRect();
		if (!rect.width || !rect.height) return;
		this.x = Math.min(WIDTH - 1, Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * WIDTH)));
		this.y = Math.min(191, Math.max(0, Math.floor(((event.clientY - rect.top) / rect.height) * HEIGHT) - 192));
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
	 * @returns `{buttons, x, y}` payload when a change occurred.
	 */
	syncPayload(): { buttons: number; x: number; y: number } | null {
		const buttons = this.buttonMask();
		const previous = this.previous;
		if (previous?.buttons === buttons && previous.x === this.x && previous.y === this.y) return null;
		this.previous = { buttons, x: this.x, y: this.y };
		return { ...this.previous };
	}

	/** Attach keyboard, blur, pointer, and stylus listeners until disposed. */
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
		this.canvas.addEventListener(
			'pointerdown',
			(event) => {
				if (!event.isPrimary || event.button !== 0) return;
				this.canvas.focus();
				this.onActivity();
				if (this.isPaused() || this.stylus !== null) return;
				const rect = this.canvas.getBoundingClientRect();
				if (event.clientY < rect.top + rect.height / 2 || !rect.width || !rect.height) return;
				this.stylus = event.pointerId;
				this.canvas.setPointerCapture(event.pointerId);
				this.updateStylus(event);
			},
			{ signal }
		);
		this.canvas.addEventListener(
			'pointermove',
			(event) => {
				if (this.stylus === event.pointerId) this.updateStylus(event);
			},
			{ signal }
		);
		for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
			this.canvas.addEventListener(
				name,
				(event) => {
					if (this.stylus === event.pointerId) this.releaseStylus();
				},
				{ signal }
			);
		}
	}

	/** Remove all input listeners and release held inputs. */
	dispose(): void {
		this.abort.abort();
		this.release();
	}
}
