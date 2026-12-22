// Worker screenshot persistence and native folder picker (Node.js host runtime).
// @ts-expect-error Node builtins are provided by the trusted worker host at runtime.
import { Buffer } from 'node:buffer';
// @ts-expect-error Node builtins are provided by the trusted worker host at runtime.
import { execFile } from 'node:child_process';
// @ts-expect-error Node builtins are provided by the trusted worker host at runtime.
import { mkdir, writeFile } from 'node:fs/promises';
// @ts-expect-error Node builtins are provided by the trusted worker host at runtime.
import { homedir, platform as osPlatform } from 'node:os';
// @ts-expect-error Node builtins are provided by the trusted worker host at runtime.
import { isAbsolute, join } from 'node:path';
import { messageOf } from '../shared/message';
import type { OrcadeScreenshotFolderChoice } from '../shared/protocol';

const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;
const MAX_SCREENSHOT_BASE64_CHARS = Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4;
const BASE64_CHARS = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Write a screenshot into ~/Pictures/Orcade (or an explicit absolute folder) so
 * taking one needs no file dialog. The panel sends base64 PNG bytes; the name is
 * validated as a plain `.png` file name before it touches the disk.
 *
 * @param fileName Plain `.png` file name without path separators.
 * @param dataBase64 Base64-encoded PNG image bytes.
 * @param folder Optional absolute destination directory (supports leading `~`).
 * @returns Object containing `savedPath`, or `null` and an `error` message on failure.
 */
export async function saveScreenshot(
	fileName: string,
	dataBase64: string,
	folder?: string
): Promise<{ savedPath: string | null; error?: string }> {
	const name = fileName.trim();
	if (!name || name.length > 200 || /[/\\]/.test(name) || !name.toLowerCase().endsWith('.png')) {
		return { savedPath: null, error: 'Invalid screenshot file name.' };
	}
	const normalized = dataBase64.replace(/\s+/g, '');
	if (normalized.length > MAX_SCREENSHOT_BASE64_CHARS) {
		return { savedPath: null, error: 'The screenshot has an unexpected size.' };
	}
	if (!normalized || normalized.length % 4 !== 0 || !BASE64_CHARS.test(normalized)) {
		return { savedPath: null, error: 'The screenshot data is not valid.' };
	}
	const bytes = Buffer.from(normalized, 'base64');
	if (bytes.length === 0 || bytes.length > MAX_SCREENSHOT_BYTES) {
		return { savedPath: null, error: 'The screenshot has an unexpected size.' };
	}
	const requested = folder?.trim() ?? '';
	const expanded =
		requested === '~'
			? homedir()
			: requested.startsWith('~/') || requested.startsWith('~\\')
				? join(homedir(), requested.slice(2))
				: requested;
	if (expanded && !isAbsolute(expanded)) {
		return { savedPath: null, error: 'The screenshot folder must be an absolute path.' };
	}
	try {
		const directory = expanded || join(homedir(), 'Pictures', 'Orcade');
		await mkdir(directory, { recursive: true });
		const path = join(directory, name);
		await writeFile(path, bytes);
		return { savedPath: path };
	} catch (error) {
		return { savedPath: null, error: messageOf(error) };
	}
}

/**
 * Ask the operating system for a screenshot folder when a native picker is available.
 *
 * @returns Selected path, cancellation, or a request to enter the path manually.
 */
export async function chooseScreenshotFolder(): Promise<OrcadeScreenshotFolderChoice> {
	const platform = osPlatform();
	let command: string;
	let args: string[];
	if (platform === 'darwin') {
		command = '/usr/bin/osascript';
		args = ['-e', 'POSIX path of (choose folder with prompt "Choose a folder for Orcade screenshots")'];
	} else if (platform === 'win32') {
		command = 'powershell.exe';
		args = [
			'-NoProfile',
			'-STA',
			'-Command',
			'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Choose a folder for Orcade screenshots"; if ($d.ShowDialog() -eq "OK") { [Console]::Write($d.SelectedPath) }',
		];
	} else {
		return { manualEntry: true };
	}
	return new Promise((resolve, reject) => {
		execFile(
			command,
			args,
			{ encoding: 'utf8', timeout: 120_000 },
			(error: Error | null, stdout: string, stderr: string) => {
				if (error) {
					if (platform === 'darwin' && stderr.includes('-128')) return resolve({ folder: null });
					return reject(new Error('Could not open the screenshot folder picker.'));
				}
				const folder = stdout.replace(/[\r\n]+$/, '');
				if (folder && !isAbsolute(folder)) return reject(new Error('The selected folder path is invalid.'));
				resolve({ folder: folder || null });
			}
		);
	});
}
