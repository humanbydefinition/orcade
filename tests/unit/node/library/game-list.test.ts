import { describe, expect, it } from 'vitest';
import {
	annotateVersions,
	applyOnePerGame,
	displayName,
	formatPlaytime,
	formatRelativeTime,
	formatSize,
	libraryCounts,
	recentGames,
	visibleGames,
} from '../../../../src/library/catalog/game-list';
import type { GameRecord, LocationRecord } from '../../../../src/library/catalog/types';

function location(id: string, contentId: string): LocationRecord {
	return {
		id,
		contentId,
		sourceId: 'src',
		relativePath: `${id}.gba`,
		fileName: `${id}.gba`,
		size: 1024,
		modifiedAt: 0,
		missing: false,
		lastSeenAt: 1,
	};
}

function game(partial: Partial<GameRecord> & { contentId: string }): GameRecord {
	const title = partial.title ?? partial.contentId;
	const contentId = partial.contentId;
	return {
		contentId,
		sha1: contentId,
		crc32: '',
		size: partial.size ?? 1024 * 1024,
		canonicalSha1: partial.canonicalSha1 ?? null,
		canonicalCrc32: partial.canonicalCrc32 ?? null,
		canonicalSize: partial.canonicalSize ?? null,
		headerBytes: partial.headerBytes ?? 0,
		system: partial.system ?? 'gba',
		title,
		customTitle: partial.customTitle ?? null,
		code: partial.code ?? null,
		addedAt: partial.addedAt ?? 1,
		favorite: partial.favorite ?? false,
		playCount: partial.playCount ?? 0,
		lastPlayedAt: partial.lastPlayedAt ?? null,
		playtimeMs: partial.playtimeMs ?? 0,
		datName: partial.datName ?? null,
		region: partial.region ?? ['USA'],
		languages: partial.languages ?? [],
		revision: partial.revision ?? null,
		status: partial.status ?? 'retail',
		serial: partial.serial ?? null,
		groupKey: partial.groupKey ?? `title:${title.toLowerCase()}`,
		variantLabel: partial.variantLabel ?? 'USA',
		locations: partial.locations ?? [location(contentId, contentId)],
		sourceId: partial.sourceId ?? 'src',
		relativePath: partial.relativePath ?? `${contentId}.gba`,
		fileName: partial.fileName ?? `${contentId}.gba`,
		missing: partial.missing ?? false,
		versionCount: 1,
	};
}

describe('library model', () => {
	it('counts systems and favorites', () => {
		const counts = libraryCounts([
			game({ contentId: 'a', system: 'gba' }),
			game({ contentId: 'b', system: 'gba', favorite: true }),
			game({ contentId: 'c', system: 'gb' }),
			game({ contentId: 'd', system: 'gbc', favorite: true }),
			game({ contentId: 'e', system: 'snes' }),
		]);
		expect(counts.all).toBe(5);
		expect(counts.gba).toBe(2);
		expect(counts.gb).toBe(1);
		expect(counts.gbc).toBe(1);
		expect(counts.snes).toBe(1);
		expect(counts.favorite).toBe(2);
	});

	it('sorts most played by chosen version then name while keeping missing games last', () => {
		const games = [
			game({ contentId: 'eu', title: 'Game', groupKey: 'same', region: ['Europe'], playtimeMs: 900_000 }),
			game({ contentId: 'us', title: 'Game', groupKey: 'same', region: ['USA'], playtimeMs: 60_000 }),
			game({ contentId: 'other', title: 'Other', playtimeMs: 120_000 }),
			game({ contentId: 'missing', title: 'Missing', playtimeMs: 1_000_000, missing: true }),
		];
		expect(
			visibleGames(games, { filter: 'all', query: '', sort: 'playtime', onePerGame: true }).map(
				(g) => g.contentId
			)
		).toEqual(['other', 'us', 'missing']);
		expect(formatPlaytime(0)).toBe('');
		expect(formatPlaytime(1)).toBe('Less than 1 min');
		expect(formatPlaytime(3_900_000)).toContain('1');
	});

	it('filters by system, favorite and search text', () => {
		const games = [
			game({ contentId: 'emerald', title: 'Pokémon Emerald', code: 'BPEE' }),
			game({ contentId: 'tetris', title: 'Tetris', system: 'gb' }),
			game({ contentId: 'earthbound', title: 'EarthBound', system: 'snes' }),
			game({ contentId: 'golden', title: 'Golden Sun', favorite: true }),
		];
		expect(visibleGames(games, { filter: 'gb', query: '', sort: 'name' }).map((entry) => entry.contentId)).toEqual([
			'tetris',
		]);
		expect(
			visibleGames(games, { filter: 'snes', query: '', sort: 'name' }).map((entry) => entry.contentId)
		).toEqual(['earthbound']);
		expect(
			visibleGames(games, { filter: 'favorite', query: '', sort: 'name' }).map((entry) => entry.contentId)
		).toEqual(['golden']);
		expect(
			visibleGames(games, { filter: 'all', query: 'bpee', sort: 'name' }).map((entry) => entry.contentId)
		).toEqual(['emerald']);
	});

	it('annotates variants and keeps missing files last', () => {
		const games = [
			game({ contentId: 'us', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['USA'] }),
			game({ contentId: 'eu', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['Europe'] }),
			game({ contentId: 'missing', title: 'Aardvark', missing: true }),
		];
		const visible = visibleGames(games, { filter: 'all', query: '', sort: 'name' });
		expect(visible.find((entry) => entry.contentId === 'us')?.versionCount).toBe(2);
		expect(visible[visible.length - 1].contentId).toBe('missing');
		expect(annotateVersions(games)[0].versionCount).toBe(2);
	});

	it('prefers region, then retail, then newest revision in 1G1R', () => {
		const games = [
			game({ contentId: 'eu', groupKey: 'gba:dat:pokemon emerald', region: ['Europe'], variantLabel: 'Europe' }),
			game({ contentId: 'us', groupKey: 'gba:dat:pokemon emerald', region: ['USA'], variantLabel: 'USA' }),
			game({
				contentId: 'rev',
				groupKey: 'gba:dat:pokemon emerald',
				region: ['USA'],
				revision: 'Rev 1',
				variantLabel: 'USA · Rev 1',
			}),
			game({ contentId: 'beta', groupKey: 'gba:dat:pokemon firered', region: ['USA'], status: 'beta' }),
			game({ contentId: 'retail', groupKey: 'gba:dat:pokemon firered', region: ['Europe'], status: 'retail' }),
		];
		const chosen = applyOnePerGame(games, 'us-eu-jp');
		expect(chosen.map((entry) => entry.contentId).sort()).toEqual(['retail', 'rev']);
	});

	it('keeps hacks as their own games under 1G1R', () => {
		const games = [
			game({ contentId: 'us', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['USA'] }),
			game({ contentId: 'eu', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['Europe'] }),
			game({
				contentId: 'radical',
				title: 'Emerald Radical Red',
				groupKey: 'gba:title:pokemon emerald radical red',
				status: 'hack',
			}),
			game({
				contentId: 'unbound',
				title: 'Emerald Unbound',
				groupKey: 'gba:title:pokemon emerald unbound',
				status: 'hack',
			}),
		];
		expect(
			applyOnePerGame(games)
				.map((entry) => entry.contentId)
				.sort()
		).toEqual(['radical', 'unbound', 'us']);
		const visible = visibleGames(games, { filter: 'all', query: '', sort: 'name' });
		expect(visible.find((entry) => entry.contentId === 'us')?.versionCount).toBe(2);
		expect(visible.find((entry) => entry.contentId === 'radical')?.versionCount).toBe(1);
		expect(visible.find((entry) => entry.contentId === 'unbound')?.versionCount).toBe(1);
		expect(
			visibleGames(games, { filter: 'all', query: '', sort: 'name', onePerGame: true })
				.map((entry) => entry.contentId)
				.sort()
		).toEqual(['radical', 'unbound', 'us']);
	});

	it('keeps edition variants on their own row under 1G1R', () => {
		const games = [
			game({
				contentId: 'ex',
				title: 'Emerald Rogue',
				groupKey: 'gba:title:pokemon emerald rogue:ex',
				variantLabel: 'v2.2.1-EX',
			}),
			game({
				contentId: 'vanilla',
				title: 'Emerald Rogue',
				groupKey: 'gba:title:pokemon emerald rogue:vanilla',
				variantLabel: 'v2.2.1-Vanilla',
			}),
			game({ contentId: 'us', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['USA'] }),
			game({ contentId: 'eu', title: 'Emerald', groupKey: 'gba:dat:pokemon emerald', region: ['Europe'] }),
		];
		expect(
			applyOnePerGame(games)
				.map((entry) => entry.contentId)
				.sort()
		).toEqual(['ex', 'us', 'vanilla']);
		const visible = visibleGames(games, { filter: 'all', query: '', sort: 'name' });
		expect(visible.find((entry) => entry.contentId === 'ex')?.versionCount).toBe(1);
		expect(visible.find((entry) => entry.contentId === 'vanilla')?.versionCount).toBe(1);
		expect(visible.find((entry) => entry.contentId === 'us')?.versionCount).toBe(2);
	});

	it('ignores missing files in recent games', () => {
		const games = [
			game({ contentId: 'a', lastPlayedAt: 10 }),
			game({ contentId: 'b', lastPlayedAt: 40 }),
			game({ contentId: 'c', lastPlayedAt: 30, missing: true }),
		];
		expect(recentGames(games, 2).map((entry) => entry.contentId)).toEqual(['b', 'a']);
	});

	it('defaults recent games to at most eight', () => {
		const games = Array.from({ length: 10 }, (_, index) => game({ contentId: `g${index}`, lastPlayedAt: index }));
		const recent = recentGames(games);
		expect(recent).toHaveLength(8);
		expect(recent[0]?.contentId).toBe('g9');
	});

	it('prefers custom names and keeps formats stable', () => {
		expect(displayName(game({ contentId: 'x', title: 'Pokémon Emerald', customTitle: 'Emerald hack' }))).toBe(
			'Emerald hack'
		);
		expect(formatSize(12.4 * 1024 * 1024)).toBe('12 MB');
		expect(formatSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
		expect(formatRelativeTime(1000, 1000 + 5 * 60 * 1000)).toBe('5m ago');
	});
});
