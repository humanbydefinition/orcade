// Message contract between the melonDS engine adapter and its Web Worker.
import type { EngineSlot } from '../engine';

/** One dual-screen RGBA frame sent from the worker. */
export type MelonDsFramePixels = Uint8ClampedArray<ArrayBuffer>;

/** Worker-initiated frame message. */
export type MelonDsFrameMessage = { type: 'frame'; pixels: MelonDsFramePixels };

/** Worker-initiated message reporting a dirty cartridge save. */
export type MelonDsBatteryDirtyMessage = { type: 'batteryDirty' };

/** Response to one engine request. */
export type MelonDsReply = {
	type: 'result' | 'error';
	id?: number;
	value?: unknown;
	message?: string;
};

/** Every message posted from the melonDS worker to the engine. */
export type MelonDsWorkerMessage = MelonDsFrameMessage | MelonDsBatteryDirtyMessage | MelonDsReply;

/** Save-state slot metadata held by the engine, with optional in-memory bytes. */
export type MelonDsSlot = EngineSlot & { bytes?: Uint8Array };

/** Typed worker boot request carrying verified local core bytes. */
export type MelonDsBootRequest = {
	core: ArrayBuffer;
	rom: ArrayBuffer | Blob;
	battery: Uint8Array | null;
};

/**
 * Transfer list for a melonDS boot request. The verified core buffer is always
 * transferred; a ROM transfers only when it is already an ArrayBuffer, never a
 * Blob or the battery bytes needed by save operations and retries.
 *
 * @param request Boot payload prepared for one worker.
 * @returns Transferable buffers for the worker postMessage call.
 */
export function melonDsBootTransfer(request: MelonDsBootRequest): Transferable[] {
	return [request.core, ...(request.rom instanceof ArrayBuffer ? [request.rom] : [])];
}

/** Minimal worker surface required by the melonDS worker client. */
export type MelonDsWorkerLike = {
	postMessage(message: unknown, transfer?: Transferable[]): void;
	terminate(): void;
	onmessage: ((event: MessageEvent<MelonDsWorkerMessage>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	onmessageerror: ((event: MessageEvent) => void) | null;
};
