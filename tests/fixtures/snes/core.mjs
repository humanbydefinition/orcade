import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { loadCore } from './load-core.mjs';
import { makeCart, uploadContinue, uploadStart } from './cart.mjs';

export const uploadGates = [
	['ready', 0x11, 3],
	['first-byte', 0x20, 6],
	['between-bytes', 0x22, 4],
	['page-wrap', 0x24, 8],
	['next-block', 0x25, 9],
	['before-launch', 0x23, 7],
];

// Field indices follow SMP::save_state in the pinned Snes9x v12 format.
const field = { opcode: 1, pc: 3, x: 6, y: 7, negative: 8, carry: 15, read: 35, stack: 38 };
const pollingNextByte = { [field.pc]: 0xffdc, [field.x]: 1, [field.read]: 0xef };

// Register and interpreter values observed at each gate on stock Snes9x.
// The rest of each homebrew snapshot matches the stripped core byte for byte.
const stockSmpFields = {
	ready: {},
	'first-byte': {
		[field.opcode]: 0xeb,
		[field.pc]: 0xffd8,
		[field.x]: 1,
		[field.y]: 0xcc,
		[field.negative]: 1,
		[field.carry]: 1,
		[field.read]: 0xfc,
		[field.stack]: 0xf4,
	},
	'between-bytes': pollingNextByte,
	'page-wrap': pollingNextByte,
	'next-block': {
		[field.opcode]: 0xeb,
		[field.pc]: 0xffd8,
		[field.x]: 1,
		[field.y]: 2,
		[field.negative]: 0,
		[field.stack]: 0xf4,
	},
	'before-launch': { ...pollingNextByte, [field.pc]: 0xffda },
};

export function audioRamOffset(bytes) {
	const header = 'SND:066560:';
	const offset = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).indexOf(header);
	assert.ok(offset >= 0, 'Expected a Snes9x v12 audio block');
	return offset + header.length;
}

export function savedSmpFields(bytes) {
	return new DataView(bytes.buffer, bytes.byteOffset + audioRamOffset(bytes) + 65536, 1024);
}

export function captureStockUploadStates(player) {
	const states = new Map();
	for (const [phase, marker, gate] of uploadGates) {
		assert.equal(player.loadRom(), 1);
		setGates(player.sram(), gate);
		player.run();
		assert.equal(player.sram()[2], marker, `Expected audio upload to reach ${phase}`);
		const bytes = player.save();
		const fields = savedSmpFields(bytes);
		for (const [index, value] of Object.entries(stockSmpFields[phase])) {
			fields.setUint32(Number(index) * 4, value, true);
		}
		states.set(phase, bytes);
	}
	return states;
}

export function passBytes(core, bytes, fn) {
	const address = core._malloc(bytes.length);
	assert.ok(address);
	try {
		core.HEAPU8.set(bytes, address);
		return fn(address, bytes.length);
	} finally {
		core._free(address);
	}
}

export async function makeTestCore(
	glue = new URL('../../../vendor/snes9x/snes9x.js', import.meta.url),
	wasm = new URL('snes9x.wasm', glue)
) {
	const core = await loadCore(glue, wasm);
	assert.equal(core._s9xwasm_setup(32040, 0, 0), 1);
	return {
		core,
		loadRom: (rom = makeCart()) => passBytes(core, rom, core._s9xwasm_load_rom),
		sram: () => {
			const address = core._s9xwasm_sram_ptr();
			return core.HEAPU8.subarray(address, address + core._s9xwasm_sram_size());
		},
		run(frames = 8) {
			for (let i = 0; i < frames; i += 1) core._s9xwasm_exec();
		},
		save() {
			const size = core._s9xwasm_state_size();
			const address = core._s9xwasm_state_save();
			assert.ok(size && address);
			return core.HEAPU8.slice(address, address + size);
		},
		load: (bytes) => passBytes(core, bytes, core._s9xwasm_state_load),
	};
}

export function setGates(sram, blocked) {
	sram[3] = uploadStart;
	for (const index of [4, 6, 7, 8, 9]) sram[index] = uploadContinue;
	if (blocked) sram[blocked] = 0;
	sram[5] = 0x6d;
}
