// No-Intro / Logiqx DAT text parsing.
import { systemFromExtension, type RomSystem } from '../../shared/systems';
import { parseNameTags, statusFromName } from './name-tags';
import type { DatEntry, NameTags, ReleaseStatus } from './types';

/** DAT text is parsed on the panel thread; bound it before reading it. */
export const MAX_DAT_BYTES = 64 * 1024 * 1024;

/**
 * Validate that a DAT file does not exceed {@link MAX_DAT_BYTES}.
 *
 * @param file File metadata containing `name` and `size`.
 */
export function checkDatSize(file: Pick<File, 'name' | 'size'>): void {
	if (file.size > MAX_DAT_BYTES) {
		throw new Error(`${file.name} exceeds the 64 MiB DAT size limit.`);
	}
}

/**
 * Return the distinct systems represented across a list of DAT entries.
 *
 * @param entries Parsed DAT entries.
 * @returns Deduplicated array of system identifiers in encounter order.
 */
export function systemsInDat(entries: DatEntry[]): RomSystem[] {
	return [...new Set(entries.map((entry) => entry.system))];
}

const ATTR_PATTERN = /([a-z0-9_:-]+)\s*=\s*"([^"]*)"/gi;
const tagPatterns = new Map<string, RegExp>();
const clrmameproPatterns = new Map<string, RegExp>();

function decodeEntities(value: string): string {
	return value
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>');
}

function attrString(source: string): Record<string, string> {
	const out: Record<string, string> = {};
	ATTR_PATTERN.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = ATTR_PATTERN.exec(source))) out[match[1].toLowerCase()] = match[2];
	return out;
}

function tag(source: string, name: string): string | null {
	let pattern = tagPatterns.get(name);
	if (!pattern) {
		pattern = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i');
		tagPatterns.set(name, pattern);
	}
	const match = pattern.exec(source);
	return match ? match[1].trim() : null;
}

function numeric(value: string): number {
	const parsed = Number.parseInt(value, 10);
	return Number.isFinite(parsed) ? parsed : 0;
}

function systemFromName(name: string): RomSystem | null {
	const lower = name.toLowerCase();
	if (lower.includes('super nintendo') || lower.includes('super famicom')) return 'snes';
	// After the SNES check: "Super Nintendo Entertainment System" contains this phrase.
	if (lower.includes('nintendo entertainment system') || lower.includes('family computer')) return 'nes';
	if (/\bnintendo\s+(?:ds|dual screen)\b/.test(lower) && !/download play/.test(lower)) return 'nds';
	if (lower.includes('game boy advance')) return 'gba';
	if (lower.includes('game boy color')) return 'gbc';
	if (lower.includes('game boy')) return 'gb';
	return null;
}

function clrmameproValue(text: string, key: string): string {
	let pattern = clrmameproPatterns.get(key);
	if (!pattern) {
		pattern = new RegExp(`\\b${key}\\s+(?:"([^"]*)"|([^\\s)]+))`);
		clrmameproPatterns.set(key, pattern);
	}
	const match = pattern.exec(text);
	return match ? (match[1] ?? match[2]) : '';
}

function pushDatRomEntry(
	entries: DatEntry[],
	seen: Set<string>,
	args: {
		romName: string;
		headerSystem: RomSystem | null;
		name: string;
		tags: NameTags;
		region: string[];
		status: ReleaseStatus;
		serial: string | null;
		sha1: string;
		crc: string;
		size: string;
	}
): void {
	const system = systemFromExtension(args.romName) ?? args.headerSystem;
	if (!system) return;
	const sha1 = args.sha1.toLowerCase();
	const rawCrc = args.crc.toLowerCase();
	const crc32 = rawCrc ? rawCrc.padStart(8, '0') : '';
	const size = numeric(args.size || '0');
	if (!sha1 && !crc32) return;
	const key = sha1 ? `${system}:sha1:${sha1}` : `${system}:crc:${crc32}:${size}`;
	if (seen.has(key)) return;
	seen.add(key);
	entries.push({
		system,
		name: args.name,
		baseName: args.tags.baseTitle,
		region: args.region,
		languages: args.tags.languages,
		revision: args.tags.revision,
		status: args.status,
		serial: args.serial,
		size,
		crc32,
		sha1,
	});
}

/**
 * Parse the clrmamepro text format that No-Intro DAT-o-MATIC serves. The format
 * nests `rom (...)` inside `game (...)`, so split on game blocks first and then
 * read each flat rom attribute list.
 */
function parseClrmamepro(text: string, systemHint: RomSystem | null): DatEntry[] {
	const header = /clrmamepro\s*\(([\s\S]*?)\n\)/i.exec(text)?.[1] ?? '';
	const headerSystem = systemFromName(clrmameproValue(header, 'name')) ?? systemHint;
	const entries: DatEntry[] = [];
	const seen = new Set<string>();
	const gamePattern = /(?:^|\n)game\s*\(([\s\S]*?)\n\)/g;
	let game: RegExpExecArray | null;

	while ((game = gamePattern.exec(text))) {
		const body = game[1];
		const name = clrmameproValue(body, 'name');
		if (!name) continue;
		const tags = parseNameTags(name);
		const regionTag = clrmameproValue(body, 'region');
		const region = regionTag
			? regionTag
					.split('/')
					.map((part) => part.trim())
					.filter(Boolean)
			: tags.region;
		const serial = clrmameproValue(body, 'serial').trim() || null;
		const category = clrmameproValue(body, 'category');
		const status = category ? statusFromName(category) : tags.status;
		const romPattern = /\brom\s*\(([^\n]*)\)/g;
		let rom: RegExpExecArray | null;

		while ((rom = romPattern.exec(body))) {
			const attrs = rom[1];
			pushDatRomEntry(entries, seen, {
				romName: clrmameproValue(attrs, 'name'),
				headerSystem,
				name,
				tags,
				region,
				status,
				serial: serial ?? (clrmameproValue(attrs, 'serial') || null),
				sha1: clrmameproValue(attrs, 'sha1'),
				crc: clrmameproValue(attrs, 'crc'),
				size: clrmameproValue(attrs, 'size'),
			});
		}
	}

	return entries;
}

/**
 * Parse Logiqx XML or clrmamepro text into DAT entries, skipping unrecognized systems.
 *
 * @param xml Raw Logiqx XML or clrmamepro DAT text.
 * @param systemHint Fallback system used when the DAT header does not name a recognized system.
 * @returns Deduplicated list of parsed DAT entries.
 */
export function parseDat(xml: string, systemHint: RomSystem | null = null): DatEntry[] {
	const text = xml.replace(/^\uFEFF/, '').trimStart();
	if (!text.startsWith('<')) return parseClrmamepro(text, systemHint);
	const headerSystem = systemFromName(tag(text, 'name') ?? '') ?? systemHint;
	const entries: DatEntry[] = [];
	const seen = new Set<string>();
	const gamePattern = /<game\b([^>]*)>([\s\S]*?)<\/game>/gi;
	let game: RegExpExecArray | null;

	while ((game = gamePattern.exec(text))) {
		const gameAttrs = attrString(game[1]);
		const body = game[2];
		const name = decodeEntities(gameAttrs.name || tag(body, 'description') || '');
		if (!name) continue;
		const tags = parseNameTags(name);
		const regionTag = tag(body, 'region');
		const region = regionTag
			? decodeEntities(regionTag)
					.split('/')
					.map((part) => part.trim())
					.filter(Boolean)
			: tags.region;
		const serial = decodeEntities(tag(body, 'serial') ?? '').trim() || null;
		const category = tag(body, 'category') ?? '';
		const status = category ? statusFromName(category) : tags.status;

		const romPattern = /<rom\b([^>]*)\/?>/gi;
		let rom: RegExpExecArray | null;
		while ((rom = romPattern.exec(body))) {
			const attrs = attrString(rom[1]);
			pushDatRomEntry(entries, seen, {
				romName: decodeEntities(attrs.name ?? ''),
				headerSystem,
				name,
				tags,
				region,
				status,
				serial: serial ?? attrs.serial ?? null,
				sha1: attrs.sha1 ?? '',
				crc: attrs.crc ?? '',
				size: attrs.size ?? '0',
			});
		}
	}

	return entries;
}
