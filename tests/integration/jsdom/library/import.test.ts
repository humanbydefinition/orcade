// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { emptyDatIndex } from '../../../../src/library/dat/match-index';
import type { ScanCommitResult } from '../../../../src/storage/indexed-db/scan';
import { createLibraryImporter, type LibraryState } from '../../../../src/library/ui/import-controls';
import type { LibrarySource } from '../../../../src/library/catalog/types';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';

const dbMock = vi.hoisted(() => ({
	commits: [] as Array<{ sourceId: string; scanned: number }>,
}));

vi.mock('../../../../src/storage/indexed-db/catalog', () => ({
	ensureImportsSource: async () => {
		throw new Error('Loose-file import is not used in guided rescan tests.');
	},
	listContents: async () => [],
	listGames: async () => [],
	listLocationsForSource: async () => [],
	listSources: async () => [],
}));

vi.mock('../../../../src/storage/indexed-db/scan', () => ({
	commitScan: async (args: {
		source: LibrarySource;
		scanned: Array<{ contentId: string | null; fileName: string }>;
		onProgress?: (done: number, total: number, current: string) => void;
	}): Promise<ScanCommitResult> => {
		dbMock.commits.push({ sourceId: args.source.id, scanned: args.scanned.length });
		args.onProgress?.(args.scanned.length, args.scanned.length, args.scanned[0]?.fileName ?? '');
		return {
			addedGames: 1,
			addedLocations: args.scanned.length,
			linked: 0,
			unchanged: 0,
			moved: 0,
			missing: 0,
			firstId: args.scanned[0]?.contentId ?? null,
		};
	},
}));

function folderSource(id: string, name: string): LibrarySource {
	return {
		id,
		name,
		kind: 'folder',
		addedAt: 1,
		lastScanAt: null,
		counts: {},
		fingerprint: null,
		fileCount: 0,
		totalSize: 0,
	};
}

function gbRom(flag: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(0x8000);
	bytes.set(new TextEncoder().encode('TETRIS'), 0x134);
	bytes[0x143] = flag;
	return bytes;
}

function romFile(root: string, flag: number): File {
	const file = new File([gbRom(flag)], 'game.gb', { lastModified: 100 });
	Object.defineProperty(file, 'webkitRelativePath', { value: `${root}/game.gb` });
	return file;
}

type ImporterContext = {
	lifecycle: PanelLifecycle;
	importer: ReturnType<typeof createLibraryImporter>;
	app: HTMLElement;
	folderInput: HTMLInputElement;
	clicks: () => number;
	dropStates: boolean[];
};

function makeImporter(sources: LibrarySource[]): ImporterContext {
	const lifecycle = new PanelLifecycle();
	const app = document.getElementById('app') as HTMLElement;
	const fileInput = document.getElementById('file') as HTMLInputElement;
	const folderInput = document.getElementById('folder') as HTMLInputElement;
	const datInput = document.getElementById('dat') as HTMLInputElement;
	const clickSpy = vi.spyOn(folderInput, 'click').mockImplementation(() => {});

	const state: LibraryState = {
		games: [],
		sources,
		datIndex: emptyDatIndex(),
		activeId: null,
		activeRecord: () => null,
		refresh: async () => {},
	};
	const dropStates: boolean[] = [];
	const importer = createLibraryImporter({
		state,
		app,
		fileInput,
		folderInput,
		datInput,
		lifecycle,
		isIdle: () => true,
		onSelectNewGame: () => {},
		onImportProgress: () => {},
		onDropActiveChange: (active) => dropStates.push(active),
	});
	importer.bindInputs();
	return { lifecycle, importer, app, folderInput, clicks: () => clickSpy.mock.calls.length, dropStates };
}

function dragEvent(
	type: string,
	file: boolean
): { event: Event; transfer: { types: string[]; items: unknown[]; files: unknown[]; dropEffect: string } } {
	const transfer = {
		types: file ? ['Files'] : ['text/plain'],
		items: [],
		files: [],
		dropEffect: 'none',
	};
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'dataTransfer', { value: transfer });
	return { event, transfer };
}

async function waitForDialogTitle(part: string): Promise<void> {
	await vi.waitFor(
		() => {
			expect(document.querySelector('.dialog-title')?.textContent ?? '').toContain(part);
		},
		{ timeout: 3000 }
	);
}

function clickDialogButton(label: string): void {
	const button = [...document.querySelectorAll<HTMLButtonElement>('.dialog-footer button')].find((candidate) =>
		candidate.textContent?.includes(label)
	);
	if (!button) throw new Error(`Dialog button not found: ${label}`);
	button.click();
}

function toastText(): string {
	return document.getElementById('toast-root')?.textContent ?? '';
}

async function pickFolder(ctx: ImporterContext, file: File): Promise<void> {
	Object.defineProperty(ctx.folderInput, 'files', { value: [file], configurable: true });
	ctx.folderInput.dispatchEvent(new Event('change'));
	await Promise.resolve();
}

async function chooseFolder(ctx: ImporterContext, expectedClicks: number): Promise<void> {
	clickDialogButton('Choose folder');
	await vi.waitFor(
		() => {
			expect(ctx.clicks()).toBe(expectedClicks);
		},
		{ timeout: 3000 }
	);
}

describe('guided rescan all', () => {
	beforeEach(() => {
		dbMock.commits.length = 0;
		document.body.innerHTML = `
			<div id="app"></div>
			<input id="file" type="file" hidden />
			<input id="folder" type="file" hidden />
			<input id="dat" type="file" hidden />
			<div id="toast-root"></div>
			<div id="dialog-root"></div>
		`;
	});

	it('walks each folder source in order and completes after the last refresh', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs'), folderSource('src-b', 'Beta ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs” — 1 of 2');
			await chooseFolder(ctx, 1);

			await pickFolder(ctx, romFile('Alpha ROMs', 1));
			await waitForDialogTitle('Refresh “Alpha ROMs”');
			clickDialogButton('Refresh library');

			await waitForDialogTitle('Choose “Beta ROMs” — 2 of 2');
			await chooseFolder(ctx, 2);

			await pickFolder(ctx, romFile('Beta ROMs', 2));
			await waitForDialogTitle('Refresh “Beta ROMs”');
			clickDialogButton('Refresh library');

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('Rescan complete: 2 folders refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(dbMock.commits).toEqual([
				{ sourceId: 'src-a', scanned: 1 },
				{ sourceId: 'src-b', scanned: 1 },
			]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('stops before opening the picker when the step dialog is cancelled', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs'), folderSource('src-b', 'Beta ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs” — 1 of 2');

			clickDialogButton('Stop rescan');

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('Rescan stopped. No folders were refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(ctx.clicks()).toBe(0);
			expect(dbMock.commits).toEqual([]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('stops the chain when the folder picker is cancelled after a completed folder', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs'), folderSource('src-b', 'Beta ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs” — 1 of 2');
			await chooseFolder(ctx, 1);
			await pickFolder(ctx, romFile('Alpha ROMs', 1));
			await waitForDialogTitle('Refresh “Alpha ROMs”');
			clickDialogButton('Refresh library');

			await waitForDialogTitle('Choose “Beta ROMs” — 2 of 2');
			await chooseFolder(ctx, 2);
			ctx.folderInput.dispatchEvent(new Event('cancel'));

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('Rescan stopped: 1 of 2 folder refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(dbMock.commits).toEqual([{ sourceId: 'src-a', scanned: 1 }]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('stops the chain when the refresh confirmation is cancelled', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs'), folderSource('src-b', 'Beta ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs” — 1 of 2');
			await chooseFolder(ctx, 1);
			await pickFolder(ctx, romFile('Alpha ROMs', 1));
			await waitForDialogTitle('Refresh “Alpha ROMs”');

			clickDialogButton('Cancel');

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('Rescan stopped. No folders were refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(dbMock.commits).toEqual([]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('stops the chain when the picked folder has no cartridges', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs'), folderSource('src-b', 'Beta ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs” — 1 of 2');
			await chooseFolder(ctx, 1);

			const notes = new File(['x'.repeat(300)], 'readme.txt', { lastModified: 100 });
			Object.defineProperty(notes, 'webkitRelativePath', { value: 'Alpha ROMs/readme.txt' });
			await pickFolder(ctx, notes);

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('No cartridges found in “Alpha ROMs”.');
					expect(toastText()).toContain('Rescan stopped. No folders were refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(dbMock.commits).toEqual([]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('uses the step dialog for a single folder source, without a position suffix', async () => {
		const ctx = makeImporter([folderSource('src-a', 'Alpha ROMs')]);
		try {
			void ctx.importer.rescanAll();
			await waitForDialogTitle('Choose “Alpha ROMs”');
			expect(document.querySelector('.dialog-title')?.textContent).not.toContain('1 of 1');
			expect(ctx.clicks()).toBe(0);

			await chooseFolder(ctx, 1);
			await pickFolder(ctx, romFile('Alpha ROMs', 1));
			await waitForDialogTitle('Refresh “Alpha ROMs”');
			clickDialogButton('Refresh library');

			await vi.waitFor(
				() => {
					expect(toastText()).toContain('Rescan complete: 1 folder refreshed.');
				},
				{ timeout: 3000 }
			);
			expect(dbMock.commits).toEqual([{ sourceId: 'src-a', scanned: 1 }]);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
		} finally {
			ctx.lifecycle.dispose();
		}
	});
});

describe('drag-over state', () => {
	beforeEach(() => {
		document.body.innerHTML = `
			<div id="app"></div>
			<input id="file" type="file" hidden />
			<input id="folder" type="file" hidden />
			<input id="dat" type="file" hidden />
			<div id="toast-root"></div>
			<div id="dialog-root"></div>
		`;
	});

	it('shows only for file drags and keeps the target active across child transitions', () => {
		const ctx = makeImporter([]);
		try {
			const textEnter = dragEvent('dragenter', false);
			ctx.app.dispatchEvent(textEnter.event);
			expect(textEnter.event.defaultPrevented).toBe(false);
			expect(ctx.dropStates).toEqual([]);

			const firstEnter = dragEvent('dragenter', true);
			ctx.app.dispatchEvent(firstEnter.event);
			expect(firstEnter.event.defaultPrevented).toBe(true);
			expect(ctx.dropStates).toEqual([true]);

			const over = dragEvent('dragover', true);
			ctx.app.dispatchEvent(over.event);
			expect(over.event.defaultPrevented).toBe(true);
			expect(over.transfer.dropEffect).toBe('copy');

			ctx.app.dispatchEvent(dragEvent('dragenter', true).event);
			expect(ctx.dropStates).toEqual([true]);

			ctx.app.dispatchEvent(dragEvent('dragleave', true).event);
			expect(ctx.dropStates).toEqual([true]);

			ctx.app.dispatchEvent(dragEvent('dragleave', true).event);
			expect(ctx.dropStates).toEqual([true, false]);
		} finally {
			ctx.lifecycle.dispose();
		}
	});

	it('clears the dropzone on drop, drag end, and window blur', () => {
		const ctx = makeImporter([]);
		try {
			ctx.app.dispatchEvent(dragEvent('dragenter', true).event);
			expect(ctx.dropStates).toEqual([true]);

			const drop = dragEvent('drop', true);
			ctx.app.dispatchEvent(drop.event);
			expect(drop.event.defaultPrevented).toBe(true);
			expect(ctx.dropStates).toEqual([true, false]);

			ctx.app.dispatchEvent(dragEvent('dragenter', true).event);
			window.dispatchEvent(new Event('blur'));
			expect(ctx.dropStates).toEqual([true, false, true, false]);

			ctx.app.dispatchEvent(dragEvent('dragenter', true).event);
			window.dispatchEvent(new Event('dragend'));
			expect(ctx.dropStates).toEqual([true, false, true, false, true, false]);
		} finally {
			ctx.lifecycle.dispose();
		}
	});
});
