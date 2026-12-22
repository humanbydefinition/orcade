// @vitest-environment jsdom
// @ts-expect-error Node builtins are available when tests run in Node.
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { FakeEngine } from '../../../harness/fake-engine';

const createdEngines: FakeEngine[] = [];

vi.mock('../../../../src/emulators/factory', () => ({
	createEngine: vi.fn(async () => {
		const engine = new FakeEngine();
		createdEngines.push(engine);
		return engine;
	}),
}));

function gbaBytes(title: string, marker: number): ArrayBuffer {
	const bytes = new Uint8Array(0x200);
	bytes.set(new TextEncoder().encode(title), 0xa0);
	bytes.set(new TextEncoder().encode('TEST'), 0xac);
	bytes[0xb2] = 0x96;
	bytes[0x100] = marker;
	return bytes.buffer;
}

function response(extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		epoch: 'e1',
		revision: 1,
		activeSession: null,
		agents: [],
		needsPerson: false,
		waitingOn: null,
		sessionStatus: 'begun',
		conflictWith: null,
		...extra,
	};
}

beforeEach(() => {
	const html = readFileSync('src/entries/editor.html', 'utf8') as string;
	const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';
	document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, '');
	vi.stubGlobal('indexedDB', new IDBFactory());
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		}
	);
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	vi.stubGlobal('requestAnimationFrame', () => 1);
	vi.stubGlobal('cancelAnimationFrame', () => {});
	vi.stubGlobal('navigator', {
		getGamepads: () => [],
	});
	createdEngines.length = 0;
});

type LauncherDocument = { fileType: string; content: { kind: 'text'; text: string } };

type EditorDocument = LauncherDocument | { fileType: string; content: { kind: 'bytes'; bytes: ArrayBuffer } };

function installEditorOrca(initialBytes: ArrayBuffer, getDocument?: () => Promise<EditorDocument>) {
	let replaceCallback: ((bytes: ArrayBuffer) => void) | null = null;
	const disposables: Array<{ dispose(): void }> = [];
	let currentBytes = initialBytes;
	const disposable = () => {
		const entry = { dispose: () => {} };
		disposables.push(entry);
		return entry;
	};
	const orca = {
		plugin: {
			on: () => disposable(),
			request: async (name: string) => {
				if (name === 'orcade.state') return response();
				if (name === 'orcade.commands.pending') return [];
				return response({ sessionKnown: true });
			},
		},
		settings: {
			onDidChange: () => disposable(),
			get: async () => ({}),
			set: async () => {},
		},
		on: (_event: string, callback: (value: unknown) => void) => {
			if (_event === 'theme') callback({ colorScheme: 'dark' });
			return disposable();
		},
		document: {
			get: getDocument ?? (async () => ({ content: { kind: 'bytes', bytes: currentBytes }, fileType: 'gba' })),
			session: async () => ({
				get value() {
					return currentBytes;
				},
				onReplace: (callback: (bytes: ArrayBuffer) => void) => {
					replaceCallback = callback;
					return disposable();
				},
				dispose: () => {},
			}),
		},
	};
	vi.stubGlobal('orca', orca);
	return {
		replace(bytes: ArrayBuffer) {
			currentBytes = bytes;
			replaceCallback?.(bytes);
		},
	};
}

describe('rom editor surface', () => {
	it('opens a raw ROM document, replaces it, and adds it to the library', async () => {
		const bytes = gbaBytes('FIRSTGAME', 1);
		const editor = installEditorOrca(bytes);
		const { bootRomEditor } = await import('../../../../src/surfaces/rom-editor');
		await bootRomEditor();

		const app = document.getElementById('app')!;
		await vi.waitFor(() => expect(app.dataset.startup).toBe('ready'));
		expect(createdEngines).toHaveLength(1);
		expect(createdEngines[0].started).toBe(1);
		expect(document.getElementById('title')?.textContent).toContain('FIRSTGAME');
		const addButton = document.getElementById('add-library') as HTMLButtonElement;
		expect(addButton.hidden).toBe(false);
		addButton.click();
		await vi.waitFor(() => expect(addButton.hidden).toBe(true));
		expect(document.getElementById('toast-root')?.textContent).toContain('Added to the library');

		editor.replace(gbaBytes('SECONDGAME', 2));
		expect(app.dataset.startup).toBe('ready');
		await vi.waitFor(() => expect(createdEngines).toHaveLength(2));
		expect(createdEngines[0].destroyed).toBe(true);
		expect(createdEngines[1].started).toBe(1);
		expect(document.getElementById('title')?.textContent).toContain('SECONDGAME');
		expect(addButton.hidden).toBe(false);
	});

	it('keeps the editor shell in place until the launcher library is mounted', async () => {
		let classify!: (document: LauncherDocument) => void;
		const documentType = new Promise<LauncherDocument>((resolve) => {
			classify = resolve;
		});
		const getDocument = vi.fn(() => documentType);
		installEditorOrca(new ArrayBuffer(0), getDocument);
		const { bootRomEditor } = await import('../../../../src/surfaces/rom-editor');
		const opening = bootRomEditor();
		const app = document.getElementById('app')!;
		const library = document.querySelector<HTMLElement>('#library')!;
		const stageOverlay = document.getElementById('overlay')!;

		await vi.waitFor(() => expect(getDocument).toHaveBeenCalledOnce());
		expect(app.dataset.startup).toBe('pending');
		expect(library.hidden).toBe(true);
		expect(stageOverlay.hasAttribute('inert')).toBe(true);
		classify({ fileType: 'orcade', content: { kind: 'text', text: '' } });
		await opening;

		expect(app.dataset.startup).toBe('ready');
		expect(library.hidden).toBe(false);
		expect(library.hasAttribute('inert')).toBe(false);
		expect(stageOverlay.hasAttribute('inert')).toBe(false);
		expect(library.querySelector('.empty-title')?.textContent).toBe('No cartridges yet');
	});

	it('reveals the existing error when the initial ROM cannot be read', async () => {
		const bytes = new ArrayBuffer(16);
		installEditorOrca(bytes, async () => ({ fileType: 'bin', content: { kind: 'bytes', bytes } }));
		const { bootRomEditor } = await import('../../../../src/surfaces/rom-editor');
		await bootRomEditor();

		await vi.waitFor(() => expect(document.getElementById('app')?.dataset.startup).toBe('ready'));
		expect(document.getElementById('overlay-text')?.textContent).toContain(
			'does not look like a recognised cartridge'
		);
		expect(createdEngines).toHaveLength(0);
	});
});
