// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { mountUtilityWidget } from '../../../../../src/player/ui/dock/utility-widget';
import { DEFAULT_SETTINGS, type Settings } from '../../../../../src/settings/settings';
import { cloneLayout, DEFAULT_LAYOUT, type KeyboardLayout } from '../../../../../src/input/keyboard-layout';
import { emptyPadStore, type PadLayoutStore } from '../../../../../src/input/gamepad-layout';
import type { SessionView } from '../../../../../src/session/controller';
import '../../../../setup/jsdom';

describe('utility widget', () => {
	it('opens Saves and Controls and closes on Escape', () => {
		document.body.innerHTML = '<div id="dock"></div><button id="outside" type="button">Outside</button>';
		let currentSettings: Settings = { ...DEFAULT_SETTINGS };
		let layout: KeyboardLayout = cloneLayout(DEFAULT_LAYOUT);
		let padStore: PadLayoutStore = emptyPadStore();
		const calls: string[] = [];
		const widget = mountUtilityWidget({
			root: document.getElementById('dock') as HTMLElement,
			getSettings: () => currentSettings,
			onSetting: (key, value) => {
				calls.push(`setting ${key}=${String(value)}`);
				currentSettings = { ...currentSettings, [key]: value };
			},
			onSaveSlot: (slot) => calls.push(`save ${slot}`),
			onLoadSlot: (slot) => calls.push(`load ${slot}`),
			onExportSlot: async (slot) => {
				calls.push(`export ${slot}`);
				return null;
			},
			onImportSlot: async (slot) => {
				calls.push(`import ${slot}`);
			},
			onRemoveSlot: async (slot) => {
				calls.push(`remove ${slot}`);
			},
			onExportBatterySave: async () => {
				calls.push('export battery');
				return null;
			},
			onImportBatterySave: async () => {
				calls.push('import battery');
			},
			getKeyboardLayout: () => layout,
			onKeyboardLayoutChange: (next) => {
				layout = next;
				calls.push('layout');
			},
			getPadLayoutStore: () => padStore,
			onPadLayoutChange: (store) => {
				padStore = store;
				calls.push('pad');
			},
			gamepadsEnabled: () => currentSettings.gamepads,
		});

		try {
			const barButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.utility-btn'));
			expect(barButtons.map((button) => button.querySelector('.btn-label')?.textContent)).toEqual([
				'Settings',
				'Saves',
				'Filters',
				'Controls',
			]);
			const githubLink = document.querySelector<HTMLAnchorElement>('.utility-bar .utility-github')!;
			expect(githubLink.getAttribute('href')).toBe('https://github.com/humanbydefinition/orcade');
			expect(githubLink.getAttribute('target')).toBe('_blank');
			expect(githubLink.getAttribute('rel')).toBe('noopener noreferrer');
			expect(githubLink.getAttribute('aria-label')).toBe('Orcade on GitHub');
			expect(githubLink.querySelector('svg.icon')).not.toBeNull();
			expect((document.querySelector('.utility-bar') as HTMLElement).lastElementChild).toBe(githubLink);
			// The frame blocks anchor navigation; the click must go through the host.
			const openedUrls: string[] = [];
			vi.stubGlobal('orca', {
				shell: {
					openExternal: async (url: string) => {
						openedUrls.push(url);
						return { opened: true };
					},
				},
			});
			githubLink.click();
			expect(openedUrls).toEqual(['https://github.com/humanbydefinition/orcade']);
			vi.unstubAllGlobals();

			const popover = document.querySelector('.utility-popover') as HTMLElement;
			expect(popover.hidden).toBe(true);
			const closeButton = document.querySelector('#utility-close') as HTMLButtonElement;
			expect(closeButton.getAttribute('aria-label')).toBe('Close settings');
			expect((document.querySelector('.utility-popover-head') as HTMLElement).lastElementChild).toBe(closeButton);

			// Saves tab: popover opens, slots render, save action fires.
			barButtons[1].click();
			expect(popover.hidden).toBe(false);
			expect((document.querySelector('[role="tabpanel"][aria-label="Saves"]') as HTMLElement).hidden).toBe(false);
			expect((document.querySelector('[role="tabpanel"][aria-label="Settings"]') as HTMLElement).hidden).toBe(
				true
			);
			const view: SessionView = {
				started: true,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
				autoSlot: null,
			};
			widget.renderSaves(view, true);
			expect(document.querySelectorAll('.slot')).toHaveLength(10);
			document.querySelector<HTMLButtonElement>('[data-save="0"]')!.click();
			expect(calls).toEqual(['save 0']);
			const more = document.querySelector<HTMLButtonElement>('.slot-more')!;
			more.click();
			expect(more.getAttribute('aria-expanded')).toBe('true');
			document.activeElement!.dispatchEvent(
				new KeyboardEvent('keydown', {
					key: 'Escape',
					bubbles: true,
					cancelable: true,
				})
			);
			expect(document.querySelector('[role="menu"]')).toBeNull();
			expect(document.activeElement).toBe(more);
			expect(popover.hidden).toBe(false);
			more.click();
			document.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
			expect(calls).toEqual(['save 0', 'export 0']);
			document.querySelector<HTMLButtonElement>('[data-battery-exp="true"]')!.click();
			expect(calls).toEqual(['save 0', 'export 0', 'export battery']);
			// End to end: Auto Load in the Saves tab reaches the widget load callback with slot 9.
			widget.renderSaves({ ...view, autoSlot: { slot: 9, savedAt: 43, thumbnail: null, locked: false } }, true);
			document.querySelector<HTMLButtonElement>('[data-load="9"]')!.click();
			expect(calls).toEqual(['save 0', 'export 0', 'export battery', 'load 9']);
			const savesPanel = document.querySelector('[role="tabpanel"][aria-label="Saves"]')!;
			const hint = savesPanel.querySelector('.rules-hint')!;
			const slotList = savesPanel.querySelector('.slots')!;
			expect(hint.textContent ?? '').toMatch(/State files require a compatible core/);
			expect(hint.compareDocumentPosition(slotList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

			// Controls tab (rightmost in both widgets): reset button appears and key buttons mount.
			expect(
				Array.from(document.querySelectorAll('.utility-popover-head .tab')).map(
					(node) => (node as HTMLElement).dataset.tab
				)
			).toEqual(['settings', 'saves', 'filters', 'controls']);
			more.click();
			barButtons[3].click();
			expect(document.querySelector('[role="menu"]')).toBeNull();
			expect(document.querySelectorAll('.controls-key')).toHaveLength(24);
			const reset = document.querySelector('#utility-reset .btn') as HTMLButtonElement;
			expect(reset.hidden).toBe(false);

			// Filters tab: no game system is mounted in this test, so a pick writes
			// all per-system settings and checks the row.
			barButtons[2].click();
			expect(popover.hidden).toBe(false);
			expect((document.querySelector('[role="tabpanel"][aria-label="Filters"]') as HTMLElement).hidden).toBe(
				false
			);
			expect(document.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Display filter');
			expect(document.querySelector('.filters-hint')?.textContent).toBe(
				'Remembered separately for each system. Applies live while the game runs.'
			);
			expect(document.querySelector('.filter-credit')?.textContent).toBe(
				"Presets from RetroArch's slang-shaders, converted for Orcade."
			);
			expect(
				Array.from(document.querySelectorAll('.filter-group-label')).map((node) => node.textContent)
			).toEqual(['Handheld', 'CRT']);
			const callsBeforeFilter = calls.length;
			document.querySelector<HTMLButtonElement>('[data-filter="zfast-crt"]')!.click();
			expect(calls.slice(callsBeforeFilter)).toEqual([
				'setting filterGba=zfast-crt',
				'setting filterGb=zfast-crt',
				'setting filterGbc=zfast-crt',
				'setting filterSnes=zfast-crt',
				'setting filterNds=zfast-crt',
				'setting filterNes=zfast-crt',
			]);
			expect(document.querySelector('[data-filter="zfast-crt"]')!.getAttribute('aria-checked')).toBe('true');
			expect(document.querySelector('[data-filter="off"]')!.getAttribute('aria-checked')).toBe('false');
			expect(document.querySelector('[data-filter="zfast-crt"] .filter-option-desc')?.textContent).toBe(
				'Fast scanlines and aperture mask'
			);
			expect(document.querySelector('[data-filter="zfast-crt"] .filter-license')?.textContent).toBe(
				'GPL-2.0-or-later'
			);
			expect(document.querySelector('[data-filter="zfast-crt"] .filter-author')?.textContent).toBe('Greg Hogan');
			expect(document.querySelector('[data-filter-info="off"]')).toBeNull();
			const groupRows = Array.from(document.querySelectorAll('.filter-group-rows'));
			expect(groupRows).toHaveLength(2);
			expect(
				Array.from(groupRows[0].querySelectorAll('[data-filter]')).map(
					(node) => (node as HTMLElement).dataset.filter
				)
			).toEqual(['authentic-gbc', 'lcd3x', 'dot-matrix', 'zfast-lcd', 'agb001', 'ags001']);
			expect(
				Array.from(groupRows[1].querySelectorAll('[data-filter]')).map(
					(node) => (node as HTMLElement).dataset.filter
				)
			).toEqual(['zfast-crt', 'crt-aperture', 'crt-easymode', 'newpixie-mini']);

			// Info button opens the preset dialog with author, source and license.
			document.querySelector<HTMLButtonElement>('[data-filter-info="lcd3x"]')!.click();
			const dialog = document.querySelector('.dialog-overlay')!;
			expect(dialog.textContent ?? '').toMatch(/Sine-wave LCD grid/);
			expect(dialog.textContent ?? '').toMatch(/Gigaherz/);
			expect(dialog.textContent ?? '').toMatch(/Public domain/);
			const sourceLink = Array.from(dialog.querySelectorAll('a')).find((anchor) =>
				(anchor.getAttribute('href') ?? '').includes('handheld/lcd3x.slangp')
			);
			expect(sourceLink).toBeDefined();
			const authorLink = Array.from(dialog.querySelectorAll('a')).find(
				(anchor) => anchor.getAttribute('href') === 'https://github.com/gigaherz'
			);
			expect(authorLink).toBeDefined();
			// Closing the dialog must not light-dismiss the popover behind it: the
			// dialog lives outside the dock, so its pointer-downs are exempt.
			const dialogClose = document.querySelector<HTMLButtonElement>(
				'.dialog-header [aria-label="Close dialog"]'
			)!;
			dialogClose.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			expect(widget.isOpen()).toBe(true);
			dialogClose.click();
			expect(document.querySelector('.dialog-overlay')).toBeNull();
			expect(widget.isOpen()).toBe(true);
			expect(popover.hidden).toBe(false);

			// Escape closes only the dialog first; the popover stays open.
			document.querySelector<HTMLButtonElement>('[data-filter-info="lcd3x"]')!.click();
			const escapeDialog = document.querySelector<HTMLButtonElement>(
				'.dialog-header [aria-label="Close dialog"]'
			)!;
			escapeDialog.dispatchEvent(
				new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
			);
			expect(document.querySelector('.dialog-overlay')).toBeNull();
			expect(widget.isOpen()).toBe(true);

			// Settings syncs external settings into the switches.
			currentSettings = { ...currentSettings, pixelPerfect: true };
			widget.syncSettings();
			const pixelSwitch = Array.from(document.querySelectorAll<HTMLButtonElement>('.switch-row')).find((node) =>
				node.textContent.includes('Crisp pixel scaling')
			)!;
			expect(pixelSwitch.getAttribute('aria-checked')).toBe('true');

			// Escape closes and returns focus to the bar.
			document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' }));
			expect(popover.hidden).toBe(true);
			expect(widget.isOpen()).toBe(false);

			// Light dismiss: pointerdown outside the dock closes without focus theft.
			barButtons[0].click();
			expect(widget.isOpen()).toBe(true);
			document.getElementById('outside')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
			expect(widget.isOpen()).toBe(false);
		} finally {
			widget.dispose();
		}
	});

	it('renderSaves avoids redundant syncs and refreshes visible filters on game change', () => {
		document.body.innerHTML = '<div id="dock"></div><button id="outside" type="button">Outside</button>';
		let settingsReads = 0;
		let filterSystem: 'gba' | 'snes' | null = 'gba';
		const currentSettings: Settings = {
			...DEFAULT_SETTINGS,
			filterGba: 'lcd3x',
			filterSnes: 'zfast-crt',
		};
		const widget = mountUtilityWidget({
			root: document.getElementById('dock') as HTMLElement,
			getSettings: () => {
				settingsReads += 1;
				return currentSettings;
			},
			onSetting: () => {},
			onSaveSlot: () => {},
			onLoadSlot: () => {},
			onExportSlot: async () => null,
			onImportSlot: async () => {},
			onRemoveSlot: async () => {},
			getKeyboardLayout: () => cloneLayout(DEFAULT_LAYOUT),
			onKeyboardLayoutChange: () => {},
			getPadLayoutStore: () => emptyPadStore(),
			onPadLayoutChange: () => {},
			gamepadsEnabled: () => true,
			getFilterSystem: () => filterSystem,
		});

		try {
			const view: SessionView = {
				started: true,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [],
				autoSlot: null,
			};
			const readsAfterMount = settingsReads;
			widget.renderSaves(view, true);
			expect(settingsReads).toBe(readsAfterMount);

			const barButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.utility-btn'));
			barButtons[1].click(); // Saves tab
			const readsOnSavesTab = settingsReads;
			widget.renderSaves({ ...view, paused: true, pausedBy: 'user' }, true);
			expect(settingsReads).toBe(readsOnSavesTab);

			// Filters tab: same-system renderSaves skips redundant sync; system change refreshes selection.
			barButtons[2].click(); // Filters tab
			expect(document.querySelector('[data-filter="lcd3x"]')?.getAttribute('aria-checked')).toBe('true');
			expect(document.querySelector('[data-filter="zfast-crt"]')?.getAttribute('aria-checked')).toBe('false');
			const readsOnFiltersTab = settingsReads;
			widget.renderSaves({ ...view, paused: false }, true);
			expect(settingsReads).toBe(readsOnFiltersTab);

			filterSystem = 'snes';
			widget.renderSaves(view, true);
			expect(document.querySelector('[data-filter="lcd3x"]')?.getAttribute('aria-checked')).toBe('false');
			expect(document.querySelector('[data-filter="zfast-crt"]')?.getAttribute('aria-checked')).toBe('true');
		} finally {
			widget.dispose();
		}
	});

	it('lets users enter a screenshot folder when the host has no native picker', async () => {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const request = vi.fn().mockResolvedValue({ manualEntry: true });
		vi.stubGlobal('orca', { plugin: { request } });
		const lifetime = new AbortController();
		let settings: Settings = { ...DEFAULT_SETTINGS };
		const onSetting = vi.fn((key: keyof Settings, value: Settings[keyof Settings]) => {
			settings = { ...settings, [key]: value };
		});
		const widget = mountUtilityWidget({
			root,
			signal: lifetime.signal,
			getSettings: () => settings,
			onSetting,
			onSaveSlot: () => {},
			onLoadSlot: () => {},
			onExportSlot: async () => null,
			onImportSlot: async () => {},
			onRemoveSlot: async () => {},
			getKeyboardLayout: () => cloneLayout(DEFAULT_LAYOUT),
			onKeyboardLayoutChange: () => {},
			getPadLayoutStore: () => emptyPadStore(),
			onPadLayoutChange: () => {},
			gamepadsEnabled: () => false,
		});
		const overlay = () => document.querySelector<HTMLElement>('.dialog-overlay');
		try {
			root.querySelector<HTMLButtonElement>('.utility-btn[aria-label="Settings"]')!.click();
			const field = root.querySelector<HTMLInputElement>('[data-screenshot-path]')!;
			field.click();
			field.click();
			await vi.waitFor(() => expect(overlay()).not.toBeNull());
			expect(request).toHaveBeenCalledExactlyOnceWith('orcade.screenshot.chooseFolder');
			const input = overlay()!.querySelector<HTMLInputElement>('[aria-label="Folder path"]')!;
			input.value = 'relative/folder';
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			expect(overlay()!.querySelector('[role="alert"]')!.textContent).toContain('absolute path');
			expect(onSetting).not.toHaveBeenCalled();

			input.value = ' ~/Pictures/Game Captures ';
			input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
			await vi.waitFor(() => expect(field.value).toBe('~/Pictures/Game Captures'));
			expect(overlay()).toBeNull();
			expect(onSetting).toHaveBeenCalledExactlyOnceWith('screenshotFolder', '~/Pictures/Game Captures');

			field.click();
			await vi.waitFor(() => expect(overlay()).not.toBeNull());
			expect(overlay()!.querySelector<HTMLInputElement>('[aria-label="Folder path"]')!.value).toBe(
				'~/Pictures/Game Captures'
			);
			overlay()!.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
			await vi.waitFor(() => expect(overlay()).toBeNull());

			let resolveChoice!: (value: { manualEntry: true }) => void;
			request.mockReturnValueOnce(new Promise((resolve) => (resolveChoice = resolve)));
			field.click();
			widget.close();
			root.querySelector<HTMLButtonElement>('.utility-btn[aria-label="Settings"]')!.click();
			resolveChoice({ manualEntry: true });
			await Promise.resolve();
			expect(overlay()).toBeNull();
			expect(onSetting).toHaveBeenCalledTimes(1);

			field.click();
			await vi.waitFor(() => expect(overlay()).not.toBeNull());
			widget.close();
			expect(overlay()).toBeNull();
			root.querySelector<HTMLButtonElement>('.utility-btn[aria-label="Settings"]')!.click();

			field.click();
			await vi.waitFor(() => expect(overlay()).not.toBeNull());
			lifetime.abort();
			expect(overlay()).toBeNull();
			expect(onSetting).toHaveBeenCalledTimes(1);
		} finally {
			widget.dispose();
		}
	});

	it('exports a Nintendo DS slot directly with one button', () => {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const onExportSlot = vi.fn(async () => null);
		const widget = mountUtilityWidget({
			root,
			getSettings: () => DEFAULT_SETTINGS,
			onSetting: () => {},
			onSaveSlot: () => {},
			onLoadSlot: () => {},
			onExportSlot,
			onImportSlot: async () => {},
			onRemoveSlot: async () => {},
			getKeyboardLayout: () => cloneLayout(DEFAULT_LAYOUT),
			onKeyboardLayoutChange: () => {},
			getPadLayoutStore: () => emptyPadStore(),
			onPadLayoutChange: () => {},
			gamepadsEnabled: () => false,
			getFilterSystem: () => 'nds',
		});
		try {
			const view: SessionView = {
				started: true,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
				autoSlot: { slot: 9, savedAt: 43, thumbnail: null, locked: false },
			};
			widget.renderSaves(view, true);
			root.querySelector<HTMLButtonElement>('.utility-btn[aria-label="Saves"]')!.click();
			const savesPanel = root.querySelector('[aria-label="Saves"][role="tabpanel"]')!;
			expect(savesPanel.querySelector('select')).toBeNull();
			expect(savesPanel.querySelectorAll('[data-exp="0"]')).toHaveLength(1);
			savesPanel.querySelector<HTMLButtonElement>('[data-exp="0"]')!.click();
			savesPanel.querySelector<HTMLButtonElement>('[data-exp="9"]')!.click();
			expect(onExportSlot.mock.calls).toEqual([[0], [9]]);
		} finally {
			widget.dispose();
		}
	});

	it('routes confirmed manual slot deletion through onRemoveSlot', async () => {
		const root = document.createElement('div');
		document.body.replaceChildren(root);
		const onRemoveSlot = vi.fn(async () => {});
		const widget = mountUtilityWidget({
			root,
			getSettings: () => DEFAULT_SETTINGS,
			onSetting: () => {},
			onSaveSlot: () => {},
			onLoadSlot: () => {},
			onExportSlot: async () => null,
			onImportSlot: async () => {},
			onRemoveSlot,
			getKeyboardLayout: () => cloneLayout(DEFAULT_LAYOUT),
			onKeyboardLayoutChange: () => {},
			getPadLayoutStore: () => emptyPadStore(),
			onPadLayoutChange: () => {},
			gamepadsEnabled: () => false,
		});
		try {
			widget.renderSaves(
				{
					started: true,
					paused: false,
					pausedBy: null,
					agentBlocked: false,
					slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
					autoSlot: null,
				},
				true
			);
			root.querySelector<HTMLButtonElement>('.utility-btn[aria-label="Saves"]')!.click();
			root.querySelector<HTMLButtonElement>('[data-remove="0"]')!.click();
			await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).not.toBeNull());
			document.querySelector<HTMLButtonElement>('.dialog-footer .btn-destructive')!.click();
			await vi.waitFor(() => expect(onRemoveSlot).toHaveBeenCalledExactlyOnceWith(0));
			await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).toBeNull());
		} finally {
			widget.dispose();
		}
	});
});
