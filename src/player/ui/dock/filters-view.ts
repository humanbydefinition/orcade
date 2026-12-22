// Display filter picker for the utility popover's Filters tab. One radio
// list: Off plus every vendored preset, grouped by family. The selection
// writes the current game's per-system setting (or all four when no game is
// loaded). Arrow keys move and select, like the tab lists.
import { FILTER_PRESETS, type FilterPreset } from '../../../display/presets';
import { FILTER_SETTING_KEYS, filterSettingKeyForSystem } from '../../../settings/filter-keys';
import { el, openExternalLink } from '../../../ui/dom';
import { iconButton } from '../../../ui/controls';
import { openDialog } from '../../../ui/dialog';
import { showToast } from '../../../ui/toast';
import type { Settings } from '../../../settings/settings';
import { SYSTEMS, type RomSystem } from '../../../shared/systems';

/** Configuration callbacks and abort signal for {@link mountFiltersView}. */
export type FiltersViewOptions = {
	getSettings: () => Settings;
	getSystem: () => RomSystem | null;
	onSelect: (id: string) => void;
	signal?: AbortSignal;
};

/** Handle for syncing and disposing a mounted display filters picker. */
export type FiltersView = {
	sync(): void;
	dispose(): void;
};

type FilterRow = { id: string; name: string; node: HTMLButtonElement };

export { FILTER_SETTING_KEYS };

/**
 * Mount the radio-list display filter picker into a container element.
 *
 * @param root Container element that receives the filter picker DOM.
 * @param options Settings/system readers, selection callback, and optional abort signal.
 * @returns Handle for syncing the checked radio option and removing listeners.
 */
export function mountFiltersView(root: HTMLElement, options: FiltersViewOptions): FiltersView {
	const abort = new AbortController();
	const signal = abort.signal;
	if (options.signal) {
		if (options.signal.aborted) abort.abort();
		else options.signal.addEventListener('abort', () => abort.abort(), { once: true, signal });
	}

	const hint = el('div', {
		class: 'rules-hint filters-hint',
		text: 'Remembered separately for each system. Applies live while the game runs.',
	});
	const list = el('div', { role: 'radiogroup', attrs: { 'aria-label': 'Display filter' } });
	const rows: FilterRow[] = [];

	function currentId(): string | null {
		const settings = options.getSettings();
		const system = options.getSystem();
		if (system) return settings[filterSettingKeyForSystem(system)];
		const values = FILTER_SETTING_KEYS.map((key) => settings[key]);
		return values.every((value) => value === values[0]) ? values[0] : null;
	}

	function sync(): void {
		const current = currentId();
		let rovingSet = false;
		for (const row of rows) {
			const checked = row.id === current;
			row.node.setAttribute('aria-checked', String(checked));
			row.node.tabIndex = checked && !rovingSet ? 0 : -1;
			if (checked) rovingSet = true;
		}
		if (!rovingSet && rows[0]) rows[0].node.tabIndex = 0;
	}

	function select(id: string): void {
		options.onSelect(id);
		sync();
	}

	function externalLink(text: string, url: string): HTMLAnchorElement {
		const link = el('a', {
			class: 'filter-meta-link',
			text,
			attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' },
		});
		return openExternalLink(link, url, {
			signal,
			onError: () => showToast('Could not open the link.', { tone: 'error' }),
		});
	}

	function metaRow(label: string, value: Node | string): HTMLDivElement {
		const row = el('div', { class: 'filter-meta-row' });
		row.appendChild(el('span', { class: 'filter-meta-label', text: label }));
		row.appendChild(typeof value === 'string' ? el('span', { class: 'filter-meta-value', text: value }) : value);
		return row;
	}

	function openInfo(preset: FilterPreset): void {
		const body = el('div', { class: 'filter-info' });
		body.appendChild(
			metaRow('Author', preset.authorUrl ? externalLink(preset.author, preset.authorUrl) : preset.author)
		);
		body.appendChild(metaRow('Source', externalLink('View upstream source', preset.sourceUrl)));
		body.appendChild(metaRow('License', preset.license));
		body.appendChild(
			metaRow(
				'Authored for',
				preset.systems
					.map((system) => (SYSTEMS as Record<string, { label: string }>)[system]?.label ?? system)
					.join(' · ')
			)
		);
		body.appendChild(metaRow('Passes', String(preset.passes.length)));
		openDialog({ title: preset.name, description: preset.details, body, cancelLabel: 'Close' });
	}

	function addRow(
		id: string,
		name: string,
		description: string,
		preset: FilterPreset | undefined,
		container: HTMLElement
	): void {
		const node = el('button', {
			class: 'filter-option',
			attrs: { type: 'button', role: 'radio', 'aria-checked': 'false', tabindex: -1 },
			dataset: { filter: id },
		});
		node.type = 'button';
		const nameLine = el('span', { class: 'filter-option-name-line' });
		nameLine.appendChild(el('span', { class: 'filter-option-name', text: name }));
		if (preset) {
			nameLine.appendChild(el('span', { class: 'filter-license', text: preset.license }));
			nameLine.appendChild(el('span', { class: 'filter-author', text: preset.authorShort }));
		}
		node.appendChild(nameLine);
		node.appendChild(el('span', { class: 'filter-option-desc', text: description }));
		node.addEventListener('click', () => select(id), { signal });
		rows.push({ id, name, node });
		if (!preset) {
			container.appendChild(node);
			return;
		}
		const info = iconButton('info', `About ${name}`, () => openInfo(preset), { variant: 'ghost' });
		info.classList.add('filter-info-btn');
		info.dataset.filterInfo = id;
		const row = el('div', { class: 'filter-row' }, node, info);
		container.appendChild(row);
	}

	addRow('off', 'Off', 'Crisp pixels, no filter', undefined, list);
	for (const group of [...new Set(FILTER_PRESETS.map((preset) => preset.group))]) {
		list.appendChild(el('div', { class: 'filter-group-label', text: group }));
		const groupContainer = el('div', { class: 'filter-group-rows' });
		list.appendChild(groupContainer);
		for (const preset of FILTER_PRESETS.filter((entry) => entry.group === group)) {
			addRow(preset.id, preset.name, preset.description, preset, groupContainer);
		}
	}
	list.appendChild(
		el('div', {
			class: 'filter-credit',
			text: "Presets from RetroArch's slang-shaders, converted for Orcade.",
		})
	);

	list.addEventListener(
		'keydown',
		(event) => {
			const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'];
			if (!keys.includes(event.key)) return;
			const active = document.activeElement as HTMLElement | null;
			const index = rows.findIndex((row) => row.node === active);
			if (index < 0) return;
			event.preventDefault();
			let next: number;
			if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % rows.length;
			else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft')
				next = (index - 1 + rows.length) % rows.length;
			else if (event.key === 'Home') next = 0;
			else next = rows.length - 1;
			select(rows[next].id);
			rows[next].node.focus();
		},
		{ signal }
	);

	root.replaceChildren(hint, list);
	sync();

	return {
		sync,
		dispose() {
			abort.abort();
		},
	};
}
