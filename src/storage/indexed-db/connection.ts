// One cached IndexedDB connection and transaction helper for the library.
import { DB_NAME, DB_VERSION, initializeSchema } from './schema';

let cachedFactory: IDBFactory | null = null;
let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	const factory = indexedDB;
	if (cachedDbPromise && cachedFactory === factory) return cachedDbPromise;
	cachedFactory = factory;
	const promise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = factory.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => initializeSchema(request.result);
		request.onsuccess = () => {
			const db = request.result;
			const reset = () => {
				if (cachedDbPromise === promise) {
					cachedDbPromise = null;
					cachedFactory = null;
				}
			};
			db.onversionchange = () => {
				db.close();
				reset();
			};
			db.onclose = reset;
			resolve(db);
		};
		request.onerror = () => {
			if (cachedDbPromise === promise) {
				cachedDbPromise = null;
				cachedFactory = null;
			}
			reject(request.error ?? new Error('Could not open the library.'));
		};
	});
	cachedDbPromise = promise;
	return promise;
}

function done(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject(transaction.error ?? new Error('Library write failed.'));
		transaction.onabort = () => reject(transaction.error ?? new Error('Library write aborted.'));
	});
}

/**
 * Await one IndexedDB request, rejecting on error.
 *
 * @param request IndexedDB request to await.
 * @returns Resolved request result.
 */
export function requestValue<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('Library read failed.'));
	});
}

/**
 * Run an IndexedDB transaction body and wait for commit, aborting on failure.
 *
 * @param stores Object store name or names for the transaction.
 * @param mode Transaction mode.
 * @param run Callback executing requests inside the transaction.
 * @returns Callback result after the transaction commits.
 */
export async function withTx<T>(
	stores: string | string[],
	mode: IDBTransactionMode,
	run: (transaction: IDBTransaction) => Promise<T> | T
): Promise<T> {
	const db = await openDb();
	const transaction = db.transaction(stores, mode);
	const completed = done(transaction);
	void completed.catch(() => {});
	try {
		const result = await run(transaction);
		await completed;
		return result;
	} catch (error) {
		try {
			transaction.abort();
		} catch {
			/* Already aborted or completed. */
		}
		await completed.catch(() => {});
		throw error;
	}
}

/** Reset the cached connection after a version change or close. */
export function closeConnectionForTests(): void {
	cachedDbPromise = null;
	cachedFactory = null;
}
