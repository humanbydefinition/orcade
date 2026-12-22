// Shared player chrome: transport bar, volume pill, now-playing status, agent
// banner, stage overlay, and unified Space / Tab / stage-click bindings.
import type { SessionView } from '../../session/controller';
import type { PanelLifecycle } from '../../ui/lifecycle';
import type { Settings } from '../../settings/settings';
import { sessionSourceLabel } from './takeover-dialog';
import { messageOf } from '../../shared/message';
import { button } from '../../ui/controls';
import { el, must, saveScreenshotBytes } from '../../ui/dom';
import { icon } from '../../ui/icons';
import { showToast } from '../../ui/toast';

/** Visual tone applied to the player status badge. */
export type StatusTone = 'neutral' | 'success' | 'warning' | 'accent';

/** Local core state shown on the selected-game card when the system cannot start. */
export type CoreRequirementStatus = 'missing' | 'invalid' | 'unavailable';

/** Core name and status shown on the stage overlay card for an unplayable selected game. */
export type CoreRequirement = {
	name: string;
	status: CoreRequirementStatus;
};

/** Required DOM nodes that make up the shared player chrome. */
export type PlayerChromeElements = {
	stageElement: HTMLDivElement;
	canvasBox: HTMLDivElement;
	titleElement: HTMLDivElement;
	statusElement: HTMLSpanElement;
	overlayElement: HTMLDivElement;
	overlayTitle: HTMLDivElement;
	overlayText: HTMLDivElement;
	resumeButton: HTMLButtonElement;
	agentElement: HTMLDivElement;
	stageVolume: HTMLDivElement;
	stageVolumeRange: HTMLInputElement;
	stageMuteButton: HTMLButtonElement;
	transportElement: HTMLDivElement;
	utilityDock: HTMLDivElement;
};

/**
 * Query and validate all required player chrome DOM elements by ID.
 *
 * @param label Prefix used in error messages if an expected element is missing.
 * @returns Collected player chrome element references.
 */
export function queryPlayerChromeElements(label = 'Orcade'): PlayerChromeElements {
	const get = <T extends HTMLElement>(id: string): T => must<T>(id, label);
	return {
		stageElement: get('stage'),
		canvasBox: get('canvas-box'),
		titleElement: get('title'),
		statusElement: get('status'),
		overlayElement: get('overlay'),
		overlayTitle: get('overlay-title'),
		overlayText: get('overlay-text'),
		resumeButton: get('resume'),
		agentElement: get('agent'),
		stageVolume: get('stage-volume'),
		stageVolumeRange: get('volume-range'),
		stageMuteButton: get('volume-mute'),
		transportElement: get('transport'),
		utilityDock: get('utility-dock'),
	};
}

/** Dependencies and action callbacks for {@link createPlayerChrome}. */
export type PlayerChromeOptions = {
	elements: PlayerChromeElements;
	lifecycle: PanelLifecycle;
	getSettings: () => Settings;
	onUpdateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => Promise<void>;
	onVolumeChange: (volume: number) => void;
	isStarted: () => boolean;
	onPlay: () => void;
	onTogglePause: () => void;
	onRestart: () => void;
	onScreenshot: () => Promise<{ bytes: Uint8Array; fileName: string } | null>;
	onStop: () => void;
	onFastForwardChanged?: () => void;
};

/** Snapshot of cartridge and session state used to render player chrome. */
export type PlayerChromeRenderState = {
	title: string | null;
	hasCartridge: boolean;
	busy: boolean;
	view: SessionView | null;
	emptyText: string;
	emptyButtonLabel?: string;
	idleText: string;
	showIdleFailure?: boolean;
	coreRequirement?: CoreRequirement | null;
};

function coreRequirementContent(requirement: CoreRequirement): Array<Node | string> {
	const code = el('code', { class: 'overlay-code', text: requirement.name });
	if (requirement.status === 'invalid') {
		return ['The installed ', code, ' core is incompatible.\nReplace it to play this game.'];
	}
	if (requirement.status === 'unavailable') {
		return ['The ', code, ' core could not be checked.\nOpen Cores to review it.'];
	}
	return ['The ', code, " core isn't installed.\nInstall it to play this game."];
}

/** Controller handle returned by {@link createPlayerChrome}. */
export type PlayerChrome = ReturnType<typeof createPlayerChrome>;

const STAGE_CLICK_IGNORE = 'button, input, summary, a';
const SHORTCUT_INTERACTIVE = 'button, a, [role="button"], input, select, textarea, summary';

/**
 * Report whether an event target is a text-entry control or contenteditable element.
 *
 * @param target Event target to inspect.
 * @returns `true` when keystrokes should be treated as typing input.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!target || typeof target !== 'object') return false;
	const element = target as Partial<HTMLElement>;
	const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable === true;
}

function setTransportButton(node: HTMLButtonElement, name: Parameters<typeof icon>[0], label: string): void {
	node.replaceChildren(icon(name), el('span', { class: 'btn-label', text: label }));
	node.setAttribute('aria-label', label);
	node.title = label;
}

/**
 * Wire up the shared player chrome controls, volume pill, overlay, and keyboard shortcuts.
 *
 * @param options DOM elements, lifecycle handle, and playback callbacks.
 * @returns Handle for syncing chrome state, volume, and status indicators.
 */
export function createPlayerChrome(options: PlayerChromeOptions) {
	const { elements, lifecycle } = options;
	let muted = false;

	function setStatus(text: string, tone: StatusTone): void {
		elements.statusElement.textContent = text;
		elements.statusElement.dataset.tone = tone;
	}

	/** Muted by the stage pill, or silenced while fast-forwarding. */
	function effectiveVolume(): number {
		const settings = options.getSettings();
		return muted || (settings.muteWhenFastForward && settings.fastForward !== '1') ? 0 : settings.volume;
	}

	/** Keep the stage mute pill and volume slider in step. */
	function syncVolumeControls(): void {
		const settings = options.getSettings();
		const percent = Math.round(settings.volume * 100);
		elements.stageMuteButton.replaceChildren(icon(muted || settings.volume === 0 ? 'volume-x' : 'volume'));
		elements.stageMuteButton.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
		elements.stageMuteButton.title = `${muted ? 'Unmute' : 'Mute'} (volume ${percent}%)`;
		if (document.activeElement !== elements.stageVolumeRange) {
			elements.stageVolumeRange.value = String(settings.volume);
		}
	}

	function toggleMute(): void {
		muted = !muted;
		options.onVolumeChange(effectiveVolume());
		syncVolumeControls();
	}

	/** Tab cycles game speed 1x → 2x → 4x → 1x (like Space toggles pause). */
	async function cycleFastForward(): Promise<void> {
		const current = options.getSettings().fastForward;
		await options.onUpdateSetting('fastForward', current === '1' ? '2' : current === '2' ? '4' : '1');
		options.onFastForwardChanged?.();
	}

	const pauseButton = button({
		label: 'Pause',
		icon: 'pause',
		disabled: true,
		variant: 'ghost',
		ariaLabel: 'Pause',
		onClick: () => {
			if (options.isStarted()) options.onTogglePause();
			else options.onPlay();
		},
	});
	const restartButton = button({
		label: 'Restart',
		icon: 'rotate-ccw',
		disabled: true,
		variant: 'ghost',
		ariaLabel: 'Restart',
		onClick: () => options.onRestart(),
	});
	const screenshotButton = button({
		label: 'Screenshot',
		icon: 'camera',
		disabled: true,
		variant: 'ghost',
		ariaLabel: 'Screenshot',
		title: 'Save screenshot (PNG)',
		onClick: async () => {
			const out = await options.onScreenshot();
			if (!out) {
				showToast('No frame is available yet.', { tone: 'error' });
				return;
			}
			try {
				const saved = await saveScreenshotBytes(
					out.bytes,
					out.fileName,
					options.getSettings().screenshotFolder
				);
				if (saved.status === 'saved')
					showToast(`Screenshot saved — ${saved.path ?? out.fileName}`, { tone: 'success' });
				else if (saved.status === 'downloaded')
					showToast(`Screenshot downloaded — ${out.fileName}`, { tone: 'success' });
			} catch (error) {
				showToast(messageOf(error), { tone: 'error' });
			}
		},
	});
	screenshotButton.dataset.screenshot = 'true';
	const stopButton = button({
		label: 'Stop',
		icon: 'stop',
		disabled: true,
		variant: 'danger',
		ariaLabel: 'Stop',
		onClick: () => options.onStop(),
	});
	elements.transportElement.replaceChildren(pauseButton, restartButton, screenshotButton, stopButton);

	lifecycle.listen(elements.stageMuteButton, 'click', toggleMute);
	// Blur slider on pointer leave (or pointerup after drag) so :focus-within does not pin the pill open.
	const blurVolumeIfOutside = (clientX: number, clientY: number): void => {
		const rect = elements.stageVolume.getBoundingClientRect();
		if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) return;
		const active = document.activeElement as HTMLElement | null;
		if (active && typeof active.blur === 'function' && elements.stageVolume.contains(active)) active.blur();
	};
	lifecycle.listen(elements.stageVolume, 'pointerleave', (event) => {
		if (event.buttons === 0) blurVolumeIfOutside(event.clientX, event.clientY);
	});
	lifecycle.listen(window, 'pointerup', (event) => blurVolumeIfOutside(event.clientX, event.clientY));
	lifecycle.listen(elements.stageVolumeRange, 'input', () => {
		const value = Number(elements.stageVolumeRange.value);
		if (value > 0) muted = false;
		void options.onUpdateSetting('volume', value);
		syncVolumeControls();
	});

	lifecycle.listen(elements.stageElement, 'click', (event) => {
		if ((event.target as Element | null)?.closest?.(STAGE_CLICK_IGNORE)) return;
		elements.canvasBox.querySelector('canvas')?.focus();
	});

	lifecycle.listen(document, 'keydown', (event) => {
		const target = event.target as Element | null;
		if (isTypingTarget(target) || event.metaKey || event.ctrlKey || event.altKey) return;
		if (target?.closest?.(SHORTCUT_INTERACTIVE) || !options.isStarted()) return;
		if (event.code === 'Space') {
			event.preventDefault();
			options.onTogglePause();
		} else if (event.code === 'Tab') {
			event.preventDefault();
			if (!event.repeat) void cycleFastForward();
		}
	});

	function showOverlay(
		title: string,
		text: string | readonly (Node | string)[],
		buttonLabel: string | null,
		disabled = false
	): void {
		elements.overlayElement.classList.remove('hidden');
		elements.overlayTitle.textContent = title;
		if (typeof text === 'string') elements.overlayText.textContent = text;
		else elements.overlayText.replaceChildren(...text);
		elements.resumeButton.hidden = buttonLabel === null;
		if (buttonLabel !== null) elements.resumeButton.textContent = buttonLabel;
		elements.resumeButton.disabled = disabled || buttonLabel === null;
	}

	function render(state: PlayerChromeRenderState): void {
		const started = Boolean(state.view?.started);
		const paused = Boolean(state.view?.paused);
		const agentBlocked = Boolean(state.view?.agentBlocked);
		const title = state.title ?? 'No cartridge';

		elements.titleElement.textContent = title;
		elements.titleElement.title = title;

		setStatus(
			state.busy
				? 'Loading'
				: agentBlocked
					? 'Agent needs you'
					: paused
						? 'Paused'
						: started
							? 'Playing'
							: 'Idle',
			state.busy ? 'accent' : agentBlocked ? 'warning' : paused ? 'accent' : started ? 'success' : 'neutral'
		);

		const canPlay = !started && !state.busy && state.hasCartridge;
		pauseButton.disabled = state.busy || (!started && !canPlay);
		setTransportButton(
			pauseButton,
			canPlay || paused ? 'play' : 'pause',
			canPlay ? 'Play' : paused ? 'Resume' : 'Pause'
		);
		restartButton.disabled = !started || state.busy;
		syncVolumeControls();
		screenshotButton.disabled = !started || state.busy;
		stopButton.disabled = !started || state.busy;

		const heldByAgent = agentBlocked && state.view?.pausedBy === 'agent';
		elements.agentElement.classList.toggle('hidden', !heldByAgent);
		elements.agentElement.textContent = heldByAgent ? 'An agent needs you. The game is holding.' : '';

		if (!state.hasCartridge) {
			showOverlay('No cartridge', state.emptyText, state.emptyButtonLabel ?? null);
		} else if (state.busy) {
			showOverlay(title, 'Loading the cartridge…', 'Play', true);
		} else if (!started) {
			if (state.coreRequirement) {
				showOverlay(title, coreRequirementContent(state.coreRequirement), 'Open Cores');
			} else {
				const conflict =
					state.showIdleFailure && state.view?.reason === 'already-playing' ? state.view.conflict : undefined;
				const overlayTitle = conflict ? 'Already playing' : title;
				const overlayText = conflict
					? `“${conflict.title}” is already playing in ${sessionSourceLabel(conflict.source)}. Stop it there, or try again once it stops.`
					: (state.showIdleFailure && state.view?.error) || state.idleText;
				showOverlay(overlayTitle, overlayText, conflict ? 'Try again' : 'Play');
			}
		} else if (paused) {
			showOverlay(
				heldByAgent ? 'Agent needs you' : 'Paused',
				heldByAgent
					? 'The game is holding until you answer. Resume when you are ready.'
					: 'Resume when you want to play.',
				'Resume'
			);
		} else {
			elements.overlayElement.classList.add('hidden');
		}
	}

	return { effectiveVolume, syncVolumeControls, toggleMute, cycleFastForward, setStatus, render };
}
