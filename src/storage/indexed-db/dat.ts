// DAT catalog storage and metadata projection transaction.
import type { ContentRecord, DerivedMetadata, LocationRecord } from '../../library/catalog/types';
import type { DatEntry } from '../../library/dat/types';
import type { RomSystem } from '../../shared/systems';
import { requestValue, withTx } from './connection';
import { STORE_CONTENTS, STORE_DAT, STORE_LOCATIONS } from './schema';

type DatRecord = { system: RomSystem; entries: DatEntry[]; importedAt: number };

/**
 * Load all stored DAT entries across every imported system catalog.
 *
 * @returns Flattened list of stored DAT entries.
 */
export async function listDatEntries(): Promise<DatEntry[]> {
	return withTx(STORE_DAT, 'readonly', async (tx) => {
		const raw = await requestValue(tx.objectStore(STORE_DAT).getAll() as IDBRequest<DatRecord[]>);
		return raw.flatMap((record) => record.entries);
	});
}

/**
 * Update stored DAT catalogs and re-project derived metadata on affected contents in one transaction.
 *
 * @param changes Per-system DAT updates; pass `entries: null` to remove a system's DAT catalog.
 * @param createProjection Factory that builds a metadata projector from the updated combined DAT entries.
 * @returns Flattened list of all remaining DAT entries after the update.
 */
export async function updateDatProjection(
	changes: Array<{ system: RomSystem; entries: DatEntry[] | null }>,
	createProjection: (entries: DatEntry[]) => (content: ContentRecord, locations: LocationRecord[]) => DerivedMetadata
): Promise<DatEntry[]> {
	return withTx([STORE_DAT, STORE_CONTENTS, STORE_LOCATIONS], 'readwrite', async (tx) => {
		const datStore = tx.objectStore(STORE_DAT);
		const contentStore = tx.objectStore(STORE_CONTENTS);
		const locationStore = tx.objectStore(STORE_LOCATIONS);
		const [datRecords, contents, locations] = await Promise.all([
			requestValue(datStore.getAll() as IDBRequest<DatRecord[]>),
			requestValue(contentStore.getAll() as IDBRequest<ContentRecord[]>),
			requestValue(locationStore.getAll() as IDBRequest<LocationRecord[]>),
		]);
		const datBySystem = new Map(datRecords.map((record) => [record.system, record]));
		for (const change of changes) {
			if (change.entries === null) {
				datStore.delete(change.system);
				datBySystem.delete(change.system);
			} else {
				const record = { system: change.system, entries: change.entries, importedAt: Date.now() };
				datStore.put(record);
				datBySystem.set(change.system, record);
			}
		}
		const entries = [...datBySystem.values()].flatMap((record) => record.entries);
		const project = createProjection(entries);
		const byContent = new Map<string, LocationRecord[]>();
		for (const location of locations) {
			const list = byContent.get(location.contentId) ?? [];
			list.push(location);
			byContent.set(location.contentId, list);
		}
		for (const content of contents) {
			const derived = project(content, byContent.get(content.contentId) ?? []);
			const changed = (Object.keys(derived) as Array<keyof DerivedMetadata>).some(
				(key) => JSON.stringify(content[key]) !== JSON.stringify(derived[key])
			);
			if (changed) contentStore.put({ ...content, ...derived });
		}
		return entries;
	});
}
