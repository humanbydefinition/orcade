/**
 * Extract a human-readable message from an unknown thrown value.
 *
 * @param error Caught error or arbitrary thrown value.
 * @returns Error message when `error` is an `Error` instance, otherwise `String(error)`.
 */
export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
