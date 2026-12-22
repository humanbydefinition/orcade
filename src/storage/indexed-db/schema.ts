// IndexedDB schema names and upgrade definition for the Orcade library.

/** IndexedDB database name for the library. */
export const DB_NAME = 'orcade-player';
/** IndexedDB schema version; keep stable for compatible in-place upgrades. */
export const DB_VERSION = 6;
/** Object store name for contents. */
export const STORE_CONTENTS = 'contents';
/** Object store name for locations. */
export const STORE_LOCATIONS = 'locations';
/** Object store name for blobs. */
export const STORE_BLOBS = 'blobs';
/** Object store name for sources. */
export const STORE_SOURCES = 'sources';
/** Object store name for prefs. */
export const STORE_PREFS = 'prefs';
/** Object store name for dat. */
export const STORE_DAT = 'dat';
/** Object store name for playtime. */
export const STORE_PLAYTIME = 'playtime';
/** Object store name for playtimeSessions. */
export const STORE_PLAYTIME_SESSIONS = 'playtimeSessions';
/** Object store name for stats. */
export const STORE_STATS = 'stats';

/**
 * Initialize the library database stores and indexes.
 *
 * @param db Fresh IndexedDB connection.
 */
export function initializeSchema(db: IDBDatabase): void {
	db.createObjectStore(STORE_CONTENTS, { keyPath: 'contentId' });
	const locations = db.createObjectStore(STORE_LOCATIONS, { keyPath: 'id' });
	locations.createIndex('contentId', 'contentId', { unique: false });
	locations.createIndex('sourceId', 'sourceId', { unique: false });
	db.createObjectStore(STORE_BLOBS);
	db.createObjectStore(STORE_SOURCES, { keyPath: 'id' });
	db.createObjectStore(STORE_PREFS, { keyPath: 'key' });
	db.createObjectStore(STORE_DAT, { keyPath: 'system' });
	db.createObjectStore(STORE_PLAYTIME);
	db.createObjectStore(STORE_PLAYTIME_SESSIONS);
	db.createObjectStore(STORE_STATS);
}
