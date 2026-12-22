// Content, location, source, blob, and import catalog adapters.
import type { ContentRecord, GameRecord, LibrarySource, LocationRecord } from '../../library/catalog/types';
import { IMPORTS_SOURCE_ID, importsSource } from '../../library/catalog/types';
import { toGameRecord } from '../../library/catalog/locations';
import { requestValue, withTx } from './connection';
import { CONTENT_REMOVAL_STORES, preserveContentStats, removeContentAndCopy, restoreContentStats } from './records';
import { STORE_BLOBS, STORE_CONTENTS, STORE_LOCATIONS, STORE_PLAYTIME, STORE_SOURCES, STORE_STATS } from './schema';

/**
 * Load all content records from IndexedDB.
 *
 * @returns Array of all stored content records.
 */
export async function listContents(): Promise<ContentRecord[]> {
	return withTx(STORE_CONTENTS, 'readonly', (tx) =>
		requestValue(tx.objectStore(STORE_CONTENTS).getAll() as IDBRequest<ContentRecord[]>)
	);
}

/**
 * Read, mutate, and persist a content record within a single readwrite transaction.
 *
 * @param contentId Content SHA-1 identifier to update.
 * @param update Callback that mutates the stored content record in place.
 * @returns Updated content record, or `null` if no record exists for `contentId`.
 */
export async function updateContent(
	contentId: string,
	update: (content: ContentRecord) => void
): Promise<ContentRecord | null> {
	return withTx(STORE_CONTENTS, 'readwrite', async (tx) => {
		const store = tx.objectStore(STORE_CONTENTS);
		const content = await requestValue(store.get(contentId) as IDBRequest<ContentRecord | undefined>);
		if (!content) return null;
		update(content);
		store.put(content);
		return content;
	});
}

/**
 * List all file locations belonging to a given library source.
 *
 * @param sourceId Identifier of the source to query.
 * @returns Locations associated with `sourceId`.
 */
export async function listLocationsForSource(sourceId: string): Promise<LocationRecord[]> {
	return withTx(STORE_LOCATIONS, 'readonly', (tx) => {
		const index = tx.objectStore(STORE_LOCATIONS).index('sourceId');
		return requestValue(index.getAll(sourceId) as IDBRequest<LocationRecord[]>);
	});
}

/**
 * Remove a location and prune its ROM copy if it has no other locations.
 * Last-location removal requires confirmation against the current database state.
 *
 * @param locationId Identifier of the location to delete.
 * @param contentId Expected content at that location.
 * @param allowRemoveGame Whether the user confirmed removal of the last location.
 * @returns The outcome of the removal, or whether the UI needs a new confirmation.
 */
export async function deleteLocation(
	locationId: string,
	contentId: string,
	allowRemoveGame = false
): Promise<'missing' | 'changed' | 'last-location' | 'location-removed' | 'game-removed'> {
	return withTx(CONTENT_REMOVAL_STORES, 'readwrite', async (tx) => {
		const locations = tx.objectStore(STORE_LOCATIONS);
		const location = await requestValue(locations.get(locationId) as IDBRequest<LocationRecord | undefined>);
		if (!location) return 'missing';
		if (location.contentId !== contentId) return 'changed';
		const lastLocation = (await requestValue(locations.index('contentId').count(contentId))) === 1;
		if (lastLocation && !allowRemoveGame) return 'last-location';
		locations.delete(locationId);
		if (!lastLocation) return 'location-removed';
		await removeContentAndCopy(tx, contentId);
		return 'game-removed';
	});
}

/**
 * Retrieve cached ROM bytes for a content ID, converting stored `Blob` values to `ArrayBuffer`.
 *
 * @param contentId Content SHA-1 identifier.
 * @returns Raw cartridge bytes, or `null` if no blob is stored.
 */
export async function getBlob(contentId: string): Promise<ArrayBuffer | null> {
	const value = await withTx(STORE_BLOBS, 'readonly', (tx) =>
		requestValue(tx.objectStore(STORE_BLOBS).get(contentId) as IDBRequest<ArrayBuffer | Blob | undefined>)
	);
	return value instanceof Blob ? value.arrayBuffer() : (value ?? null);
}

/**
 * List the sizes of stored ROM copies, counting each content ID once.
 *
 * @returns Stored ROM sizes in bytes, keyed by content ID.
 */
export async function listRomCopySizes(): Promise<Map<string, number>> {
	return withTx([STORE_CONTENTS, STORE_BLOBS], 'readonly', async (tx) => {
		const blobs = tx.objectStore(STORE_BLOBS);
		const [contents, keys] = await Promise.all([
			requestValue(tx.objectStore(STORE_CONTENTS).getAll() as IDBRequest<ContentRecord[]>),
			requestValue(blobs.getAllKeys()),
		]);
		const sizes = new Map(contents.map(({ contentId, size }) => [contentId, size]));
		const copies = new Map<string, number>();
		for (const key of keys) {
			if (typeof key !== 'string') continue;
			const size = sizes.get(key);
			if (size !== undefined) copies.set(key, size);
		}
		return copies;
	});
}

/** Outcome for an individual cartridge import: newly added, linked to existing content, or duplicate. */
export type ImportResult = 'added' | 'linked' | 'duplicate';

/** Bundle of content metadata, ROM bytes, and file location to import into the library. */
export type CartridgeImport = {
	content: ContentRecord;
	blob: ArrayBuffer | Blob;
	location: LocationRecord;
};

async function applyImport(
	transaction: IDBTransaction,
	args: CartridgeImport,
	locationsBySource: Map<string, LocationRecord[]>
): Promise<ImportResult> {
	const contents = transaction.objectStore(STORE_CONTENTS);
	const locations = transaction.objectStore(STORE_LOCATIONS);
	const blobs = transaction.objectStore(STORE_BLOBS);
	let sourceLocations = locationsBySource.get(args.location.sourceId);
	const [existingCount, blobCount, fetchedLocations] = await Promise.all([
		requestValue(contents.count(args.content.contentId)),
		requestValue(blobs.count(args.content.contentId)),
		sourceLocations
			? null
			: requestValue(locations.index('sourceId').getAll(args.location.sourceId) as IDBRequest<LocationRecord[]>),
	]);
	if (!sourceLocations) {
		sourceLocations = fetchedLocations ?? [];
		locationsBySource.set(args.location.sourceId, sourceLocations);
	}
	const previousIndex = sourceLocations.findIndex((location) => location.id === args.location.id);
	const previous = previousIndex >= 0 ? sourceLocations[previousIndex] : undefined;
	const sameFile = sourceLocations.find(
		(location) => location.contentId === args.content.contentId && location.fileName === args.location.fileName
	);
	const previousReferences =
		previous && previous.contentId !== args.content.contentId
			? await requestValue(locations.index('contentId').count(previous.contentId))
			: 0;
	const existing = existingCount > 0;
	if (!existing) contents.put(await restoreContentStats(transaction, args.content));
	if (blobCount === 0) blobs.put(args.blob, args.content.contentId);
	if (previous?.contentId === args.content.contentId || (!previous && sameFile)) {
		const duplicate = previous?.contentId === args.content.contentId ? previous : sameFile!;
		if (duplicate.missing) {
			duplicate.missing = false;
			locations.put({ ...duplicate });
		}
		return existing ? 'duplicate' : 'added';
	}
	const nextLocation = { ...args.location };
	locations.put(nextLocation);
	if (previousIndex >= 0) sourceLocations[previousIndex] = nextLocation;
	else sourceLocations.push(nextLocation);
	if (previous && previousReferences === 1) {
		await preserveContentStats(transaction, previous.contentId);
		contents.delete(previous.contentId);
		blobs.delete(previous.contentId);
	}
	return existing ? 'linked' : 'added';
}

/**
 * Atomically commit a batch of loose-file cartridge imports in a single transaction.
 *
 * @param imports Cartridge records, blobs, and locations to import.
 * @returns Per-item import outcome in the same order as `imports`.
 */
export async function importCartridges(imports: CartridgeImport[]): Promise<ImportResult[]> {
	if (imports.length === 0) return [];
	return withTx([STORE_CONTENTS, STORE_LOCATIONS, STORE_BLOBS, STORE_STATS], 'readwrite', async (tx) => {
		const locationsBySource = new Map<string, LocationRecord[]>();
		const results: ImportResult[] = [];
		for (const item of imports) {
			results.push(await applyImport(tx, item, locationsBySource));
		}
		return results;
	});
}

/**
 * Load all games in the library, joining each content record with its locations and total playtime.
 *
 * @returns All game records sorted by `addedAt` ascending.
 */
export async function listGames(): Promise<GameRecord[]> {
	const { contents, locations, times } = await withTx(
		[STORE_CONTENTS, STORE_LOCATIONS, STORE_PLAYTIME],
		'readonly',
		async (tx) => {
			const timeStore = tx.objectStore(STORE_PLAYTIME);
			const [rawContents, rawLocations, keys, values] = await Promise.all([
				requestValue(tx.objectStore(STORE_CONTENTS).getAll() as IDBRequest<ContentRecord[]>),
				requestValue(tx.objectStore(STORE_LOCATIONS).getAll() as IDBRequest<LocationRecord[]>),
				requestValue(timeStore.getAllKeys()),
				requestValue(timeStore.getAll() as IDBRequest<number[]>),
			]);
			return {
				contents: rawContents,
				locations: rawLocations,
				times: new Map(keys.map((key, index) => [String(key), values[index] ?? 0])),
			};
		}
	);
	const byContent = new Map<string, LocationRecord[]>();
	for (const location of locations) {
		const list = byContent.get(location.contentId) ?? [];
		list.push(location);
		byContent.set(location.contentId, list);
	}
	return contents
		.map((content) =>
			toGameRecord(content, byContent.get(content.contentId) ?? [], times.get(content.sha1.toLowerCase()) ?? 0)
		)
		.sort((left, right) => left.addedAt - right.addedAt);
}

/**
 * Fetch a single game by its 40-character hex SHA-1 hash without scanning the entire library.
 *
 * @param sha1 Hex SHA-1 digest of the ROM.
 * @returns Hydrated game record, or `null` if the hash is invalid or not found.
 */
export async function findGameBySha1(sha1: string): Promise<GameRecord | null> {
	const wanted = sha1.trim().toLowerCase();
	if (!/^[a-f0-9]{40}$/.test(wanted)) return null;
	return withTx([STORE_CONTENTS, STORE_LOCATIONS, STORE_PLAYTIME], 'readonly', async (tx) => {
		const content = await requestValue(
			tx.objectStore(STORE_CONTENTS).get(wanted) as IDBRequest<ContentRecord | undefined>
		);
		if (!content) return null;
		const [rawLocations, playtimeMs] = await Promise.all([
			requestValue(
				tx.objectStore(STORE_LOCATIONS).index('contentId').getAll(content.contentId) as IDBRequest<
					LocationRecord[]
				>
			),
			requestValue(
				tx.objectStore(STORE_PLAYTIME).get(content.sha1.toLowerCase()) as IDBRequest<number | undefined>
			),
		]);
		return toGameRecord(content, rawLocations, playtimeMs ?? 0);
	});
}

/**
 * Remove a content record, its cached ROM blob, and all associated file locations.
 *
 * @param contentId Content SHA-1 identifier to remove.
 */
export async function deleteContent(contentId: string): Promise<void> {
	await deleteContents([contentId]);
}

/**
 * Remove selected games and their ROM copies in a single transaction.
 *
 * @param contentIds Content IDs selected for removal.
 * @returns IDs of game records that were removed.
 */
export async function deleteContents(contentIds: Iterable<string>): Promise<string[]> {
	const ids = new Set(contentIds);
	return withTx(CONTENT_REMOVAL_STORES, 'readwrite', async (tx) => {
		const locationStore = tx.objectStore(STORE_LOCATIONS);
		const index = locationStore.index('contentId');
		const removed: string[] = [];
		for (const contentId of ids) {
			const locations = await requestValue(index.getAllKeys(contentId));
			for (const id of locations) locationStore.delete(id);
			if (await removeContentAndCopy(tx, contentId)) removed.push(contentId);
		}
		return removed;
	});
}

/**
 * Load all library sources ordered by `addedAt` ascending.
 *
 * @returns Array of registered library sources.
 */
export async function listSources(): Promise<LibrarySource[]> {
	return withTx(STORE_SOURCES, 'readonly', async (tx) => {
		const raw = await requestValue(tx.objectStore(STORE_SOURCES).getAll() as IDBRequest<LibrarySource[]>);
		return raw.sort((left, right) => left.addedAt - right.addedAt);
	});
}

/**
 * Insert or update a library source record in IndexedDB.
 *
 * @param source Source record to persist.
 */
export async function putSource(source: LibrarySource): Promise<void> {
	await withTx(STORE_SOURCES, 'readwrite', (tx) => {
		tx.objectStore(STORE_SOURCES).put(source);
	});
}

/**
 * Remove a library source, delete all of its locations, and prune any orphaned contents and blobs.
 *
 * @param sourceId Identifier of the source to remove.
 * @param expectedRemovedIds Optional list of games the user confirmed would lose their last location.
 * @returns Counts of removed orphaned games and deleted locations.
 */
export async function removeSource(
	sourceId: string,
	expectedRemovedIds?: ReadonlySet<string>
): Promise<{ games: number; locations: number }> {
	return withTx([...CONTENT_REMOVAL_STORES, STORE_SOURCES], 'readwrite', async (tx) => {
		const locationStore = tx.objectStore(STORE_LOCATIONS);
		const locations = await requestValue(
			locationStore.index('sourceId').getAll(sourceId) as IDBRequest<LocationRecord[]>
		);
		const candidateIds = new Set(locations.map((location) => location.contentId));
		for (const location of locations) locationStore.delete(location.id);
		const contentIndex = locationStore.index('contentId');
		const removedIds = new Set<string>();
		for (const contentId of candidateIds) {
			if ((await requestValue(contentIndex.count(contentId))) === 0) removedIds.add(contentId);
		}
		if (
			expectedRemovedIds &&
			(removedIds.size !== expectedRemovedIds.size || [...removedIds].some((id) => !expectedRemovedIds.has(id)))
		) {
			throw new Error('The games in this source changed. Close this confirmation and try again.');
		}
		for (const contentId of removedIds) await removeContentAndCopy(tx, contentId);
		tx.objectStore(STORE_SOURCES).delete(sourceId);
		return { games: removedIds.size, locations: locations.length };
	});
}

/**
 * Ensure the synthetic loose-file imports source exists in IndexedDB and optionally append it to a cached list.
 *
 * @param knownSources Optional in-memory source cache checked before querying IndexedDB.
 * @returns Existing or newly created imports source record.
 */
export async function ensureImportsSource(knownSources?: LibrarySource[]): Promise<LibrarySource> {
	const list = knownSources ?? (await listSources().catch(() => [] as LibrarySource[]));
	let source = list.find((entry) => entry.id === IMPORTS_SOURCE_ID) ?? null;
	if (!source) {
		source = importsSource();
		await putSource(source);
		if (knownSources) knownSources.push(source);
	}
	return source;
}
