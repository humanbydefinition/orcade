import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error - the vendored runtime has no TypeScript package metadata
import { markSnesState, portableSnesState, prepareSnesState } from '../../../../vendor/snes9x/snes9x-state.js';
// @ts-expect-error - the generated homebrew fixture is an ES module
import { audioAck } from '../../../fixtures/snes/cart.mjs';
// @ts-expect-error - the test fixture helper is an ES module
import * as snesHelpers from '../../../fixtures/snes/core.mjs';
import { importSnesCore, readSnesCore } from '../../../../src/emulators/snes/core-store';
import { coreFixtureBytes } from '../../../harness/core-fixtures';
import { createFakeOpfs } from '../../../harness/fake-opfs';

const { audioRamOffset, captureStockUploadStates, makeTestCore, savedSmpFields, setGates, uploadGates } = snesHelpers;
const gates = uploadGates as Array<[string, number, number]>;

const snesFixture = coreFixtureBytes('snes9x');

describe.skipIf(!snesFixture)('Snes9x audio boot snapshot compatibility', () => {
	let player: Awaited<ReturnType<typeof makeTestCore>>;
	let stockStates: Map<string, Uint8Array>;

	beforeAll(async () => {
		const { storage } = createFakeOpfs();
		await importSnesCore(new Blob([snesFixture!]), storage);
		player = await makeTestCore(undefined, await readSnesCore(storage));
		stockStates = captureStockUploadStates(player);
	});

	function upstreamState(phase: string): Uint8Array {
		return stockStates.get(phase)!.slice();
	}

	function verifyTransferredAudio(): void {
		const raw = player.save();
		const sound = audioRamOffset(raw);
		expect([raw[sound + 0x2ff], raw[sound + 0x300], raw[sound + 0x400]]).toEqual([0x9e, 0x7d, 0x19]);
	}

	it.each(gates)('resumes a stock Snes9x state paused at %s', (phase, marker, gate) => {
		expect(player.loadRom()).toBe(1);
		const original = upstreamState(phase);
		const raw = original.slice();
		const translated = prepareSnesState(raw);
		expect(raw).toEqual(original);
		expect(translated).not.toBeNull();
		expect(player.load(translated)).toBe(1);
		expect(player.sram()[2]).toBe(marker);
		expect(player.sram()[5]).toBe(0x6d);
		setGates(player.sram(), 0);
		player.run();
		expect(player.sram()[2]).toBe(audioAck);
		verifyTransferredAudio();
		expect(player.sram()[gate]).not.toBe(0);
	});

	it.each(gates)('keeps native snapshots exact and exports a portable copy at %s', (_phase, marker, gate) => {
		expect(player.loadRom()).toBe(1);
		setGates(player.sram(), gate);
		player.run();
		expect(player.sram()[2]).toBe(marker);
		const raw = player.save();
		const native = markSnesState(raw.slice());
		expect(native).not.toEqual(raw);
		expect(prepareSnesState(native)).toBe(native);
		expect(player.load(native)).toBe(1);

		const portable = portableSnesState(native);
		expect(portable).not.toBeNull();
		expect(portable).not.toBe(native);
		expect(prepareSnesState(native)).toBe(native);
		expect(player.load(prepareSnesState(portable))).toBe(1);
		setGates(player.sram(), 0);
		player.run();
		expect(player.sram()[2]).toBe(audioAck);
		verifyTransferredAudio();
	});

	it('resumes a pending byte write without skipping or replaying the upload acknowledgement', () => {
		const raw = upstreamState('between-bytes');
		const sound = audioRamOffset(raw);
		const view = savedSmpFields(raw);
		// After byte zero was acknowledged, pause the native SPC store
		// immediately before its final memory-write subcycle.
		raw[sound + 0x200] = 0;
		view.setUint32(1 * 4, 0xd7, true); // MOV [destination]+Y,A.
		view.setUint32(2 * 4, 4, true);
		view.setUint32(3 * 4, 0xffe4, true);
		view.setUint32(5 * 4, 0x8f, true);
		view.setUint32(7 * 4, 0, true);
		view.setUint32(37 * 4, 0x0200, true);

		expect(player.loadRom()).toBe(1);
		expect(player.load(prepareSnesState(raw))).toBe(1);
		setGates(player.sram(), 0);
		player.run();
		expect(player.sram()[2]).toBe(audioAck);
		verifyTransferredAudio();
	});

	it('leaves gameplay snapshots in the standard interchange format after the upload', () => {
		expect(player.loadRom()).toBe(1);
		setGates(player.sram(), 0);
		player.run();
		expect(player.sram()[2]).toBe(audioAck);
		verifyTransferredAudio();
		const raw = player.save();
		expect(markSnesState(raw.slice())).toEqual(raw);
		expect(prepareSnesState(raw)).toBe(raw);
		expect(portableSnesState(raw)).toBe(raw);
	});

	it('refuses unknown IPL execution states without modifying the saved bytes', () => {
		const raw = upstreamState('between-bytes');
		savedSmpFields(raw).setUint32(3 * 4, 0xffff, true);
		const before = raw.slice();
		expect(prepareSnesState(raw)).toBeNull();
		expect(raw).toEqual(before);
	});
});
