/** Apply one literal replacement and fail when the upstream source has changed. */
export function replaceOnce(source, find, replacement, description) {
	if (typeof find !== 'string' || !find || typeof replacement !== 'string') {
		throw new Error(`Invalid patch: ${description}`);
	}
	const offset = source.indexOf(find);
	if (offset === -1) throw new Error(`Patch matched no source: ${description}`);
	if (source.indexOf(find, offset + 1) !== -1) throw new Error(`Patch matched more than once: ${description}`);
	return source.slice(0, offset) + replacement + source.slice(offset + find.length);
}
