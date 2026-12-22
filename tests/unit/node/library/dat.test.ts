import { describe, expect, it } from 'vitest';
import { buildDatIndex, matchDat } from '../../../../src/library/dat/match-index';
import { checkDatSize, parseDat } from '../../../../src/library/dat/parser';
import { editionSuffix, groupKeyFor, regionRank, variantLabel } from '../../../../src/library/catalog/editions';
import { parseNameTags } from '../../../../src/library/dat/name-tags';

const SAMPLE = `<?xml version="1.0"?>
<datafile>
  <header>
    <name>Nintendo - Game Boy Advance</name>
    <version>2026</version>
  </header>
  <game name="Pokemon - Emerald Version (USA, Europe)">
    <description>Pokemon - Emerald Version (USA, Europe)</description>
    <region>USA / Europe</region>
    <serial>BPEE</serial>
    <rom name="Pokemon - Emerald Version (USA, Europe).gba" size="16777216" crc="1F1C08FB" md5="605B89B67018ABCEA91E693A4DD25BE3" sha1="F3AE088181BF583E55DAF962A92BB46F4F1D07B7" serial="BPEE" />
  </game>
  <game name="Pokemon - Feuerrote Edition (Germany)">
    <description>Pokemon - Feuerrote Edition (Germany)</description>
    <region>Germany</region>
    <serial>BPRD</serial>
    <rom name="Pokemon - Feuerrote Edition (Germany).gba" size="16777216" crc="AAAA1111" sha1="BBBB2222" serial="BPRD" />
  </game>
</datafile>`;

const SNES_SAMPLE = `<?xml version="1.0"?>
<datafile>
  <header>
    <name>Nintendo - Super Nintendo Entertainment System</name>
    <version>2026</version>
  </header>
  <game name="EarthBound (USA)">
    <description>EarthBound (USA)</description>
    <region>USA</region>
    <rom name="EarthBound (USA).sfc" size="3145728" crc="DC9BB451" md5="A864B2E5C141D2DEC1C4CBED75A42A85" sha1="D67A8EF36EF616BC39306AA1B486E1BD3047815A" />
  </game>
</datafile>`;

const NES_SAMPLE = `<?xml version="1.0"?>
<datafile>
  <header>
    <name>Nintendo - Nintendo Entertainment System</name>
    <version>2026</version>
  </header>
  <game name="Super Mario Bros. (World)">
    <description>Super Mario Bros. (World)</description>
    <region>World</region>
    <rom name="Super Mario Bros. (World).nes" size="40976" crc="7650F06D" sha1="A0C9098E4FAAEFAA4E52410F62A8CD382A87A8A4" />
  </game>
</datafile>`;

const CLRMAMEPRO = `clrmamepro (
	name "Nintendo - Super Nintendo Entertainment System"
	version "2026.11.14"
	extensions "bin|sfc"
)

game (
	name "EarthBound (USA)"
	region "USA"
	rom ( name "EarthBound (USA).sfc" size 3145728 crc DC9BB451 md5 A864B2E5C141D2DEC1C4CBED75A42A85 sha1 D67A8EF36EF616BC39306AA1B486E1BD3047815A )
)
`;

describe('dat', () => {
	it('parses Logiqx DAT entries, systems and hashes', () => {
		const entries = parseDat(SAMPLE);
		expect(entries).toHaveLength(2);
		expect(entries[0].system).toBe('gba');
		expect(entries[0].name).toBe('Pokemon - Emerald Version (USA, Europe)');
		expect(entries[0].serial).toBe('BPEE');
		expect(entries[0].size).toBe(16777216);
		expect(entries[0].crc32).toBe('1f1c08fb');
		expect(entries[0].sha1).toBe('f3ae088181bf583e55daf962a92bb46f4f1d07b7');
		expect(entries[0].region).toEqual(['USA', 'Europe']);
	});

	it('matches by SHA-1 first and by CRC plus size second', () => {
		const index = buildDatIndex(parseDat(SAMPLE));
		const bySha = matchDat(index, 'gba', {
			sha1: 'f3ae088181bf583e55daf962a92bb46f4f1d07b7',
			crc32: '',
			size: 0,
		});
		expect(bySha?.serial).toBe('BPEE');
		const byCrc = matchDat(index, 'gba', {
			sha1: '',
			crc32: '1f1c08fb',
			size: 16777216,
		});
		expect(byCrc?.serial).toBe('BPEE');
		expect(matchDat(index, 'gba', { sha1: 'nope', crc32: '00000000', size: 1 })).toBeNull();
	});

	it('parses clrmamepro No-Intro DATs', () => {
		const entries = parseDat(CLRMAMEPRO);
		expect(entries).toHaveLength(1);
		expect(entries[0].system).toBe('snes');
		expect(entries[0].name).toBe('EarthBound (USA)');
		expect(entries[0].size).toBe(3145728);
		expect(entries[0].crc32).toBe('dc9bb451');
		expect(entries[0].sha1).toBe('d67a8ef36ef616bc39306aa1b486e1bd3047815a');
	});

	it('parses SNES DATs and matches canonical hashes', () => {
		const entries = parseDat(SNES_SAMPLE);
		expect(entries).toHaveLength(1);
		expect(entries[0].system).toBe('snes');
		expect(entries[0].name).toBe('EarthBound (USA)');
		expect(entries[0].region).toEqual(['USA']);

		const index = buildDatIndex(entries);
		const full = matchDat(index, 'snes', {
			sha1: 'd67a8ef36ef616bc39306aa1b486e1bd3047815a',
			crc32: 'dc9bb451',
			size: 3145728,
		});
		expect(full?.name).toBe('EarthBound (USA)');

		const canonical = matchDat(index, 'snes', {
			sha1: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
			crc32: '11111111',
			size: 3146240,
			canonicalSha1: 'd67a8ef36ef616bc39306aa1b486e1bd3047815a',
			canonicalCrc32: 'dc9bb451',
			canonicalSize: 3145728,
		});
		expect(canonical?.name).toBe('EarthBound (USA)');
		expect(
			groupKeyFor({
				baseTitle: canonical?.baseName ?? '',
				serial: null,
				system: 'snes',
				dat: canonical,
			})
		).toBe('snes:dat:earthbound');
	});

	it('parses NES DATs and matches headed ROMs by canonical hashes', () => {
		const entries = parseDat(NES_SAMPLE);
		expect(entries).toHaveLength(1);
		expect(entries[0].system).toBe('nes');
		// The SNES DAT header name must not be claimed by the NES phrase check.
		expect(parseDat(SNES_SAMPLE)[0].system).toBe('snes');

		const index = buildDatIndex(entries);
		// A headed .nes file (16-byte iNES header + image) matches the
		// headerless DAT entry through its canonical SHA-1 and CRC+size.
		const canonical = matchDat(index, 'nes', {
			sha1: 'b'.repeat(40),
			crc32: '00000000',
			size: 40976 + 16,
			canonicalSha1: 'a0c9098e4faaefaa4e52410f62a8cd382a87a8a4',
			canonicalCrc32: '7650f06d',
			canonicalSize: 40976,
		});
		expect(canonical?.name).toBe('Super Mario Bros. (World)');
	});

	it('parses regions, revision, language and translation tags', () => {
		const tags = parseNameTags('Pokemon - Emerald Version (USA, Europe) (En,Fr,De) (Rev 1).gba');
		expect(tags.baseTitle).toBe('Pokemon - Emerald Version');
		expect(tags.region).toEqual(['USA', 'Europe']);
		expect(tags.languages).toEqual(['English', 'French', 'German']);
		expect(tags.revision).toBe('Rev 1');
		expect(tags.status).toBe('retail');

		const translation = parseNameTags('Game (Japan) [T+Eng].gba');
		expect(translation.status).toBe('translation');
		const hack = parseNameTags('Game (USA) [h1].gba');
		expect(hack.status).toBe('hack');
	});

	it('groups DAT releases by canonical game and hacks by their own name', () => {
		const entries = parseDat(SAMPLE);
		const emerald = entries[0];
		const german = entries[1];
		expect(
			groupKeyFor({
				baseTitle: emerald.baseName,
				serial: 'BPEE',
				system: 'gba',
				dat: emerald,
			})
		).toBe('gba:dat:pokemon emerald version');
		expect(
			groupKeyFor({
				baseTitle: german.baseName,
				serial: 'BPRD',
				system: 'gba',
				dat: german,
			})
		).toBe('gba:dat:pokemon feuerrote edition');
		// A hack dump keeps the base game's code but is a different game: without a
		// DAT match its descriptive title forms its own group.
		expect(
			groupKeyFor({
				baseTitle: 'Pokemon Emerald - Radical Red',
				serial: 'BPEE',
				system: 'gba',
				dat: null,
			})
		).toBe('gba:title:pokemon emerald radical red');
		// A generically named hack still separates from retail and from other hacks.
		const generic = groupKeyFor({
			baseTitle: 'Pokemon Emerald',
			serial: 'BPEE',
			system: 'gba',
			dat: null,
			status: 'hack',
			fileName: 'Pokemon Emerald (USA) [h1].gba',
		});
		expect(generic).toBe('gba:title:pokemon emerald:hack:pokemon emerald usa h1');
		expect(generic).not.toBe(
			groupKeyFor({ baseTitle: 'Pokemon Emerald', serial: 'BPEE', system: 'gba', dat: null })
		);
		// A hack entry from a hack DAT keys by its full entry name.
		const datHack = { ...emerald, name: 'Pokemon Emerald (USA) [h1]', status: 'hack' as const };
		expect(
			groupKeyFor({
				baseTitle: emerald.baseName,
				serial: 'BPEE',
				system: 'gba',
				dat: datHack,
			})
		).toBe('gba:dat:pokemon emerald usa h1');
		// Edition branches of one dump are different games; pure revision bumps
		// and regions of unmatched dumps stay versions of one game.
		expect(editionSuffix('v2.2.1-EX')).toBe('ex');
		expect(editionSuffix('v2.2.1-Vanilla')).toBe('vanilla');
		expect(editionSuffix('Rev 1')).toBe('');
		expect(editionSuffix('v1.0')).toBe('');
		expect(editionSuffix(null)).toBe('');
		expect(
			groupKeyFor({
				baseTitle: 'Pokemon Emerald Rogue',
				serial: 'BPEE',
				system: 'gba',
				dat: null,
				revision: 'v2.2.1-EX',
			})
		).toBe('gba:title:pokemon emerald rogue:ex');
		expect(
			groupKeyFor({
				baseTitle: 'Pokemon Emerald Rogue',
				serial: 'BPEE',
				system: 'gba',
				dat: null,
				revision: 'v2.2.1-Vanilla',
			})
		).toBe('gba:title:pokemon emerald rogue:vanilla');
		expect(
			groupKeyFor({ baseTitle: 'Pokemon Emerald', serial: 'BPEE', system: 'gba', dat: null, revision: 'Rev 1' })
		).toBe(
			groupKeyFor({ baseTitle: 'Pokemon Emerald', serial: 'BPEE', system: 'gba', dat: null, revision: 'Rev 2' })
		);
	});

	it('orders regions by priority and formats variant labels', () => {
		expect(regionRank(['USA'], 'us-eu-jp')).toBeLessThan(regionRank(['Europe'], 'us-eu-jp'));
		expect(variantLabel({ region: ['USA'], revision: 'Rev 1', status: 'retail' })).toBe('USA · Rev 1');
		expect(variantLabel({ region: ['Europe'], revision: null, status: 'beta' })).toBe('Europe · Beta');
	});

	it('rejects oversized DATs before they are read', () => {
		expect(() => checkDatSize({ name: 'big.dat', size: 64 * 1024 * 1024 + 1 })).toThrow(/64 MiB DAT size limit/);
		expect(() => checkDatSize({ name: 'ok.dat', size: 64 * 1024 * 1024 })).not.toThrow();
	});

	it('matches stored DAT entries after checksum normalization', () => {
		const [entry] = parseDat(
			'<datafile><game name="Game"><rom name="game.gba" size="512" crc="ABC" sha1="DEADBEEF" /></game></datafile>'
		);
		const stored = [{ ...entry, crc32: 'ABC', sha1: 'DEADBEEF' }];
		const index = buildDatIndex(stored);
		expect(matchDat(index, 'gba', { crc32: '00000abc', sha1: '', size: 512 })).toBe(stored[0]);
		expect(matchDat(index, 'gba', { crc32: '', sha1: 'deadbeef', size: 512 })).toBe(stored[0]);
	});

	it('skips hashless entries and distinguishes CRC matches by size', () => {
		const xml = `<datafile><game name="Missing"><rom name="missing.gba" size="1" /></game>
    <game name="Small"><rom name="small.gba" size="512" crc="0" /></game>
    <game name="Large"><rom name="large.gba" size="1024" crc="0" /></game></datafile>`;
		const entries = parseDat(xml);
		expect(entries).toHaveLength(2);
		expect(entries.map((entry) => entry.size)).toEqual([512, 1024]);
		expect(entries[0].crc32).toBe('00000000');
	});

	it('resolves alias ROM extensions through the shared system table', () => {
		const xml = `<datafile>
    <game name="Advance"><rom name="game.agb" size="512" crc="11111111" /></game>
    <game name="Mono"><rom name="game.dmg" size="512" crc="22222222" /></game>
    <game name="SuperGB"><rom name="game.sgb" size="512" crc="33333333" /></game>
    <game name="Color"><rom name="game.cgb" size="512" crc="44444444" /></game>
  </datafile>`;
		const entries = parseDat(xml);
		expect(entries.map((entry) => entry.system)).toEqual(['gba', 'gb', 'gb', 'gbc']);
	});
});
