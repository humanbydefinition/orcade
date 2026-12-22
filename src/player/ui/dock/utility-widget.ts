// The bottom utility dock shared by the sidebar panel and the editor tab:
// Settings / Saves / Controls / Filters tabs in a popover anchored above the
// bar. Opening the popover never resizes the stage or the list; it overlays them.
import type { SessionView } from '../../../session/controller';
import { mountControlsView, type ControlsView } from './controls-view';
import { FILTER_SETTING_KEYS, mountFiltersView, type FiltersView } from './filters-view';
import { filterSettingKeyForSystem } from '../../../settings/filter-keys';
import type { RomSystem } from '../../../shared/systems';
import type { PadLayoutStore } from '../../../input/gamepad-layout';
import type { KeyboardLayout } from '../../../input/keyboard-layout';
import { renderSettings, type SettingsChange } from './settings-view';
import { SavesView } from './saves-view';
import type { Settings } from '../../../settings/settings';
import { showToast } from '../../../ui/toast';
import { button, iconButton, keycap } from '../../../ui/controls';
import { openPrompt } from '../../../ui/dialog';
import { el, openExternalLink } from '../../../ui/dom';
import { icon } from '../../../ui/icons';
import { createTabs, type TabsHandle } from '../../../ui/tabs';

const REPOSITORY_URL = 'https://github.com/humanbydefinition/orcade';

/** Configuration, state readers, and action hooks for {@link mountUtilityWidget}. */
export type UtilityWidgetOptions = {
	root: HTMLElement;
	bar?: ReturnType<typeof createUtilityBar>;
	signal?: AbortSignal;
	getSettings: () => Settings;
	onSetting: SettingsChange;
	onSaveSlot: (slot: number) => void;
	onLoadSlot: (slot: number) => void;
	onExportSlot: (slot: number) => Promise<{ bytes: Uint8Array; fileName: string } | null>;
	onImportSlot: (slot: number, data: ArrayBuffer) => Promise<void>;
	onRemoveSlot: (slot: number) => Promise<void>;
	onExportBatterySave?: () => Promise<{ bytes: Uint8Array; fileName: string } | null>;
	onImportBatterySave?: (data: ArrayBuffer) => Promise<void>;
	getKeyboardLayout: () => KeyboardLayout;
	onKeyboardLayoutChange: (layout: KeyboardLayout) => void;
	getPadLayoutStore: () => PadLayoutStore;
	onPadLayoutChange: (store: PadLayoutStore) => void;
	gamepadsEnabled: () => boolean;
	/** True while Escape must do something else (the panel's maximised view). */
	isEscapeBlocked?: () => boolean;
	/** System of the loaded game, for per-system display filter choices. */
	getFilterSystem?: () => RomSystem | null;
};

/** Controller handle returned by {@link mountUtilityWidget}. */
export type UtilityWidgetHandle = {
	renderSaves(view: SessionView | null, hasGames: boolean): void;
	/** Re-render Settings from the current settings (external changes). */
	syncSettings(): void;
	/** Re-mount Controls from the current layouts (changed in the other frame). */
	syncControls(): void;
	close(returnFocus?: boolean): void;
	isOpen(): boolean;
	dispose(): void;
};

type UtilityTab = 'settings' | 'saves' | 'filters' | 'controls';

const TAB_ITEMS: Array<{ id: UtilityTab; label: string; icon: 'settings' | 'save' | 'filter' | 'gamepad' }> = [
	{ id: 'settings', label: 'Settings', icon: 'settings' },
	{ id: 'saves', label: 'Saves', icon: 'save' },
	{ id: 'filters', label: 'Filters', icon: 'filter' },
	{ id: 'controls', label: 'Controls', icon: 'gamepad' },
];

/**
 * Create the fixed dock controls before their settings and saves are ready.
 *
 * @returns Dock bar and controls that the utility widget connects after boot.
 */
export function createUtilityBar() {
	const element = el('div', {
		class: 'utility-bar',
		role: 'group',
		attrs: { 'aria-label': 'Settings and saves', inert: true },
	});
	const buttons = new Map<UtilityTab, HTMLButtonElement>();
	for (const item of TAB_ITEMS) {
		const node = button({
			label: item.label,
			icon: item.icon,
			variant: 'ghost',
			size: 'sm',
			ariaLabel: item.label,
		});
		node.classList.add('utility-btn');
		node.setAttribute('aria-expanded', 'false');
		node.setAttribute('aria-controls', 'utility-popover');
		node.dataset.active = 'false';
		buttons.set(item.id, node);
	}
	const githubLink = el('a', {
		class: 'btn btn-ghost btn-sm btn-icon utility-github',
		title: 'Orcade on GitHub',
		attrs: {
			href: REPOSITORY_URL,
			target: '_blank',
			rel: 'noopener noreferrer',
			'aria-label': 'Orcade on GitHub',
		},
	});
	githubLink.appendChild(icon('github', 16));
	element.append(...buttons.values(), githubLink);
	return { element, buttons, githubLink };
}

/**
 * Mount the bottom utility dock bar and its tabbed popover (Settings, Saves, Filters, Controls).
 *
 * @param options Dock root element, state readers, and callbacks for each utility panel.
 * @returns Handle for syncing dock views, closing the popover, and disposing resources.
 */
export function mountUtilityWidget(options: UtilityWidgetOptions): UtilityWidgetHandle {
	const abort = new AbortController();
	const signal = abort.signal;
	if (options.signal) {
		if (options.signal.aborted) abort.abort();
		else options.signal.addEventListener('abort', () => abort.abort(), { once: true, signal });
	}

	const dock = options.root;
	dock.classList.add('utility-dock');

	let open = false;
	let tab: UtilityTab = 'settings';
	let tabs: TabsHandle | null = null;
	let controlsView: ControlsView | null = null;
	let lastFilterSystem: RomSystem | null = null;
	let screenshotChoice: AbortController | null = null;

	const { element: bar, buttons: barButtons, githubLink } = options.bar ?? createUtilityBar();
	for (const [id, node] of barButtons) {
		node.addEventListener('click', () => toggle(id), { signal });
	}
	openExternalLink(githubLink, REPOSITORY_URL, {
		signal,
		onError: () => showToast('Could not open GitHub.', { tone: 'error' }),
	});

	// Popover panels.
	const settingsRoot = el('div', { class: 'settings-body' });
	const settingsPanel = el('div', { role: 'tabpanel' }, settingsRoot);
	settingsPanel.setAttribute('aria-label', 'Settings');

	const note = el('div', { class: 'save-note hidden' });
	const slots = el('div', { class: 'slots' });
	const transferHint = el(
		'div',
		{ class: 'rules-hint saves-hint' },
		'State files require a compatible core and the same ROM. ',
		el('strong', { text: 'Battery' }),
		' transfers portable in-game saves (',
		keycap('.sav'),
		', ',
		keycap('.srm'),
		') across cores and handhelds.'
	);
	const savesPanel = el('div', { class: 'saves-panel', role: 'tabpanel' }, note, transferHint, slots);
	savesPanel.setAttribute('aria-label', 'Saves');
	savesPanel.hidden = true;

	const controlsRoot = el('div');
	const controlsPanel = el('div', { role: 'tabpanel' }, controlsRoot);
	controlsPanel.setAttribute('aria-label', 'Controls');
	controlsPanel.hidden = true;

	const filtersRoot = el('div', { class: 'filters-body' });
	const filtersPanel = el('div', { role: 'tabpanel' }, filtersRoot);
	filtersPanel.setAttribute('aria-label', 'Filters');
	filtersPanel.hidden = true;
	const filtersView: FiltersView = mountFiltersView(filtersRoot, {
		getSettings: options.getSettings,
		getSystem: () => options.getFilterSystem?.() ?? null,
		signal,
		onSelect: (id) => {
			const system = options.getFilterSystem?.() ?? null;
			if (system) {
				void options.onSetting(filterSettingKeyForSystem(system), id);
			} else {
				for (const key of FILTER_SETTING_KEYS) {
					void options.onSetting(key, id);
				}
			}
		},
	});

	const savesView = new SavesView(slots, note, {
		save: (slot) => options.onSaveSlot(slot),
		load: (slot) => options.onLoadSlot(slot),
		exp: options.onExportSlot,
		imp: (slot, data) => options.onImportSlot(slot, data),
		remove: options.onRemoveSlot,
		expBattery: options.onExportBatterySave,
		impBattery: options.onImportBatterySave,
		getBatterySystem: options.getFilterSystem,
	});

	function mountControls(): void {
		controlsView?.dispose();
		controlsView = mountControlsView(
			controlsRoot,
			options.getKeyboardLayout(),
			(layout) => options.onKeyboardLayoutChange(layout),
			{
				gamepadsEnabled: options.gamepadsEnabled,
				padLayout: options.getPadLayoutStore(),
				onPadLayoutChange: (store) => options.onPadLayoutChange(store),
			}
		);
		if (open && tab === 'controls') controlsView.setActive(true);
	}
	mountControls();

	const resetButton = button({
		label: 'Reset to defaults',
		icon: 'rotate-ccw',
		variant: 'ghost',
		size: 'sm',
		ariaLabel: 'Reset keyboard and controller buttons to defaults',
		onClick: () => controlsView?.reset(),
	});
	resetButton.hidden = true;
	const resetSlot = el('span', { id: 'utility-reset' }, resetButton);

	const closeButton = iconButton('x', 'Close settings', () => close(true), { variant: 'ghost' });
	closeButton.id = 'utility-close';

	const popoverBody = el(
		'div',
		{ class: 'utility-popover-body', id: 'utility-popover-body' },
		settingsPanel,
		savesPanel,
		controlsPanel,
		filtersPanel
	);
	const popoverHead = el(
		'div',
		{ class: 'utility-popover-head' },
		el('div', { id: 'utility-popover-tabs' }),
		resetSlot,
		closeButton
	);
	const popover = el(
		'div',
		{
			class: 'utility-popover',
			id: 'utility-popover',
			role: 'dialog',
			attrs: { 'aria-modal': 'false', 'aria-label': 'Settings' },
		},
		popoverHead,
		popoverBody
	);
	popover.hidden = true;

	dock.replaceChildren(bar, popover);

	tabs = createTabs({
		label: 'Settings sections',
		panelId: 'utility-popover-body',
		items: TAB_ITEMS,
		value: 'settings',
		onChange: (id) => setTab(id),
	});
	popoverHead.querySelector('#utility-popover-tabs')?.replaceChildren(tabs.element);

	const panels: Record<UtilityTab, HTMLElement> = {
		settings: settingsPanel,
		saves: savesPanel,
		filters: filtersPanel,
		controls: controlsPanel,
	};

	function syncButtons(): void {
		for (const [id, node] of barButtons) {
			node.setAttribute('aria-expanded', String(open));
			node.dataset.active = String(open && tab === id);
		}
	}

	function setTab(next: string): void {
		if (next !== 'settings') cancelScreenshotChoice();
		tab = next in panels ? (next as UtilityTab) : 'settings';
		for (const [id, panel] of Object.entries(panels)) {
			panel.hidden = id !== tab;
		}
		tabs?.setItems(TAB_ITEMS, tab);
		if (tab !== 'saves') savesView.dismissOverlays();
		if (open && tab === 'settings') syncSettingsPanel();
		if (open && tab === 'filters') syncFiltersPanel();
		syncButtons();
		resetButton.hidden = tab !== 'controls';
		controlsView?.setActive(open && tab === 'controls');
	}

	function openWidget(next: UtilityTab): void {
		open = true;
		popover.hidden = false;
		setTab(next);
	}

	function close(returnFocus = false): void {
		if (!open) return;
		cancelScreenshotChoice();
		open = false;
		popover.hidden = true;
		savesView.dismissOverlays();
		controlsView?.setActive(false);
		syncButtons();
		if (returnFocus) barButtons.get(tab)?.focus();
	}

	function toggle(next: UtilityTab): void {
		if (open && tab === next) close(false);
		else openWidget(next);
	}

	// Light dismiss: a pointer-down anywhere outside the dock closes the
	// popover without stealing focus. Bar buttons live inside the dock and
	// toggle on click instead. Dialogs and menus opened from the popover
	// render outside the dock (dialog-root / body), so they are exempt too:
	// dismissing them must not close the popover behind them.
	document.addEventListener(
		'pointerdown',
		(event) => {
			if (!open) return;
			const target = event.target as Element | null;
			if (target && (dock.contains(target) || target.closest('.dialog-overlay, .menu'))) return;
			close(false);
		},
		{ signal }
	);

	document.addEventListener(
		'keydown',
		(event) => {
			if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
			if (options.isEscapeBlocked?.()) return;
			if (document.querySelector('.dialog-overlay') || document.querySelector('.menu')) return;
			event.preventDefault();
			close(true);
		},
		{ signal }
	);

	setTab('settings');

	function screenshotFolderState(): { label: string; custom: boolean } {
		const folder = options.getSettings().screenshotFolder;
		if (folder) return { label: folder, custom: true };
		return { label: 'Default: ~/Pictures/Orcade', custom: false };
	}

	function syncSettingsPanel(): void {
		const folder = screenshotFolderState();
		renderSettings(settingsRoot, options.getSettings(), options.onSetting, {
			screenshotFolderLabel: folder.label,
			screenshotFolderCustom: folder.custom,
			onPickScreenshotFolder: pickScreenshotFolder,
			onClearScreenshotFolder: clearScreenshotFolder,
		});
	}

	function syncFiltersPanel(): void {
		lastFilterSystem = options.getFilterSystem?.() ?? null;
		filtersView.sync();
	}

	function syncSettingsNow(): void {
		syncSettingsPanel();
		syncFiltersPanel();
	}

	function cancelScreenshotChoice(): void {
		screenshotChoice?.abort();
		screenshotChoice = null;
	}

	async function pickScreenshotFolder(): Promise<void> {
		if (screenshotChoice || signal.aborted) return;
		const choice = new AbortController();
		screenshotChoice = choice;
		signal.addEventListener('abort', () => choice.abort(), { once: true, signal: choice.signal });
		try {
			const result = await orca.plugin.request('orcade.screenshot.chooseFolder');
			if (choice.signal.aborted) return;
			const folder =
				'manualEntry' in result
					? await openPrompt({
							title: 'Screenshot folder',
							label: 'Folder path',
							value: options.getSettings().screenshotFolder,
							placeholder: '~/Pictures/Orcade',
							validate: (value) => {
								if (!/^(?:\/|~(?:\/|$))/.test(value) || value.includes('\0')) {
									return 'Enter an absolute path or a path starting with ~/.';
								}
							},
							signal: choice.signal,
						})
					: result.folder;
			if (!folder || choice.signal.aborted) return;
			await options.onSetting('screenshotFolder', folder);
			if (!choice.signal.aborted) syncSettingsPanel();
		} catch {
			if (!choice.signal.aborted) showToast('Could not choose a screenshot folder.', { tone: 'error' });
		} finally {
			if (screenshotChoice === choice) screenshotChoice = null;
			choice.abort();
		}
	}

	async function clearScreenshotFolder(): Promise<void> {
		await options.onSetting('screenshotFolder', '');
		syncSettingsPanel();
	}

	syncSettingsNow();
	bar.removeAttribute('inert');

	return {
		renderSaves(view, hasGames) {
			savesView.render(view, hasGames);
			if (open && tab === 'filters' && (options.getFilterSystem?.() ?? null) !== lastFilterSystem) {
				syncFiltersPanel();
			}
		},
		syncSettings() {
			syncSettingsNow();
		},
		syncControls() {
			mountControls();
		},
		close,
		isOpen: () => open,
		dispose() {
			abort.abort();
			bar.setAttribute('inert', '');
			controlsView?.dispose();
			controlsView = null;
			filtersView.dispose();
			savesView.dispose();
		},
	};
}
