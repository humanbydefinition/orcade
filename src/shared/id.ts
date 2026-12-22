/**
 * Generate a reasonably unique identifier, preferring Web Crypto UUIDs when available.
 *
 * @param prefix Prefix used for the timestamp/random fallback when `crypto.randomUUID` is unavailable.
 * @returns Generated identifier string.
 */
export function randomId(prefix = 'orcade'): string {
	try {
		if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
			return crypto.randomUUID();
		}
	} catch {
		// Fall through.
	}
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
