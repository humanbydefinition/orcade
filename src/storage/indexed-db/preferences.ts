// Library preference adapter.
import { requestValue, withTx } from './connection';
import { STORE_PREFS } from './schema';

type Pref = { key: string; value: unknown };

/**
 * Read a stored preference value from IndexedDB, returning `fallback` when missing or unreadable.
 *
 * @param key Preference key name.
 * @param fallback Value returned if the key is absent or reading fails.
 * @returns Stored preference value or `fallback`.
 */
export async function getPref<T>(key: string, fallback: T): Promise<T> {
	try {
		return await withTx(STORE_PREFS, 'readonly', async (tx) => {
			const value = await requestValue(tx.objectStore(STORE_PREFS).get(key) as IDBRequest<Pref | undefined>);
			return value ? (value.value as T) : fallback;
		});
	} catch {
		return fallback;
	}
}

/**
 * Persist a preference value in IndexedDB.
 *
 * @param key Preference key name.
 * @param value Serializable value to store.
 */
export async function setPref(key: string, value: unknown): Promise<void> {
	await withTx(STORE_PREFS, 'readwrite', (tx) => {
		tx.objectStore(STORE_PREFS).put({ key, value });
	});
}
