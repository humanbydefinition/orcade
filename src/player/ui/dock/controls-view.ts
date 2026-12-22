// Keyboard and controller controls view: one shared layout for every system,
// shown in the utility popover's Controls tab. Each keyboard action has a
// primary and a secondary physical key slot. Click a key slot, then press the
// new key. Changes apply immediately (including to a running game) and persist
// through the caller's onChange hook.
import {
	ACTION_LABELS,
	cloneLayout,
	CONTROL_ACTIONS,
	DEFAULT_LAYOUT,
	friendlyCode,
	KEY_SLOTS,
	withKeyBinding,
	withKeyUnbound,
	type ControlAction,
	type KeyboardLayout,
	type KeySlot,
} from '../../../input/keyboard-layout';
import {
	clearPadProfile,
	deviceKey,
	friendlyPadButton,
	normalizePadStore,
	selectPadProfile,
	withPadBinding,
	type PadLayout,
	withPadUnbound,
	type PadLayoutStore,
} from '../../../input/gamepad-layout';
import { button, iconButton, keycap } from '../../../ui/controls';
import { el } from '../../../ui/dom';

/** Handle for controlling a mounted keyboard and gamepad bindings view. */
export type ControlsView = {
	/** Cancels a pending key capture when the tab is hidden or the popover closes. */
	setActive(active: boolean): void;
	/** Restores keyboard defaults and clears the current controller scope (the header Reset button). */
	reset(): void;
	dispose(): void;
};

type KeyCapture = {
	action: ControlAction;
	slot: KeySlot;
};

type BindingSlot = {
	wrap: HTMLDivElement;
	button: HTMLButtonElement;
	label: HTMLSpanElement;
	clear: HTMLButtonElement;
};

type BindingSlotState = {
	bound: boolean;
	capturing: boolean;
	label: string;
	title: string;
	ariaLabel?: string;
};

const SLOT_LABELS: Record<KeySlot, string> = {
	primary: 'primary',
	secondary: 'secondary',
};

function makeKeyboardHeader(title: string, extraClass?: string): HTMLElement {
	const row = el('div', {
		class: extraClass ? `controls-head-row ${extraClass}` : 'controls-head-row',
		attrs: { 'aria-hidden': 'true' },
	});
	row.append(
		el('span', { class: 'controls-subheading', text: title }),
		el('span', { class: 'controls-col-label', text: 'Primary' }),
		el('span', { class: 'controls-col-label', text: 'Secondary' })
	);
	return row;
}

function createBindingSlot(options: {
	buttonClass: string;
	clearLabel: string;
	dataset?: Record<string, string>;
	onActivate: () => void;
	onClear: () => void;
}): BindingSlot {
	const wrap = el('div', { class: 'controls-slot' });
	const keyButton = button({
		label: '—',
		variant: 'default',
		onClick: options.onActivate,
	});
	keyButton.classList.add(options.buttonClass);
	if (options.dataset) {
		for (const [key, value] of Object.entries(options.dataset)) {
			keyButton.dataset[key] = value;
		}
	}
	const label = keyButton.querySelector<HTMLSpanElement>('.btn-label')!;
	const clear = iconButton('x', options.clearLabel, options.onClear, { variant: 'ghost', size: 'sm' });
	clear.classList.add('controls-slot-clear');
	wrap.append(keyButton, clear);
	return { wrap, button: keyButton, label, clear };
}

function syncBindingSlot(slot: BindingSlot, state: BindingSlotState): void {
	slot.wrap.dataset.bound = String(state.bound);
	slot.wrap.dataset.capturing = String(state.capturing);
	slot.button.classList.toggle('btn-primary', state.capturing);
	slot.button.classList.toggle('btn-default', !state.capturing);
	if (slot.label.textContent !== state.label) slot.label.textContent = state.label;
	if (slot.button.title !== state.title) slot.button.title = state.title;
	if (state.ariaLabel !== undefined && slot.button.getAttribute('aria-label') !== state.ariaLabel) {
		slot.button.setAttribute('aria-label', state.ariaLabel);
	}
	const showClear = state.bound && !state.capturing;
	if (!showClear && document.activeElement === slot.clear) {
		slot.button.focus();
	}
	slot.clear.hidden = !showClear;
}

/**
 * Mount the keyboard and gamepad binding editor into a container element.
 *
 * @param root Container element that receives the controls view DOM.
 * @param current Initial keyboard layout to display and edit.
 * @param onChange Callback invoked with the updated keyboard layout after each change.
 * @param options Optional gamepad status callback, layout store, and change handler.
 * @returns Handle for managing active capture state, resetting bindings, and disposing listeners.
 */
export function mountControlsView(
	root: HTMLElement,
	current: KeyboardLayout,
	onChange: (layout: KeyboardLayout) => void,
	options: {
		gamepadsEnabled?: () => boolean;
		padLayout?: PadLayoutStore;
		onPadLayoutChange?: (store: PadLayoutStore) => void;
	} = {}
): ControlsView {
	let layout: KeyboardLayout = cloneLayout(current);
	let capturing: KeyCapture | null = null;
	let padStore: PadLayoutStore = normalizePadStore(options.padLayout ?? null);
	let padCapturing: ControlAction | null = null;
	let padTimer: number | undefined;
	let padArmed = false;

	const body = el('div', { class: 'controls-view' });
	const statusDot = el('span', { class: 'controls-status-dot', attrs: { 'aria-hidden': 'true' } });
	const statusText = el('span', { class: 'controls-status-text' });
	const status = el('div', { class: 'controls-status', role: 'status' }, statusDot, statusText);
	status.dataset.connected = 'false';
	body.appendChild(status);
	body.appendChild(
		el(
			'div',
			{ class: 'rules-hint controls-hint' },
			'Click a primary or secondary key, then press the new key. ',
			keycap('Esc'),
			' cancels. ',
			keycap('Space'),
			' stays Pause/Resume. ',
			keycap('Tab'),
			' cycles game speed.'
		)
	);
	const list = el('div', { class: 'controls-list controls-list-keyboard' });
	list.append(makeKeyboardHeader('Keyboard'), makeKeyboardHeader('', 'controls-head-row-pair'));
	body.appendChild(list);
	const padHeading = el('span', { class: 'controls-subheading' });
	const padSubhead = el('div', { class: 'controls-subhead' }, padHeading);
	const padList = el('div', { class: 'controls-list controls-list-pad' });
	body.append(padSubhead, padList);
	root.replaceChildren(body);

	const keySlots: Array<{ action: ControlAction; slot: KeySlot; ui: BindingSlot }> = [];
	for (const action of CONTROL_ACTIONS) {
		const row = el('div', { class: 'controls-row controls-row-keyboard' });
		row.appendChild(el('span', { class: 'controls-label', text: ACTION_LABELS[action] }));
		for (const slot of KEY_SLOTS) {
			const ui = createBindingSlot({
				buttonClass: 'controls-key',
				clearLabel: `Unbind ${ACTION_LABELS[action]} ${SLOT_LABELS[slot]} key`,
				dataset: { action, slot },
				onActivate: () => {
					stopPadCapture();
					capturing = isCapturing(action, slot) ? null : { action, slot };
					render();
					renderPad();
				},
				onClear: () => {
					layout = withKeyUnbound(layout, action, slot);
					render();
					emit();
				},
			});
			keySlots.push({ action, slot, ui });
			row.appendChild(ui.wrap);
		}
		list.appendChild(row);
	}

	const padSlots: Array<{ action: ControlAction; ui: BindingSlot }> = [];
	for (const action of CONTROL_ACTIONS) {
		const row = el('div', { class: 'controls-row controls-row-pad' });
		row.appendChild(el('span', { class: 'controls-label', text: ACTION_LABELS[action] }));
		const ui = createBindingSlot({
			buttonClass: 'controls-pad-key',
			clearLabel: `Clear ${ACTION_LABELS[action]} controller binding`,
			onActivate: () => togglePadCapture(action),
			onClear: () => {
				emitPad(withPadUnbound(padStore, currentScopeKey(), action));
			},
		});
		padSlots.push({ action, ui });
		row.appendChild(ui.wrap);
		padList.appendChild(row);
	}

	function emit(): void {
		onChange(cloneLayout(layout));
	}

	function isCapturing(action: ControlAction, slot: KeySlot): boolean {
		return capturing?.action === action && capturing?.slot === slot;
	}

	function render(): void {
		for (const { action, slot, ui } of keySlots) {
			const code = layout[action][slot];
			const active = isCapturing(action, slot);
			const fullLabel = friendlyCode(code);
			const compactLabel = friendlyCode(code, { compact: true });
			syncBindingSlot(ui, {
				bound: Boolean(code),
				capturing: active,
				label: active ? 'Press key…' : compactLabel,
				title: active ? 'Press a key, or Esc to cancel' : code ? fullLabel : `Set ${SLOT_LABELS[slot]} key`,
				ariaLabel: active
					? `Press a key for ${ACTION_LABELS[action]} ${SLOT_LABELS[slot]} binding`
					: `${ACTION_LABELS[action]} ${SLOT_LABELS[slot]} key: ${code ? fullLabel : 'unbound'}`,
			});
		}
	}

	function connectedPads(): Gamepad[] {
		if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
		return [...navigator.getGamepads()].filter((pad): pad is Gamepad => !!pad?.connected);
	}

	function currentScopeKey(): string | null {
		const pad = connectedPads()[0];
		return pad ? deviceKey(pad.id) : null;
	}

	function effectivePadProfile(): PadLayout {
		return (
			selectPadProfile(
				padStore,
				connectedPads().map((pad) => pad.id)
			).profile ?? {}
		);
	}

	function updatePadHeading(): void {
		const pad = connectedPads()[0];
		const name = pad?.id.split(' (')[0].trim();
		padHeading.textContent = pad
			? `Controller buttons — ${name || 'Controller'}`
			: 'Controller buttons — default for all controllers';
	}

	function emitPad(next: PadLayoutStore): void {
		padStore = next;
		options.onPadLayoutChange?.(next);
		renderPad();
		updatePadHeading();
	}

	function renderPad(): void {
		const effective = effectivePadProfile();
		for (const { action, ui } of padSlots) {
			const bound = effective[action] !== undefined;
			const active = padCapturing === action;
			const label = friendlyPadButton(effective[action]);
			syncBindingSlot(ui, {
				bound,
				capturing: active,
				label: active ? 'Press a controller button…' : label,
				title: active ? 'Press a controller button, or Esc to cancel' : bound ? label : 'Set controller button',
			});
		}
	}

	function anyPadPressed(): boolean {
		return connectedPads().some((pad) => pad.buttons.some((btn) => btn?.pressed));
	}

	function startPadCapture(action: ControlAction): void {
		stopPadCapture();
		capturing = null;
		render();
		padCapturing = action;
		padArmed = !anyPadPressed();
		renderPad();
		padTimer = globalThis.setInterval(pollPadCapture, 50);
	}

	function pollPadCapture(): void {
		if (!padCapturing) return;
		let pressed: number | null = null;
		for (const pad of connectedPads()) {
			const index = pad.buttons.findIndex((btn) => btn?.pressed);
			if (index >= 0) {
				pressed = index;
				break;
			}
		}
		if (pressed === null) {
			padArmed = true;
			return;
		}
		if (!padArmed) return;
		const action = padCapturing;
		stopPadCapture();
		emitPad(withPadBinding(padStore, currentScopeKey(), action, pressed));
	}

	function togglePadCapture(action: ControlAction): void {
		if (padCapturing === action) {
			stopPadCapture();
			renderPad();
		} else {
			startPadCapture(action);
		}
	}

	function stopPadCapture(): void {
		if (padTimer !== undefined) globalThis.clearInterval(padTimer);
		padTimer = undefined;
		padCapturing = null;
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (padCapturing) {
			if (event.key === 'Escape') {
				event.preventDefault();
				event.stopPropagation();
				stopPadCapture();
				renderPad();
			}
			return;
		}
		if (!capturing) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Escape') {
			capturing = null;
			render();
			return;
		}
		if (!event.code || event.code === 'Space' || event.code === 'Tab') return;
		const { action, slot } = capturing;
		capturing = null;
		layout = withKeyBinding(layout, action, slot, event.code);
		render();
		emit();
	}

	function updateGamepadStatus(): void {
		updatePadHeading();
		if (!(options.gamepadsEnabled?.() ?? true)) {
			status.dataset.connected = 'false';
			statusText.title = '';
			statusText.textContent = 'Gamepad input is off.';
			return;
		}
		const connected = connectedPads();
		const pad = connected[0] ?? null;
		if (pad) {
			status.dataset.connected = 'true';
			const name = pad.id.split(' (')[0].trim() || 'Controller';
			statusText.title = pad.id;
			statusText.textContent =
				connected.length > 1 ? `${name} connected +${connected.length - 1} more` : `${name} connected`;
		} else {
			status.dataset.connected = 'false';
			statusText.title = '';
			statusText.textContent = 'No controller connected — press any button to connect';
		}
	}

	const onVisibilityChange = (): void => {
		if (!document.hidden) updateGamepadStatus();
	};
	window.addEventListener('keydown', onKeyDown, true);
	window.addEventListener('gamepadconnected', updateGamepadStatus);
	window.addEventListener('gamepaddisconnected', updateGamepadStatus);
	document.addEventListener('visibilitychange', onVisibilityChange);
	render();
	renderPad();
	updateGamepadStatus();

	return {
		setActive(active: boolean): void {
			if (active) {
				updateGamepadStatus();
				renderPad();
			}
			if (!active && capturing) {
				capturing = null;
				render();
			}
			if (!active && padCapturing) {
				stopPadCapture();
				renderPad();
			}
		},
		reset(): void {
			layout = cloneLayout(DEFAULT_LAYOUT);
			capturing = null;
			stopPadCapture();
			render();
			emit();
			emitPad(clearPadProfile(padStore, currentScopeKey()));
		},
		dispose(): void {
			stopPadCapture();
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('gamepadconnected', updateGamepadStatus);
			window.removeEventListener('gamepaddisconnected', updateGamepadStatus);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			capturing = null;
		},
	};
}
