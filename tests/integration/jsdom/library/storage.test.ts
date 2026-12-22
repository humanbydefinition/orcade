// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { getBlob, importCartridges, listGames } from '../../../../src/storage/indexed-db/catalog';
import { emptyDatIndex } from '../../../../src/library/dat/match-index';
import { createLibraryDialogs } from '../../../../src/library/ui/dialogs';
import type { LibraryState } from '../../../../src/library/ui/import-controls';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';
import { LIBRARY_VIEW_BODY, makeGameRecord } from '../../../harness/dom-fixtures';
import '../../../setup/jsdom';

it('filters and reviews a bulk removal before deleting only the selected ROM copies', async () => {
	vi.stubGlobal('indexedDB', new IDBFactory());
	document.body.innerHTML = LIBRARY_VIEW_BODY;
	const lifecycle = new PanelLifecycle();
	const items = [
		{ id: 'one', title: 'Large game', size: 8192, missing: true },
		{ id: 'two', title: 'Small game', size: 4096, missing: true },
		{ id: 'three', title: 'Available game', size: 2048, missing: false },
	];
	await importCartridges(
		items.map(({ id, title, size, missing }) => ({
			content: makeGameRecord(id, title, { size }),
			blob: new ArrayBuffer(size),
			location: {
				id,
				contentId: id,
				sourceId: 'folder',
				fileName: `${title}.gba`,
				relativePath: `${title}.gba`,
				size,
				missing,
				lastSeenAt: 1,
				modifiedAt: 1,
			},
		}))
	);
	const state: LibraryState = {
		games: [],
		sources: [],
		datIndex: emptyDatIndex(),
		activeId: 'one',
		activeRecord: () => state.games.find((game) => game.contentId === state.activeId) ?? null,
		refresh: async () => {
			state.games = await listGames();
		},
	};
	const onStopSession = vi.fn(async () => {});
	const dialogs = createLibraryDialogs({
		state,
		lifecycle,
		datInput: null,
		getController: () => null,
		isSessionActiveFor: (id) => id === 'one',
		loadRom: getBlob,
		onStopSession,
		onPickFolder: () => {},
		onRescanSource: async () => {},
		onClearDatLibrary: async () => {},
	});

	try {
		await dialogs.showStorage();
		const filter = document.querySelector<HTMLSelectElement>('[aria-label="Filter stored ROMs"]')!;
		const selectAll = document.querySelector<HTMLInputElement>('.storage-select-all input')!;
		const review = document.querySelector<HTMLButtonElement>('.storage-actions button')!;
		expect(review.disabled).toBe(true);
		filter.value = 'missing';
		filter.dispatchEvent(new Event('change'));
		expect([...document.querySelectorAll('.storage-row .source-name')].map((node) => node.textContent)).toEqual([
			'Large game',
			'Small game',
		]);
		selectAll.click();
		expect(document.querySelector('[role="status"]')?.textContent).toBe('2 selected · 12 KB');
		review.click();
		const confirm = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
		expect(confirm.textContent).toContain('12 KB of stored ROM copies');
		expect(confirm.textContent).toContain('only copy for 2');
		expect(await getBlob('one')).not.toBeNull();
		confirm.querySelector<HTMLButtonElement>('.dialog-footer .btn-ghost')!.click();
		expect(onStopSession).not.toHaveBeenCalled();

		review.click();
		document.querySelector<HTMLButtonElement>('.dialog-footer .btn-destructive')!.click();
		await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
		expect(onStopSession).toHaveBeenCalledOnce();
		expect(await getBlob('one')).toBeNull();
		expect(await getBlob('two')).toBeNull();
		expect((await getBlob('three'))?.byteLength).toBe(2048);
	} finally {
		lifecycle.dispose();
	}
});
