// @ts-expect-error Node builtins are available when tests run in Node.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - the generated homebrew fixture is an ES module
import { buildRom } from '../../../fixtures/nes/cart.mjs';
import { coreFixtureBytes } from '../../../harness/core-fixtures';
// @ts-expect-error - the vendored ESM has no local TypeScript package metadata
import createModule from '../../../../vendor/fceumm/fceumm.js';

type BridgeCore = {
	HEAPU8: Uint8Array;
	HEAP16: Int16Array;
	_malloc(size: number): number;
	_free(pointer: number): void;
	_nes_boot(rom: number, romSize: number, battery: number, batterySize: number): number;
	_nes_shutdown(): void;
	_nes_frame(buttons: number): number;
	_nes_frame_pixels(): number;
	_nes_audio_pcm(): number;
	_nes_audio_frames(): number;
	_nes_fps(): number;
	_nes_sample_rate(): number;
	_nes_width(): number;
	_nes_height(): number;
	_nes_battery_size(): number;
	_nes_battery_data(): number;
	_nes_battery_changed(): number;
	_nes_replace_battery(data: number, size: number): number;
	_nes_save_state(): number;
	_nes_state_data(): number;
	_nes_release_state(): void;
	_nes_load_state(data: number, size: number): number;
};

const fixture = coreFixtureBytes('fceumm');
const BUTTON_A = 0x01;

async function boot(rom: Uint8Array, battery: Uint8Array | null = null): Promise<BridgeCore> {
	const core = (await createModule({ wasmBinary: new Uint8Array(fixture!) })) as BridgeCore;
	const romPointer = core._malloc(rom.length);
	core.HEAPU8.set(rom, romPointer);
	let batteryPointer = 0;
	if (battery?.length) {
		batteryPointer = core._malloc(battery.length);
		core.HEAPU8.set(battery, batteryPointer);
	}
	const ok = core._nes_boot(romPointer, rom.length, batteryPointer, battery?.length ?? 0);
	core._free(romPointer);
	if (batteryPointer) core._free(batteryPointer);
	if (!ok) throw new Error('nes_boot failed');
	return core;
}

function frameHash(core: BridgeCore): string {
	const pointer = core._nes_frame_pixels();
	return createHash('sha256')
		.update(core.HEAPU8.subarray(pointer, pointer + 256 * 240 * 4))
		.digest('hex');
}

function batteryBytes(core: BridgeCore): Uint8Array | null {
	const size = core._nes_battery_size();
	if (!size) return null;
	const pointer = core._nes_battery_data();
	return core.HEAPU8.slice(pointer, pointer + size);
}

function runFrames(core: BridgeCore, frames: number, buttons = BUTTON_A): void {
	for (let index = 0; index < frames; index += 1) {
		if (!core._nes_frame(buttons)) throw new Error('frame failed');
	}
}

function withPointer(core: BridgeCore, bytes: Uint8Array, use: (pointer: number) => number): number {
	const pointer = core._malloc(bytes.length);
	core.HEAPU8.set(bytes, pointer);
	try {
		return use(pointer);
	} finally {
		core._free(pointer);
	}
}

describe('FCEUmm pinned core', () => {
	it.skipIf(!fixture)('boots the synthetic NTSC battery cartridge with expected timing', async () => {
		const core = await boot(buildRom({}));
		try {
			expect(Math.abs(core._nes_fps() - 1008307711 / 16777215)).toBeLessThan(0.01);
			expect(core._nes_sample_rate()).toBe(48000);
			expect(core._nes_width()).toBe(256);
			expect(core._nes_height()).toBe(240);
			expect(core._nes_battery_size()).toBe(8192);
			const fresh = batteryBytes(core);
			expect(fresh?.every((byte) => byte === 0)).toBeTruthy();
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('boots the PAL variant at PAL timing and audio rate', async () => {
		const core = await boot(buildRom({ pal: true }));
		try {
			expect(core._nes_fps()).toBeCloseTo(50.007, 3);
			runFrames(core, 11);
			const frames = core._nes_audio_frames();
			expect(frames).toBeGreaterThan(950);
			expect(frames).toBeLessThan(970);
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('produces deterministic frames and audible samples across instances', async () => {
		const rom = buildRom({});
		const hashes: string[] = [];
		for (let instance = 0; instance < 2; instance += 1) {
			const core = await boot(rom);
			try {
				runFrames(core, 11);
				const audioFrames = core._nes_audio_frames();
				const samples = new Int16Array(core.HEAP16.buffer, core._nes_audio_pcm(), audioFrames * 2);
				expect(audioFrames).toBeGreaterThan(790);
				expect(audioFrames).toBeLessThan(810);
				expect(Math.max(...samples.map(Math.abs))).toBeGreaterThan(0);
				runFrames(core, 79);
				hashes.push(frameHash(core));
			} finally {
				core._nes_shutdown();
			}
		}
		expect(hashes[0]).toBe(hashes[1]);
	});

	it.skipIf(!fixture)('round-trips battery RAM through a fresh instance', async () => {
		const rom = buildRom({});
		const first = await boot(rom);
		let exported: Uint8Array;
		try {
			runFrames(first, 60, BUTTON_A);
			exported = batteryBytes(first)!;
			expect(exported[0]).toBeGreaterThan(40); // $6000 A-counter
			expect(exported[1]).toBe(0x80); // $6001 joypad echo, A bit
			expect(exported[2]).toBeGreaterThan(0); // $6002 frame echo
			expect(first._nes_battery_changed()).toBeTruthy();
		} finally {
			first._nes_shutdown();
		}

		const second = await boot(rom, exported);
		try {
			runFrames(second, 30, 0);
			const restored = batteryBytes(second)!;
			expect(restored[0]).toBe(exported[0]); // preserved, A not held
			expect(restored[1]).toBe(0); // joypad echo overwritten without buttons
			expect(restored[2]).toBeGreaterThan(0);
			expect(restored[2]).toBeLessThan(30);
		} finally {
			second._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('replaces battery RAM with zero padding and rejects oversized payloads', async () => {
		const core = await boot(buildRom({}));
		try {
			runFrames(core, 5);
			const payload = Uint8Array.of(9, 9, 9, 9);
			expect(
				withPointer(core, payload, (pointer) => core._nes_replace_battery(pointer, payload.length))
			).toBeTruthy();
			const replaced = batteryBytes(core)!;
			expect([...replaced.slice(0, 4)]).toEqual([9, 9, 9, 9]);
			expect(replaced[100]).toBe(0);
			const oversized = new Uint8Array(8193);
			expect(
				withPointer(core, oversized, (pointer) => core._nes_replace_battery(pointer, oversized.length))
			).toBeFalsy();
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('reports no battery RAM for a cartridge without it', async () => {
		const core = await boot(buildRom({ battery: false }));
		try {
			expect(core._nes_battery_size()).toBe(0);
			expect(core._nes_battery_data()).toBe(0);
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('restores save states in place and across instances', async () => {
		const rom = buildRom({});
		const core = await boot(rom);
		let state: Uint8Array;
		try {
			runFrames(core, 120);
			const size = core._nes_save_state();
			expect(size).toBeGreaterThan(1000);
			state = core.HEAPU8.slice(core._nes_state_data(), core._nes_state_data() + size);
			core._nes_release_state();
			runFrames(core, 30);
			expect(withPointer(core, state, (pointer) => core._nes_load_state(pointer, state.length))).toBeTruthy();
			runFrames(core, 1);
			const restoredHash = frameHash(core);
			const fresh = await boot(rom);
			try {
				runFrames(fresh, 121);
				expect(restoredHash).toBe(frameHash(fresh));
				expect(
					withPointer(fresh, state, (pointer) => fresh._nes_load_state(pointer, state.length))
				).toBeTruthy();
				runFrames(fresh, 1);
				expect(frameHash(fresh)).toBe(restoredHash);
			} finally {
				fresh._nes_shutdown();
			}
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('rejects garbage state payloads without stopping the core', async () => {
		const core = await boot(buildRom({}));
		try {
			runFrames(core, 10);
			const garbage = new Uint8Array(128);
			expect(withPointer(core, garbage, (pointer) => core._nes_load_state(pointer, garbage.length))).toBeFalsy();
			expect(core._nes_load_state(0, 0)).toBeFalsy();
			runFrames(core, 5);
		} finally {
			core._nes_shutdown();
		}
	});

	it.skipIf(!fixture)('fails to boot non-cartridge bytes cleanly', async () => {
		const bogus = new Uint8Array(0x8000);
		const core = (await createModule({ wasmBinary: new Uint8Array(fixture!) })) as BridgeCore;
		const pointer = core._malloc(bogus.length);
		core.HEAPU8.set(bogus, pointer);
		const ok = core._nes_boot(pointer, bogus.length, 0, 0);
		core._free(pointer);
		expect(ok).toBeFalsy();
	});
});
