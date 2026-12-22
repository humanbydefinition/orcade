// One player frame's session lifecycle: each start attempt creates and owns a
// fresh SessionController, timers are tied to that controller, and stop
// coalesces teardown while waiting for pending startup or end work.
import { createCommandPoller, type CommandPoller, type CommandTransport } from '../../session/command-poller';
import { SessionController, type SessionOptions, type SessionView } from '../../session/controller';
import { blockerKeyOf, stateNeedsPerson } from '../../session/agent-state';
import { PlaybackGate } from '../../session/playback-gate';
import type { PlaytimeTracker } from '../../session/playtime';
import type { RomInfo } from '../../shared/rom';
import type { OrcadeSessionConflict, OrcadeSessionSource } from '../../shared/protocol';
import type { RomSystem } from '../../shared/systems';
import type { Settings } from '../../settings/settings';
import type { KeyboardLayout } from '../../input/keyboard-layout';
import type { PanelLifecycle } from '../../ui/lifecycle';
import { messageOf } from '../../shared/message';
import { showToast } from '../../ui/toast';
import { controlsFor } from '../../input/keyboard-layout';
import { filterSettingKeyForSystem } from '../../settings/filter-keys';
import type { makeWorkerHost } from '../../orca/frame/session-host';
import type { createEngine } from '../../emulators/factory';

/** Cartridge data and metadata returned by a session loader to start emulation. */
export type SessionStartPayload = {
	sessionId: string;
	bytes: ArrayBuffer | Blob;
	rom: RomInfo;
	sha1: string;
	system: RomSystem;
	displayName: string;
	onStarted?: () => Promise<void> | void;
};

/** Target cartridge information used when importing a battery save. */
export type ActiveBatteryTarget = {
	title: string;
	system: RomSystem;
	contentId: string;
	allowStoredFallback?: boolean;
	/** Load the library ROM when a Nintendo DS save is imported without a session. */
	loadRom?: () => Promise<ArrayBuffer | null>;
};

/** Adapter dependencies owned by the frame composition root. */
export type FrameSessionRuntimeDeps = {
	prepareSaveLocation: (args: { sha1: string; system: RomSystem }) => Promise<{
		persist: boolean;
		namespace: string;
	}>;
	createHost: typeof makeWorkerHost;
	createSession: (options: SessionOptions) => SessionController;
	createEngine: typeof createEngine;
	trackPlaytime: (sha1: string) => PlaytimeTracker;
	heartbeatMs: number;
	playtimeMs: number;
	commandTransport?: CommandTransport;
};

/** Configuration and callbacks supplied by the player frame to its runtime. */
export type FrameSessionRuntimeOptions = {
	source: OrcadeSessionSource;
	lifecycle: PanelLifecycle;
	canvasBox: HTMLElement;
	deps: FrameSessionRuntimeDeps;
	playbackGate?: PlaybackGate;
	getSettings: () => Settings;
	getEffectiveVolume: () => number;
	getKeyboardLayout: () => KeyboardLayout;
	getPadButtons: () => Record<string, number> | undefined;
	confirmTakeover: (conflict: OrcadeSessionConflict) => Promise<boolean>;
	onRender: () => void;
	onScheduleStage: () => void;
	onStartFailed?: (view: SessionView | null, generation: number) => void;
};

/** Owns one frame's active controller, session timers, command poller, and startup gate. */
export class FrameSessionRuntime {
	/** Monotonic startup generation gate for this frame. */
	readonly playbackGate: PlaybackGate;
	/** Command queue poller bound to the active controller. */
	readonly poller: CommandPoller;
	private currentController: SessionController | null = null;
	private currentSha1: string | null = null;
	private currentView: SessionView | null = null;
	private busyState = false;
	private busyGeneration: number | null = null;
	private stopping: Promise<void> | null = null;
	private starting: Promise<void> | null = null;
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private playtimeTimer: ReturnType<typeof setInterval> | null = null;

	constructor(private readonly options: FrameSessionRuntimeOptions) {
		this.playbackGate = options.playbackGate ?? new PlaybackGate();
		this.poller = createCommandPoller({
			getSession: () => this.currentController,
			isStarted: () => Boolean(this.currentView?.started),
			onQuit: () => this.stopSession(),
			transport: options.deps.commandTransport,
		});
		options.lifecycle.add(() => this.clearSessionTimers());
	}

	/** Active session controller, or null when idle/starting. */
	get controller(): SessionController | null {
		return this.currentController;
	}

	/** Last emitted session view, or null when cleared. */
	get lastView(): SessionView | null {
		return this.currentView;
	}

	/** Whether a start attempt is in flight. */
	get busy(): boolean {
		return this.busyState;
	}

	/** Content hash of the attached session, or null while idle. */
	get activeSha1(): string | null {
		return this.currentSha1;
	}

	private clearSessionTimers(): void {
		if (this.heartbeatTimer !== null) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
		if (this.playtimeTimer !== null) {
			clearInterval(this.playtimeTimer);
			this.playtimeTimer = null;
		}
	}

	private startSessionTimers(session: SessionController): void {
		this.clearSessionTimers();
		this.heartbeatTimer = setInterval(() => {
			if (this.currentController !== session) {
				this.clearSessionTimers();
				return;
			}
			void session.heartbeat();
			this.poller.handleControl();
		}, this.options.deps.heartbeatMs);
		this.playtimeTimer = setInterval(() => {
			if (this.currentController !== session) {
				this.clearSessionTimers();
				return;
			}
			void session.checkpointPlaytime();
		}, this.options.deps.playtimeMs);
	}

	/**
	 * Stop the active session, preferably cancelling in-flight startup. Concurrent
	 * calls share one teardown promise.
	 *
	 * @param cancelStartup Whether to invalidate an in-flight startup generation.
	 * @returns Promise resolving after teardown finishes.
	 */
	async stopSession(cancelStartup = true): Promise<void> {
		if (cancelStartup) this.playbackGate.cancel();
		if (this.stopping) return this.stopping;
		const current = this.currentController;
		this.currentController = null;
		this.currentSha1 = null;
		this.currentView = null;
		this.clearSessionTimers();
		this.poller.resetSession(null);
		this.stopping = (async () => {
			await current?.end().catch(() => {});
			if (!this.currentController) {
				this.options.canvasBox.replaceChildren();
				if (!this.options.lifecycle.disposed) {
					this.options.onRender();
					this.options.onScheduleStage();
				}
			}
		})();
		try {
			await this.stopping;
		} finally {
			this.stopping = null;
		}
	}

	/**
	 * Run one start attempt. Each attempt owns a fresh controller and host; a
	 * failed or stale attempt tears its own controller down, and a later call
	 * creates a new controller rather than reusing the failed one.
	 *
	 * @param load Loader returning the cartridge payload and session metadata.
	 * @param existingGeneration Optional generation token already claimed by a game switch.
	 */
	async startSession(load: () => Promise<SessionStartPayload>, existingGeneration?: number): Promise<void> {
		const { options } = this;
		if (this.busyState || options.lifecycle.disposed) return;
		const generation = existingGeneration ?? this.playbackGate.begin();
		if (!this.playbackGate.isCurrent(generation)) return;
		this.busyState = true;
		this.busyGeneration = generation;
		options.onRender();
		const run = (async () => {
			try {
				await this.stopping;
				if (!this.playbackGate.isCurrent(generation) || options.lifecycle.disposed) return;
				const payload = await load();
				if (!this.playbackGate.isCurrent(generation) || options.lifecycle.disposed) return;
				const { persist, namespace } = await options.deps.prepareSaveLocation({
					sha1: payload.sha1,
					system: payload.system,
				});
				if (!this.playbackGate.isCurrent(generation) || options.lifecycle.disposed) return;

				const settings = options.getSettings();
				let session: SessionController | null = null;
				const host = options.deps.createHost({
					source: options.source,
					signal: options.lifecycle.signal,
					onState: this.poller.acceptAgentState,
					confirmTakeover: (conflict) => options.confirmTakeover(conflict),
					onRevoked: () => {
						if (session && this.currentController === session) void this.stopSession(false);
					},
				});

				session = options.deps.createSession({
					sessionId: payload.sessionId,
					rom: payload.rom,
					sha1: payload.sha1,
					playtime: options.deps.trackPlaytime(payload.sha1),
					displayName: payload.displayName,
					autoPause: settings.autoPause,
					autoResume: settings.autoResume,
					autoSave: settings.autoSave,
					autoLoad: settings.autoLoad,
					fastForward: Number(settings.fastForward),
					displayFilter: settings[filterSettingKeyForSystem(payload.system)],
					persistenceWarning: persist
						? undefined
						: 'Saves are temporary and will be lost when the game stops.',
					host,
					engineFactory: () =>
						options.deps.createEngine(payload.system, options.canvasBox, {
							rom: payload.bytes,
							namespace,
							volume: options.getEffectiveVolume(),
							gamepads: settings.gamepads,
							persist,
							controls: controlsFor(payload.system, options.getKeyboardLayout()),
							padButtons: options.getPadButtons(),
						}),
					onChange: (view) => {
						if (this.currentController !== session) return;
						this.currentView = view;
						options.onRender();
					},
				});
				this.currentController = session;
				this.currentSha1 = payload.sha1;
				this.poller.resetSession(session.sessionId);
				if (document.hidden) void session.hide();
				const snapshot = this.poller.getAgentSnapshot();
				if (snapshot) {
					void session.handleAgent(
						stateNeedsPerson(snapshot) ? 'blocked' : 'done',
						blockerKeyOf(snapshot) ?? undefined
					);
				}

				const started = await session.start();
				const stale = !this.playbackGate.isCurrent(generation) || options.lifecycle.disposed;
				if (stale || !started) {
					if (this.currentController === session) {
						this.currentController = null;
						this.currentSha1 = null;
					}
					this.clearSessionTimers();
					await session.end().catch(() => {});
					if (!stale) options.onStartFailed?.(this.currentView, generation);
					return;
				}
				if (this.currentController !== session) return;
				this.startSessionTimers(session);
				this.poller.handleControl();
				requestAnimationFrame(() => {
					if (this.currentController === session && this.playbackGate.isCurrent(generation)) {
						options.canvasBox.querySelector('canvas')?.focus();
					}
				});
				try {
					await payload.onStarted?.();
				} catch {
					/* Best-effort play history. */
				}
				options.onScheduleStage();
			} catch (error) {
				if (this.playbackGate.isCurrent(generation) && !options.lifecycle.disposed) {
					if (!this.currentView?.started) {
						this.currentView = {
							started: false,
							paused: false,
							pausedBy: null,
							agentBlocked: false,
							slots: [],
							autoSlot: null,
							error: messageOf(error),
						};
					}
					showToast(messageOf(error), { tone: 'error' });
				}
			} finally {
				if (this.busyGeneration === generation) {
					this.busyState = false;
					this.busyGeneration = null;
					if (this.playbackGate.isCurrent(generation) && !options.lifecycle.disposed) options.onRender();
				}
				options.onScheduleStage();
			}
		})();
		this.starting = run;
		try {
			await run;
		} finally {
			if (this.starting === run) this.starting = null;
		}
	}

	/** Wait for the current startup attempt, if any, to settle. */
	async waitForStartup(): Promise<void> {
		await this.starting?.catch(() => {});
	}

	/** Clear the last emitted view without stopping the controller. */
	clearView(): void {
		this.currentView = null;
	}

	/**
	 * Check whether a content ID currently has a started session in this frame.
	 *
	 * @param contentId Content hash to check.
	 * @returns `true` when this frame owns a started session for the content.
	 */
	isSessionActiveFor(contentId: string): boolean {
		return this.currentSha1 === contentId && Boolean(this.currentView?.started) && Boolean(this.currentController);
	}
}

/**
 * Construct one frame session runtime.
 *
 * @param options Frame session adapters and callbacks.
 * @returns New frame session runtime.
 */
export function createFrameSessionRuntime(options: FrameSessionRuntimeOptions): FrameSessionRuntime {
	return new FrameSessionRuntime(options);
}
