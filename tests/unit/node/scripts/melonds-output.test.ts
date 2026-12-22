// @ts-expect-error Node builtins are available when tests run in Node.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// @ts-expect-error Node builtins are available when tests run in Node.
import { tmpdir } from 'node:os';
// @ts-expect-error Node builtins are available when tests run in Node.
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { publishMelonDsBuild } from '../../../../scripts/vendor/melonds/output.mjs';

const glue = '// patched loader';
const wasm = Uint8Array.of(0, 97, 115, 109);
let root: string;
let source: string;
let destination: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'orcade-melonds-output-'));
	source = join(root, 'upstream');
	destination = join(root, 'output');
	mkdirSync(join(source, 'freebios'), { recursive: true });
	writeFileSync(join(source, 'LICENSE'), 'GPL');
	writeFileSync(join(source, 'freebios', 'drastic_bios_readme.txt'), 'FreeBIOS');
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

it('replaces its artifacts in an existing output directory and preserves other files', () => {
	mkdirSync(destination);
	writeFileSync(join(destination, 'melonds.js'), 'previous build');
	writeFileSync(join(destination, 'keep.txt'), 'existing file');

	publishMelonDsBuild({ destination, source, wasm, glue, refreshVendor: false });

	expect(readFileSync(join(destination, 'keep.txt'), 'utf8')).toBe('existing file');
	expect(readFileSync(join(destination, 'melonds.js'), 'utf8')).toBe(glue);
	expect(new Uint8Array(readFileSync(join(destination, 'melonds.wasm')))).toEqual(wasm);
	expect(readFileSync(join(destination, 'FREEBIOS-LICENSE'), 'utf8')).toBe('FreeBIOS');
	const checksums = readFileSync(join(destination, 'SHA256SUMS'), 'utf8') as string;
	expect(
		checksums
			.trim()
			.split('\n')
			.map((line) => line.split('  ')[1])
	).toEqual(['CORE.json', 'FREEBIOS-LICENSE', 'LICENSE', 'VERSION', 'melonds.js', 'melonds.wasm']);
});

it('refreshes only the distributable melonDS files and removes stale artifacts', () => {
	mkdirSync(destination);
	writeFileSync(join(destination, 'melonds.wasm'), 'stale binary');
	writeFileSync(join(destination, 'FREEBIOS-LICENSE'), 'stale license');

	publishMelonDsBuild({ destination, source, wasm, glue, refreshVendor: true });

	expect(readdirSync(destination).sort()).toEqual(['CORE.json', 'LICENSE', 'SHA256SUMS', 'VERSION', 'melonds.js']);
});

it('preserves the previous local build when a required artifact cannot be staged', () => {
	mkdirSync(destination);
	writeFileSync(join(destination, 'melonds.js'), 'previous build');
	rmSync(join(source, 'freebios', 'drastic_bios_readme.txt'));

	expect(() => publishMelonDsBuild({ destination, source, wasm, glue, refreshVendor: false })).toThrow(/freebios/i);

	expect(readFileSync(join(destination, 'melonds.js'), 'utf8')).toBe('previous build');
	expect(readdirSync(destination)).toEqual(['melonds.js']);
});
