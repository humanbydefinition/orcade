// Idempotent cumulative playtime checkpoint adapter.
import { requestValue, withTx } from './connection';
import { STORE_PLAYTIME, STORE_PLAYTIME_SESSIONS } from './schema';

/**
 * Atomically apply a cumulative playtime checkpoint for a session, ensuring idempotency across retries.
 *
 * @param sha1 40-character hex SHA-1 hash identifying the game.
 * @param sessionId Unique identifier for the active play session.
 * @param elapsedMs Cumulative non-negative integer milliseconds elapsed in the session.
 * @returns Updated total playtime in milliseconds for the game.
 */
export async function checkpointPlaytime(sha1: string, sessionId: string, elapsedMs: number): Promise<number> {
	if (!/^[a-f0-9]{40}$/i.test(sha1) || !sessionId || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0) {
		throw new Error('Invalid playtime checkpoint.');
	}
	sha1 = sha1.toLowerCase();
	return withTx([STORE_PLAYTIME, STORE_PLAYTIME_SESSIONS], 'readwrite', async (tx) => {
		const totals = tx.objectStore(STORE_PLAYTIME);
		const sessions = tx.objectStore(STORE_PLAYTIME_SESSIONS);
		const [previous, total] = await Promise.all([
			requestValue(sessions.get(sessionId) as IDBRequest<{ sha1: string; elapsedMs: number } | undefined>),
			requestValue(totals.get(sha1) as IDBRequest<number | undefined>),
		]);
		if (previous && previous.sha1 !== sha1) {
			throw new Error('Playtime session belongs to another game.');
		}
		const committed = Math.max(previous?.elapsedMs ?? 0, elapsedMs);
		const next = (total ?? 0) + committed - (previous?.elapsedMs ?? 0);
		if (!Number.isSafeInteger(next)) {
			throw new Error('Invalid playtime total.');
		}
		totals.put(next, sha1);
		sessions.put({ sha1, elapsedMs: committed }, sessionId);
		return next;
	});
}
