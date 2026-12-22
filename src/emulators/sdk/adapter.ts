// Thin adapters over the vendored wasm-gaming SDKs (mGBA and Snes9x).
// Only src/emulators/ imports vendor/ directly, so the session controller can
// be tested with a fake engine. The SDK is mounted during factory creation, but
// execution begins in GameEngine.start() and destroy() waits for any in-flight
// startup before releasing the play instance.
//
// @ts-expect-error - the vendored ESM has no local TypeScript package metadata
import MgbaSDK from '../../../vendor/mgba/mgba.sdk.js';
// @ts-expect-error - the vendored ESM has no local TypeScript package metadata
import Snes9xSDK from '../../../vendor/snes9x/snes9x.sdk.js';
import { DisplayFilterRenderer } from '../../display/display-filter';
import { resolveFilterPreset, type FilterPreset } from '../../display/presets';
import { readMgbaCore } from '../mgba/core-store';
import { readSnesCore } from '../snes/core-store';
import { AUTO_SLOT } from '../../saves/slots';
import { startWithCleanup, type StartableSdk } from './start';
import type { BatterySaveInfo, ControlKeyMap, EngineOptions, EngineSlot, GameEngine } from '../engine';

/** Save-state slot record exposed by the vendored SDKs. */
export type VendorSlot = {
	slot: number;
	savedAt: Date | null;
	thumbnail?: Blob | null;
	locked?: boolean;
};

/** Play handle exposed by the vendored mGBA and Snes9x SDKs after start. */
export type VendorPlay = {
	readonly pausedBy: string | null;
	pause(owner: string): void;
	resume(owner: string): void;
	snapshot(): Promise<Blob | null>;
	settings: { write(key: string, value: unknown): unknown };
	setFastForward?(multiplier: number): void;
	setControls(controls: { keys?: ControlKeyMap; buttons?: Record<string, number> }): void;
	sramInfo?(): BatterySaveInfo | null;
	exportBatterySave?(): Promise<Uint8Array | null>;
	importBatterySave?(bytes: Uint8Array): Promise<void>;
	states: {
		save(slot: number, options: { thumbnail: Blob | null }): Promise<void>;
		load(slot: number): boolean;
		/** Orcade vendor patch: raw slot bytes, or null when the slot is empty. */
		dump?(slot: number): Promise<Uint8Array | null>;
		/** Orcade vendor patch: load-then-store; false leaves the slot unchanged. */
		put?(slot: number, bytes: Uint8Array): Promise<boolean>;
		list(): VendorSlot[];
		get(slot: number): VendorSlot;
		remove(slot: number): Promise<void>;
	};
	restart(): Promise<void>;
	destroy(): Promise<void>;
};

/** Optional collaborators for {@link SdkEngine}. */
export type SdkEngineOptions = {
	createFilter?: () => DisplayFilterRenderer | null;
	controls?: { keys: ControlKeyMap; buttons?: Record<string, number> };
	onStarted?: (play: VendorPlay) => void;
};

function engineSlot(slot: VendorSlot): EngineSlot {
	return {
		slot: slot.slot,
		savedAt: slot.savedAt ? slot.savedAt.getTime() : null,
		thumbnail: slot.thumbnail ?? null,
		locked: Boolean(slot.locked),
	};
}

/** GameEngine adapter over one started or startable vendored SDK play instance. */
export class SdkEngine implements GameEngine {
	private play: VendorPlay | null;
	private startPromise: Promise<void> | null = null;
	private pendingControls: { keys: ControlKeyMap; buttons?: Record<string, number> } | null = null;
	private filterRenderer: DisplayFilterRenderer | null | undefined;
	private destroyed = false;

	constructor(
		private readonly playOrStart: VendorPlay | (() => Promise<VendorPlay>),
		private readonly options: SdkEngineOptions = {}
	) {
		this.play = typeof playOrStart === 'function' ? null : playOrStart;
	}

	get pausedBy(): string | null {
		return this.play?.pausedBy ?? null;
	}

	private requirePlay(): VendorPlay {
		if (!this.play) throw new Error('The emulator has not started.');
		return this.play;
	}

	async start(): Promise<void> {
		if (this.destroyed) throw new Error('The player closed.');
		if (this.play) return;
		if (this.startPromise) return this.startPromise;
		this.startPromise = (async () => {
			const play = typeof this.playOrStart === 'function' ? await this.playOrStart() : this.playOrStart;
			if (this.destroyed) {
				await play.destroy().catch(() => {});
				throw new Error('The player closed.');
			}
			this.play = play;
			const controls = this.pendingControls ?? this.options.controls;
			if (controls) play.setControls({ keys: controls.keys, buttons: controls.buttons });
			this.options.onStarted?.(play);
		})().catch((error: unknown) => {
			this.startPromise = null;
			throw error;
		});
		return this.startPromise;
	}

	pause(owner: string): void {
		this.play?.pause(owner);
		this.filterRenderer?.setPaused((this.play?.pausedBy ?? null) !== null);
	}

	resume(owner: string): void {
		this.play?.resume(owner);
		this.filterRenderer?.setPaused((this.play?.pausedBy ?? null) !== null);
	}

	async save(slot: number): Promise<void> {
		const play = this.requirePlay();
		const thumbnail = await play.snapshot();
		await play.states.save(slot, { thumbnail });
	}

	load(slot: number): boolean {
		const play = this.play;
		if (!play) return false;
		const loaded = play.states.load(slot);
		if (loaded && play.pausedBy !== null) this.filterRenderer?.renderOnce();
		return loaded;
	}

	async remove(slot: number): Promise<void> {
		const play = this.requirePlay();
		await play.states.remove(slot);
	}

	async exportState(slot: number): Promise<Uint8Array | null> {
		return this.play?.states.dump ? this.play.states.dump(slot) : null;
	}

	async importState(slot: number, payload: Uint8Array): Promise<boolean> {
		const play = this.play;
		if (!play) return false;
		const imported = play.states.put ? await play.states.put(slot, payload) : false;
		if (imported && play.pausedBy !== null) this.filterRenderer?.renderOnce();
		return imported;
	}

	batterySaveInfo(): BatterySaveInfo | null {
		return this.play?.sramInfo?.() ?? null;
	}

	async exportBatterySave(): Promise<Uint8Array | null> {
		return this.play?.exportBatterySave ? this.play.exportBatterySave() : null;
	}

	async importBatterySave(payload: Uint8Array): Promise<void> {
		const play = this.requirePlay();
		if (!play.importBatterySave) {
			throw new Error('Battery save import is not supported by this core.');
		}
		await play.importBatterySave(payload);
		if (play.pausedBy !== null) this.filterRenderer?.renderOnce();
	}

	async screenshot(): Promise<Blob | null> {
		return this.requirePlay().snapshot();
	}

	setFastForward(multiplier: number): void {
		this.play?.setFastForward?.(multiplier);
	}

	list(): EngineSlot[] {
		return this.play?.states.list().map(engineSlot) ?? [];
	}

	autoSlot(): EngineSlot | null {
		const slot = this.play?.states.get(AUTO_SLOT);
		return slot?.savedAt ? engineSlot(slot) : null;
	}

	setVolume(value: number): void {
		if (!this.play) return;
		try {
			this.play.settings.write('volume', Math.max(0, Math.min(1, value)));
		} catch {
			// A settings write must not stop the game.
		}
	}

	async restart(): Promise<void> {
		const play = this.requirePlay();
		await play.restart();
		if (play.pausedBy !== null) this.filterRenderer?.renderOnce();
	}

	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void {
		this.pendingControls = controls;
		this.play?.setControls({ keys: controls.keys, buttons: controls.buttons });
	}

	async setDisplayFilter(filter: FilterPreset | string | null): Promise<boolean> {
		const preset = typeof filter === 'string' ? resolveFilterPreset(filter) : filter;
		if (!preset) {
			await this.filterRenderer?.setPreset(null);
			return true;
		}
		const renderer = this.ensureFilter();
		if (!renderer) return false;
		renderer.setPaused((this.play?.pausedBy ?? null) !== null);
		return renderer.setPreset(preset);
	}

	captureFiltered(): Promise<Blob | null> {
		return this.filterRenderer?.activePreset ? this.filterRenderer.capture() : Promise.resolve(null);
	}

	private ensureFilter(): DisplayFilterRenderer | null {
		if (this.filterRenderer === undefined) {
			try {
				this.filterRenderer = this.options.createFilter?.() ?? null;
			} catch {
				this.filterRenderer = null;
			}
		}
		return this.filterRenderer;
	}

	async destroy(): Promise<void> {
		if (this.destroyed) return;
		this.destroyed = true;
		this.filterRenderer?.dispose();
		this.filterRenderer = null;
		const pending = this.startPromise;
		if (this.play) {
			await this.play.destroy();
			this.play = null;
			return;
		}
		if (pending) {
			await pending.catch(() => {});
			const play = this.play as VendorPlay | null;
			this.play = null;
			if (play) await play.destroy().catch(() => {});
		}
	}
}

type ConfigurableSdk = {
	assets(config: Record<string, unknown>): {
		storage(config: { namespace: string; persist: 'opfs' | null }): {
			mount(target: HTMLElement): StartableSdk<VendorPlay>;
		};
	};
};

async function finishEngine(
	builder: ConfigurableSdk,
	target: HTMLElement,
	options: EngineOptions
): Promise<GameEngine> {
	const rom = options.rom instanceof Blob ? await options.rom.arrayBuffer() : options.rom;
	const sdk = builder
		.assets({ rom })
		.storage({
			namespace: options.namespace,
			persist: options.persist ? 'opfs' : null,
		})
		.mount(target);
	return new SdkEngine(() => startWithCleanup<VendorPlay>(sdk), {
		createFilter: () => {
			const canvas = target.querySelector('canvas');
			return canvas instanceof HTMLCanvasElement ? new DisplayFilterRenderer(canvas) : null;
		},
		controls:
			options.controls || options.padButtons
				? { keys: options.controls ?? {}, buttons: options.padButtons }
				: undefined,
	});
}

/**
 * Create an mGBA-backed emulator engine for GB, GBC, and GBA ROMs. Resources
 * mount during creation; execution begins when the returned engine's `start()`
 * is called.
 *
 * @param target - Container element where the SDK mounts its canvas.
 * @param options - ROM payload, storage namespace, audio/display settings, and input bindings.
 * @returns Created mGBA {@link GameEngine} adapter.
 */
export function createMgbaEngine(target: HTMLElement, options: EngineOptions): Promise<GameEngine> {
	const builder = new MgbaSDK().assets({ core: readMgbaCore }).options({
		system: 'auto',
		aspect: 'native',
		renderFilter: 'pixelated',
		interframeBlending: false,
		volume: options.volume,
		gamepads: options.gamepads,
		logLevel: 'error',
	});
	return finishEngine(builder, target, options);
}

/**
 * Create an Snes9x-backed emulator engine for SNES ROMs. Resources mount during
 * creation; execution begins when the returned engine's `start()` is called.
 *
 * @param target - Container element where the SDK mounts its canvas.
 * @param options - ROM payload, storage namespace, audio/display settings, and input bindings.
 * @returns Created Snes9x {@link GameEngine} adapter.
 */
export function createSnesEngine(target: HTMLElement, options: EngineOptions): Promise<GameEngine> {
	const builder = new Snes9xSDK().assets({ core: readSnesCore }).options({
		// The SDK calls native square-pixel geometry '1:1'.
		aspect: '1:1',
		cropOverscan: true,
		renderFilter: 'pixelated',
		volume: options.volume,
		gamepads: options.gamepads,
		logLevel: 'error',
	});
	return finishEngine(builder, target, options);
}
