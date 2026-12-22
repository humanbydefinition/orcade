import { openCoresDialogForSystem } from './core-configs';
import type { Settings } from '../../../settings/settings';
import { button, selectRow, separator, switchRow } from '../../../ui/controls';
import { el } from '../../../ui/dom';
import { createTabs, type TabItem, type TabsHandle } from '../../../ui/tabs';

/** Callback invoked when the user updates an individual setting control. */
export type SettingsChange = <K extends keyof Settings>(key: K, value: Settings[K]) => void | Promise<void>;

/** Optional display labels and folder-picker hooks for {@link renderSettings}. */
export type RenderSettingsOptions = {
	screenshotFolderLabel?: string;
	screenshotFolderCustom?: boolean;
	onPickScreenshotFolder?: () => void | Promise<void>;
	onClearScreenshotFolder?: () => void | Promise<void>;
};

type SwitchKey =
	| 'autoPause'
	| 'autoResume'
	| 'autoSave'
	| 'autoLoad'
	| 'gamepads'
	| 'muteWhenFastForward'
	| 'pixelPerfect'
	| 'onePerGame';

type BuiltSettings = {
	switches: Map<SwitchKey, HTMLButtonElement>;
	fastForward: TabsHandle;
	screenshotDisplay: HTMLInputElement;
	screenshotClear: HTMLButtonElement;
	onChange: SettingsChange;
	folderHandlers: {
		pick?: () => void | Promise<void>;
		clear?: () => void | Promise<void>;
	};
	regionOrder: HTMLSelectElement;
};

const SPEED_ITEMS: TabItem[] = [
	{ id: '1', label: '1×' },
	{ id: '2', label: '2×' },
	{ id: '4', label: '4×' },
];

const builtByRoot = new WeakMap<HTMLElement, BuiltSettings>();

const SWITCH_LABELS: Array<{ key: SwitchKey; label: string; hint?: string }> = [
	{ key: 'autoPause', label: 'Pause when an agent needs me', hint: 'Pauses the game while an agent needs you.' },
	{ key: 'autoResume', label: 'Resume on the all-clear', hint: 'Resumes the game when no agent needs you.' },
	{ key: 'autoSave', label: 'Auto-save when paused', hint: 'Writes the auto-save whenever the game pauses or ends.' },
	{ key: 'autoLoad', label: 'Load the auto-save on start', hint: 'Loads the auto-save when a game starts.' },
	{ key: 'gamepads', label: 'Poll gamepads', hint: 'Uses connected gamepads. Remap buttons in Controls.' },
	{
		key: 'muteWhenFastForward',
		label: 'Mute at higher game speed',
		hint: 'Silences audio while game speed is above 1×.',
	},
	{ key: 'pixelPerfect', label: 'Crisp pixel scaling', hint: 'Shrinks the screen to whole-pixel steps.' },
	{
		key: 'onePerGame',
		label: 'One version per game',
		hint: 'Hides other regions and revisions. Nothing is deleted.',
	},
];

/**
 * Render the existing Settings controls and emit setting changes. The
 * controls are built once per root; later renders sync values in place so a
 * host update never replaces the focused or dragged control.
 *
 * @param root Container element that hosts the settings controls.
 * @param settings Current settings snapshot to reflect in the UI.
 * @param change Callback invoked when a setting value changes.
 * @param options Optional screenshot folder label and callbacks.
 */
export function renderSettings(
	root: HTMLElement,
	settings: Settings,
	change: SettingsChange,
	options: RenderSettingsOptions = {}
): void {
	const built = builtByRoot.get(root);
	if (!built) {
		build(root, settings, change, options);
		return;
	}
	built.onChange = change;
	built.folderHandlers.pick = options.onPickScreenshotFolder;
	built.folderHandlers.clear = options.onClearScreenshotFolder;
	for (const { key } of SWITCH_LABELS) {
		const node = built.switches.get(key)!;
		if (node.getAttribute('aria-checked') !== String(settings[key])) {
			node.setAttribute('aria-checked', String(settings[key]));
			node.dataset.checked = String(settings[key]);
		}
	}
	built.fastForward.setItems(SPEED_ITEMS, settings.fastForward);
	built.screenshotDisplay.value = options.screenshotFolderLabel ?? 'Default: ~/Pictures/Orcade';
	built.screenshotDisplay.title = built.screenshotDisplay.value;
	built.screenshotClear.disabled = !options.screenshotFolderCustom;
	if (document.activeElement !== built.regionOrder) setSelectValue(built.regionOrder, settings.regionOrder);
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
	for (const option of Array.from(select.options)) {
		if (option.value === value) option.selected = true;
	}
}

function build(root: HTMLElement, settings: Settings, change: SettingsChange, options: RenderSettingsOptions): void {
	const folderHandlers: BuiltSettings['folderHandlers'] = {
		pick: options.onPickScreenshotFolder,
		clear: options.onClearScreenshotFolder,
	};
	const handlers = { onChange: change };
	const switches = new Map<SwitchKey, HTMLButtonElement>();
	const switchNodes = SWITCH_LABELS.map(({ key, label, hint }) => {
		const node = switchRow({
			label,
			hint,
			checked: settings[key],
			onChange: (value) => handlers.onChange(key, value),
		});
		switches.set(key, node);
		return node;
	});

	const speedTabs = createTabs({
		label: 'Game speed',
		items: SPEED_ITEMS,
		value: settings.fastForward,
		onChange: (id) => handlers.onChange('fastForward', id === '2' || id === '4' ? id : '1'),
	});
	const speedRow = el(
		'div',
		{ class: 'field-row settings-tabs-row' },
		el('span', { class: 'field-label', text: 'Game speed' }),
		speedTabs.element
	);
	// Read-only path box (shadcn InputGroup pattern): clicking it opens the
	// folder picker; the inline × clears back to the default folder.
	const folderDisplay = el('input', {
		class: 'input folder-input',
		attrs: {
			type: 'text',
			readonly: true,
			value: options.screenshotFolderLabel ?? 'Default: ~/Pictures/Orcade',
			title: options.screenshotFolderLabel ?? 'Default: ~/Pictures/Orcade',
			'aria-label': 'Screenshot folder',
			'data-screenshot-path': 'true',
		},
	});
	folderDisplay.readOnly = true;
	folderDisplay.addEventListener('click', () => {
		void folderHandlers.pick?.();
	});
	folderDisplay.addEventListener('keydown', (event) => {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		void folderHandlers.pick?.();
	});
	const folderClear = button({
		icon: 'x',
		variant: 'ghost',
		size: 'sm',
		disabled: !options.screenshotFolderCustom,
		ariaLabel: 'Clear screenshot folder',
		title: 'Use the default screenshot folder',
		onClick: () => {
			void folderHandlers.clear?.();
		},
	});
	folderClear.dataset.screenshotClear = 'true';
	const folderField = el('span', { class: 'folder-field' }, folderDisplay, folderClear);
	const folderRow = el(
		'div',
		{ class: 'field-row' },
		el('span', { class: 'field-label', text: 'Screenshot folder' }),
		folderField
	);
	const regionRow = selectRow({
		label: 'Region priority',
		value: settings.regionOrder,
		options: [
			{ value: 'us-eu-jp', label: 'USA → Europe → Japan' },
			{ value: 'eu-us-jp', label: 'Europe → USA → Japan' },
			{ value: 'jp-us-eu', label: 'Japan → USA → Europe' },
		],
		onChange: (value) =>
			handlers.onChange('regionOrder', value === 'eu-us-jp' || value === 'jp-us-eu' ? value : 'us-eu-jp'),
	});

	const coresRow = el(
		'div',
		{ class: 'field-row' },
		el('span', { class: 'field-label', text: 'Emulator cores' }),
		button({
			label: 'Manage',
			ariaLabel: 'Manage emulator cores',
			size: 'sm',
			onClick: () => openCoresDialogForSystem(),
		})
	);
	const switchGrid = el('div', { class: 'settings-switches' }, ...switchNodes);
	const fields = el('div', { class: 'settings-fields' }, coresRow, speedRow, regionRow, folderRow);
	root.replaceChildren(fields, separator(), switchGrid);

	const built: BuiltSettings = {
		switches,
		fastForward: speedTabs,
		screenshotDisplay: folderDisplay,
		screenshotClear: folderClear,
		get onChange() {
			return handlers.onChange;
		},
		set onChange(next) {
			handlers.onChange = next;
		},
		folderHandlers,
		regionOrder: regionRow.querySelector<HTMLSelectElement>('select')!,
	};
	builtByRoot.set(root, built);
}
