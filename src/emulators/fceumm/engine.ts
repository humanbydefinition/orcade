import { DisplayFilterRenderer } from '../../display/display-filter';
import { resolveFilterPreset, type FilterPreset } from '../../display/presets';
import { BatteryImportCleanupError } from '../../saves/battery-import-journal';
import { AUTO_SLOT, slotStateFileName, STATE_SLOTS } from '../../saves/slots';
import { messageOf } from '../../shared/message';
import { systemDef } from '../../shared/systems';
import type { BatterySaveInfo, ControlKeyMap, EngineOptions, EngineSlot, GameEngine } from '../engine';
import { FceummAudio } from './audio';
import { readFceummCore } from './core-store';
import { FceummInput } from './input';
import type { FceummFramePixels, FceummSlot } from './protocol';
import { FceummSaveStore } from './save-store';
import { FceummWorkerClient } from './worker-client';

const WIDTH = 256;
const HEIGHT = 240;
const MAX_STATE_BYTES = 64 * 1024 * 1024;

/**
 * NES emulator engine backed by a dedicated FCEUmm Web Worker, AudioWorklet
 * PCM pipeline, single-screen canvas, and OPFS save storage. Construction
 * acquires the canvas and starts the worker transport; execution begins in
 * {@link start}, after save locks and storage are prepared.
 */
export class FceummEngine implements GameEngine {
	pausedBy: string | null = null;

	private readonly canvas = document.createElement('canvas');
	private readonly context: CanvasRenderingContext2D;
	private readonly client: FceummWorkerClient;
	private readonly saveStore: FceummSaveStore;
	private readonly input: FceummInput;
	private readonly lifecycle = new AbortController();
	private readonly slots = new Map<number, FceummSlot>();
	private readonly resize: ResizeObserver;
	private readonly target: HTMLElement;
	private readonly options: EngineOptions;
	private animation = 0;
	private nextFrame: FceummFramePixels | null = null;
	private changingCore = false;
	private started = false;
	private destroyed = false;
	private hasFrame = false;
	private fatalError: Error | null = null;
	private speed = 1;
	private volume: number;
	private sampleRate = 48000;
	private audioPlayer: FceummAudio | null = null;
	private filter: DisplayFilterRenderer | null = null;
	private batteryCapacity = 0;
	private batterySize = 0;
	private batterySavedAt: number | null = null;
	private batteryDirty = false;
	private batteryTimer: number | undefined;
	private batteryTail: Promise<void> = Promise.resolve();

	constructor(target: HTMLElement, options: EngineOptions) {
		this.target = target;
		this.options = options;
		this.volume = options.volume;
		this.canvas.width = WIDTH;
		this.canvas.height = HEIGHT;
		this.canvas.tabIndex = 0;
		this.canvas.className = 'nes-screen';
		this.canvas.setAttribute('aria-label', 'NES game screen.');
		const context = this.canvas.getContext('2d', { alpha: false });
		if (!context) {
			throw new Error('NES needs a 2D canvas.');
		}
		this.context = context;
		this.context.fillStyle = '#000';
		this.context.fillRect(0, 0, WIDTH, HEIGHT);
		this.client = new FceummWorkerClient({
			onFrame: (frame) => {
				if (this.playing()) this.nextFrame = frame;
			},
			onBatteryDirty: () => this.scheduleBatteryFlush(),
			onFailure: (error) => this.fail(error),
		});
		this.saveStore = new FceummSaveStore({
			namespace: options.namespace,
			persist: options.persist,
		});
		this.input = new FceummInput({
			canvas: this.canvas,
			gamepads: options.gamepads,
			isPaused: () => Boolean(this.pausedBy),
			onActivity: () => {
				void this.startAudio();
			},
		});
		this.resize = new ResizeObserver(() => this.fit());
		this.setControls({ keys: options.controls ?? {}, buttons: options.padButtons });
	}

	/**
	 * Acquire save locks, open OPFS storage, boot the ROM in the worker, load slot metadata,
	 * mount the canvas, attach input handlers, and begin playback.
	 */
	async start(): Promise<void> {
		try {
			const core = await readFceummCore();
			await this.saveStore.open();
			const saved = await this.saveStore.readBattery();
			const battery = saved?.bytes ?? null;
			this.batterySize = battery?.length ?? 0;
			this.batterySavedAt = saved?.savedAt ?? null;
			const bootInfo = await this.client.boot({
				core,
				rom: this.options.rom,
				battery: battery && battery.length ? battery : null,
			});
			this.batteryCapacity = bootInfo.batteryCapacity;
			this.sampleRate = bootInfo.sampleRate;
			this.batterySize = battery ? Math.min(battery.length, bootInfo.batteryCapacity) : 0;
			await Promise.all(
				STATE_SLOTS.map(async (slot) => {
					const stored = await this.saveStore.readSlot(slot);
					if (stored) {
						this.slots.set(slot, {
							slot,
							savedAt: stored.state.lastModified,
							thumbnail: stored.thumbnail,
							locked: false,
						});
					}
				})
			);
			this.target.append(this.canvas);
			this.resize.observe(this.target);
			this.fit();
			document.addEventListener('visibilitychange', () => this.syncPlayback(), {
				signal: this.lifecycle.signal,
			});
			this.input.install();
			// A picker's transient activation may survive boot for small games.
			void this.startAudio();
			this.started = true;
			this.syncPlayback();
		} catch (error) {
			if (!this.started) {
				this.saveStore.releaseLock();
				if (!this.destroyed) {
					this.destroyed = true;
					this.lifecycle.abort();
					this.client.terminate(new Error('NES startup failed.'));
					this.input.dispose();
					this.resize.disconnect();
					this.filter?.dispose();
					this.filter = null;
					this.canvas.remove();
					await this.audioPlayer?.close().catch(() => {});
					this.audioPlayer = null;
				}
			}
			throw error;
		}
	}

	private request<T>(type: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
		if (this.fatalError) return Promise.reject(this.fatalError);
		if (this.destroyed) return Promise.reject(new Error('The NES player closed.'));
		return this.client.request<T>(type, args, transfer);
	}

	private fail(error: Error): void {
		if (this.fatalError) return;
		this.fatalError = error;
		if (!this.destroyed) this.syncPlayback();
		if (this.started && !this.destroyed) {
			console.error(error.message);
			this.canvas.title = error.message;
		}
	}

	private paint(frame: FceummFramePixels): void {
		if (frame.width !== WIDTH || frame.height !== HEIGHT) {
			this.context.fillStyle = '#000';
			this.context.fillRect(0, 0, WIDTH, HEIGHT);
		}
		this.context.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0);
		this.hasFrame = true;
		if (this.pausedBy) this.filter?.renderOnce();
	}

	private fit(): void {
		const aspect = systemDef('nes').aspect;
		const width = Math.min(this.target.clientWidth, this.target.clientHeight * aspect);
		if (!width || !this.target.clientHeight) return;
		this.canvas.style.width = `${width}px`;
		this.canvas.style.height = `${width / aspect}px`;
	}

	private playing(): boolean {
		return (
			this.started &&
			!this.destroyed &&
			!this.fatalError &&
			!this.pausedBy &&
			!this.changingCore &&
			!document.hidden
		);
	}

	private syncPlayback(): void {
		const running = this.playing();
		this.audioPlayer?.setGain(running ? this.volume : 0);
		if (running) {
			this.syncInput();
			if (!this.animation) this.animation = requestAnimationFrame(this.draw);
		} else {
			cancelAnimationFrame(this.animation);
			this.animation = 0;
			this.nextFrame = null;
		}
		this.client.post('playback', { running, speed: this.speed, audible: this.volume > 0 });
	}

	private draw = (): void => {
		this.animation = 0;
		if (!this.playing()) return;
		const frame = this.nextFrame;
		if (frame) {
			this.nextFrame = null;
			this.paint(frame);
			this.client.post('video');
		}
		this.syncInput();
		this.animation = requestAnimationFrame(this.draw);
	};

	private syncInput(): void {
		const payload = this.input.syncPayload();
		if (payload) this.client.post('input', payload);
	}

	private async startAudio(): Promise<void> {
		if (this.destroyed) return;
		this.audioPlayer ??= new FceummAudio({
			onWorkerPort: (port, transfer) => this.client.post('audioPort', { port }, transfer),
			onReady: () => this.syncPlayback(),
			isDisposed: () => this.destroyed,
			sampleRate: this.sampleRate,
		});
		await this.audioPlayer.start();
	}

	/**
	 * Pause emulation under the given owner token, releasing held inputs and flushing dirty SRAM.
	 *
	 * @param owner - Identifier of the caller requesting the pause.
	 */
	pause(owner: string): void {
		if (this.pausedBy) return;
		this.pausedBy = owner;
		this.input.release();
		this.syncPlayback();
		this.filter?.setPaused(true);
		void this.flushBattery().catch(console.warn);
	}

	/**
	 * Resume emulation if paused by the matching owner token.
	 *
	 * @param owner - Identifier of the caller that initiated the pause.
	 */
	resume(owner: string): void {
		if (this.pausedBy !== owner) return;
		this.pausedBy = null;
		this.syncPlayback();
		this.filter?.setPaused(false);
	}

	/**
	 * Set the emulation speed multiplier, quantized to 1x, 2x, or 4x.
	 *
	 * @param multiplier - Desired speed multiplier.
	 */
	setFastForward(multiplier: number): void {
		this.speed = multiplier >= 4 ? 4 : multiplier >= 2 ? 2 : 1;
		this.syncPlayback();
	}

	/**
	 * Set audio output gain clamped to the `[0, 1]` range.
	 *
	 * @param value - Normalized volume level between 0 and 1.
	 */
	setVolume(value: number): void {
		this.volume = Math.max(0, Math.min(1, value));
		this.syncPlayback();
	}

	/**
	 * Replace keyboard and gamepad button mappings and clear any currently held inputs.
	 *
	 * @param controls - Keyboard and optional gamepad button bindings.
	 */
	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void {
		this.input.setControls(controls);
	}

	/**
	 * Capture the current canvas as a PNG blob at native 256×240 resolution.
	 *
	 * @returns PNG blob of the latest frame, or null before the first frame renders.
	 */
	screenshot(): Promise<Blob | null> {
		return this.hasFrame
			? new Promise((resolve) => this.canvas.toBlob(resolve, 'image/png'))
			: Promise.resolve(null);
	}

	/**
	 * Enable, switch, or clear the WebGL2 display filter overlay over the NES canvas.
	 *
	 * @param filter - Display filter preset or preset ID to apply, or null to clear filtering.
	 * @returns True if the preset was cleared or applied successfully; false on failure.
	 */
	async setDisplayFilter(filter: FilterPreset | string | null): Promise<boolean> {
		const preset = typeof filter === 'string' ? resolveFilterPreset(filter) : filter;
		if (!preset && !this.filter) return true;
		try {
			this.filter ??= new DisplayFilterRenderer(this.canvas);
			this.filter.setPaused(Boolean(this.pausedBy));
			return await this.filter.setPreset(preset);
		} catch {
			return false;
		}
	}

	/**
	 * Capture a PNG blob from the active display filter overlay, if one is enabled.
	 *
	 * @returns PNG blob of the filtered frame, or null when no display filter is active.
	 */
	captureFiltered(): Promise<Blob | null> {
		return this.filter?.activePreset ? this.filter.capture() : Promise.resolve(null);
	}

	private async storeSlot(slot: number, bytes: Uint8Array): Promise<void> {
		const savedAt = Date.now();
		if (this.saveStore.directoryHandle) {
			// The state file is authoritative. If it cannot be written, fail the
			// operation without updating slot metadata.
			await this.saveStore.writeSlotState(slot, bytes);
		}
		// A thumbnail is replaceable metadata: a capture or thumbnail write failure
		// must not report that the already stored state failed.
		let thumbnail: Blob | null;
		try {
			const captured = await this.screenshot();
			if (this.saveStore.directoryHandle) {
				await this.saveStore.writeSlotThumbnail(slot, captured);
			}
			thumbnail = captured;
		} catch (error) {
			console.warn('NES save-state thumbnail could not be saved.', error);
			thumbnail = null;
			if (this.saveStore.directoryHandle) {
				await this.saveStore.removeFile(`slot_${slot}.png`).catch(() => {});
			}
		}
		this.slots.set(slot, {
			slot,
			bytes: this.saveStore.directoryHandle ? undefined : bytes,
			savedAt,
			thumbnail,
			locked: false,
		});
	}

	/**
	 * Serialize the running emulator state and persist it to a slot.
	 *
	 * @param slot - Target save-state slot index.
	 */
	async save(slot: number): Promise<void> {
		await this.storeSlot(slot, await this.request<Uint8Array>('save'));
	}

	/**
	 * Delete a stored save-state slot and its thumbnail without changing the running game.
	 *
	 * @param slot - Save-state slot index to delete.
	 */
	async remove(slot: number): Promise<void> {
		if (this.fatalError) throw this.fatalError;
		await this.saveStore.removeFile(slotStateFileName(slot));
		await this.saveStore.removeSlotThumbnail(slot).catch((error) => {
			console.warn('NES save-state thumbnail could not be removed.', error);
		});
		this.slots.delete(slot);
	}

	/**
	 * Restore a previously saved state from the given slot into the running worker.
	 *
	 * @param slot - Save-state slot index to load.
	 * @returns True if the slot existed and was loaded by the core; false otherwise.
	 */
	async load(slot: number): Promise<boolean> {
		const bytes = await this.readSlotState(slot);
		return bytes ? this.restoreState(bytes) : false;
	}

	private async restoreState(bytes: Uint8Array): Promise<boolean> {
		if (bytes.length > MAX_STATE_BYTES) return false;
		this.changingCore = true;
		this.syncPlayback();
		try {
			const result = await this.request<{ loaded: boolean; pixels: FceummFramePixels | null }>('load', {
				bytes,
			});
			if (result.pixels) this.paint(result.pixels);
			return result.loaded;
		} finally {
			this.changingCore = false;
			if (!this.destroyed) this.syncPlayback();
		}
	}

	private async readSlotState(slot: number): Promise<Uint8Array | null> {
		const entry = this.slots.get(slot);
		if (!entry) return null;
		if (entry.bytes) return entry.bytes;
		const file = await this.saveStore.readFile(slotStateFileName(slot));
		return file && file.size <= MAX_STATE_BYTES ? new Uint8Array(await file.arrayBuffer()) : null;
	}

	/**
	 * Read a slot as a standalone FCEUmm payload for desktop or RetroArch export.
	 *
	 * @param slot Save-state slot to export.
	 * @returns Native bytes, or null when the slot is empty.
	 */
	async exportState(slot: number): Promise<Uint8Array | null> {
		return this.readSlotState(slot);
	}

	/**
	 * Validate and load an external state payload into the core, then persist it to the slot.
	 * The slot changes only when the core accepts the payload.
	 *
	 * @param slot - Destination save-state slot index.
	 * @param payload - Native FCEUmm state bytes extracted from a supported file.
	 * @returns True if the core accepted the payload and the slot was updated; false if rejected.
	 */
	async importState(slot: number, payload: Uint8Array): Promise<boolean> {
		if (!(await this.restoreState(payload))) return false;
		await this.storeSlot(slot, payload);
		return true;
	}

	/**
	 * Return metadata for all user-facing save slots (slots 0 through 7).
	 *
	 * @returns Ordered list of manual save-state slot descriptors.
	 */
	list(): EngineSlot[] {
		return STATE_SLOTS.filter((slot) => slot !== AUTO_SLOT).map(
			(slot) => this.slots.get(slot) ?? { slot, savedAt: null, thumbnail: null, locked: false }
		);
	}

	/**
	 * Return metadata for the dedicated auto-save slot (slot 9).
	 *
	 * @returns Auto-save slot descriptor, or null when no auto-save exists.
	 */
	autoSlot(): EngineSlot | null {
		return this.slots.get(AUTO_SLOT) ?? null;
	}

	/**
	 * Return current cartridge battery-save support, byte size, and last saved timestamp.
	 *
	 * @returns Battery-save metadata for the loaded NES game.
	 */
	batterySaveInfo(): BatterySaveInfo {
		return { supported: this.batteryCapacity > 0, size: this.batterySize, savedAt: this.batterySavedAt };
	}

	/**
	 * Export the current cartridge battery-save (SRAM) bytes from the running worker.
	 *
	 * @returns Battery-save bytes, or null when no battery save has been written.
	 */
	async exportBatterySave(): Promise<Uint8Array | null> {
		if (!this.batterySize && !this.batteryDirty) return null;
		return this.request<Uint8Array | null>('battery');
	}

	/**
	 * Replace the cartridge battery save in OPFS and the running core, clearing slot 9.
	 * Shorter payloads are zero-padded to the cartridge capacity by the bridge.
	 *
	 * @param payload - Raw battery-save bytes no larger than the game's battery capacity.
	 */
	async importBatterySave(payload: Uint8Array): Promise<void> {
		if (payload.length > this.batteryCapacity) throw new Error('The save size does not match this NES game.');
		await this.enqueueBatteryOperation(async () => {
			this.changingCore = true;
			let coreMayHaveChanged = false;
			try {
				this.syncPlayback();
				await this.request('stepBarrier');
				await this.saveStore.replaceBattery(payload, async () => {
					// A rejected request may have failed after SRAM was changed.
					coreMayHaveChanged = true;
					const replaced = await this.request<boolean>('replaceBattery', { bytes: payload });
					coreMayHaveChanged = replaced;
					if (!replaced) throw new Error('The NES core refused the battery save.');
				});
				this.recordBatteryImport();
			} catch (error) {
				if (error instanceof BatteryImportCleanupError) {
					this.recordBatteryImport();
					const failure = new Error('Battery save imported. Reopen the game to finish save recovery.', {
						cause: error,
					});
					this.fail(failure);
					throw failure;
				}
				if (coreMayHaveChanged || error instanceof AggregateError) {
					const failure = new Error(`${messageOf(error)} Reopen the game to recover its saves.`, {
						cause: error,
					});
					this.fail(failure);
					throw failure;
				}
				throw error;
			} finally {
				this.changingCore = false;
				if (!this.destroyed) this.syncPlayback();
			}
		});
	}

	private recordBatteryImport(): void {
		this.slots.delete(AUTO_SLOT);
		this.batterySize = this.batteryCapacity;
		this.batterySavedAt = Date.now();
		this.batteryDirty = false;
	}

	private scheduleBatteryFlush(): void {
		this.batteryDirty = true;
		if (this.batteryTimer !== undefined) return;
		this.batteryTimer = window.setTimeout(() => {
			this.batteryTimer = undefined;
			void this.flushBattery().catch(console.warn);
		}, 2000);
	}

	private enqueueBatteryOperation(operation: () => Promise<void>): Promise<void> {
		const pending = this.batteryTail.then(operation);
		this.batteryTail = pending.catch(() => {});
		return pending;
	}

	private flushBattery(): Promise<void> {
		return this.enqueueBatteryOperation(async () => {
			if (!this.batteryDirty) return;
			this.batteryDirty = false;
			try {
				const bytes = await this.request<Uint8Array | null>('battery');
				if (!bytes) return;
				await this.saveStore.writeBattery(bytes);
				this.batterySize = bytes.length;
				this.batterySavedAt = Date.now();
			} catch (error) {
				this.batteryDirty = true;
				throw error;
			}
		});
	}

	/**
	 * Flush any pending battery-save writes and perform a cold reset of the core.
	 */
	async restart(): Promise<void> {
		this.input.release();
		this.changingCore = true;
		this.syncPlayback();
		try {
			await this.request('stepBarrier');
			await this.flushBattery();
			await this.request('restart');
		} finally {
			this.changingCore = false;
			if (!this.destroyed) this.syncPlayback();
		}
	}

	/**
	 * Flush pending SRAM, terminate the worker, release Web Locks, remove listeners and canvas,
	 * dispose any active display filter, and close the audio context.
	 */
	async destroy(): Promise<void> {
		if (this.destroyed) return;
		this.started = false;
		this.pausedBy ??= 'destroy';
		this.syncPlayback();
		clearTimeout(this.batteryTimer);
		this.lifecycle.abort();
		this.input.release();
		try {
			await this.batteryTail;
			if (!this.fatalError && this.batteryCapacity) {
				await this.request('stepBarrier');
				await this.flushBattery();
			}
		} finally {
			this.destroyed = true;
			clearTimeout(this.batteryTimer);
			this.client.terminate(new Error('The NES player closed.'));
			this.fail(new Error('The NES player closed.'));
			this.saveStore.releaseLock();
			this.resize.disconnect();
			this.input.dispose();
			this.filter?.dispose();
			this.canvas.remove();
			await this.audioPlayer?.close().catch(() => {});
		}
	}
}
