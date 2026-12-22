// Message contract between the FCEUmm engine adapter and its Web Worker.
import type { EngineSlot } from '../engine';

/** One RGBA frame sent from the worker. */
export type FceummFramePixels = {
	pixels: Uint8ClampedArray<ArrayBuffer>;
	width: number;
	height: number;
};

/** Worker-initiated frame message. */
export type FceummFrameMessage = { type: 'frame' } & FceummFramePixels;

/** Worker-initiated message reporting a dirty cartridge save. */
export type FceummBatteryDirtyMessage = { type: 'batteryDirty' };

/** Response to one engine request. */
export type FceummReply = {
	type: 'result' | 'error';
	id?: number;
	value?: unknown;
	message?: string;
};

/** Every message posted from the FCEUmm worker to the engine. */
export type FceummWorkerMessage = FceummFrameMessage | FceummBatteryDirtyMessage | FceummReply;

/** Save-state slot metadata held by the engine, with optional in-memory bytes. */
export type FceummSlot = EngineSlot & { bytes?: Uint8Array };

/** Typed worker boot request carrying verified local core bytes. */
export type FceummBootRequest = {
	core: ArrayBuffer;
	rom: ArrayBuffer | Blob;
	battery: Uint8Array | null;
};

/** Core facts reported back from a successful boot. */
export type FceummBootInfo = {
	batteryCapacity: number;
	fps: number;
	sampleRate: number;
	width: number;
	height: number;
};

/**
 * Transfer list for a FCEUmm boot request. The verified core buffer is always
 * transferred; a ROM transfers only when it is already an ArrayBuffer, never a
 * Blob or the battery bytes needed by save operations and retries.
 *
 * @param request Boot payload prepared for one worker.
 * @returns Transferable buffers for the worker postMessage call.
 */
export function fceummBootTransfer(request: FceummBootRequest): Transferable[] {
	return [request.core, ...(request.rom instanceof ArrayBuffer ? [request.rom] : [])];
}

/** Minimal worker surface required by the FCEUmm worker client. */
export type FceummWorkerLike = {
	postMessage(message: unknown, transfer?: Transferable[]): void;
	terminate(): void;
	onmessage: ((event: MessageEvent<FceummWorkerMessage>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	onmessageerror: ((event: MessageEvent) => void) | null;
};
