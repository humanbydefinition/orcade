#!/usr/bin/env node
// Build the pinned libretro FCEUmm core with Orcade's local-only bridge.
// Use Emscripten 4.0.10. By default the verified artifacts are written to
// .orca/core-builds/fceumm/. Use --refresh-vendor to refresh the tracked
// glue and provenance in vendor/fceumm/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FCEUMM_CORE_RELEASE as release } from '../../../src/emulators/fceumm/core-release.ts';
import { readPinnedWasm, sha256 } from '../shared/integrity.mjs';
import { localBuildOutput } from '../shared/stage.mjs';
import { patchFceummGlue } from './glue.mjs';
import { publishFceummBuild } from './output.mjs';

const { upstreamRevision: revision, emscripten: emscriptenVersion } = release;
const root = fileURLToPath(new URL('../../../', import.meta.url));
const bridgeDir = fileURLToPath(new URL('.', import.meta.url));
const {
	values: { 'refresh-vendor': refreshVendor, output },
} = parseArgs({
	options: { 'refresh-vendor': { type: 'boolean', default: false }, output: { type: 'string' } },
});
if (output === '') throw new Error('Pass a directory after --output.');
if (refreshVendor && output !== undefined) throw new Error('Use --refresh-vendor without --output.');
const destination = refreshVendor
	? join(root, 'vendor/fceumm')
	: localBuildOutput(root, output ?? dirname(join(root, release.build.outputPath)));

// libretro-common objects the upstream Emscripten archive references but does
// not bundle (the RetroArch frontend normally provides them). Verified against
// the pinned revision; a missing file means the pin changed.
const commonSources = [
	'encodings/encoding_utf.c',
	'compat/compat_strl.c',
	'compat/compat_posix_string.c',
	'compat/compat_snprintf.c',
	'compat/fopen_utf8.c',
	'file/file_path.c',
	'file/file_path_io.c',
	'streams/file_stream.c',
	'streams/file_stream_transforms.c',
	'streams/memory_stream.c',
	'streams/trans_stream.c',
	'string/stdstring.c',
	'time/rtime.c',
	'vfs/vfs_implementation.c',
];

const exportedFunctions = [
	'_malloc',
	'_free',
	'_nes_boot',
	'_nes_shutdown',
	'_nes_frame',
	'_nes_frame_pixels',
	'_nes_audio_pcm',
	'_nes_audio_frames',
	'_nes_fps',
	'_nes_sample_rate',
	'_nes_width',
	'_nes_height',
	'_nes_reset',
	'_nes_battery_size',
	'_nes_battery_data',
	'_nes_battery_changed',
	'_nes_battery_snapshot',
	'_nes_replace_battery',
	'_nes_save_state',
	'_nes_state_data',
	'_nes_release_state',
	'_nes_load_state',
];

const versionLine = execFileSync('emcc', ['--version'], { encoding: 'utf8' }).split('\n')[0];
const version = versionLine.match(/\s(\d+\.\d+\.\d+)(?=\s|$)/)?.[1];
if (version !== emscriptenVersion) {
	throw new Error(`Expected Emscripten ${emscriptenVersion}. Found: ${versionLine}`);
}

const scratch = mkdtempSync(join(tmpdir(), 'orcade-fceumm-'));
try {
	const source = join(scratch, 'source');
	mkdirSync(source);
	const archive = join(scratch, 'source.tar.gz');
	execFileSync('curl', [
		'-fsSL',
		'-o',
		archive,
		`https://codeload.github.com/libretro/libretro-fceumm/tar.gz/${revision}`,
	]);
	execFileSync('tar', ['-xz', '-f', archive, '-C', source, '--strip-components=1']);

	// Keep temporary build paths out of the WASM so clean builds from the same
	// pinned inputs are byte-reproducible.
	const pathMap = `-ffile-prefix-map=${source}=.`;
	const buildEnv = { ...process.env, EMCC_CFLAGS: pathMap };
	execFileSync(
		'emmake',
		['make', '-f', 'Makefile.libretro', 'platform=emscripten', 'HAVE_HDPACK=0', 'HAVE_NTSC=0', '-j6'],
		{ cwd: source, env: buildEnv, stdio: 'inherit' }
	);

	const produced = join(source, 'fceumm_libretro_emscripten.bc');
	if (!existsSync(produced)) throw new Error('The upstream build did not produce fceumm_libretro_emscripten.bc.');
	const coreArchive = join(scratch, 'fceumm_libretro_emscripten.a');
	cpSync(produced, coreArchive);

	const commonDir = join(source, 'src/drivers/libretro/libretro-common');
	const commonObjects = [];
	for (const relative of commonSources) {
		const input = join(commonDir, relative);
		if (!existsSync(input)) throw new Error(`libretro-common source missing at the pinned revision: ${relative}`);
		const object = join(scratch, `${relative.replaceAll('/', '_').replace(/\.c$/, '.o')}`);
		execFileSync(
			'emcc',
			['-c', '-O2', pathMap, `-I${join(commonDir, 'include')}`, '-D__LIBRETRO__', '-o', object, input],
			{
				stdio: 'inherit',
			}
		);
		commonObjects.push(object);
	}
	execFileSync('emar', ['rcs', coreArchive, ...commonObjects], { stdio: 'inherit' });

	const staged = join(scratch, 'staged');
	mkdirSync(staged);
	execFileSync(
		'emcc',
		[
			'-O2',
			pathMap,
			`-ffile-prefix-map=${bridgeDir}=scripts/vendor/fceumm`,
			join(bridgeDir, 'bridge.cpp'),
			coreArchive,
			`-I${join(commonDir, 'include')}`,
			'-sMODULARIZE=1',
			'-sEXPORT_ES6=1',
			'-sENVIRONMENT=node,worker',
			'-sALLOW_MEMORY_GROWTH=1',
			`-sEXPORTED_FUNCTIONS=${JSON.stringify(exportedFunctions)}`,
			'-sEXPORTED_RUNTIME_METHODS=["HEAPU8","HEAP16"]',
			'-o',
			join(staged, 'fceumm.js'),
		],
		{ stdio: 'inherit' }
	);

	const wasmPath = join(staged, release.fileName);
	if (!existsSync(wasmPath)) throw new Error('The link did not produce fceumm.wasm.');
	const wasm = readFileSync(wasmPath);
	console.log(`Built ${release.fileName}: ${wasm.length} bytes, SHA-256 ${sha256(wasm)}`);
	readPinnedWasm(wasmPath, release);
	const glue = patchFceummGlue(readFileSync(join(staged, 'fceumm.js'), 'utf8'));
	publishFceummBuild({ destination, source, wasm, glue, refreshVendor });
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
console.log(`Built FCEUmm core in ${destination}`);
