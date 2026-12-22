// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { LIBRARY_VIEW_BODY, makeGameRecord } from '../../../harness/dom-fixtures';
import { emptyDatIndex } from '../../../../src/library/dat/match-index';
import { createLibraryDialogs } from '../../../../src/library/ui/dialogs';
import type { LibraryState } from '../../../../src/library/ui/import-controls';
import { createLibraryView } from '../../../../src/library/ui/view';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';
import { DEFAULT_SETTINGS } from '../../../../src/settings/settings';

describe('library view and dialogs', () => {
	beforeEach(() => {
		document.body.innerHTML = LIBRARY_VIEW_BODY;
	});

	it('patches playtime in place and cancels search debounce on dispose', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const games = [
				makeGameRecord('aaa', 'Alpha', { playtimeMs: 60_000 }),
				makeGameRecord('bbb', 'Beta', { playtimeMs: 60_000 }),
			];
			const state: LibraryState = {
				games,
				sources: [],
				datIndex: emptyDatIndex(),
				activeId: 'aaa',
				activeRecord: () => state.games.find((g) => g.contentId === state.activeId) ?? null,
				refresh: async () => {},
			};

			const view = createLibraryView({
				state,
				tabsElement: document.getElementById('system-tabs') as HTMLDivElement,
				searchWrap: document.getElementById('search-wrap') as HTMLDivElement,
				toolbarActions: document.getElementById('toolbar-actions') as HTMLDivElement,
				listElement: document.getElementById('list') as HTMLDivElement,
				fileInput: document.getElementById('file') as HTMLInputElement,
				lifecycle,
				getSettings: () => DEFAULT_SETTINGS,
				getView: () => null,
				isSessionActiveFor: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onPickFolder: () => {},
				onRescanAll: () => {},
				onShowSources: () => {},
				onShowCores: () => {},
				onShowStorage: () => {},
				getCoreSummary: async () => ({ installed: 1, total: 3, unavailable: 0 }),
				onExportBattery: () => {},
				onImportBattery: () => {},
				onShowLocations: () => {},
				onRename: () => {},
				onRemove: () => {},
			});

			view.buildToolbar();
			const allTab = document.querySelector('#system-tabs [data-tab="all"]')!;
			expect(allTab.querySelector('.tab-count')).toBeNull();
			view.mountTabs('all', 'name');
			view.render();
			expect(document.querySelector('#system-tabs [data-tab="all"]')).toBe(allTab);
			expect(allTab.querySelector('.tab-count')?.textContent).toBe('2');

			expect(
				[...document.querySelectorAll('#system-tabs [data-tab]')].map((node) => node.getAttribute('data-tab'))
			).toEqual(['all', 'nes', 'gb', 'snes', 'gbc', 'gba', 'nds', 'favorite']);

			const alphaRow = document.querySelector<HTMLLIElement>('.game-row[data-id="aaa"]')!;
			const betaRow = document.querySelector<HTMLLIElement>('.game-row[data-id="bbb"]')!;
			expect(alphaRow).not.toBeNull();
			expect(betaRow).not.toBeNull();

			// In-place playtime patch updates Alpha's text without recreating rows.
			view.applyPlaytimeUpdate({ sha1: 'aaa', playtimeMs: 3 * 60_000 });
			expect(document.querySelector('.game-row[data-id="aaa"]')).toBe(alphaRow);
			expect(document.querySelector('.game-row[data-id="bbb"]')).toBe(betaRow);
			expect(alphaRow.textContent).toMatch(/3m/);

			// Trigger debounced search then dispose before 90ms: timer must not re-render.
			const search = document.querySelector<HTMLInputElement>('input.search')!;
			search.value = 'Beta';
			search.dispatchEvent(new Event('input', { bubbles: true }));
			lifecycle.dispose();
			await new Promise((resolve) => setTimeout(resolve, 120));
			expect(document.querySelectorAll('.game-row')).toHaveLength(2);
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows and clears the import overlay with busy state and status', () => {
		const lifecycle = new PanelLifecycle();
		try {
			const record = makeGameRecord('aaa', 'Alpha');
			const state: LibraryState = {
				games: [record],
				sources: [],
				datIndex: emptyDatIndex(),
				activeId: 'aaa',
				activeRecord: () => record,
				refresh: async () => {},
			};
			const view = createLibraryView({
				state,
				tabsElement: document.getElementById('system-tabs') as HTMLDivElement,
				searchWrap: document.getElementById('search-wrap') as HTMLDivElement,
				toolbarActions: document.getElementById('toolbar-actions') as HTMLDivElement,
				listElement: document.getElementById('list') as HTMLDivElement,
				fileInput: document.getElementById('file') as HTMLInputElement,
				lifecycle,
				getSettings: () => DEFAULT_SETTINGS,
				getView: () => null,
				isSessionActiveFor: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onPickFolder: () => {},
				onRescanAll: () => {},
				onShowSources: () => {},
				onShowCores: () => {},
				onShowStorage: () => {},
				getCoreSummary: async () => ({ installed: 1, total: 3, unavailable: 0 }),
				onExportBattery: () => {},
				onImportBattery: () => {},
				onShowLocations: () => {},
				onRename: () => {},
				onRemove: () => {},
			});
			view.buildToolbar();
			view.mountTabs('all', 'name');
			view.render();

			const list = document.getElementById('list')!;
			const overlay = document.querySelector<HTMLElement>('.library-busy-overlay')!;
			const progress = overlay.querySelector<HTMLProgressElement>('progress')!;
			expect(overlay.hidden).toBe(true);

			view.setListProgress({ label: 'Adding games', done: 1, total: 4, current: 'game.gba' });
			expect(overlay.hidden).toBe(false);
			expect(list.getAttribute('aria-busy')).toBe('true');
			expect(list.hasAttribute('inert')).toBe(true);
			expect(list.getAttribute('aria-hidden')).toBe('true');
			// Indeterminate while copying: queued writes are not durable progress.
			expect(progress.hasAttribute('value')).toBe(false);
			expect(overlay.querySelector('.library-busy-detail')?.textContent).toBe('Copying game.gba (1 of 4)');
			expect(document.querySelector('.library-busy-status')?.textContent).toBe(
				'Adding games. Copying files into the library.'
			);

			view.setListProgress({ label: 'Adding games', done: 4, total: 4 });
			expect(progress.hasAttribute('value')).toBe(false);
			expect(overlay.querySelector('.library-busy-detail')?.textContent).toBe('Writing to disk…');
			view.setListProgress(null);
			expect(overlay.hidden).toBe(true);
			expect(list.hasAttribute('aria-busy')).toBe(false);
			expect(list.hasAttribute('inert')).toBe(false);
			expect(list.hasAttribute('aria-hidden')).toBe(false);
			expect(document.querySelector('.library-busy-status')?.textContent).toBe('');
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows and clears the library dropzone with an announced status', () => {
		const lifecycle = new PanelLifecycle();
		try {
			const record = makeGameRecord('aaa', 'Alpha');
			const state: LibraryState = {
				games: [record],
				sources: [],
				datIndex: emptyDatIndex(),
				activeId: 'aaa',
				activeRecord: () => record,
				refresh: async () => {},
			};
			const view = createLibraryView({
				state,
				tabsElement: document.getElementById('system-tabs') as HTMLDivElement,
				searchWrap: document.getElementById('search-wrap') as HTMLDivElement,
				toolbarActions: document.getElementById('toolbar-actions') as HTMLDivElement,
				listElement: document.getElementById('list') as HTMLDivElement,
				libraryElement: document.getElementById('library') as HTMLElement,
				fileInput: document.getElementById('file') as HTMLInputElement,
				lifecycle,
				getSettings: () => DEFAULT_SETTINGS,
				getView: () => null,
				isSessionActiveFor: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onPickFolder: () => {},
				onRescanAll: () => {},
				onShowSources: () => {},
				onShowCores: () => {},
				onShowStorage: () => {},
				getCoreSummary: async () => ({ installed: 1, total: 3, unavailable: 0 }),
				onExportBattery: () => {},
				onImportBattery: () => {},
				onShowLocations: () => {},
				onRename: () => {},
				onRemove: () => {},
			});
			view.buildToolbar();
			view.mountTabs('all', 'name');
			view.render();

			const library = document.getElementById('library')!;
			const overlay = library.querySelector<HTMLElement>('.library-dropzone')!;
			const status = library.querySelector<HTMLElement>('.library-drop-status')!;
			expect(overlay.hidden).toBe(true);
			expect(overlay.textContent).toContain('Drop to add to library');
			expect(overlay.textContent).toContain('ROMs, folders, or DAT files');
			expect([...overlay.querySelectorAll('.library-drop-system')].map((node) => node.textContent)).toEqual([
				'NES',
				'GB',
				'SNES',
				'GBC',
				'GBA',
				'NDS',
			]);

			view.setDropActive(true);
			expect(overlay.hidden).toBe(false);
			expect(status.textContent).toBe('Drop files to add them to the library.');

			view.setDropActive(false);
			expect(overlay.hidden).toBe(true);
			expect(status.textContent).toBe('');
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows Cores below Sources with the installed count and opens the cores dialog', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const state: LibraryState = {
				games: [],
				sources: [],
				datIndex: emptyDatIndex(),
				activeId: null,
				activeRecord: () => null,
				refresh: async () => {},
			};
			const onShowCores = vi.fn();
			const counts = { installed: 1, total: 3, unavailable: 1 };
			let finishSummary!: () => void;
			const summary = new Promise<typeof counts>((resolve) => {
				finishSummary = () => resolve(counts);
			});
			const view = createLibraryView({
				state,
				tabsElement: document.getElementById('system-tabs') as HTMLDivElement,
				searchWrap: document.getElementById('search-wrap') as HTMLDivElement,
				toolbarActions: document.getElementById('toolbar-actions') as HTMLDivElement,
				listElement: document.getElementById('list') as HTMLDivElement,
				fileInput: document.getElementById('file') as HTMLInputElement,
				lifecycle,
				getSettings: () => DEFAULT_SETTINGS,
				getView: () => null,
				isSessionActiveFor: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onPickFolder: () => {},
				onRescanAll: () => {},
				onShowSources: () => {},
				onShowCores,
				onShowStorage: () => {},
				getCoreSummary: () => summary,
				onExportBattery: () => {},
				onImportBattery: () => {},
				onShowLocations: () => {},
				onRename: () => {},
				onRemove: () => {},
			});
			view.buildToolbar();
			view.mountTabs('all', 'name');
			view.render();

			document.querySelector<HTMLButtonElement>('[aria-label="More library actions"]')!.click();
			const items = [...document.querySelectorAll<HTMLElement>('.menu .menu-item')];
			expect(items.map((item) => item.querySelector('.menu-label')?.textContent)).toEqual([
				'Sources…',
				'Cores…',
				'Manage storage…',
				'Rescan all folders',
				'Sort: Name',
				'Add ROM files',
			]);
			const cores = items[1]!;
			expect(cores.querySelector('.menu-hint')?.textContent).toBe('Checking…');
			finishSummary();
			await vi.waitFor(() =>
				expect(cores.querySelector('.menu-hint')?.textContent).toBe('1 installed · 1 unavailable')
			);
			expect(cores.querySelector('.menu-icon svg')).not.toBeNull();
			cores.click();
			expect(onShowCores).toHaveBeenCalledOnce();
			expect(document.querySelector('.menu')).toBeNull();
		} finally {
			lifecycle.dispose();
		}
	});

	it('removes batteryInput from DOM on lifecycle dispose', () => {
		const lifecycle = new PanelLifecycle();
		try {
			const record = makeGameRecord('aaa', 'Alpha');
			const state: LibraryState = {
				games: [record],
				sources: [],
				datIndex: emptyDatIndex(),
				activeId: 'aaa',
				activeRecord: () => record,
				refresh: async () => {},
			};
			const dialogs = createLibraryDialogs({
				state,
				lifecycle,
				datInput: null,
				getController: () => null,
				isSessionActiveFor: () => false,
				loadRom: async () => null,
				onStopSession: async () => {},
				onPickFolder: () => {},
				onRescanSource: async () => {},
				onClearDatLibrary: async () => {},
			});

			dialogs.beginImportRecordBatterySave(record);
			expect(document.querySelectorAll('input[accept=".sav,.srm"]')).toHaveLength(1);

			lifecycle.dispose();
			expect(document.querySelectorAll('input[accept=".sav,.srm"]')).toHaveLength(0);
		} finally {
			lifecycle.dispose();
		}
	});
});
