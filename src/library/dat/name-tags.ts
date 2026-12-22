// ROM filename tag parsing and title normalization.
import type { NameTags, ReleaseStatus } from './types';

const REGIONS = new Set([
	'usa',
	'europe',
	'japan',
	'world',
	'australia',
	'canada',
	'germany',
	'france',
	'spain',
	'italy',
	'netherlands',
	'sweden',
	'denmark',
	'norway',
	'finland',
	'korea',
	'china',
	'taiwan',
	'brazil',
	'asia',
	'russia',
	'portugal',
	'mexico',
	'united kingdom',
	'uk',
]);

const LANGUAGES: Record<string, string> = {
	en: 'English',
	fr: 'French',
	de: 'German',
	es: 'Spanish',
	it: 'Italian',
	nl: 'Dutch',
	pt: 'Portuguese',
	ru: 'Russian',
	ja: 'Japanese',
	ko: 'Korean',
	zh: 'Chinese',
	sv: 'Swedish',
	da: 'Danish',
	no: 'Norwegian',
	fi: 'Finnish',
	pl: 'Polish',
};

const STATUS_WORDS: Array<[RegExp, ReleaseStatus]> = [
	[/\bproto(?:type)?\b/i, 'proto'],
	[/\bbeta\b/i, 'beta'],
	[/\bdemo\b/i, 'demo'],
	[/\bsample\b/i, 'sample'],
	[/\bdebug\b/i, 'debug'],
	[/\bunl(?:icensed)?\b/i, 'unlicensed'],
	[/\bpirate\b/i, 'unlicensed'],
	[/\bhack\b/i, 'hack'],
	[/\btranslation\b/i, 'translation'],
];

/**
 * Normalize a game title for grouping by stripping accents, punctuation, leading/embedded "the", and extra whitespace.
 *
 * @param value Raw title string.
 * @returns Lowercased normalized title key.
 */
export function normalizeTitle(value: string): string {
	return value
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.replace(/\bthe\b/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Parse region, language, revision, status, and base title tags from a ROM filename or DAT name.
 *
 * @param fileName ROM filename or DAT release name.
 * @returns Parsed base title and release metadata tags.
 */
export function parseNameTags(fileName: string): NameTags {
	const withoutExtension = fileName.replace(/\.[a-z0-9]+$/i, '');
	const groups = [...withoutExtension.matchAll(/\(([^)]*)\)/g)].map((match) => match[1]);
	const brackets = [...withoutExtension.matchAll(/\[([^\]]*)\]/g)].map((match) => match[1]);
	const baseTitle = withoutExtension
		.replace(/\s*\([^)]*\)/g, ' ')
		.replace(/\s*\[[^\]]*\]/g, ' ')
		.replace(/\s+-\s*$/, '')
		.replace(/\s+/g, ' ')
		.trim();

	const region: string[] = [];
	const languages: string[] = [];
	let revision: string | null = null;
	let status: ReleaseStatus = 'retail';

	for (const group of groups) {
		const lower = group.trim().toLowerCase();
		if (REGIONS.has(lower)) {
			region.push(group.trim());
			continue;
		}
		const commaParts = group
			.split(',')
			.map((part) => part.trim())
			.filter(Boolean);
		if (commaParts.length > 1 && commaParts.every((part) => REGIONS.has(part.toLowerCase()))) {
			region.push(...commaParts);
			continue;
		}
		if (/^rev\s+[a-z0-9]+$/i.test(group)) {
			revision = group.replace(/^rev\s+/i, 'Rev ').trim();
			continue;
		}
		if (/^v?\d+\.\d+/i.test(group)) {
			revision = group.trim();
			continue;
		}
		const codes = group.split(',').map((code) => code.trim().toLowerCase());
		if (codes.length > 0 && codes.every((code) => /^[a-z]{2}$/.test(code))) {
			for (const code of codes) {
				const label = LANGUAGES[code];
				if (label) languages.push(label);
			}
			continue;
		}
		for (const [pattern, value] of STATUS_WORDS) {
			if (pattern.test(group)) status = value;
		}
	}

	for (const bracket of brackets) {
		if (/^t[+-]/i.test(bracket.trim()) || /^t$/i.test(bracket.trim())) status = 'translation';
		if (/^h\d*$/i.test(bracket.trim())) status = 'hack';
		if (/^b\d*$/i.test(bracket.trim()) && status === 'retail') status = 'unknown';
	}

	return {
		baseTitle: baseTitle || withoutExtension,
		region: region.length > 0 ? region : ['Unknown'],
		languages,
		revision,
		status,
	};
}
/**
 * Infer a {@link ReleaseStatus} from keywords in a DAT category or release name.
 *
 * @param name Category or release name to inspect.
 * @returns Matching release status, or `'retail'` if no status keyword matches.
 */
export function statusFromName(name: string): ReleaseStatus {
	for (const [pattern, value] of STATUS_WORDS) {
		if (pattern.test(name)) return value;
	}
	return 'retail';
}
