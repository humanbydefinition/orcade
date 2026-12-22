// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { copyText, el, openExternalLink, saveFileBytes, saveScreenshotBytes } from '../../../../src/ui/dom';

function stubOrcaFiles(saveAs: ((options: unknown) => Promise<{ status: string }>) | null): void {
	vi.stubGlobal('orca', saveAs ? { files: { saveAs } } : {});
}

function stubOrcaPlugin(
	request: (name: string, input: { fileName: string; data: string; folder?: string }) => Promise<unknown>
): void {
	vi.stubGlobal('orca', { plugin: { request } });
}

function stubBlobDownload(): { createObjectURL: ReturnType<typeof vi.spyOn>; click: ReturnType<typeof vi.spyOn> } {
	const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
	vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
	const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
	return { createObjectURL, click };
}

describe('dom helpers', () => {
	it('copies text with the async Clipboard API when permitted', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		try {
			await expect(copyText('hello')).resolves.toBe(true);
			expect(writeText).toHaveBeenCalledWith('hello');
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
		}
	});

	it('falls back to selection copy when the host frame refuses clipboard writes', async () => {
		const button = document.createElement('button');
		document.body.appendChild(button);
		button.focus();
		const writeText = vi.fn().mockRejectedValue(new Error('denied'));
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		let copiedValue = '';
		const execCommand = vi.fn((command: string) => {
			if (command !== 'copy') return false;
			const field = document.querySelector<HTMLTextAreaElement>('body > textarea');
			copiedValue = field?.value ?? '';
			expect(field?.selectionStart).toBe(0);
			expect(field?.selectionEnd).toBe('prompt text'.length);
			return true;
		});
		Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
		try {
			await expect(copyText('prompt text')).resolves.toBe(true);
			expect(execCommand).toHaveBeenCalledWith('copy');
			expect(copiedValue).toBe('prompt text');
			expect(document.querySelector('body > textarea')).toBeNull();
			expect(document.activeElement).toBe(button);
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
			delete (document as unknown as { execCommand?: unknown }).execCommand;
			button.remove();
		}
	});

	it('reports a failed copy when both clipboard methods are unavailable', async () => {
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
		Object.defineProperty(document, 'execCommand', {
			configurable: true,
			value: vi.fn().mockReturnValue(false),
		});
		try {
			await expect(copyText('prompt text')).resolves.toBe(false);
			expect(document.querySelector('body > textarea')).toBeNull();
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
			delete (document as unknown as { execCommand?: unknown }).execCommand;
		}
	});

	it('saves through the host save dialog when available', async () => {
		const seen: Array<Record<string, unknown>> = [];
		stubOrcaFiles(async (options) => {
			seen.push(options as Record<string, unknown>);
			return { status: 'saved' };
		});

		const status = await saveFileBytes(new Uint8Array([1, 2, 3]), 'shot.png', 'image/png');
		expect(status).toBe('saved');
		expect(seen[0].suggestedName).toBe('shot.png');
		expect(seen[0].mimeType).toBe('image/png');
		expect(new Uint8Array(seen[0].data as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
	});

	it('reports a cancelled save dialog', async () => {
		stubOrcaFiles(async () => ({ status: 'cancelled' }));

		await expect(saveFileBytes(new Uint8Array([1]), 'x.state', 'application/octet-stream')).resolves.toBe(
			'cancelled'
		);
	});

	it('falls back to an anchor download without the host API', async () => {
		stubOrcaFiles(null);
		const { createObjectURL, click } = stubBlobDownload();

		await expect(saveFileBytes(new Uint8Array([1]), 'x.png', 'image/png')).resolves.toBe('downloaded');
		expect(createObjectURL).toHaveBeenCalledTimes(1);
		expect(click).toHaveBeenCalledTimes(1);
	});

	it('saves screenshots through the worker without a dialog', async () => {
		const seen: Array<{ name: string; input: { fileName: string; data: string; folder?: string } }> = [];
		stubOrcaPlugin(async (name, input) => {
			seen.push({ name, input });
			return { savedPath: '/Users/x/Pictures/Orcade/shot.png' };
		});

		const out = await saveScreenshotBytes(new Uint8Array([1, 2, 3]), 'shot.png', '~/Shots');
		expect(out.status).toBe('saved');
		expect(out.path).toBe('/Users/x/Pictures/Orcade/shot.png');
		expect(seen[0].name).toBe('orcade.screenshot.save');
		expect(seen[0].input.fileName).toBe('shot.png');
		expect(seen[0].input.folder).toBe('~/Shots');
		expect(Uint8Array.from(atob(seen[0].input.data), (char) => char.charCodeAt(0))).toEqual(
			new Uint8Array([1, 2, 3])
		);
	});

	it('falls back to a download when the worker save fails', async () => {
		stubOrcaPlugin(async () => {
			throw new Error('worker unavailable');
		});
		const { createObjectURL, click } = stubBlobDownload();

		const out = await saveScreenshotBytes(new Uint8Array([1]), 'shot.png');
		expect(out.status).toBe('downloaded');
		expect(createObjectURL).toHaveBeenCalledTimes(1);
		expect(click).toHaveBeenCalledTimes(1);
	});

	it('falls back to an anchor download when the save dialog fails', async () => {
		stubOrcaFiles(async () => {
			throw new Error('dialog unavailable');
		});
		const { createObjectURL, click } = stubBlobDownload();

		await expect(saveFileBytes(new Uint8Array([1]), 'x.png', 'image/png')).resolves.toBe('downloaded');
		expect(createObjectURL).toHaveBeenCalledTimes(1);
		expect(click).toHaveBeenCalledTimes(1);
	});

	it('opens external links through orca.shell and reports non-cancelled errors', async () => {
		const opened: string[] = [];
		let nextResult: { opened: boolean; reason?: string } = { opened: true };
		vi.stubGlobal('orca', {
			shell: {
				openExternal: async (url: string) => {
					opened.push(url);
					return nextResult;
				},
			},
		});

		const abort = new AbortController();
		let errors = 0;
		const link = openExternalLink(
			el('a', { attrs: { href: 'https://example.com' }, text: 'Docs' }),
			'https://example.com',
			{
				signal: abort.signal,
				onError: () => {
					errors += 1;
				},
			}
		);
		const container = el('div');
		container.addEventListener('click', (event) => event.preventDefault());
		container.appendChild(link);
		document.body.appendChild(container);

		link.click();
		await Promise.resolve();
		expect(opened).toEqual(['https://example.com']);
		expect(errors).toBe(0);

		nextResult = { opened: false, reason: 'cancelled' };
		link.click();
		await Promise.resolve();
		expect(errors).toBe(0);

		nextResult = { opened: false, reason: 'blocked' };
		link.click();
		await Promise.resolve();
		expect(errors).toBe(1);

		abort.abort();
		link.click();
		await Promise.resolve();
		expect(opened).toHaveLength(3);
	});
});
