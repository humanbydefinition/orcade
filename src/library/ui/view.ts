// Sidebar cartridge library UI: toolbar, debounced search, system tabs, sort,
// cached LibraryRow rendering, targeted in-place playtime updates, and row menu.
import { batterySaveExtension } from '../../saves/battery-save';
import type { SessionView } from '../../session/controller';
import { listGames, updateContent } from '../../storage/indexed-db/catalog';
import { setPref } from '../../storage/indexed-db/preferences';
import type { GameRecord } from '../catalog/types';
import type { ImportProgress, LibraryState } from './import-controls';
import {
	applyOnePerGame,
	displayName,
	isLibraryFilter,
	libraryCounts,
	recentGames,
	visibleGames,
	type LibraryFilter,
	type LibrarySort,
} from '../catalog/game-list';
import { LibraryRow } from './row';
import type { PanelLifecycle } from '../../ui/lifecycle';
import { onPlaytimeChange, type PlaytimeUpdate } from '../../player/frame/playtime-sync';
import type { CoreInstallSummary } from '../../emulators/core-availability';
import type { Settings } from '../../settings/settings';
import { SYSTEMS, SYSTEM_ORDER, systemDef } from '../../shared/systems';
import { button, iconButton } from '../../ui/controls';
import { el } from '../../ui/dom';
import { icon } from '../../ui/icons';
import { openMenu } from '../../ui/menu';
import { createTabs, type TabItem, type TabsHandle } from '../../ui/tabs';
import { showToast } from '../../ui/toast';

const VALID_SORTS: readonly LibrarySort[] = ['name', 'added', 'played', 'playtime'];

/** DOM mounts, library state, settings accessors, and row action callbacks for {@link createLibraryView}. */
export type LibraryViewOptions = {
	state: LibraryState;
	tabsElement: HTMLDivElement;
	searchWrap: HTMLDivElement;
	toolbarActions: HTMLDivElement;
	listElement: HTMLDivElement;
	libraryElement?: HTMLElement | null;
	fileInput: HTMLInputElement;
	lifecycle: PanelLifecycle;
	getSettings: () => Settings;
	getView: () => SessionView | null;
	isSessionActiveFor: (contentId: string) => boolean;
	onPlay: (record: GameRecord) => void;
	onTogglePause: () => void;
	onPickFolder: () => void;
	onRescanAll: () => void;
	onShowSources: () => void;
	onShowCores: () => void;
	onShowStorage: () => void;
	getCoreSummary: () => Promise<CoreInstallSummary>;
	onExportBattery: (record: GameRecord) => void;
	onImportBattery: (record: GameRecord) => void;
	onShowLocations: (record: GameRecord) => void;
	onRename: (record: GameRecord) => void;
	onRemove: (record: GameRecord) => void;
};

function sortLabel(value: LibrarySort): string {
	return value === 'added'
		? 'Recently added'
		: value === 'played'
			? 'Last played'
			: value === 'playtime'
				? 'Most played'
				: 'Name';
}

function emptyState(title: string, text: string, actions: HTMLElement[]): HTMLElement {
	return el(
		'div',
		{ class: 'empty-state' },
		el('span', { class: 'empty-title', text: title }),
		el('span', { class: 'empty-text', text }),
		el('span', { class: 'empty-actions' }, ...actions)
	);
}

function heading(text: string, tag: 'div' | 'li' = 'div'): HTMLElement {
	return el(tag, { class: 'list-heading', text, role: 'presentation' });
}

/**
 * Create the sidebar library view managing the search toolbar, system tabs, cached game rows, and playtime sync.
 *
 * @param options Library state, DOM containers, lifecycle handle, and callbacks for playback and row actions.
 * @returns View controller with toolbar/tab setup, rendering, playtime update, and search focus methods.
 */
export function createLibraryView(options: LibraryViewOptions) {
	const { state, lifecycle } = options;
	const libraryRows = new Map<string, LibraryRow>();
	let filter: LibraryFilter = 'all';
	let query = '';
	let sort: LibrarySort = 'name';
	let tabs: TabsHandle | null = null;
	let searchInput: HTMLInputElement | null = null;

	// Import overlay over the list scroll area. The status region lives outside
	// the list so it survives busy toggles and announces once per import.
	const listParent = options.listElement.parentElement;
	const busyStatus = listParent ? el('p', { class: 'library-busy-status', role: 'status' }) : null;
	const busyTitle = el('div', { class: 'library-busy-title' });
	const busyProgress = el('progress', {
		class: 'library-busy-progress',
		attrs: { max: 1, value: 0, 'aria-label': 'Copying files into the library' },
	});
	const busyDetail = el('div', { class: 'library-busy-detail', attrs: { 'aria-hidden': 'true' } });
	const busyOverlay = el(
		'div',
		{ class: 'library-busy-overlay', attrs: { hidden: true } },
		el('span', { class: 'spinner library-busy-spinner', attrs: { 'aria-hidden': 'true' } }),
		busyTitle,
		busyProgress,
		busyDetail
	);
	if (listParent && busyStatus) listParent.append(busyStatus, busyOverlay);
	let busyActive = false;
	let lastBusyStatus = '';

	// Drag-over overlay covers the whole library panel. The status line stays
	// visually hidden and announces the drop target once.
	const libraryScope = options.libraryElement ?? options.listElement.closest<HTMLElement>('.library');
	const dropStatus = libraryScope ? el('p', { class: 'library-drop-status', role: 'status' }) : null;
	const dropOverlay = libraryScope
		? el(
				'div',
				{ class: 'library-dropzone', attrs: { hidden: true, 'aria-hidden': 'true' } },
				el('span', { class: 'library-drop-icon', attrs: { 'aria-hidden': 'true' } }, icon('download', 18)),
				el('span', { class: 'library-drop-title', text: 'Drop to add to library' }),
				el('span', { class: 'library-drop-sub', text: 'ROMs, folders, or DAT files' }),
				el(
					'span',
					{ class: 'library-drop-systems', attrs: { 'aria-hidden': 'true' } },
					...SYSTEM_ORDER.map((system) =>
						el('span', { class: 'library-drop-system', text: SYSTEMS[system].short })
					)
				)
			)
		: null;
	if (libraryScope && dropStatus && dropOverlay) libraryScope.append(dropStatus, dropOverlay);
	let dropActive = false;

	function setDropActive(active: boolean): void {
		if (!dropStatus || !dropOverlay || active === dropActive) return;
		dropActive = active;
		dropOverlay.hidden = !active;
		dropStatus.textContent = active ? 'Drop files to add them to the library.' : '';
	}

	function setListProgress(progress: ImportProgress | null): void {
		if (!listParent || !busyStatus) return;
		if (!progress) {
			if (!busyActive) return;
			busyActive = false;
			busyOverlay.hidden = true;
			options.listElement.removeAttribute('aria-busy');
			options.listElement.removeAttribute('inert');
			options.listElement.removeAttribute('aria-hidden');
			busyStatus.textContent = '';
			return;
		}
		if (!busyActive) {
			busyActive = true;
			busyOverlay.hidden = false;
			options.listElement.setAttribute('aria-busy', 'true');
			options.listElement.setAttribute('inert', '');
			options.listElement.setAttribute('aria-hidden', 'true');
			const message = `${progress.label}. Copying files into the library.`;
			busyStatus.textContent = message === lastBusyStatus ? `${message}\u00A0` : message;
			lastBusyStatus = message;
		}
		busyTitle.textContent = progress.label;
		// Indeterminate on purpose: per-file callbacks fire as writes are queued,
		// while the durable flush only happens at transaction commit. A filled
		// bar would claim completion long before the data is written.
		busyProgress.removeAttribute('value');
		const writing = progress.done >= progress.total;
		busyProgress.setAttribute('aria-label', writing ? 'Writing to disk' : 'Copying files into the library');
		busyDetail.textContent = writing
			? 'Writing to disk…'
			: progress.current
				? `Copying ${progress.current} (${progress.done} of ${progress.total})`
				: `Copying files (${progress.done} of ${progress.total})`;
	}

	function setFilter(next: LibraryFilter): void {
		filter = next;
		void setPref('filter', filter);
	}

	function openSortMenu(anchor: HTMLElement): void {
		const items: { id: LibrarySort; label: string }[] = [
			{ id: 'name', label: 'Name' },
			{ id: 'added', label: 'Recently added' },
			{ id: 'played', label: 'Last played' },
			{ id: 'playtime', label: 'Most played' },
		];
		openMenu(
			anchor,
			items.map((item) => ({
				label: item.label,
				checked: sort === item.id,
				onSelect: () => {
					sort = item.id;
					void setPref('sort', sort);
					render();
				},
			})),
			{ align: 'end', label: 'Sort cartridges' }
		);
	}

	async function coreSummaryHint(): Promise<string> {
		try {
			const { installed, total, unavailable } = await options.getCoreSummary();
			if (unavailable) return `${installed} installed · ${unavailable} unavailable`;
			return `${installed} of ${total} installed`;
		} catch {
			return 'Status unavailable';
		}
	}

	function openLibraryMenu(anchor: HTMLElement): void {
		if (!anchor.isConnected || lifecycle.disposed) return;
		openMenu(
			anchor,
			[
				{
					label: 'Sources…',
					icon: 'hard-drive',
					hint: state.sources.length ? `${state.sources.length} configured` : 'No folders yet',
					onSelect: options.onShowSources,
				},
				{ label: 'Cores…', icon: 'cpu', hint: coreSummaryHint(), onSelect: options.onShowCores },
				{ label: 'Manage storage…', icon: 'hard-drive', onSelect: options.onShowStorage },
				{ label: 'Rescan all folders', icon: 'refresh', onSelect: options.onRescanAll },
				{ label: `Sort: ${sortLabel(sort)}`, icon: 'chevron-down', onSelect: () => openSortMenu(anchor) },
				{ label: 'Add ROM files', icon: 'plus', onSelect: () => options.fileInput.click() },
			],
			{ align: 'end', label: 'Library actions' }
		);
	}

	function buildToolbar(): void {
		searchInput = el('input', {
			class: 'search',
			attrs: {
				type: 'search',
				placeholder: 'Search cartridges',
				'aria-label': 'Search cartridges',
				autocomplete: 'off',
				spellcheck: 'false',
			},
		});
		searchInput.value = query;
		let timer: ReturnType<typeof setTimeout> | undefined;
		lifecycle.listen(searchInput, 'input', () => {
			query = searchInput?.value ?? '';
			if (timer !== undefined) clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				if (!lifecycle.disposed) render();
			}, 90);
		});
		lifecycle.add(() => {
			if (timer !== undefined) {
				clearTimeout(timer);
				timer = undefined;
			}
		});
		options.searchWrap.replaceChildren(icon('search'), searchInput);

		options.toolbarActions.replaceChildren(
			button({
				label: 'ROM',
				icon: 'plus',
				ariaLabel: 'Add ROM files',
				title: 'Add ROM files',
				size: 'sm',
				onClick: () => options.fileInput.click(),
			}),
			button({
				label: 'Folder',
				icon: 'folder',
				ariaLabel: 'Add a folder of ROMs',
				title: 'Add a folder of ROMs',
				size: 'sm',
				onClick: options.onPickFolder,
			}),
			iconButton('refresh', 'Rescan all folders', options.onRescanAll),
			iconButton('ellipsis', 'More library actions', (event) => {
				openLibraryMenu(event.currentTarget as HTMLElement);
			})
		);
		mountTabs(filter, sort);
	}

	function systemTabs(counts?: ReturnType<typeof libraryCounts>): TabItem[] {
		return [
			{ id: 'all', label: 'All', count: counts?.all },
			...SYSTEM_ORDER.map((id) => ({ id, label: SYSTEMS[id].short, count: counts?.[id] })),
			{ id: 'favorite', label: 'Favorites', count: counts?.favorite, icon: 'star' },
		];
	}

	function mountTabs(initialFilter: unknown, initialSort: unknown): void {
		filter = isLibraryFilter(initialFilter) ? initialFilter : 'all';
		sort =
			typeof initialSort === 'string' && VALID_SORTS.includes(initialSort as LibrarySort)
				? (initialSort as LibrarySort)
				: 'name';
		if (tabs) return;
		tabs = createTabs({
			label: 'Systems',
			panelId: 'list',
			items: systemTabs(),
			value: filter,
			onChange: (id) => {
				setFilter(id as LibraryFilter);
				render();
			},
		});
		options.tabsElement.replaceChildren(tabs.element);
	}

	function renderTabs(): void {
		if (!tabs) return;
		const settings = options.getSettings();
		const counted = settings.onePerGame ? applyOnePerGame(state.games, settings.regionOrder) : state.games;
		tabs.setItems(systemTabs(libraryCounts(counted)), filter);
	}

	function openRomMenu(record: GameRecord, anchor: HTMLElement): void {
		const view = options.getView();
		const isActive = options.isSessionActiveFor(record.contentId);
		openMenu(
			anchor,
			[
				{
					label: isActive ? (view?.paused ? 'Resume' : 'Pause') : 'Play',
					icon: (isActive && !view?.paused ? 'pause' : 'play') as 'pause' | 'play',
					onSelect: () => {
						if (isActive) options.onTogglePause();
						else options.onPlay(record);
					},
				},
				{
					label: record.favorite ? 'Remove from favorites' : 'Add to favorites',
					icon: 'star' as const,
					onSelect: () => {
						void (async () => {
							const content = await updateContent(record.contentId, (value) => {
								value.favorite = !value.favorite;
							});
							if (!content) return;
							await state.refresh();
							showToast(content.favorite ? 'Added to favorites.' : 'Removed from favorites.');
						})();
					},
				},
				{
					label: 'Export battery save…',
					icon: 'download' as const,
					hint: batterySaveExtension(record.system),
					onSelect: () => options.onExportBattery(record),
				},
				{
					label: 'Import battery save…',
					icon: 'upload' as const,
					hint: '.sav / .srm',
					onSelect: () => options.onImportBattery(record),
				},
				{
					label: 'Locations…',
					icon: 'hard-drive' as const,
					hint: record.locations.length === 1 ? '1 file' : `${record.locations.length} files`,
					disabled: record.locations.length === 0,
					onSelect: () => options.onShowLocations(record),
				},
				{ label: 'Rename…', icon: 'pencil' as const, onSelect: () => options.onRename(record) },
				{
					label: 'Remove from library',
					icon: 'trash' as const,
					danger: true,
					onSelect: () => options.onRemove(record),
				},
			],
			{ align: 'end', label: `Actions for ${displayName(record)}` }
		);
	}

	function rowElement(record: GameRecord): HTMLLIElement {
		const active = record.contentId === state.activeId;
		let row = libraryRows.get(record.contentId);
		if (!row) {
			row = new LibraryRow(record, active, {
				play: (current) => options.onPlay(current),
				menu: (current, anchor) => openRomMenu(current, anchor),
			});
			libraryRows.set(record.contentId, row);
		} else row.update(record, active);
		return row.element;
	}

	function addRomButtons(): HTMLElement[] {
		return [
			button({ label: 'Add ROM', icon: 'plus', variant: 'primary', onClick: () => options.fileInput.click() }),
			button({ label: 'Add folder', icon: 'folder', onClick: options.onPickFolder }),
		];
	}

	function render(): void {
		const settings = options.getSettings();
		const focused = document.activeElement as HTMLElement | null;
		const focusedId = focused?.closest?.<HTMLElement>('.game-row')?.dataset.id;
		const focusedMenu = focused?.classList.contains('row-menu') ?? false;
		const liveIds = new Set(state.games.map((game) => game.contentId));
		for (const id of libraryRows.keys()) if (!liveIds.has(id)) libraryRows.delete(id);
		const counts = libraryCounts(state.games);
		if (!isLibraryFilter(filter)) setFilter('all');
		renderTabs();
		const visible = visibleGames(state.games, {
			filter,
			query,
			sort,
			onePerGame: settings.onePerGame,
			regionOrder: settings.regionOrder,
		});
		const list = el('ul', { class: 'list' });
		options.listElement.replaceChildren();

		if (state.games.length === 0 && filter === 'all' && !query.trim()) {
			options.listElement.appendChild(
				emptyState(
					'No cartridges yet',
					'Add a ROM file, or point Orcade at a folder such as Roms/GBA on a handheld card.',
					addRomButtons()
				)
			);
			return;
		}

		const recent = filter === 'all' && !query.trim() ? recentGames(state.games, 8) : [];
		if (recent.length > 1) {
			const continueHeading = heading('Continue');
			continueHeading.classList.add('continue-heading');
			options.listElement.appendChild(continueHeading);
			const chips = el('div', { class: 'continue-row' });
			for (const record of recent) {
				const chip = button({
					label: displayName(record),
					icon: 'play',
					variant: 'ghost',
					title: displayName(record),
					ariaLabel: `Continue ${displayName(record)}`,
					onClick: () => options.onPlay(record),
				});
				chip.classList.add('continue-chip');
				chips.appendChild(chip);
			}
			options.listElement.appendChild(chips);
		}

		const headingText =
			filter === 'favorite' ? 'Favorites' : filter === 'all' ? 'All games' : systemDef(filter).label;
		if (filter === 'all' && counts.all > 0) list.appendChild(heading(headingText, 'li'));
		for (const record of visible) list.appendChild(rowElement(record));

		if (visible.length === 0) {
			if (query.trim()) {
				options.listElement.appendChild(
					emptyState('No matches', `Nothing matches “${query.trim()}”.`, [
						button({
							label: 'Clear filters',
							onClick: () => {
								query = '';
								if (searchInput) searchInput.value = '';
								setFilter('all');
								render();
							},
						}),
					])
				);
			} else if (filter === 'favorite') {
				options.listElement.appendChild(
					emptyState(
						'No favorites yet',
						'Star a cartridge to pin it here. Use Add to favorites in the menu on any game row.',
						[
							button({
								label: 'Browse all games',
								icon: 'play',
								variant: 'primary',
								onClick: () => {
									setFilter('all');
									render();
								},
							}),
						]
					)
				);
			} else if (filter !== 'all') {
				const def = systemDef(filter);
				const extensions = def.extensions.map((ext) => `.${ext}`).join(', ');
				options.listElement.appendChild(
					emptyState(
						def.label,
						`No ${def.short} cartridges yet. Add a ${extensions} file, or point Orcade at a folder of them.`,
						addRomButtons()
					)
				);
			} else {
				options.listElement.appendChild(emptyState('No cartridges yet', 'This filter is empty.', []));
			}
			return;
		}

		options.listElement.appendChild(list);
		if (focusedId) {
			const target = libraryRows
				.get(focusedId)
				?.element.querySelector<HTMLElement>(focusedMenu ? '.row-menu' : '.row-main');
			if (target?.isConnected && document.activeElement !== target) target.focus({ preventScroll: true });
		}
	}

	function applyPlaytimeUpdate(update: PlaytimeUpdate): void {
		if (lifecycle.disposed) return;
		const wanted = update.sha1.toLowerCase();
		const index = state.games.findIndex(
			(g) => g.sha1.toLowerCase() === wanted || g.contentId.toLowerCase() === wanted
		);
		if (index === -1) return;
		const current = state.games[index];
		const nextMs = Math.max(current.playtimeMs, update.playtimeMs);
		if (nextMs === current.playtimeMs) return;
		state.games[index] = { ...current, playtimeMs: nextMs };
		if (sort === 'playtime') render();
		else libraryRows.get(current.contentId)?.updatePlaytime(nextMs);
	}

	function refreshPlaytime(): void {
		void listGames()
			.then((updated) => {
				if (lifecycle.disposed) return;
				const byId = new Map(updated.map((game) => [game.contentId, game.playtimeMs]));
				let changed = false;
				state.games = state.games.map((game) => {
					const nextMs = Math.max(game.playtimeMs, byId.get(game.contentId) ?? 0);
					if (nextMs === game.playtimeMs) return game;
					changed = true;
					return { ...game, playtimeMs: nextMs };
				});
				if (changed) render();
			})
			.catch(() => {});
	}

	lifecycle.add(onPlaytimeChange(applyPlaytimeUpdate));

	return {
		buildToolbar,
		mountTabs,
		render,
		setListProgress,
		setDropActive,
		applyPlaytimeUpdate,
		refreshPlaytime,
		focusSearch: () => {
			if (!searchInput) return false;
			searchInput.focus();
			return true;
		},
	};
}
