// Build the pinned DS Anywhere melonDS core with Orcade's local-only worker bridge.
// Use Emscripten 4.0.10. Pass a checkout of the pinned source as the argument.
// By default the verified artifacts are written to .orca/core-builds/melonds/.
// Use --refresh-vendor to refresh the tracked glue and provenance in vendor/melonds/.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { MELONDS_CORE_RELEASE as release } from '../../../src/emulators/melonds/core-release.ts';
import { readPinnedWasm } from '../shared/integrity.mjs';
import { localBuildOutput } from '../shared/stage.mjs';
import { patchMelonDsGlue } from './glue.mjs';
import { publishMelonDsBuild } from './output.mjs';
import { patchPlatform } from './platform.mjs';

const { upstreamRevision: revision, emscripten: emscriptenVersion } = release;
const root = fileURLToPath(new URL('../../../', import.meta.url));
const bridge = fileURLToPath(new URL('.', import.meta.url));
const {
	values: { 'refresh-vendor': refreshVendor, output },
	positionals,
} = parseArgs({
	options: { 'refresh-vendor': { type: 'boolean', default: false }, output: { type: 'string' } },
	allowPositionals: true,
});
if (positionals.length !== 1 || !positionals[0])
	throw new Error('Pass one DS Anywhere checkout at revision ' + revision);
if (output === '') throw new Error('Pass a directory after --output.');
if (refreshVendor && output !== undefined) throw new Error('Use --refresh-vendor without --output.');
const destination = refreshVendor
	? join(root, 'vendor/melonds')
	: localBuildOutput(root, output ?? dirname(join(root, release.build.outputPath)));
const tree = resolve(positionals[0]);
const head = execFileSync('git', ['-C', tree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== revision) throw new Error('Expected DS Anywhere revision ' + revision);

const versionLine = execFileSync('emcc', ['--version'], { encoding: 'utf8' }).split('\n')[0];
const version = versionLine.match(/\s(\d+\.\d+\.\d+)(?=\s|$)/)?.[1];
if (version !== emscriptenVersion) {
	throw new Error(`Expected Emscripten ${emscriptenVersion}. Found: ${versionLine}`);
}

const scratch = mkdtempSync(join(tmpdir(), 'orcade-melonds-'));
try {
	const source = join(scratch, 'source');
	// git archive builds from the pinned contents, including when the checkout has local edits.
	const archive = join(scratch, 'source.tar');
	execFileSync('git', ['-C', tree, 'archive', '--output', archive, revision, 'wasmelonDS']);
	mkdirSync(source);
	execFileSync('tar', ['-xf', archive, '-C', source, '--strip-components', '1']);

	const frontend = join(source, 'src/frontend/wasm');
	const platformPath = join(frontend, 'WasmPlatform.cpp');
	writeFileSync(platformPath, patchPlatform(readFileSync(platformPath, 'utf8')));
	cpSync(join(bridge, 'bridge.cpp'), join(frontend, 'orcade.cpp'));
	cpSync(join(bridge, 'CMakeLists.txt'), join(frontend, 'CMakeLists.txt'));

	const build = join(scratch, 'build');
	// Keep temporary build paths out of the WASM source-location strings so
	// clean builds from the same pinned inputs are byte-reproducible.
	const pathMap = `-ffile-prefix-map=${source}=.`;
	execFileSync(
		'emcmake',
		[
			'cmake',
			'-S',
			source,
			'-B',
			build,
			'-DCMAKE_BUILD_TYPE=Release',
			'-DENABLE_GDBSTUB=OFF',
			'-DWEBGL_COMPATIBILITY_ENABLED=OFF',
			`-DCMAKE_C_FLAGS=${pathMap}`,
			`-DCMAKE_CXX_FLAGS=${pathMap}`,
		],
		{ stdio: 'inherit' }
	);
	execFileSync('cmake', ['--build', build, '--target', 'melonds', '--parallel', '6'], { stdio: 'inherit' });

	const wasm = readPinnedWasm(join(build, release.fileName), release);
	const glue = patchMelonDsGlue(readFileSync(join(build, 'melonds.js'), 'utf8'));
	publishMelonDsBuild({ destination, source, wasm, glue, refreshVendor });
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
console.log(`Built melonDS core in ${destination}`);
