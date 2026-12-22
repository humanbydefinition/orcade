#!/usr/bin/env node
// Build the firmware-stripped core locally. Refresh tracked JS only when requested.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { SNES_CORE_RELEASE as release } from '../../../src/emulators/snes/core-release.ts';
import { standardCorePatches } from '../sdk/patches/index.mjs';
import { snes9xCoreImportPatches } from './sdk-patches.mjs';
import { refreshSdk } from '../sdk/refresh.mjs';
import { buildSnes9x } from './compile.mjs';
import { readPinnedWasm } from '../shared/integrity.mjs';
import { localBuildOutput, withStagedOutput } from '../shared/stage.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const {
	values: { 'refresh-vendor': refreshVendor, output },
} = parseArgs({
	options: { 'refresh-vendor': { type: 'boolean', default: false }, output: { type: 'string' } },
});
if (output === '') throw new Error('Pass a directory after --output.');
if (refreshVendor && output !== undefined) throw new Error('Use --refresh-vendor without --output.');
const destination = refreshVendor
	? join(root, 'vendor/snes9x')
	: localBuildOutput(root, output ?? dirname(join(root, release.build.outputPath)));
const scratch = mkdtempSync(join(tmpdir(), 'orcade-snes9x-'));
try {
	const compiled = join(scratch, 'compiled');
	mkdirSync(compiled);
	buildSnes9x(compiled, scratch);
	readPinnedWasm(join(compiled, release.wasmFileName), release);
	const { version, byteLength, sha256, upstreamRevision, sdkRevision, romdevRevision, emscripten } = release;
	writeFileSync(
		join(compiled, 'CORE.json'),
		JSON.stringify(
			{
				name: 'snes9x',
				fileName: release.wasmFileName,
				version,
				byteLength,
				sha256,
				upstreamRevision,
				sdkRevision,
				romdevRevision,
				emscripten,
				build: release.build.command,
			},
			null,
			'\t'
		) + '\n'
	);

	if (refreshVendor) {
		refreshSdk({
			root,
			engine: 'snes9x',
			version,
			integrity:
				'sha512-wPulSpTR/TaVTDI7qftC82lb/9/3xfDp6gF+E74SQY0k0EWCic0Y9+rsSvsN/MFTM0/hkzE7tnxWy3x3fubYng==',
			isolatedNpmCache: true,
			files: ['snes9x.config.js', 'snes9x.core.js', 'snes9x.options.js', 'snes9x.sdk.js'],
			patches: [...standardCorePatches('snes9x'), ...snes9xCoreImportPatches],
			prepare(stage) {
				for (const file of readdirSync(compiled).filter(
					(file) => file !== release.wasmFileName && file !== 'ROMDEV-LICENSE'
				)) {
					cpSync(join(compiled, file), join(stage, file));
				}
			},
		});
	} else {
		mkdirSync(destination, { recursive: true });
		const files = readdirSync(compiled);
		withStagedOutput(
			destination,
			(stage) => {
				for (const file of files) cpSync(join(compiled, file), join(stage, file));
			},
			{ files }
		);
		console.log(`Built and verified firmware-stripped Snes9x in ${destination}`);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
