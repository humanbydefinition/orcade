// @ts-expect-error Node builtins are available when tests run in Node.
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
// @ts-expect-error Node builtins are available when tests run in Node.
import { tmpdir } from 'node:os';
// @ts-expect-error Node builtins are available when tests run in Node.
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { execFileMock, platformMock } = vi.hoisted(() => ({
	execFileMock: vi.fn(),
	platformMock: vi.fn<() => string>(() => 'darwin'),
}));

vi.mock('node:child_process', () => ({
	execFile: execFileMock,
}));

vi.mock('node:os', async (importOriginal) => {
	const actual = (await importOriginal()) as Record<string, unknown>;
	return {
		...actual,
		platform: platformMock,
	};
});

import { chooseScreenshotFolder, saveScreenshot } from '../../../../src/worker/screenshots';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = (await mkdtemp(join(tmpdir(), 'orcade-screenshots-'))) as string;
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	execFileMock.mockReset();
	platformMock.mockReturnValue('darwin');
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		await rm(dir, { recursive: true, force: true });
	}
});

describe('saveScreenshot', () => {
	it('rejects invalid file names, path traversal, and non-PNG extensions before writing', async () => {
		const base = await makeTempDir();
		const folder = join(base, 'shots');
		const valid = btoa('png-bytes');
		for (const fileName of [
			'',
			'   ',
			'../../evil.png',
			'a/b.png',
			'a\\b.png',
			'shot.jpg',
			`${'a'.repeat(197)}.png`,
		]) {
			const result = await saveScreenshot(fileName, valid, folder);
			expect(result.savedPath).toBeNull();
			expect(result.error).toMatch(/Invalid screenshot file name/);
		}
		expect(await readdir(base)).toEqual([]);
	});

	it('rejects invalid base64 data and oversized payloads', async () => {
		for (const bad of ['', '   ', 'abc', 'not base64!!!']) {
			const result = await saveScreenshot('shot.png', bad, '/tmp');
			expect(result.savedPath).toBeNull();
			expect(result.error).toMatch(/not valid/);
		}

		const tooLargeBase64 = 'A'.repeat(Math.ceil((8 * 1024 * 1024) / 3) * 4 + 4);
		const oversized = await saveScreenshot('huge.png', tooLargeBase64, '/tmp');
		expect(oversized.savedPath).toBeNull();
		expect(oversized.error).toMatch(/unexpected size/);

		// Base64 that passes char limit but decodes to > 8 MiB (8 MiB + 1 byte).
		const justOverLimit = 'A'.repeat(Math.ceil((8 * 1024 * 1024) / 3) * 4);
		const decodedOver = await saveScreenshot('over.png', justOverLimit, '/tmp');
		expect(decodedOver.savedPath).toBeNull();
		expect(decodedOver.error).toMatch(/unexpected size/);
	});

	it('rejects relative folder paths', async () => {
		const result = await saveScreenshot('shot.png', btoa('png'), 'relative/shots');
		expect(result.savedPath).toBeNull();
		expect(result.error).toMatch(/absolute path/);
	});

	it('creates missing directories and writes decoded PNG bytes into a temp folder', async () => {
		const base = await makeTempDir();
		const nested = join(base, 'nested', 'shots');
		const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const base64WithWhitespace = `${btoa(String.fromCharCode(...payload)).slice(0, 4)}\n ${btoa(
			String.fromCharCode(...payload)
		).slice(4)}`;

		const result = await saveScreenshot('  Capture.PNG ', base64WithWhitespace, nested);
		expect(result.error).toBeUndefined();
		expect(result.savedPath).toBe(join(nested, 'Capture.PNG'));

		const written = (await readFile(result.savedPath!)) as Uint8Array;
		expect(new Uint8Array(written)).toEqual(payload);
	});

	it('returns an error when the destination path cannot be written', async () => {
		const base = await makeTempDir();
		const blocker = join(base, 'not-a-directory');
		await writeFile(blocker, 'file');

		const result = await saveScreenshot('shot.png', btoa('png'), blocker);
		expect(result.savedPath).toBeNull();
		expect(result.error).toBeTruthy();
	});
});

describe('chooseScreenshotFolder', () => {
	it('returns the selected folder on macOS and null when the user cancels (-128)', async () => {
		platformMock.mockReturnValue('darwin');
		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(null, '/Users/tester/Pictures/Orcade\n', '');
			}
		);
		await expect(chooseScreenshotFolder()).resolves.toEqual({ folder: '/Users/tester/Pictures/Orcade' });

		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(new Error('cancelled'), '', 'execution error: User canceled. (-128)');
			}
		);
		await expect(chooseScreenshotFolder()).resolves.toEqual({ folder: null });

		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(new Error('osascript failed'), '', 'unexpected failure');
			}
		);
		await expect(chooseScreenshotFolder()).rejects.toThrow(/Could not open the screenshot folder picker/);
	});

	it('handles Windows folder selection, cancellation, and invalid relative responses', async () => {
		platformMock.mockReturnValue('win32');
		const selected = join(tmpdir(), 'orcade-screenshots');
		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(null, `${selected}\r\n`, '');
			}
		);
		await expect(chooseScreenshotFolder()).resolves.toEqual({ folder: selected });
		expect(execFileMock).toHaveBeenLastCalledWith(
			'powershell.exe',
			expect.arrayContaining(['-NoProfile', '-STA']),
			expect.objectContaining({ encoding: 'utf8' }),
			expect.any(Function)
		);

		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(null, '\r\n', '');
			}
		);
		await expect(chooseScreenshotFolder()).resolves.toEqual({ folder: null });

		execFileMock.mockImplementationOnce(
			(
				_cmd: string,
				_args: string[],
				_opts: unknown,
				cb: (err: Error | null, stdout: string, stderr: string) => void
			) => {
				cb(null, 'relative/folder\n', '');
			}
		);
		await expect(chooseScreenshotFolder()).rejects.toThrow(/selected folder path is invalid/);
	});

	it('uses manual path entry on Linux without launching a helper program', async () => {
		platformMock.mockReturnValue('linux');
		await expect(chooseScreenshotFolder()).resolves.toEqual({ manualEntry: true });
		expect(execFileMock).not.toHaveBeenCalled();
	});
});
