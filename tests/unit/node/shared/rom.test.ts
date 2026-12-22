import { describe, expect, it } from 'vitest';
import { sha1Hex } from '../../../../src/shared/hash';
import { displayTitle, friendlyTitle } from '../../../../src/shared/rom';
import { sanitizeFileName } from '../../../../src/shared/file-name';
import { identifyHeader, type HeaderInfo } from '../../../../src/shared/systems';

function header(bytes: Uint8Array, fileType?: string): HeaderInfo {
	const info = identifyHeader(bytes, fileType);
	if (!info) throw new Error('test ROM has no header');
	return info;
}

function gbaRom(title = 'POKEMON EMER', code = 'BPEE'): Uint8Array {
	const bytes = new Uint8Array(0x200);
	bytes.set(new TextEncoder().encode(title), 0xa0);
	bytes.set(new TextEncoder().encode(code), 0xac);
	bytes[0xb2] = 0x96;
	return bytes;
}

function gbcRom(title = 'POKEMON GOLD', cgb = 0x80): Uint8Array {
	const bytes = new Uint8Array(0x200);
	bytes.set(new TextEncoder().encode(title), 0x134);
	bytes[0x143] = cgb;
	return bytes;
}

function snesRom(title = 'EARTH BOUND'): Uint8Array {
	const bytes = new Uint8Array(0x10000);
	const base = 0xffc0;
	bytes.set(new TextEncoder().encode(title), base);
	const checksum = 0x1234;
	const complement = checksum ^ 0xffff;
	bytes[base + 0x1c] = complement & 0xff;
	bytes[base + 0x1d] = complement >> 8;
	bytes[base + 0x1e] = checksum & 0xff;
	bytes[base + 0x1f] = checksum >> 8;
	return bytes;
}

describe('session helpers', () => {
	it('reads a GBA header', () => {
		const bytes = gbaRom();
		const info = header(bytes, 'gba');
		expect(info.system).toBe('gba');
		expect(info.title).toBe('POKEMON EMER');
		expect(info.code).toBe('BPEE');
		expect(displayTitle(info)).toBe('POKEMON EMER');
	});

	it('reads a GBC header and falls back for a headerless GB dump', () => {
		const color = header(gbcRom(), 'gbc');
		expect(color.system).toBe('gbc');
		expect(color.title).toBe('POKEMON GOLD');

		const plain = header(gbcRom('TETRIS', 0), 'gb');
		expect(plain.system).toBe('gb');
		expect(plain.title).toBe('TETRIS');
		expect(displayTitle(plain)).toBe('TETRIS');
	});

	it('reads a SNES header and namespaces saves by snes', () => {
		const info = header(snesRom(), 'sfc');
		expect(info.system).toBe('snes');
		expect(info.title).toBe('EARTH BOUND');
		expect(info.headerBytes).toBe(0);
		expect(friendlyTitle('EarthBound (USA).sfc', info)).toBe('EarthBound');
	});

	it('one changed byte changes the SHA-1', async () => {
		const first = gbaRom();
		const second = gbaRom();
		second[0x100] ^= 0xff;
		expect(await sha1Hex(first)).not.toBe(await sha1Hex(second));
	});

	it('prefers a known game title over the truncated header', () => {
		const info = header(gbaRom(), 'gba');
		expect(friendlyTitle('POKEMON EMER', info)).toBe('Pokémon Emerald');
		expect(friendlyTitle('Pokemon - Emerald Version (USA, Europe).gba', info)).toBe('Pokémon Emerald');
	});

	it('keeps a descriptive hack name', () => {
		const info = header(gbaRom(), 'gba');
		expect(friendlyTitle('Pokemon Emerald Randomizer.gba', info)).toBe('Pokémon Emerald Randomizer');
	});

	it('cleans an unknown file name when no game code is known', () => {
		const info = header(gbcRom('TETRIS', 0), 'gb');
		expect(friendlyTitle('Tetris (World) [b].gb', info)).toBe('Tetris');
	});

	it('sanitizeFileName removes invalid characters, collapses spaces, and falls back', () => {
		expect(sanitizeFileName('EarthBound: USA')).toBe('EarthBound USA');
		expect(sanitizeFileName('a/b\\c*d?e"f<g>h|i')).toBe('abcdefghi');
		expect(sanitizeFileName('  Pokémon   Emerald  ')).toBe('Pokémon Emerald');
		expect(sanitizeFileName('  :::  ')).toBe('game');
		expect(sanitizeFileName('', 'cartridge')).toBe('cartridge');
	});
});
