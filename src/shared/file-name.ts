// Pure file-name sanitization rules shared by saves, states, and screenshots.

/**
 * Strip characters invalid in file names, normalize whitespace, and fall back when empty.
 *
 * @param name Proposed file name stem.
 * @param fallback Replacement name when `name` contains no valid characters.
 * @returns Sanitized file name string.
 */
export function sanitizeFileName(name: string, fallback = 'game'): string {
	const clean = name
		.replace(/[\\/:*?"<>|]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	return clean || fallback;
}
