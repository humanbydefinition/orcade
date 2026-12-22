// @ts-expect-error Node builtins are available when tests run in Node.
import * as fs from 'node:fs';
// @ts-expect-error Node builtins are available when tests run in Node.
import { tmpdir } from 'node:os';
// @ts-expect-error Node builtins are available when tests run in Node.
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node maintainer scripts do not emit declaration files.
import { localBuildOutput, withStagedOutput } from '../../../../scripts/vendor/shared/stage.mjs';

const { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } = fs;

vi.mock('node:fs', async (importOriginal) => {
	const fs = await importOriginal<Record<string, unknown> & { renameSync: (from: string, to: string) => void }>();
	return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

const decoder = 'fzstd.js';
const license = 'LICENSE';
const files = [decoder, license];
let root: string;
let destination: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'orcade-test-vendor-'));
	destination = join(root, 'vendor');
	mkdirSync(destination);
	writeFileSync(join(destination, decoder), 'previous decoder');
	writeFileSync(join(destination, license), 'previous license');
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function stagePair(stage: string) {
	writeFileSync(join(stage, decoder), 'new decoder');
	writeFileSync(join(stage, license), 'new license');
}

function expectPreviousPair() {
	expect(readFileSync(join(destination, decoder), 'utf8')).toBe('previous decoder');
	expect(readFileSync(join(destination, license), 'utf8')).toBe('previous license');
	expect(readdirSync(destination).sort()).toEqual([...files].sort());
}

describe('local core build output', () => {
	it.each(['.', 'vendor/melonds', 'src/saves', 'scripts/vendor/snes9x', 'build', '.orca/core-builds-other'])(
		'rejects output to %s inside the repository',
		(path) => {
			expect(() => localBuildOutput(root, join(root, path))).toThrow(/under \.orca\/core-builds/);
		}
	);

	it('accepts ignored local output and dedicated external output', () => {
		const build = join(root, '.orca', 'core-builds');
		const local = join(build, 'snes9x');
		const external = join(root, '..', basename(root) + '-output');
		expect(localBuildOutput(root, build)).toBe(build);
		expect(localBuildOutput(root, local)).toBe(local);
		expect(localBuildOutput(root, external)).toBe(external);
	});

	it('rejects an approved build path whose symlink resolves into vendor', () => {
		mkdirSync(join(root, '.orca'));
		const build = join(root, '.orca', 'core-builds');
		symlinkSync(destination, build, 'junction');
		expect(() => localBuildOutput(root, join(build, 'melonds'))).toThrow(/outside the repository/);
	});

	it('rejects an external alias that resolves into the repository', () => {
		const repo = join(root, 'repo');
		const source = join(repo, 'src');
		mkdirSync(source, { recursive: true });
		const alias = join(root, 'output-alias');
		symlinkSync(source, alias, 'junction');
		expect(() => localBuildOutput(repo, join(alias, 'melonds'))).toThrow(/outside the repository/);
	});
});

describe('publishing vendored output', () => {
	it('preserves the current directory when preparing a replacement fails', () => {
		const build = (stage: string) => {
			writeFileSync(join(stage, decoder), 'new decoder');
			throw new Error('missing build output');
		};
		expect(() => withStagedOutput(destination, build)).toThrow('missing build output');
		expectPreviousPair();
		expect(readdirSync(root)).toEqual(['vendor']);
	});

	it('replaces a complete directory and drops stale files', () => {
		withStagedOutput(destination, (stage: string) => writeFileSync(join(stage, decoder), 'new decoder'));
		expect(readdirSync(destination)).toEqual([decoder]);
		expect(readFileSync(join(destination, decoder), 'utf8')).toBe('new decoder');
		expect(readdirSync(root)).toEqual(['vendor']);
	});

	it('validates all staged files before replacing the first file', () => {
		const build = (stage: string) => writeFileSync(join(stage, decoder), 'new decoder');
		expect(() => withStagedOutput(destination, build, { files })).toThrow(/Invalid staged output.*LICENSE/);
		expectPreviousPair();
	});

	it('keeps the previous decoder when the license destination is a directory', () => {
		rmSync(join(destination, license));
		mkdirSync(join(destination, license));
		expect(() => withStagedOutput(destination, stagePair, { files })).toThrow(
			/Invalid vendored destination.*LICENSE/
		);
		expect(readFileSync(join(destination, decoder), 'utf8')).toBe('previous decoder');
		expect(readdirSync(destination).sort()).toEqual([...files].sort());
	});

	it('restores both files when replacing the second file fails', async () => {
		const fs = await vi.importActual<{ renameSync: (from: string, to: string) => void }>('node:fs');
		vi.mocked(renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(() => {
				throw new Error('rename failed');
			});

		expect(() => withStagedOutput(destination, stagePair, { files })).toThrow('rename failed');
		expectPreviousPair();
	});

	it('keeps the previous file available when rollback itself fails', async () => {
		const fs = await vi.importActual<{ renameSync: (from: string, to: string) => void }>('node:fs');
		const publishError = new Error('publishing the license failed');
		const rollbackError = new Error('restoring the license failed');
		vi.mocked(renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(fs.renameSync)
			.mockImplementationOnce(() => {
				throw publishError;
			})
			.mockImplementationOnce(() => {
				throw rollbackError;
			});

		expect(() => withStagedOutput(destination, stagePair, { files })).toThrow(
			expect.objectContaining({ cause: publishError, errors: [publishError, rollbackError] })
		);
		const backup = (readdirSync(destination) as string[]).find((name) => name.startsWith('.orcade-vendor-'));
		expect(backup).toBeDefined();
		expect(readFileSync(join(destination, backup!, 'previous', license), 'utf8')).toBe('previous license');
		expect(readFileSync(join(destination, decoder), 'utf8')).toBe('previous decoder');
	});

	it('replaces the staged files and preserves neighboring source files', () => {
		writeFileSync(join(destination, 'zstd.ts'), 'adapter');
		withStagedOutput(destination, stagePair, { files });
		expect(readFileSync(join(destination, decoder), 'utf8')).toBe('new decoder');
		expect(readFileSync(join(destination, license), 'utf8')).toBe('new license');
		expect(readFileSync(join(destination, 'zstd.ts'), 'utf8')).toBe('adapter');
		expect(readdirSync(destination).sort()).toEqual([...files, 'zstd.ts'].sort());
	});
});
