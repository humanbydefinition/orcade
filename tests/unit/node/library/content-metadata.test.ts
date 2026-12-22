import { describe, expect, it } from 'vitest';
import { buildContent, projectContentMetadata } from '../../../../src/library/catalog/content-metadata';
import { buildDatIndex } from '../../../../src/library/dat/match-index';
import { parseDat } from '../../../../src/library/dat/parser';
import { primaryLocation } from '../../../../src/library/catalog/locations';
import { type LocationRecord } from '../../../../src/library/catalog/types';

describe('content-metadata', () => {
	it('uses the same release metadata for new and refreshed content', () => {
		const entries = parseDat(
			'<datafile><game name="Example (USA) (Rev 1)"><rom name="game.gba" size="1" crc="12345678" /></game></datafile>'
		);
		const index = buildDatIndex(entries);
		const content = buildContent(
			{
				sha1: 'abc',
				crc32: '12345678',
				size: 1,
				fileName: 'game.gba',
				header: { system: 'gba', title: 'Game', code: null },
			},
			index
		);
		const refreshed = projectContentMetadata(content, 'game.gba', index);
		expect(content.datName).toBe('Example (USA) (Rev 1)');
		expect(content.groupKey).toBe(refreshed.groupKey);
		expect(content.variantLabel).toBe(refreshed.variantLabel);
		expect(content.region).toEqual(refreshed.region);
	});

	it('does not group hacks of a base game with its retail releases', () => {
		const datText = `<datafile>
    <game name="Pokemon Emerald (USA)"><rom name="Pokemon Emerald (USA).gba" size="16777216" crc="aaaaaaaa" sha1="${'a'.repeat(40)}" /></game>
    <game name="Pokemon Emerald (Japan)"><rom name="Pokemon Emerald (Japan).gba" size="16777216" crc="bbbbbbbb" sha1="${'c'.repeat(40)}" /></game>
  </datafile>`;
		const index = buildDatIndex(parseDat(datText));
		const build = (sha1: string, crc32: string, fileName: string, code: string) =>
			buildContent(
				{
					sha1,
					crc32,
					size: 16777216,
					fileName,
					header: { system: 'gba', title: 'POKEMON EMER', code },
				},
				index
			);
		const us = build('a'.repeat(40), 'aaaaaaaa', 'Pokemon Emerald (USA).gba', 'BPEE');
		const jp = build('c'.repeat(40), 'bbbbbbbb', 'Pokemon Emerald (Japan).gba', 'BPEJ');
		const hack = build('d'.repeat(40), '22222222', 'Pokemon Emerald - Radical Red.gba', 'BPEE');
		expect(us.groupKey).toBe('gba:dat:pokemon emerald');
		expect(jp.groupKey).toBe(us.groupKey);
		expect(hack.groupKey).toBe('gba:title:pokemon emerald radical red');
		expect(hack.groupKey).not.toBe(us.groupKey);
	});

	it('does not group edition variants of one hack together', () => {
		const index = buildDatIndex([]);
		const build = (sha1: string, fileName: string) =>
			buildContent(
				{
					sha1,
					crc32: '33333333',
					size: 33554432,
					fileName,
					header: { system: 'gba', title: 'POKEMON EMER', code: 'BPEE' },
				},
				index
			);
		const ex = build('e'.repeat(40), 'Pokemon Emerald Rogue (v2.2.1-EX).gba');
		const vanilla = build('f'.repeat(40), 'Pokemon Emerald Rogue (v2.2.1-Vanilla).gba');
		expect(ex.revision).toBe('v2.2.1-EX');
		expect(vanilla.revision).toBe('v2.2.1-Vanilla');
		expect(ex.groupKey).toBe('gba:title:pokemon emerald rogue:ex');
		expect(vanilla.groupKey).toBe('gba:title:pokemon emerald rogue:vanilla');
	});

	it('prefers available files and then sorts paths in primaryLocation', () => {
		const location = (relativePath: string, missing: boolean): LocationRecord => ({
			id: relativePath,
			contentId: 'game',
			sourceId: 'source',
			relativePath,
			fileName: relativePath,
			size: 1,
			modifiedAt: 1,
			missing,
			lastSeenAt: 1,
		});
		const locations = [location('a.gba', true), location('z.gba', false), location('b.gba', false)];
		expect(primaryLocation(locations)?.fileName).toBe('b.gba');
		expect(locations[0].fileName).toBe('a.gba');
	});
});
