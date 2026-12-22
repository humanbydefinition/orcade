import { describe, expect, it } from 'vitest';
import {
	ALL_ROM_EXTENSIONS,
	identifyHeader,
	saveEngineDir,
	systemDef,
	systemFromExtension,
} from '../../../../src/shared/systems';

function gbaRom(title = 'POKEMON EMER', code = 'BPEE'): Uint8Array {
	const bytes = new Uint8Array(0x200);
	bytes.set(new TextEncoder().encode(title), 0xa0);
	bytes.set(new TextEncoder().encode(code), 0xac);
	bytes[0xb2] = 0x96;
	return bytes;
}

function gbRom(title = 'TETRIS', flag = 0): Uint8Array {
	const bytes = new Uint8Array(0x200);
	bytes.set(new TextEncoder().encode(title), 0x134);
	bytes[0x143] = flag;
	return bytes;
}

function nesRom(
	options: { battery?: boolean; trainer?: boolean; magic?: boolean; gbaByte?: boolean } = {}
): Uint8Array {
	const bytes = new Uint8Array(0x8000);
	if (options.magic ?? true) bytes.set([0x4e, 0x45, 0x53, 0x1a], 0);
	bytes[4] = 2; // 32 KiB PRG
	bytes[5] = 1; // 8 KiB CHR
	bytes[6] = ((options.battery ?? true) ? 0x02 : 0) | (options.trainer ? 0x04 : 0);
	bytes[7] = 0x08; // NES 2.0 identifier
	if (options.gbaByte) bytes[0xb2] = 0x96;
	return bytes;
}

function snesRom(mapping: 'lorom' | 'hirom' = 'hirom', title = 'EARTH BOUND', headerBytes = 0): Uint8Array {
	const size = 0x10000;
	const bytes = new Uint8Array(size + headerBytes);
	const base = headerBytes + (mapping === 'lorom' ? 0x7fc0 : 0xffc0);
	bytes.set(new TextEncoder().encode(title), base);
	const checksum = 0x1234;
	const complement = checksum ^ 0xffff;
	bytes[base + 0x1c] = complement & 0xff;
	bytes[base + 0x1d] = complement >> 8;
	bytes[base + 0x1e] = checksum & 0xff;
	bytes[base + 0x1f] = checksum >> 8;
	return bytes;
}

describe('systems identification and metadata', () => {
	it('identifies a GBA header from the fixed byte', () => {
		const info = identifyHeader(gbaRom(), 'gba');
		expect(info).toBeTruthy();
		expect(info?.system).toBe('gba');
		expect(info?.title).toBe('POKEMON EMER');
		expect(info?.code).toBe('BPEE');
	});

	it('identifies GB and GBC from the CGB flag and the suffix', () => {
		const plain = identifyHeader(gbRom(), 'gb');
		const enhanced = identifyHeader(gbRom('POKEMON YELLOW', 0x80), 'gb');
		const color = identifyHeader(gbRom('POKEMON CRYSTAL', 0xc0), 'gb');
		expect(plain?.system).toBe('gb');
		expect(enhanced?.system).toBe('gb');
		expect(color?.system).toBe('gbc');
	});

	it('recognises alias suffixes for the same dumps', () => {
		expect(identifyHeader(gbRom('TETRIS', 0), 'dmg')?.system).toBe('gb');
		expect(identifyHeader(gbRom('TETRIS', 0x80), 'sgb')?.system).toBe('gb');
		expect(identifyHeader(gbRom('LINK', 0), 'cgb')?.system).toBe('gbc');
		expect(identifyHeader(gbRom('LINK', 0xc0), 'cgb')?.system).toBe('gbc');
		expect(identifyHeader(gbaRom(), 'agb')?.system).toBe('gba');
	});

	it('sniffs an unmistakable CGB header even without a suffix', () => {
		const info = identifyHeader(gbRom('POKEMON GOLD', 0xc0), '');
		expect(info?.system).toBe('gbc');
		expect(identifyHeader(gbRom('TETRIS', 0), '')).toBeNull();
	});

	it('identifies SNES LoROM and HiROM headers', () => {
		const lo = identifyHeader(snesRom('lorom', 'LO ROM'), 'sfc');
		expect(lo?.system).toBe('snes');
		expect(lo?.title).toBe('LO ROM');
		expect(lo?.mapping).toBe('lorom');
		expect(lo?.headerBytes).toBe(0);

		const hi = identifyHeader(snesRom('hirom'), 'sfc');
		expect(hi?.system).toBe('snes');
		expect(hi?.title).toBe('EARTH BOUND');
		expect(hi?.mapping).toBe('hirom');
	});

	it('strips a validated 512-byte .smc copier header', () => {
		const info = identifyHeader(snesRom('hirom', 'EARTH BOUND', 512), 'smc');
		expect(info?.system).toBe('snes');
		expect(info?.headerBytes).toBe(512);
		expect(info?.mapping).toBe('hirom');
		expect(info?.title).toBe('EARTH BOUND');
	});

	it('sniffs an unmistakable SNES checksum without a suffix', () => {
		const info = identifyHeader(snesRom('hirom'), '');
		expect(info?.system).toBe('snes');
		expect(info?.mapping).toBe('hirom');
	});

	it('identifies NES iNES and NES 2.0 headers, with and without a trainer', () => {
		const plain = identifyHeader(nesRom(), 'game.nes');
		expect(plain?.system).toBe('nes');
		expect(plain?.title).toBe('NES ROM');
		expect(plain?.headerBytes).toBe(16);

		const trained = identifyHeader(nesRom({ trainer: true }), '.NES');
		expect(trained?.system).toBe('nes');
		expect(trained?.headerBytes).toBe(528);

		// An explicit .nes name wins over an incidental GBA fixed byte in PRG data.
		expect(identifyHeader(nesRom({ gbaByte: true }), 'game.nes')?.system).toBe('nes');
		// Unknown names sniff NES only on the magic.
		expect(identifyHeader(nesRom({ gbaByte: true }), '')?.system).toBe('nes');
		expect(identifyHeader(nesRom({ magic: false }), '')).toBeNull();
		// Explicit .nes without magic still identifies as NES; the core decides at load.
		const headless = identifyHeader(nesRom({ magic: false }), 'game.nes');
		expect(headless?.system).toBe('nes');
		expect(headless?.headerBytes).toBe(0);
	});

	it('each system has an aspect and a screen size', () => {
		for (const id of ['gba', 'gb', 'gbc', 'snes', 'nes'] as const) {
			const def = systemDef(id);
			expect(def.aspect).toBeGreaterThan(1);
			expect(def.screenWidth).toBeGreaterThan(0);
			expect(def.screenHeight).toBeGreaterThan(0);
		}
	});

	it('exports unified ROM extensions, system lookup, and engine directories', () => {
		for (const ext of ['gba', 'agb', 'gb', 'dmg', 'sgb', 'gbc', 'cgb', 'sfc', 'smc', 'fig', 'swc', 'nes']) {
			expect(ALL_ROM_EXTENSIONS.has(ext)).toBe(true);
		}
		expect(ALL_ROM_EXTENSIONS.has('zip')).toBe(false);

		expect(systemFromExtension('Emerald.agb')).toBe('gba');
		expect(systemFromExtension('.GBA')).toBe('gba');
		expect(systemFromExtension('Tetris.dmg')).toBe('gb');
		expect(systemFromExtension('Donkey Kong.sgb')).toBe('gb');
		expect(systemFromExtension('Crystal.cgb')).toBe('gbc');
		expect(systemFromExtension('EarthBound.SFC')).toBe('snes');
		expect(systemFromExtension('smc')).toBe('snes');
		expect(systemFromExtension('readme.txt')).toBeNull();
		expect(systemFromExtension(undefined)).toBeNull();

		expect(saveEngineDir('gba')).toBe('mgba');
		expect(saveEngineDir('gb')).toBe('mgba');
		expect(saveEngineDir('gbc')).toBe('mgba');
		expect(saveEngineDir('snes')).toBe('snes9x');
		expect(saveEngineDir('nes')).toBe('fceumm');
		expect(systemFromExtension('Super Mario Bros.NES')).toBe('nes');
	});

	it('validates Nintendo DS executable ranges before classifying a named ROM', () => {
		const bytes = new Uint8Array(0x8000);
		const view = new DataView(bytes.buffer);
		bytes.set(new TextEncoder().encode('DS TEST'), 0);
		bytes.set(new TextEncoder().encode('TEST'), 0x0c);
		bytes[0xb2] = 0x96; // An incidental GBA fixed byte cannot override a DS suffix.
		view.setUint32(0x20, 0x4000, true);
		view.setUint32(0x2c, 0x400, true);
		view.setUint32(0x30, 0x5000, true);
		view.setUint32(0x3c, 0x400, true);
		expect(identifyHeader(bytes, 'test.NDS')?.system).toBe('nds');
		expect(identifyHeader(bytes, '.nds')?.code).toBe('TEST');
		expect(identifyHeader(bytes.subarray(0, 0x200), '.nds', bytes.length)?.title).toBe('DS TEST');
		expect(identifyHeader(bytes.subarray(0, 0x4200), '.nds')).toBeNull();
		expect(systemFromExtension('.nds')).toBe('nds');
		expect(saveEngineDir('nds')).toBe('melonds');
	});
});
