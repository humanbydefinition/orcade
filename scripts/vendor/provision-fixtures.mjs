#!/usr/bin/env node
// Verify and copy locally built emulator WASM fixtures into ignored local storage.
// Ordinary tests skip real-core suites when fixtures are absent. The real-core
// compatibility job sets ORCADE_REQUIRE_CORE_FIXTURES=1 and fails if this script
// cannot verify both pins.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreFixtureDirectory, coreFixtures } from './shared/core-fixtures.ts';
import { readPinnedWasm } from './shared/integrity.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
const verifyOnly = args.length === 1 && args[0] === '--verify';
if (args.length && !verifyOnly) throw new Error('Use --verify to check the fixtures without copying files.');
const fixturesEnv = process.env.ORCADE_CORE_FIXTURES_DIR;
const fixtures = fixturesEnv ? resolve(fixturesEnv) : join(root, coreFixtureDirectory);

if (!verifyOnly) mkdirSync(fixtures, { recursive: true });
for (const { fileName, release } of Object.values(coreFixtures)) {
	const destination = join(fixtures, fileName);
	const built = join(root, release.build.outputPath);
	if (existsSync(destination)) {
		try {
			readPinnedWasm(destination, release);
			console.log(`verified ${fileName}`);
			continue;
		} catch (error) {
			if (verifyOnly) throw error;
		}
	}
	if (verifyOnly)
		throw new Error(
			`Missing ${fileName} fixture at ${destination}. Run ${release.build.command} and provision again.`
		);
	if (!existsSync(built)) {
		throw new Error(
			`Missing or outdated ${fileName} fixture and no built artifact at ${built}. Run ${release.build.command}.`
		);
	}
	readPinnedWasm(built, release);
	copyFileSync(built, destination);
	readPinnedWasm(destination, release);
	console.log(`provisioned ${fileName}`);
}
console.log(`Pinned core fixtures are ready in ${fixtures}.`);
