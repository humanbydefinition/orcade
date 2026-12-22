import { beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error - the vendored runtime has no TypeScript package metadata
import { loadSnesCartridge } from '../../../../vendor/snes9x/snes9x-cartridge.js';
// @ts-expect-error - the test fixture helper is an ES module
import { makeTestCore } from '../../../fixtures/snes/core.mjs';
// @ts-expect-error - the generated homebrew fixture is an ES module
import { makeCart } from '../../../fixtures/snes/cart.mjs';
import { coreFixtureBytes } from '../../../harness/core-fixtures';

const cartridges = [
	{ id: 1, chip: 'DSP1', header: { type: 0x03 } },
	{ id: 3, chip: 'DSP3', header: { type: 0x05, speed: 0x30, maker: 0xb2 } },
	{ id: 10, chip: 'ST010', header: { type: 0xf6, speed: 0x30 } },
];

const snesFixture = coreFixtureBytes('snes9x');

describe.skipIf(!snesFixture)('firmware-stripped Snes9x cartridge support', () => {
	let player: Awaited<ReturnType<typeof makeTestCore>>;

	beforeAll(async () => {
		player = await makeTestCore(undefined, snesFixture);
	});

	it('has no chip firmware installation export', () => {
		expect(player.core._orcade_install_firmware).toBeUndefined();
	});

	it.each(cartridges)('reports an unsupported $chip cartridge', ({ id, header, chip }) => {
		const { core } = player;
		const cartridge = makeCart(header);

		const ptr = core._malloc(cartridge.length);
		try {
			core.HEAPU8.set(cartridge, ptr);
			expect(() => loadSnesCartridge(core, ptr, cartridge.length)).toThrow(
				`This game requires ${chip} chip data and cannot run in Orcade.`
			);
			expect(core._orcade_unsupported_chip()).toBe(id);
			expect(core._s9xwasm_exec()).toBe(0);
			expect(core._s9xwasm_state_size()).toBe(0);
			expect(player.loadRom()).toBe(1);
			expect(core._orcade_unsupported_chip()).toBe(0);
		} finally {
			core._free(ptr);
		}
	});
});
