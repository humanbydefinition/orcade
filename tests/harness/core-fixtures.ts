// @ts-expect-error Node builtins are available when tests run in Node.
import { existsSync } from 'node:fs';
// @ts-expect-error Node builtins are available when tests run in Node.
import { join, resolve } from 'node:path';
// @ts-expect-error Node builtins are available when tests run in Node.
import { fileURLToPath } from 'node:url';
import { coreFixtureDirectory, coreFixtures } from '../../scripts/vendor/shared/core-fixtures';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { readPinnedWasm } from '../../scripts/vendor/shared/integrity.mjs';

type FixtureName = keyof typeof coreFixtures;

const root = fileURLToPath(new URL('../..', import.meta.url));
const node = (globalThis as { process?: { cwd(): string; env: Record<string, string | undefined> } }).process;

function locateFixture(name: FixtureName): string | null {
	const override = node?.env.ORCADE_CORE_FIXTURES_DIR;
	const directory = override ? resolve(node?.cwd() ?? root, override) : join(root, coreFixtureDirectory);
	const { fileName } = coreFixtures[name];
	const path = join(directory, fileName);
	if (existsSync(path)) return path;
	if (node?.env.ORCADE_REQUIRE_CORE_FIXTURES === '1') {
		throw new Error(`Missing ${fileName} fixture at ${path}. Run node scripts/vendor/provision-fixtures.mjs.`);
	}
	return null;
}

function readFixture(path: string, name: FixtureName): Uint8Array {
	try {
		return readPinnedWasm(path, coreFixtures[name].release);
	} catch (error) {
		throw new Error(`${(error as Error).message} Re-run node scripts/vendor/provision-fixtures.mjs.`, {
			cause: error,
		});
	}
}

/** Resolve and verify a provisioned core fixture, or return null if it is optional and absent. */
export function coreFixturePath(name: FixtureName): string | null {
	const path = locateFixture(name);
	if (path) readFixture(path, name);
	return path;
}

/** Read verified fixture bytes, or return null if the fixture is optional and absent. */
export function coreFixtureBytes(name: FixtureName): Uint8Array<ArrayBuffer> | null {
	const path = locateFixture(name);
	return path ? new Uint8Array(readFixture(path, name)) : null;
}
