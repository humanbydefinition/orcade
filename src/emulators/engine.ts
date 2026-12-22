// Emulator core port contracts shared by the session controller and adapters.
import type { FilterPreset } from '../display/presets';

/** Metadata describing a single emulator save-state slot. */
export type EngineSlot = {
	slot: number;
	savedAt: number | null;
	thumbnail: Blob | null;
	locked: boolean;
};

/** Cartridge battery-backed SRAM status reported by a running core. */
export type BatterySaveInfo = {
	supported: boolean;
	size: number;
	savedAt: number | null;
};

/** Mapping from logical control action names to one or more `KeyboardEvent.code` bindings. */
export type ControlKeyMap = Record<string, string | readonly string[]>;

/** Common runtime interface implemented by all emulator core adapters. */
export type GameEngine = {
	readonly pausedBy: string | null;
	start(): Promise<void>;
	pause(owner: string): void;
	resume(owner: string): void;
	save(slot: number): Promise<void>;
	load(slot: number): boolean | Promise<boolean>;
	/** Delete the stored state and thumbnail for a slot. */
	remove(slot: number): Promise<void>;
	/** Raw payload of a filled slot, or null for an empty slot. */
	exportState(slot: number): Promise<Uint8Array | null>;
	/**
	 * Load a raw payload into the running core, then store it in the slot.
	 * Returns false without touching the slot when the core refuses it.
	 */
	importState(slot: number, payload: Uint8Array): Promise<boolean>;
	/** Live battery-save (SRAM) metadata, or null when unsupported. */
	batterySaveInfo?(): BatterySaveInfo | null;
	/** Raw battery-save (SRAM) bytes for download, or null when none exist yet. */
	exportBatterySave?(): Promise<Uint8Array | null>;
	/** Write raw battery-save bytes into the core + OPFS, clear slot 9, and reset. */
	importBatterySave?(payload: Uint8Array): Promise<void>;
	/** PNG of the current frame at native resolution, or null before the first frame. */
	screenshot(): Promise<Blob | null>;
	/** Run at 1x, 2x, or 4x speed. Audio plays at normal rate, choppier. */
	setFastForward(multiplier: number): void;
	list(): EngineSlot[];
	autoSlot(): EngineSlot | null;
	setVolume(value: number): void;
	setControls(controls: { keys: ControlKeyMap; buttons?: Record<string, number> }): void;
	/** Run the core canvas through a display filter preset. False when WebGL2, loading, or compilation fails. */
	setDisplayFilter?(preset: FilterPreset | string | null): boolean | Promise<boolean>;
	/** PNG of the filtered frame, or null when no filter is active. */
	captureFiltered?(): Promise<Blob | null>;
	restart(): Promise<void>;
	destroy(): Promise<void>;
};

/** Configuration options required to initialize and boot a {@link GameEngine}. */
export type EngineOptions = {
	rom: ArrayBuffer | Blob;
	namespace: string;
	volume: number;
	gamepads: boolean;
	persist: boolean;
	/** Shared-layout keyboard bindings (control name → KeyboardEvent.code list). */
	controls?: ControlKeyMap;
	/** Gamepad button indices per control (standard mapping); omitted = vendor defaults. */
	padButtons?: Record<string, number>;
};
