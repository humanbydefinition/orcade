#!/usr/bin/env node
// Refresh the pinned mGBA loader and SDK. The core comes from a local import.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MGBA_CORE_RELEASE } from '../../../src/emulators/mgba/core-release.ts';
import { standardCorePatches } from '../sdk/patches/index.mjs';
import { mgbaCoreImportPatches } from './sdk-patches.mjs';
import { refreshSdk } from '../sdk/refresh.mjs';
import { readPinnedWasm, sha256 } from '../shared/integrity.mjs';

const { version, packagePath } = MGBA_CORE_RELEASE;
const licenseUrl = 'https://raw.githubusercontent.com/mgba-emu/mgba/c034660f007c543233f1cadeb0ca13c71afd8f41/LICENSE';
const licenseSha256 = 'fab3dd6bdab226f1c08630b1dd917e11fcb4ec5e1e020e2c16f83a0a13863e85';
const mplNotice = `/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */\n`;

refreshSdk({
	root: fileURLToPath(new URL('../../../', import.meta.url)),
	engine: 'mgba',
	version,
	integrity: 'sha512-sw82NlLhrme1O2PYtVMQhZDmEVYCwQHnCdqu2hMmZ57/dTPM549FB7fTqi7LIUPMTZtMnxPW8oNhzZXvptFADQ==',
	files: ['mgba.config.js', 'mgba.core.js', 'mgba.js', 'mgba.options.js', 'mgba.sdk.js'],
	patches: [...standardCorePatches('mgba'), ...mgbaCoreImportPatches],
	prepare: (stage, temp) => {
		readPinnedWasm(join(temp, packagePath), MGBA_CORE_RELEASE);
		const license = execFileSync('curl', ['-fsSL', licenseUrl]);
		if (sha256(license) !== licenseSha256) throw new Error('mGBA MPL-2.0 license checksum mismatch.');
		writeFileSync(join(stage, 'LICENSE'), license);
		for (const name of readdirSync(stage).filter((entry) => entry.endsWith('.js'))) {
			const path = join(stage, name);
			writeFileSync(path, mplNotice + readFileSync(path, 'utf8'));
		}
	},
});
