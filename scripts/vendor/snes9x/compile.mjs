import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SNES_CORE_RELEASE } from '../../../src/emulators/snes/core-release.ts';
import { replaceOnce } from '../shared/patch.mjs';
import { checkFirmwareImage, getTable } from './verify.mjs';

const { sdkRevision, romdevRevision, upstreamRevision, emscripten } = SNES_CORE_RELEASE;
const sourceFiles = [
	['dsp1.cpp', 'DSP1ROM', 2, 'uint16', '[1024]'],
	['dsp1.cpp', 'DSP1_MulTable', 2, 'int16', '[256]'],
	['dsp1.cpp', 'DSP1_SinTable', 2, 'int16', '[256]'],
	['dsp3.cpp', 'DSP3_DataROM', 2, 'uint16', '[1024]'],
	['seta010.cpp', 'ST010_ArcTan', 1, 'uint8', '[32][32]'],
	['seta010.cpp', 'ST010_M7Scale', 2, 'int16', '[176]'],
	['seta010.cpp', 'ST010_SinTable', 2, 'int16', '[256]'],
];
const directory = fileURLToPath(new URL('./', import.meta.url));

const fetch = (url, binary = false) =>
	execFileSync('curl', ['-fsSL', url], binary ? { maxBuffer: 128 << 20 } : { encoding: 'utf8' });

function editCore(core, file, edit) {
	const path = join(core, file);
	writeFileSync(path, edit(readFileSync(path, 'utf8')));
}

export function buildSnes9x(stage, temp) {
	const tool = execFileSync('em++', ['--version'], { encoding: 'utf8' });
	if (!tool.split('\n')[0].includes(` ${emscripten} `))
		throw new Error(`Activate Emscripten ${emscripten} before rebuilding Snes9x.`);
	const core = join(temp, 'core');
	mkdirSync(core);
	const archive = fetch(`https://codeload.github.com/snes9xgit/snes9x/tar.gz/${upstreamRevision}`, true);
	execFileSync('tar', ['-xz', '--strip-components=1', '-C', core], { input: archive });

	const sdkUrl = `https://raw.githubusercontent.com/wasm-gaming/snes9x-wasm/${sdkRevision}`;
	const romdevUrl = `https://raw.githubusercontent.com/monteslu/romdev/${romdevRevision}`;
	const flags = fetch(`${sdkUrl}/scripts/build-snes9x.sh`).match(
		/CORE_SRCS=\(\n[\s\S]*?^\)$[\s\S]*?LDFLAGS=\(\n[\s\S]*?^\)$/m
	)?.[0];
	if (!flags) throw new Error('Could not read the pinned Snes9x build settings.');
	writeFileSync(join(temp, 'flags.sh'), `OPT=-O3\n${flags}\n`);

	const ipl = fetch(`${romdevUrl}/packages/romdevtools/scripts/spc700-ipl/romdev_iplrom.h`);
	const patterns = [];
	editCore(core, 'apu/bapu/smp/iplrom.cpp', (source) => {
		const table = getTable(source, 'iplrom', 1);
		patterns.push(['original SPC700 IPL', table.bytes]);
		return replaceOnce(source, table.body, `\n${ipl}\n`, 'replace original SPC700 IPL');
	});

	for (const [file, name, size, type, shape] of sourceFiles) {
		editCore(core, file, (source) => {
			const table = getTable(source, name, size);
			patterns.push([name, table.bytes]);
			return replaceOnce(source, table.definition, `static const ${type} ${name}${shape} = {};`, `strip ${name}`);
		});
	}

	// The chip implementations still link against zero-filled tables. Reject
	// those cartridges before marking them loaded so the tables cannot be used.
	const shimSource = fetch(`${sdkUrl}/scripts/shim/s9x_shim.cpp`);
	const shim = replaceOnce(
		shimSource,
		'    if (!data || size <= 0)\n        return 0;\n    if (!Memory.LoadROMMem(data, size, "rom"))\n        return 0;',
		[
			'    g_rom_loaded = false;',
			'    g_unsupported_chip = 0;',
			'    if (!data || size <= 0 || !Memory.LoadROMMem(data, size, "rom"))',
			'        return 0;',
			'    if (Settings.DSP == 1 || Settings.DSP == 3)',
			'        g_unsupported_chip = Settings.DSP;',
			'    else if (Settings.SETA == ST_010)',
			'        g_unsupported_chip = 10;',
			'    if (g_unsupported_chip)',
			'        return 0;',
		].join('\n'),
		'reject unsupported chips after mapping the cartridge'
	);
	const shimPath = join(temp, 's9x_shim.cpp');
	writeFileSync(
		shimPath,
		'#include "snes9x.h"\n#include "seta.h"\n#include <emscripten.h>\n' +
			'static int g_unsupported_chip = 0;\n' +
			'extern "C" EMSCRIPTEN_KEEPALIVE int orcade_unsupported_chip() { return g_unsupported_chip; }\n' +
			shim
	);

	execFileSync(
		'bash',
		[
			'-c',
			[
				'set -euo pipefail',
				'source "$1"',
				'em++ "${CFLAGS[@]}" "${CORE_SRCS[@]}" "$2" "${LDFLAGS[@]}" -sDYNAMIC_EXECUTION=0 -o "$3"',
			].join('\n'),
			'snes9x-build',
			join(temp, 'flags.sh'),
			shimPath,
			join(stage, 'snes9x.js'),
		],
		{
			cwd: core,
			stdio: 'inherit',
		}
	);

	checkFirmwareImage(stage, temp, patterns, getTable(`const init[64] = {\n${ipl}};`, 'init', 1).bytes);
	cpSync(join(core, 'LICENSE'), join(stage, 'LICENSE'));
	writeFileSync(join(stage, 'ROMDEV-LICENSE'), fetch(`${romdevUrl}/LICENSE`));
	for (const file of readdirSync(join(directory, 'runtime')))
		cpSync(join(directory, 'runtime', file), join(stage, file));
}
