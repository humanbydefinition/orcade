import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function sha256(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

/** Read a WASM artifact and check it against the release pin. */
export function readPinnedWasm(path, pin) {
	const bytes = readFileSync(path);
	const digest = sha256(bytes);
	if (bytes.length !== pin.byteLength || digest !== pin.sha256) {
		throw new Error(
			`${path} does not match the pinned WASM (${pin.byteLength} bytes, SHA-256 ${pin.sha256}). ` +
				`Got ${bytes.length} bytes, SHA-256 ${digest}.`
		);
	}
	return bytes;
}

/** Format sorted checksum entries for a staged artifact set. */
export function checksumLines(directory, files) {
	return [...files].sort().map((name) => `${sha256(readFileSync(join(directory, name)))}  ${name}`);
}
