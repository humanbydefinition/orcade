// Session logic for the player, kept free of DOM and vendor-SDK imports so it
// can be tested with a fake engine. Entry modules supply the real engine and host.
import type { BatterySaveInfo, ControlKeyMap, EngineSlot, GameEngine } from '../emulators/engine';
import { AUTO_SLOT } from '../saves/slots';
import { messageOf } from '../shared/message';
import type { OrcadeSessionSource } from '../shared/protocol';
import type { RomInfo } from '../shared/rom';
import type { RomSystem } from '../shared/systems';
import {
	applyHiddenHold,
	applyUserPause,
	clearHiddenHold,
	clearUserHolds,
	desiredPauseOwner,
	toggleUserHold,
	transitionAgentWait,
	type PauseHoldState,
} from './pause-policy';
import type { PlaytimeTracker } from './playtime';
import {
	captureScreenshotFile,
	exportBatteryFile,
	exportStateFile,
	importBatteryFile,
	importStateFile,
	loadSlot,
	removeSlot,
	saveSlot,
} from './save-operations';

/** Payload sent to the session host when registering a newly started game session. */
export type BeginInput = {
	sessionId: string;
	romHash: string;
	title: string;
	system: RomSystem;
};

/** Payload sent to the session host when reporting pause or agent-blocked state changes. */
export type UpdateInput = {
	sessionId: string;
	paused?: boolean;
	agentBlocked?: boolean;
};

/** Outcome returned by {@link SessionHost.begin}, indicating success or an active conflict. */
export type BeginResult = { status: 'begun' } | { status: 'conflict'; title: string; source: OrcadeSessionSource };

/** Host transport interface for registering, updating, ending, and failing a game session. */
export type SessionHost = {
	begin(input: BeginInput, signal?: AbortSignal): Promise<BeginResult | void>;
	update(input: UpdateInput): Promise<void>;
	end(sessionId: string): Promise<void>;
	fail(sessionId: string): Promise<void>;
};

/** Metadata describing another active frame currently holding the lease for a ROM. */
export type SessionConflictInfo = {
	title: string;
	source: OrcadeSessionSource;
};

/** Snapshot of session status, save slots, errors, and conflicts emitted to the UI. */
export type SessionView = {
	started: boolean;
	paused: boolean;
	pausedBy: string | null;
	agentBlocked: boolean;
	slots: EngineSlot[];
	autoSlot: EngineSlot | null;
	batterySave?: BatterySaveInfo | null;
	error?: string;
	reason?: string;
	conflict?: SessionConflictInfo;
};

/** Configuration and collaborators required to construct a {@link SessionController}. */
export type SessionOptions = {
	sessionId: string;
	rom: RomInfo;
	/** Full content hash (SHA-1) used for the one-live-session lease. */
	sha1: string;
	displayName: string;
	autoPause: boolean;
	autoResume: boolean;
	autoSave: boolean;
	autoLoad: boolean;
	/** Game speed multiplier (1, 2, or 4), applied on start and live. */
	fastForward?: number;
	/** Display filter preset id ('off' or unknown means none), applied on start and live. */
	displayFilter?: string;
	persistenceWarning?: string;
	host: SessionHost;
	engineFactory: () => Promise<GameEngine>;
	onChange?: (view: SessionView) => void;
	playtime?: PlaytimeTracker;
};

/** Coordinates emulator lifecycle, pause holds, saves, display settings, and host sync for one game session. */
export class SessionController {
	private engine: GameEngine | null = null;
	private started = false;
	private destroyed = false;
	private agentBlocked = false;
	private blockerKey: string | null = null;
	private holds: PauseHoldState = { userHold: false, agentHold: false, hidden: false };
	private lastError: string | undefined;
	private conflict: SessionConflictInfo | undefined;
	private starting: Promise<boolean> | null = null;
	private beginAbort: AbortController | null = null;
	private ending: Promise<void> | null = null;
	private restarting: Promise<void> | null = null;
	private saveTail: Promise<void> = Promise.resolve();
	private updateTail: Promise<void> = Promise.resolve();
	private filterRequest = 0;

	constructor(private readonly options: SessionOptions) {}

	/** Unique identifier for this game session. */
	get sessionId(): string {
		return this.options.sessionId;
	}

	/**
	 * Apply live updates to mutable session behavior options.
	 *
	 * @param patch - Subset of auto-pause, auto-resume, auto-save, or fast-forward options to update.
	 */
	updateOptions(patch: Partial<Pick<SessionOptions, 'autoPause' | 'autoResume' | 'autoSave' | 'fastForward'>>): void {
		if (patch.fastForward !== undefined) this.setFastForward(patch.fastForward);
		Object.assign(this.options, patch);
	}

	/**
	 * Claim the host lease, initialize and start the emulator engine, and load the auto-save slot if configured.
	 *
	 * @returns `true` if the session started cleanly, or `false` on conflict, abort, or error.
	 */
	start(): Promise<boolean> {
		if (this.destroyed) return Promise.resolve(false);
		// A controller represents one startup attempt. Concurrent calls share the
		// same promise; the frame creates a fresh controller for a retry.
		if (this.starting) return this.starting;
		if (this.started) return Promise.resolve(true);
		this.starting = this.startSession();
		return this.starting;
	}

	private async startSession(): Promise<boolean> {
		const beginAbort = new AbortController();
		this.beginAbort = beginAbort;
		try {
			const begun = await this.options.host.begin(
				{
					sessionId: this.options.sessionId,
					romHash: this.options.sha1,
					title: this.options.displayName,
					system: this.options.rom.system,
				},
				beginAbort.signal
			);
			if (this.destroyed) return false;
			if (begun?.status === 'conflict') {
				this.conflict = { title: begun.title, source: begun.source };
				this.lastError = `“${begun.title}” is already playing.`;
				this.emit('already-playing');
				return false;
			}
			this.conflict = undefined;
		} catch (error) {
			if (this.destroyed || (error instanceof Error && error.name === 'AbortError')) return false;
			this.lastError = messageOf(error);
			this.emit();
			return false;
		} finally {
			if (this.beginAbort === beginAbort) this.beginAbort = null;
		}

		try {
			if (this.destroyed) return false;
			this.engine = await this.options.engineFactory();
			if (this.destroyed) return false;
			await this.engine.start();
			if (this.options.fastForward) this.engine.setFastForward(this.options.fastForward);
			let startupError: string | undefined;
			if (this.options.displayFilter && this.options.displayFilter !== 'off') {
				const applied = (await this.engine.setDisplayFilter?.(this.options.displayFilter)) ?? true;
				if (this.destroyed) return false;
				if (!applied) startupError = 'The display filter could not be applied.';
			}
			if (this.destroyed) return false;
			if (this.options.autoLoad) await this.engine.load(AUTO_SLOT);
			this.syncPause();
			const announcedPause = Boolean(this.engine.pausedBy);
			const announcedBlocked = this.agentBlocked;
			await this.options.host.update({
				sessionId: this.options.sessionId,
				paused: announcedPause,
				agentBlocked: announcedBlocked,
			});
			if (this.destroyed) return false;
			this.started = true;
			this.lastError = startupError;
			this.syncPause();
			if (announcedPause !== Boolean(this.engine.pausedBy) || announcedBlocked !== this.agentBlocked) {
				await this.update();
			}
			if (this.destroyed) return false;
			if (this.holds.agentHold && this.options.autoSave) await this.saveAuto();
			if (this.destroyed) return false;
			this.emit();
			return true;
		} catch (error) {
			this.lastError = messageOf(error);
			await this.options.host.fail(this.options.sessionId).catch(() => {});
			await this.engine?.destroy().catch(() => {});
			this.engine = null;
			this.started = false;
			this.emit('engine-failed');
			return false;
		}
	}

	/**
	 * React to an agent status transition, pausing or resuming the session according to auto-pause settings.
	 *
	 * @param state - Agent status (`'blocked'`, `'waiting'`, `'done'`, or `'working'`).
	 * @param title - Optional blocker identity key used to distinguish new waits from repeated updates.
	 */
	async handleAgent(state: string, title?: string): Promise<void> {
		const transition = transitionAgentWait({
			agentBlocked: this.agentBlocked,
			blockerKey: this.blockerKey,
			holds: this.holds,
			state,
			key: title,
			autoPause: this.options.autoPause,
			autoResume: this.options.autoResume,
		});
		this.blockerKey = transition.blockerKey;
		if (!transition.changed) return;
		this.agentBlocked = transition.agentBlocked;
		this.holds = transition.holds;
		if (!this.started || !this.engine || this.destroyed) return;
		this.syncPause();
		if (transition.newHold && this.options.autoSave) await this.saveAuto();
		await this.update();
	}

	/** Toggle the user pause hold, clearing any active user or agent hold when paused. */
	async toggleUser(): Promise<void> {
		if (!this.engine) return;
		this.holds = toggleUserHold(this.holds);
		this.syncPause();
		await this.update();
	}

	/** Place an explicit user pause hold on the session and notify the host. */
	async pauseUser(): Promise<void> {
		if (!this.engine) return;
		this.holds = applyUserPause(this.holds);
		this.syncPause();
		await this.update();
	}

	/** Clear user and agent pause holds, resume if visible, and notify the host. */
	async resumeUser(): Promise<void> {
		if (!this.engine) return;
		this.holds = clearUserHolds(this.holds);
		this.syncPause();
		await this.update();
	}

	/**
	 * Save the current emulator state into a numbered slot.
	 *
	 * @param slot - Target save slot index.
	 */
	async save(slot: number): Promise<void> {
		if (!this.engine || this.destroyed) return;
		try {
			await this.enqueueEngineOp((engine) => saveSlot(engine, slot));
			this.lastError = undefined;
		} catch (error) {
			this.lastError = messageOf(error);
		}
		this.emit();
	}

	/**
	 * Load a previously saved emulator state from a numbered slot.
	 *
	 * @param slot - Source save slot index.
	 */
	async load(slot: number): Promise<void> {
		if (!this.engine || this.destroyed) return;
		try {
			await this.enqueueEngineOp((engine) => loadSlot(engine, slot));
			this.lastError = undefined;
		} catch (error) {
			this.lastError = messageOf(error);
		}
		this.emit();
	}

	/**
	 * Delete a stored save state from a numbered slot.
	 *
	 * @param slot - Save slot index to delete.
	 */
	async removeState(slot: number): Promise<void> {
		if (!this.engine || this.destroyed) return;
		try {
			await this.enqueueEngineOp((engine) => removeSlot(engine, slot));
			this.lastError = undefined;
		} catch (error) {
			this.lastError = messageOf(error);
		}
		this.emit();
	}

	/**
	 * Export raw core state bytes with a RetroArch-style file name.
	 *
	 * @param slot - Save slot index to export.
	 * @returns Download bytes and suggested file name, or `null` if the slot is empty or export fails.
	 */
	async exportState(slot: number): Promise<{ bytes: Uint8Array; fileName: string } | null> {
		if (!this.engine || this.destroyed) return null;
		try {
			const out = await this.enqueueEngineOp((engine) => exportStateFile(engine, slot, this.options.displayName));
			if (!out) {
				this.lastError = 'This slot is empty.';
				this.emit();
				return null;
			}
			return out;
		} catch (error) {
			this.lastError = messageOf(error);
			this.emit();
			return null;
		}
	}

	/**
	 * Import a state file from another machine into one slot. Supports RetroArch
	 * states (plain or RZIP-compressed), desktop mGBA PNG states, desktop Snes9x gzip
	 * snapshots, native melonDS states, and Orcade exports. The slot changes only if the core accepts it.
	 *
	 * @param slot - Destination save slot index.
	 * @param fileBytes - Raw bytes of the uploaded save-state file.
	 * @returns `true` if the core accepted and stored the imported state.
	 */
	async importState(slot: number, fileBytes: Uint8Array): Promise<boolean> {
		if (!this.engine || this.destroyed) return false;
		let imported: boolean;
		try {
			imported = await this.enqueueEngineOp((engine) =>
				importStateFile(engine, slot, fileBytes, this.options.rom.system)
			);
		} catch (error) {
			this.lastError = messageOf(error);
			this.emit();
			return false;
		}
		this.lastError = imported
			? undefined
			: 'This saved state does not fit this game or core version. The slot was not changed.';
		this.emit();
		return imported;
	}

	/**
	 * Export the current battery-save (SRAM) bytes for download, named after the game.
	 *
	 * @returns Download bytes and file name, or `null` if no battery save exists or export fails.
	 */
	async exportBatterySave(): Promise<{ bytes: Uint8Array; fileName: string } | null> {
		if (!this.engine || this.destroyed) return null;
		try {
			const out = await this.enqueueEngineOp((engine) =>
				exportBatteryFile(engine, this.options.displayName, this.options.rom.system)
			);
			if (!out) {
				this.lastError = 'No battery save yet. Save in-game first.';
				this.emit();
				return null;
			}
			this.lastError = undefined;
			this.emit();
			return out;
		} catch (error) {
			this.lastError = messageOf(error);
			this.emit();
			return null;
		}
	}

	/**
	 * Validate and import a raw battery save (`.sav` / `.srm`) into the running
	 * core and OPFS, clearing any stale auto-save state and resetting the game.
	 *
	 * @param fileBytes - Raw bytes of the battery save file to import.
	 * @returns `true` if validation and import succeeded.
	 */
	async importBatterySave(fileBytes: Uint8Array): Promise<boolean> {
		if (!this.engine || this.destroyed) return false;
		try {
			await this.enqueueEngineOp((engine) => importBatteryFile(engine, fileBytes, this.options.rom.system));
		} catch (error) {
			this.lastError = messageOf(error);
			this.emit();
			return false;
		}
		this.lastError = undefined;
		this.syncPause();
		this.emit();
		return true;
	}

	/**
	 * Capture the current frame (including active display filter, if any) as a PNG download payload.
	 *
	 * @returns PNG bytes and timestamped file name, or `null` if no frame is available or capture fails.
	 */
	async screenshot(): Promise<{ bytes: Uint8Array; fileName: string } | null> {
		if (!this.engine || this.destroyed) return null;
		try {
			const out = await captureScreenshotFile(this.engine, this.options.displayName, this.options.displayFilter);
			if (!out) {
				this.lastError = 'No frame is available yet.';
				this.emit();
				return null;
			}
			return out;
		} catch (error) {
			this.lastError = messageOf(error);
			this.emit();
			return null;
		}
	}

	/**
	 * Wait for pending save operations, reset the running emulator core, and resync pause state.
	 *
	 * @returns Promise that resolves when the restart finishes.
	 */
	async restart(): Promise<void> {
		if (!this.engine || this.destroyed) return;
		if (this.restarting) return this.restarting;
		const engine = this.engine;
		this.options.playtime?.setRunning(false);
		void this.options.playtime?.checkpoint();
		this.restarting = (async () => {
			try {
				await this.saveTail;
				await engine.restart();
				this.lastError = undefined;
			} catch (error) {
				this.lastError = messageOf(error);
			}
			this.syncPause();
			if (!this.destroyed) await this.update();
		})();
		try {
			await this.restarting;
		} finally {
			this.restarting = null;
			this.syncPause();
		}
	}

	/**
	 * Set the output audio volume on the active engine.
	 *
	 * @param value - Linear volume gain in the range `[0, 1]`.
	 */
	setVolume(value: number): void {
		this.engine?.setVolume(value);
	}

	/**
	 * Apply a display filter preset ID (`'off'` clears the filter) to the running engine.
	 *
	 * @param id - Display filter preset identifier.
	 * @returns `true` if applied (or superseded/unstarted), or `false` if the engine rejected it.
	 */
	async setDisplayFilter(id: string): Promise<boolean> {
		const request = ++this.filterRequest;
		this.options.displayFilter = id;
		const engine = this.engine;
		if (!engine) return true;
		const applied = (await engine.setDisplayFilter?.(id)) ?? true;
		if (this.destroyed || this.engine !== engine || request !== this.filterRequest) return true;
		if (!applied) {
			this.lastError = 'The display filter could not be applied.';
			this.emit();
		} else if (this.lastError === 'The display filter could not be applied.') {
			this.lastError = undefined;
			this.emit();
		}
		return applied;
	}

	/**
	 * Set the emulation speed multiplier to `1`, `2`, or `4`, clamping out-of-range values to the nearest tier.
	 *
	 * @param multiplier - Requested speed multiplier.
	 */
	setFastForward(multiplier: number): void {
		const value = multiplier >= 4 ? 4 : multiplier >= 2 ? 2 : 1;
		this.options.fastForward = value;
		this.engine?.setFastForward(value);
	}

	/**
	 * Apply rebound keyboard and optional gamepad mappings to the running engine.
	 *
	 * @param controls - Control map containing keyboard codes and optional gamepad button indices.
	 */
	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void {
		this.engine?.setControls(controls);
	}

	/** Pause the session due to frame invisibility, auto-saving first if configured. */
	async hide(): Promise<void> {
		if (this.holds.hidden) return;
		this.holds = applyHiddenHold(this.holds);
		if (!this.engine || !this.started) return;
		this.syncPause();
		if (this.options.autoSave) await this.saveAuto();
		await this.update();
	}

	/** Clear the visibility pause hold when the frame becomes visible again. */
	async show(): Promise<void> {
		if (!this.holds.hidden) return;
		this.holds = clearHiddenHold(this.holds);
		if (!this.engine || !this.started) return;
		this.syncPause();
		await this.update();
	}

	/** Send a silent keep-alive state update to the session host without emitting a UI change event. */
	async heartbeat(): Promise<void> {
		if (!this.started || !this.engine) return;
		await this.update(false);
	}

	/** Flush accumulated session playtime to persistent storage if a tracker is configured. */
	async checkpointPlaytime(): Promise<void> {
		await this.options.playtime?.checkpoint();
	}

	/**
	 * Gracefully tear down the session: abort startup, checkpoint playtime, auto-save, release the host lease, and destroy the engine.
	 *
	 * @returns Promise that resolves once teardown is complete.
	 */
	end(): Promise<void> {
		if (this.ending) return this.ending;
		this.options.playtime?.setRunning(false);
		this.destroyed = true;
		this.beginAbort?.abort();
		this.ending = this.endSession();
		return this.ending;
	}

	private async endSession(): Promise<void> {
		await this.starting?.catch(() => false);
		await this.options.playtime?.checkpoint();
		await this.restarting;
		if (this.started && this.options.autoSave) await this.saveAuto();
		await this.saveTail;
		await this.updateTail;
		// Worker engines (NDS, NES) flush battery saves and release their save lock
		// before the host lease is released, so a replay in another frame cannot
		// boot from stale cartridge data.
		const workerEngine = this.options.rom.system === 'nds' || this.options.rom.system === 'nes';
		if (workerEngine) await this.engine?.destroy().catch(() => {});
		await this.options.host.end(this.options.sessionId).catch(() => {});
		if (!workerEngine) await this.engine?.destroy().catch(() => {});
		this.engine = null;
		this.started = false;
		this.emit();
	}

	private async saveAuto(): Promise<void> {
		if (!this.engine) return;
		try {
			await this.enqueueEngineOp((engine) => saveSlot(engine, AUTO_SLOT));
			this.lastError = undefined;
		} catch (error) {
			// Auto-save must never stop the game, but the failure stays visible
			// in the Saves note instead of vanishing silently.
			this.lastError = messageOf(error);
		}
	}

	private enqueueEngineOp<T>(op: (engine: GameEngine) => Promise<T> | T): Promise<T> {
		const engine = this.engine;
		if (!engine) return Promise.reject(new Error('No active game session.'));
		const restarting = this.restarting;
		const task = this.saveTail.then(async () => {
			await restarting;
			return op(engine);
		});
		this.saveTail = task.then(
			() => {},
			() => {}
		);
		return task;
	}

	private syncPause(): void {
		if (!this.engine) return;
		const desired = desiredPauseOwner(this.holds);
		const current = this.engine.pausedBy;
		if (current !== desired) {
			if (current) this.engine.resume(current);
			if (desired) this.engine.pause(desired);
		}
		const running = this.started && !this.destroyed && !this.restarting && !this.engine.pausedBy;
		this.options.playtime?.setRunning(running);
		if (!running && this.started) void this.options.playtime?.checkpoint();
	}

	private async update(emit = true): Promise<void> {
		const state = {
			sessionId: this.options.sessionId,
			paused: Boolean(this.engine?.pausedBy),
			agentBlocked: this.agentBlocked,
		};
		const write = this.updateTail.then(() => this.options.host.update(state)).catch(() => {});
		this.updateTail = write;
		await write;
		if (emit) this.emit();
	}

	private emit(reason?: string): void {
		const view: SessionView = {
			started: this.started,
			paused: Boolean(this.engine?.pausedBy),
			pausedBy: this.engine?.pausedBy ?? null,
			agentBlocked: this.agentBlocked,
			slots: this.engine?.list() ?? [],
			autoSlot: this.engine?.autoSlot() ?? null,
			batterySave: this.engine?.batterySaveInfo?.() ?? null,
			error: this.lastError ?? this.options.persistenceWarning,
			reason,
			conflict: this.conflict,
		};
		this.options.onChange?.(view);
	}
}
