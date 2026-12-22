// Shared player frame runtime for sidebar panel and editor tab: settings/layout
// sync, utility dock, input bindings, host events, and session runtime wiring.
import { SessionController } from '../../session/controller';
import { checkpointPlaytime } from '../../storage/indexed-db/playtime';
import { setPref } from '../../storage/indexed-db/preferences';
import { createEngine } from '../../emulators/factory';
import { emptyPadStore, type PadLayoutStore } from '../../input/gamepad-layout';
import { cloneLayout, DEFAULT_LAYOUT, type KeyboardLayout } from '../../input/keyboard-layout';
import type { PanelLifecycle } from '../../ui/lifecycle';
import { createPlayerChrome, type PlayerChromeElements } from '../ui/chrome';
import { trackPlaytime } from './playtime-sync';
import { makeWorkerHost } from '../../orca/frame/session-host';
import { prepareRomSaveLocation } from '../../saves/namespace';
import { readSettings, writeSetting } from '../../orca/frame/settings';
import { DEFAULT_SETTINGS, SettingsStore, type Settings } from '../../settings/settings';
import { confirmAndImportBatterySave } from '../ui/battery-import';
import { confirmSessionTakeover } from '../ui/takeover-dialog';
import { syncColorScheme } from '../../ui/theme';
import { isInteractiveTarget } from '../../ui/dom';
import { showToast } from '../../ui/toast';
import { createUtilityBar, mountUtilityWidget, type UtilityWidgetHandle } from '../ui/dock/utility-widget';
import type { OrcadeSessionSource } from '../../shared/protocol';
import type { RomSystem } from '../../shared/systems';
import { createPluginCommandTransport } from '../../orca/frame/command-transport';
import {
	applyControlBindings,
	boundaryCodes,
	installFrameInputBoundary,
	loadFrameLayouts,
	selectedPadButtons,
} from './input-bindings';
import { applyFrameSettings } from './settings-bindings';
import { FrameSessionRuntime, type ActiveBatteryTarget, type SessionStartPayload } from './session-runtime';
import type { PlaytimeClock } from '../../session/playtime';
import type { CommandTransport } from '../../session/command-poller';
import type { SessionView } from '../../session/controller';

export type { ActiveBatteryTarget, SessionStartPayload } from './session-runtime';

const HEARTBEAT_INTERVAL_MS = 30_000;
const PLAYTIME_INTERVAL_MS = 15_000;

/** Optional dependency overrides for {@link createPlayerFrame}, primarily for testing. */
export type PlayerFrameDeps = {
	readSettings?: () => Promise<Settings>;
	writeSetting?: (key: keyof Settings, value: Settings[keyof Settings]) => Promise<void>;
	loadLayouts?: () => Promise<{ keyboardLayout: KeyboardLayout; padLayoutStore: PadLayoutStore }>;
	savePref?: (key: string, value: unknown) => Promise<void>;
	prepareSaveLocation?: typeof prepareRomSaveLocation;
	createHost?: typeof makeWorkerHost;
	createSession?: (options: ConstructorParameters<typeof SessionController>[0]) => SessionController;
	createEngine?: typeof createEngine;
	trackPlaytime?: (sha1: string) => ReturnType<typeof trackPlaytime>;
	commandTransport?: CommandTransport;
	playtimeClock?: PlaytimeClock;
	heartbeatMs?: number;
	playtimeMs?: number;
};

/** Configuration and host callbacks for {@link createPlayerFrame}. */
export type PlayerFrameOptions = {
	source: OrcadeSessionSource;
	elements: PlayerChromeElements;
	lifecycle: PanelLifecycle;
	getActiveSystem: () => RomSystem | null;
	getActiveBatteryTarget: () => ActiveBatteryTarget | null;
	onPlay: () => void;
	onRender: () => void;
	onScheduleStage: () => void;
	onSettingsApplied?: (next: Settings, keys: (keyof Settings)[], external: boolean) => void;
	onStartFailed?: (view: SessionView | null, generation: number) => void;
	onVisible?: () => void;
	isEscapeBlocked?: () => boolean;
	deps?: PlayerFrameDeps;
};

/** Runtime handle returned by {@link createPlayerFrame}. */
export type PlayerFrame = ReturnType<typeof createPlayerFrame>;

/**
 * Create the shared player frame runtime coordinating sessions, settings, input
 * layouts, timers, host events, and the utility dock.
 *
 * @param options Frame source, DOM elements, lifecycle, and integration callbacks.
 * @returns Player frame runtime handle.
 */
export function createPlayerFrame(options: PlayerFrameOptions) {
	const { elements, lifecycle } = options;
	const provided = options.deps ?? {};
	const deps = {
		readSettings,
		writeSetting,
		loadLayouts: loadFrameLayouts,
		savePref: setPref,
		prepareSaveLocation: prepareRomSaveLocation,
		createHost: makeWorkerHost,
		createSession: (sessionOptions: ConstructorParameters<typeof SessionController>[0]) =>
			new SessionController(sessionOptions),
		createEngine,
		trackPlaytime: (sha1: string) =>
			trackPlaytime(sha1, {
				checkpoint: checkpointPlaytime,
				clock: provided.playtimeClock,
				onError: (failed) => {
					if (failed && !lifecycle.disposed) {
						showToast('Playtime could not be saved; some time may be lost.', { tone: 'error' });
					}
				},
			}),
		commandTransport: createPluginCommandTransport(),
		heartbeatMs: HEARTBEAT_INTERVAL_MS,
		playtimeMs: PLAYTIME_INTERVAL_MS,
		...provided,
	};

	let settings: Settings = { ...DEFAULT_SETTINGS };
	let settingsStore: SettingsStore | null = null;
	let keyboardLayout: KeyboardLayout = cloneLayout(DEFAULT_LAYOUT);
	let cachedBoundaryCodes: ReadonlySet<string> = boundaryCodes(keyboardLayout);
	let padLayoutStore: PadLayoutStore = emptyPadStore();
	let utilityWidget: UtilityWidgetHandle | null = null;
	let inputBoundary: ReturnType<typeof installFrameInputBoundary> | null = null;
	const utilityBar = createUtilityBar();
	elements.utilityDock.replaceChildren(utilityBar.element);

	function setKeyboardLayout(next: KeyboardLayout): void {
		keyboardLayout = next;
		cachedBoundaryCodes = boundaryCodes(next);
	}

	function applyControls(): void {
		applyControlBindings(runtime.controller, options.getActiveSystem(), keyboardLayout, padLayoutStore);
	}

	const updateSetting = async <K extends keyof Settings>(key: K, value: Settings[K]): Promise<void> => {
		await settingsStore?.set(key, value);
	};

	const chrome = createPlayerChrome({
		elements,
		lifecycle,
		getSettings: () => settings,
		onUpdateSetting: updateSetting,
		onVolumeChange: (volume) => {
			runtime.controller?.setVolume(volume);
		},
		isStarted: () => Boolean(runtime.lastView?.started),
		onPlay: options.onPlay,
		onTogglePause: () => {
			void runtime.controller?.toggleUser();
		},
		onRestart: () => {
			void runtime.controller?.restart();
		},
		onScreenshot: () => runtime.controller?.screenshot() ?? Promise.resolve(null),
		onStop: () => {
			void runtime.stopSession();
		},
		onFastForwardChanged: () => {
			utilityWidget?.syncSettings();
		},
	});

	const runtime = new FrameSessionRuntime({
		source: options.source,
		lifecycle,
		canvasBox: elements.canvasBox,
		deps: {
			prepareSaveLocation: deps.prepareSaveLocation,
			createHost: deps.createHost,
			createSession: deps.createSession,
			createEngine: deps.createEngine,
			trackPlaytime: deps.trackPlaytime,
			heartbeatMs: deps.heartbeatMs,
			playtimeMs: deps.playtimeMs,
			commandTransport: deps.commandTransport,
		},
		getSettings: () => settings,
		getEffectiveVolume: () => chrome.effectiveVolume(),
		getKeyboardLayout: () => keyboardLayout,
		getPadButtons: () => selectedPadButtons(padLayoutStore),
		confirmTakeover: (conflict) => confirmSessionTakeover(conflict, options.source),
		onRender: options.onRender,
		onScheduleStage: options.onScheduleStage,
		onStartFailed: options.onStartFailed,
	});

	function applySettings(next: Settings, keys: (keyof Settings)[], external: boolean): void {
		settings = next;
		applyFrameSettings(next, keys, external, {
			lifecycle,
			getActiveSystem: options.getActiveSystem,
			getController: () => runtime.controller,
			getChrome: () => chrome,
			getUtilityWidget: () => utilityWidget,
			onScheduleStage: options.onScheduleStage,
			onSettingsApplied: options.onSettingsApplied,
		});
	}

	async function boot(): Promise<void> {
		syncColorScheme();
		lifecycle.listen(window, 'pagehide', (event) => {
			void runtime.stopSession();
			if (!event.persisted) lifecycle.dispose();
		});

		if (typeof orca !== 'undefined') {
			const subs = [
				orca.plugin.on('orcade.state.changed', runtime.poller.acceptAgentState),
				orca.plugin.on('orcade.commands.changed', ({ sessionId }) => {
					if (sessionId === runtime.controller?.sessionId) runtime.poller.handleControl();
				}),
				orca.settings.onDidChange(() => {
					void settingsStore?.refresh().catch(() => {});
				}),
				orca.on('theme', (theme) => {
					if (theme?.colorScheme === 'light' || theme?.colorScheme === 'dark')
						syncColorScheme(theme.colorScheme);
				}),
			];
			lifecycle.add(() => subs.forEach((sub) => sub.dispose()));
			void orca.plugin
				.request('orcade.state')
				.then(runtime.poller.acceptAgentState)
				.catch(() => {});
		}

		inputBoundary = installFrameInputBoundary(
			document,
			window,
			() => cachedBoundaryCodes,
			(target) => isInteractiveTarget(target as EventTarget | null)
		);
		lifecycle.add(() => inputBoundary?.dispose());

		settings = await deps.readSettings().catch(() => ({ ...DEFAULT_SETTINGS }));
		if (lifecycle.disposed) return;
		settingsStore = new SettingsStore(
			settings,
			deps.readSettings,
			(key, value) => deps.writeSetting(key as keyof Settings, value),
			applySettings,
			(key) => {
				if (!lifecycle.disposed) showToast(`The ${key} setting could not be saved.`, { tone: 'error' });
			}
		);

		const layouts = await deps.loadLayouts().catch(() => ({
			keyboardLayout: cloneLayout(DEFAULT_LAYOUT),
			padLayoutStore: emptyPadStore(),
		}));
		if (lifecycle.disposed) return;
		setKeyboardLayout(layouts.keyboardLayout);
		padLayoutStore = layouts.padLayoutStore;

		utilityWidget = mountUtilityWidget({
			root: elements.utilityDock,
			bar: utilityBar,
			signal: lifecycle.signal,
			getSettings: () => settings,
			onSetting: updateSetting,
			onSaveSlot: (slot) => {
				void runtime.controller?.save(slot);
			},
			onLoadSlot: (slot) => {
				void runtime.controller?.load(slot);
			},
			onExportSlot: (slot) => runtime.controller?.exportState(slot) ?? Promise.resolve(null),
			onImportSlot: async (slot, data) => {
				if (runtime.controller) await runtime.controller.importState(slot, new Uint8Array(data));
			},
			onRemoveSlot: (slot) => runtime.controller?.removeState(slot) ?? Promise.resolve(),
			onExportBatterySave: () => runtime.controller?.exportBatterySave() ?? Promise.resolve(null),
			onImportBatterySave: async (data) => {
				const target = options.getActiveBatteryTarget();
				if (!target) return;
				const expectedSession = runtime.controller;
				await confirmAndImportBatterySave({
					data,
					title: target.title,
					system: target.system,
					contentId: target.contentId,
					allowStoredFallback: target.allowStoredFallback,
					loadRom: target.loadRom,
					isActiveSession: () =>
						target.allowStoredFallback
							? runtime.activeSha1 === target.contentId &&
								Boolean(runtime.lastView?.started) &&
								Boolean(runtime.controller)
							: Boolean(expectedSession) &&
								runtime.controller === expectedSession &&
								Boolean(runtime.lastView?.started),
					importActive: (payload) => runtime.controller?.importBatterySave(payload) ?? Promise.resolve(false),
				});
			},
			getKeyboardLayout: () => keyboardLayout,
			onKeyboardLayoutChange: (layout) => {
				setKeyboardLayout(layout);
				applyControls();
				void deps.savePref('keyboardLayout', layout).catch(() => {
					if (!lifecycle.disposed) showToast('Keyboard controls could not be saved.', { tone: 'error' });
				});
			},
			getPadLayoutStore: () => padLayoutStore,
			onPadLayoutChange: (store) => {
				padLayoutStore = store;
				applyControls();
				void deps.savePref('gamepadLayout', store).catch(() => {
					if (!lifecycle.disposed) showToast('Controller buttons could not be saved.', { tone: 'error' });
				});
			},
			gamepadsEnabled: () => settings.gamepads,
			isEscapeBlocked: options.isEscapeBlocked,
			getFilterSystem: options.getActiveSystem,
		});
		lifecycle.add(() => utilityWidget?.dispose());

		lifecycle.listen(window, 'gamepadconnected', applyControls);
		lifecycle.listen(window, 'gamepaddisconnected', applyControls);
		lifecycle.listen(document, 'visibilitychange', () => {
			if (document.hidden) {
				inputBoundary?.releaseAll();
				void runtime.controller?.hide();
				return;
			}
			void (async () => {
				try {
					const updated = await deps.loadLayouts();
					if (!lifecycle.disposed) {
						setKeyboardLayout(updated.keyboardLayout);
						padLayoutStore = updated.padLayoutStore;
						applyControls();
						utilityWidget?.syncControls();
					}
				} catch {
					/* Keep current layouts. */
				}
				await settingsStore?.refresh().catch(() => {});
			})();
			void runtime.controller?.show();
			runtime.poller.handleControl();
			options.onVisible?.();
		});

		chrome.syncVolumeControls();
	}

	return {
		chrome,
		poller: runtime.poller,
		playbackGate: runtime.playbackGate,
		get settings() {
			return settings;
		},
		get controller() {
			return runtime.controller;
		},
		get lastView() {
			return runtime.lastView;
		},
		get busy() {
			return runtime.busy;
		},
		get utilityWidget() {
			return utilityWidget;
		},
		boot,
		hasBoundaryCode: (code: string) => cachedBoundaryCodes.has(code),
		updateSetting,
		applyControls,
		startSession: (load: () => Promise<SessionStartPayload>, existingGeneration?: number) =>
			runtime.startSession(load, existingGeneration),
		stopSession: (cancelStartup?: boolean) => runtime.stopSession(cancelStartup),
		waitForStartup: () => runtime.waitForStartup(),
		clearView: () => runtime.clearView(),
		isSessionActiveFor: (contentId: string) => runtime.isSessionActiveFor(contentId),
	};
}
