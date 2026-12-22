// Pure ROM title helpers shared by the library, editor, and tests.
import type { HeaderInfo } from './systems';

/** Cartridge header facts a play session needs. */
export type RomInfo = HeaderInfo;

const KNOWN_TITLES: Record<string, string> = {
	BPEE: 'Pokémon Emerald',
	BPED: 'Pokémon Emerald',
	BPEF: 'Pokémon Emerald',
	BPEI: 'Pokémon Emerald',
	BPEJ: 'Pokémon Emerald',
	BPES: 'Pokémon Emerald',
	BPRE: 'Pokémon FireRed',
	BPRD: 'Pokémon FireRed',
	BPRF: 'Pokémon FireRed',
	BPRI: 'Pokémon FireRed',
	BPRJ: 'Pokémon FireRed',
	BPRS: 'Pokémon FireRed',
	BPGE: 'Pokémon LeafGreen',
	BPGD: 'Pokémon LeafGreen',
	BPGF: 'Pokémon LeafGreen',
	BPGI: 'Pokémon LeafGreen',
	BPGJ: 'Pokémon LeafGreen',
	BPGS: 'Pokémon LeafGreen',
	AXVE: 'Pokémon Ruby',
	AXPE: 'Pokémon Sapphire',
};

/**
 * Derive a readable game title from a file name, known game code, or cartridge
 * header. The cartridge header is only 12 characters, so "POKEMON EMER" is all
 * the ROM itself can provide; descriptive file names and known game codes take
 * priority.
 *
 * @param fileName Original ROM file name, if available.
 * @param info Parsed cartridge header fields (`system`, `title`, and `code`).
 * @returns Human-friendly game title.
 */
export function friendlyTitle(
	fileName: string | null | undefined,
	info: Pick<HeaderInfo, 'system' | 'title' | 'code'>
): string {
	const code = info.code?.toUpperCase();
	const source = (fileName ?? '').replace(/\.[^.]+$/, '').trim();
	const cleaned = source
		.replace(/_+/g, ' ')
		.replace(/\s*[([](?:[^)\]]*)[)\]]/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/\s+Version\s*$/i, '')
		.replace(/^Pokemon\s*-\s*/i, 'Pokémon ')
		.replace(/^Pokemon\b/i, 'Pokémon')
		.trim();

	const headerLike = source.length > 0 && source.length <= 16 && /^[A-Z0-9 .'-]+$/.test(source);
	const generic = /^(rom|game|unknown|untitled|dev[- ]?rom)$/i.test(cleaned);

	// A descriptive file name keeps ROM hacks and fan translations readable.
	if (cleaned && !headerLike && !generic) return cleaned;

	if (code && KNOWN_TITLES[code]) return KNOWN_TITLES[code];
	return cleaned || displayTitle(info);
}

/**
 * Return the display label shown on the HUD and panel for a cartridge.
 *
 * @param info Cartridge header subset containing `system` and `title`.
 * @returns Header title when present, or a system-based fallback label.
 */
export function displayTitle(info: Pick<HeaderInfo, 'system' | 'title'>): string {
	return info.title || (info.system === 'gba' ? 'GBA ROM' : info.system.toUpperCase());
}
