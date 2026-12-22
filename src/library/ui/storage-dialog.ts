import { SYSTEMS } from '../../shared/systems';
import { button, wrapSelect } from '../../ui/controls';
import { openDialog } from '../../ui/dialog';
import { el } from '../../ui/dom';
import { displayName, formatSize } from '../catalog/game-list';
import type { GameRecord } from '../catalog/types';

/**
 * Open a storage dialog for selecting and removing internal ROM copies.
 *
 * @param games - Library games and their tracked locations.
 * @param sizes - Sizes of ROM copies in IndexedDB.
 * @param onRemove - Remove the confirmed games and refresh the library.
 */
export function openStorageDialog(
	games: GameRecord[],
	sizes: ReadonlyMap<string, number>,
	onRemove: (games: GameRecord[]) => Promise<void>
): void {
	const bytes = (game: GameRecord) => sizes.get(game.contentId) ?? 0;
	const rows = games
		.filter((game) => sizes.has(game.contentId))
		.sort((left, right) => bytes(right) - bytes(left) || displayName(left).localeCompare(displayName(right)));
	if (rows.length === 0) {
		openDialog({
			title: 'Manage storage',
			description: 'No ROM copies stored in the library.',
			cancelLabel: 'Close',
		});
		return;
	}

	const selected = new Set<string>();
	const search = el('input', {
		class: 'input',
		attrs: { type: 'search', placeholder: 'Search stored ROMs', 'aria-label': 'Search stored ROMs' },
	});
	const filter = el(
		'select',
		{ attrs: { 'aria-label': 'Filter stored ROMs' } },
		el('option', { text: 'All games', attrs: { value: 'all' } }),
		el('option', { text: 'Missing originals', attrs: { value: 'missing' } })
	);
	const selectAll = el('input', { attrs: { type: 'checkbox' } });
	const list = el('div', { class: 'storage-list', role: 'group', attrs: { 'aria-label': 'Stored ROMs' } });
	const summary = el('span', { class: 'storage-summary', role: 'status' });
	const remove = button({ label: 'Review removal', size: 'sm', onClick: confirmRemoval });
	const total = rows.reduce((sum, game) => sum + bytes(game), 0);
	let visible = rows;
	const dialog = openDialog({
		title: 'Manage storage',
		description: `Orcade stores ${formatSize(total)} of ROM copies across ${rows.length} ${rows.length === 1 ? 'game' : 'games'}.`,
		cancelLabel: 'Close',
		body: el(
			'div',
			{ class: 'storage-panel' },
			el('div', { class: 'storage-filters' }, search, wrapSelect(filter)),
			el('label', { class: 'storage-select-all' }, selectAll, 'Select all shown'),
			list,
			el('div', { class: 'storage-actions' }, summary, remove)
		),
	});

	function updateSelection(): void {
		const shownSelected = visible.filter((game) => selected.has(game.contentId)).length;
		selectAll.disabled = visible.length === 0;
		selectAll.checked = shownSelected > 0 && shownSelected === visible.length;
		selectAll.indeterminate = shownSelected > 0 && shownSelected < visible.length;
		remove.disabled = selected.size === 0;
		const selectedBytes = [...selected].reduce((sum, id) => sum + (sizes.get(id) ?? 0), 0);
		summary.textContent = selected.size ? `${selected.size} selected · ${formatSize(selectedBytes)}` : '0 selected';
	}

	function renderRows(): void {
		const query = search.value.trim().toLowerCase();
		visible = rows.filter(
			(game) =>
				(filter.value !== 'missing' || game.missing) &&
				(!query ||
					displayName(game).toLowerCase().includes(query) ||
					game.fileName.toLowerCase().includes(query))
		);
		list.replaceChildren(
			...visible.map((game) => {
				const check = el('input', { attrs: { type: 'checkbox' } });
				check.checked = selected.has(game.contentId);
				check.addEventListener('change', () => {
					if (check.checked) selected.add(game.contentId);
					else selected.delete(game.contentId);
					updateSelection();
				});
				const title = displayName(game);
				const details = [SYSTEMS[game.system].short, game.variantLabel, game.missing ? 'Original missing' : '']
					.filter(Boolean)
					.join(' · ');
				return el(
					'label',
					{ class: 'source-row storage-row' },
					check,
					el(
						'span',
						{ class: 'source-copy' },
						el('span', { class: 'source-name', text: title, title }),
						el('span', { class: 'source-detail', text: details })
					),
					el('span', { class: 'source-detail storage-size', text: formatSize(bytes(game)) })
				);
			})
		);
		if (!visible.length) list.appendChild(el('p', { class: 'storage-summary', text: 'No stored ROMs match.' }));
		updateSelection();
	}

	function confirmRemoval(): void {
		const games = rows.filter((game) => selected.has(game.contentId));
		if (!games.length) return;
		const size = formatSize(games.reduce((sum, game) => sum + bytes(game), 0));
		const missing = games.filter((game) => game.missing).length;
		const warning = missing ? ` The library copy may be your only copy for ${missing} of the selected games.` : '';
		openDialog({
			title: `Remove ${games.length} ${games.length === 1 ? 'game' : 'games'} from the library?`,
			description: `Orcade will delete ${size} of stored ROM copies. Your original files and saves are kept.${warning}`,
			confirmLabel: 'Remove selected',
			danger: true,
			async onConfirm() {
				await onRemove(games);
				dialog.close();
			},
		});
	}

	filter.addEventListener('change', renderRows);
	search.addEventListener('input', renderRows);
	selectAll.addEventListener('change', () => {
		for (const game of visible) {
			if (selectAll.checked) selected.add(game.contentId);
			else selected.delete(game.contentId);
		}
		renderRows();
	});
	renderRows();
}
