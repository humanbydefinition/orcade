import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listDatEntries, updateDatProjection } from '../../../../../src/storage/indexed-db/dat';
import { listGames } from '../../../../../src/storage/indexed-db/catalog';
import type { DatEntry } from '../../../../../src/library/dat/types';

const entry: DatEntry = {
	system: 'gba',
	name: 'Test Game (USA)',
	baseName: 'Test Game',
	region: ['USA'],
	languages: ['English'],
	revision: null,
	status: 'retail',
	serial: 'TEST',
	size: 16,
	crc32: '00000000',
	sha1: 'a'.repeat(40),
};

beforeEach(() => {
	vi.stubGlobal('indexedDB', new IDBFactory());
});

describe('DAT projection adapter', () => {
	it('stores catalog entries and removes them in one transaction', async () => {
		await updateDatProjection([{ system: 'gba', entries: [entry] }], () => () => ({
			datName: entry.name,
			region: entry.region,
			languages: entry.languages,
			revision: null,
			status: 'retail',
			serial: entry.serial,
			groupKey: 'gba:dat:test game',
			variantLabel: 'USA',
		}));
		expect(await listDatEntries()).toEqual([entry]);
		const removed = await updateDatProjection([{ system: 'gba', entries: null }], () => () => ({
			datName: null,
			region: [],
			languages: [],
			revision: null,
			status: 'unknown',
			serial: null,
			groupKey: 'gba:title:unknown',
			variantLabel: '',
		}));
		expect(removed).toEqual([]);
		expect(await listDatEntries()).toEqual([]);
		expect(await listGames()).toEqual([]);
	});
});
