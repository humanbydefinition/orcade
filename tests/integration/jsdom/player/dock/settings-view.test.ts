// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	FCEUMM_BUILD_PROMPT,
	MELONDS_BUILD_PROMPT,
	SNES9X_BUILD_PROMPT,
} from '../../../../../src/player/ui/dock/core-build-prompts';
import { renderSettings } from '../../../../../src/player/ui/dock/settings-view';
import { getCoreInstallSummary } from '../../../../../src/emulators/core-availability';
import { openCoresDialogForSystem } from '../../../../../src/player/ui/dock/core-configs';
import { DEFAULT_SETTINGS } from '../../../../../src/settings/settings';
import '../../../../setup/jsdom';

const mgbaCore = vi.hoisted(() => ({
	getMgbaCoreStatus: vi.fn(),
	importMgbaCore: vi.fn(),
	removeMgbaCore: vi.fn(),
}));
vi.mock('../../../../../src/emulators/mgba/core-store', () => mgbaCore);

const snesCore = vi.hoisted(() => ({
	getSnesCoreStatus: vi.fn(),
	importSnesCore: vi.fn(),
	removeSnesCore: vi.fn(),
}));
vi.mock('../../../../../src/emulators/snes/core-store', () => snesCore);

const melondsCore = vi.hoisted(() => ({
	getMelonDsCoreStatus: vi.fn(),
	importMelonDsCore: vi.fn(),
	removeMelonDsCore: vi.fn(),
}));
vi.mock('../../../../../src/emulators/melonds/core-store', () => melondsCore);

const fceummCore = vi.hoisted(() => ({
	getFceummCoreStatus: vi.fn(),
	importFceummCore: vi.fn(),
	removeFceummCore: vi.fn(),
}));
vi.mock('../../../../../src/emulators/fceumm/core-store', () => fceummCore);

function selectFile(dialog: HTMLElement, file: File | null): void {
	const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;
	Object.defineProperty(input, 'files', { configurable: true, value: file ? [file] : [] });
	input.dispatchEvent(new Event('change'));
}

function headerBadge(dialog: HTMLElement): HTMLElement {
	return dialog.querySelector<HTMLElement>('.dialog-header .dialog-title .dialog-status-badge')!;
}

function rowTab(dialog: HTMLElement, id: string): HTMLButtonElement {
	return dialog.querySelector<HTMLButtonElement>(`[role="tab"][data-core="${id}"]`)!;
}

function rowBadge(dialog: HTMLElement, id: string): HTMLElement {
	return dialog.querySelector<HTMLElement>(`[data-core-badge="${id}"]`)!;
}

function selectCore(dialog: HTMLElement, id: string): HTMLElement {
	rowTab(dialog, id).click();
	return dialog.querySelector<HTMLElement>(`[data-core-panel="${id}"]`)!;
}

function openCores(root: HTMLElement): HTMLElement {
	root.querySelector<HTMLButtonElement>('[aria-label="Manage emulator cores"]')!.click();
	return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

describe('settings view', () => {
	beforeEach(() => {
		for (const [status, importFile, remove] of [
			[mgbaCore.getMgbaCoreStatus, mgbaCore.importMgbaCore, mgbaCore.removeMgbaCore],
			[snesCore.getSnesCoreStatus, snesCore.importSnesCore, snesCore.removeSnesCore],
			[melondsCore.getMelonDsCoreStatus, melondsCore.importMelonDsCore, melondsCore.removeMelonDsCore],
			[fceummCore.getFceummCoreStatus, fceummCore.importFceummCore, fceummCore.removeFceummCore],
		] as const) {
			status.mockReset().mockResolvedValue('missing');
			importFile.mockReset().mockResolvedValue(undefined);
			remove.mockReset().mockResolvedValue(undefined);
		}
	});

	it('counts only installed cores in the install summary', async () => {
		mgbaCore.getMgbaCoreStatus.mockResolvedValue('installed');
		snesCore.getSnesCoreStatus.mockResolvedValue('invalid');
		melondsCore.getMelonDsCoreStatus.mockRejectedValueOnce(new Error('storage unavailable'));
		expect(await getCoreInstallSummary()).toEqual({ installed: 1, total: 4, unavailable: 1 });
		for (const status of [
			mgbaCore.getMgbaCoreStatus,
			snesCore.getSnesCoreStatus,
			melondsCore.getMelonDsCoreStatus,
			fceummCore.getFceummCoreStatus,
		]) {
			status.mockResolvedValue('installed');
		}
		expect(await getCoreInstallSummary()).toEqual({ installed: 4, total: 4, unavailable: 0 });
	});

	it('syncs existing controls instead of rebuilding them', () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const firstSwitch = root.querySelector<HTMLButtonElement>('[role="switch"]')!;
		renderSettings(root, { ...DEFAULT_SETTINGS, autoPause: false }, () => {});
		expect(root.querySelector<HTMLButtonElement>('[role="switch"]')).toBe(firstSwitch);
		expect(firstSwitch.getAttribute('aria-checked')).toBe('false');
		expect(root.querySelector('input[type="range"]')).toBeNull();
	});

	it('renders the existing controls and reports their changes', () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		const changes: Array<[string, unknown]> = [];
		const folderActions: string[] = [];
		renderSettings(root, DEFAULT_SETTINGS, (key, value) => {
			changes.push([key, value]);
		});
		const switches = root.querySelectorAll<HTMLButtonElement>('[role="switch"]');
		expect(switches).toHaveLength(8);
		expect(switches[0].getAttribute('aria-checked')).toBe('true');
		switches[0].dispatchEvent(new Event('click'));
		expect(changes[0]).toEqual(['autoPause', false]);
		expect(root.textContent?.includes('Arrows move.')).toBe(false);
		// Game speed is a one-click tab widget, not a select.
		expect(root.querySelector('select[data-speed]')).toBeNull();
		const speed2 = root.querySelector<HTMLButtonElement>('[data-tab="2"]')!;
		speed2.dispatchEvent(new Event('click'));
		expect(changes.at(-1)).toEqual(['fastForward', '2']);
		const latestChanges: Array<[string, unknown]> = [];
		renderSettings(root, { ...DEFAULT_SETTINGS, fastForward: '4' }, (key, value) => {
			latestChanges.push([key, value]);
		});
		expect(root.querySelector('[data-tab="4"]')?.getAttribute('aria-selected')).toBe('true');
		root.querySelector<HTMLButtonElement>('[data-tab="1"]')!.click();
		expect(latestChanges.at(-1)).toEqual(['fastForward', '1']);
		expect(changes.at(-1)?.[0]).toBe('fastForward');
		expect(root.querySelectorAll('.settings-switches .switch-row')).toHaveLength(8);
		expect(
			[...root.querySelectorAll('.settings-fields .field-row > .field-label')].map((node) => node.textContent)
		).toEqual(['Emulator cores', 'Game speed', 'Region priority', 'Screenshot folder']);
		expect([...root.children].map((node) => node.className)).toEqual([
			'settings-fields',
			'separator',
			'settings-switches',
		]);
		expect(root.textContent).toContain('Emulator cores');
		expect(root.querySelector('[aria-label="Manage emulator cores"]')).not.toBeNull();
		expect(root.querySelector('[aria-label="Manage mGBA core"]')).toBeNull();
		const folderDisplay = root.querySelector<HTMLInputElement>('[data-screenshot-path]')!;
		expect(folderDisplay.value).toMatch(/Default: ~\/Pictures\/Orcade/);
		expect(folderDisplay.readOnly).toBe(true);
		expect(root.querySelector<HTMLButtonElement>('[data-screenshot-clear]')!.hidden).toBe(false);
		expect(root.querySelector<HTMLButtonElement>('[data-screenshot-clear]')!.disabled).toBe(true);
		renderSettings(
			root,
			DEFAULT_SETTINGS,
			(key, value) => {
				changes.push([key, value]);
			},
			{
				screenshotFolderLabel: 'My Shots',
				screenshotFolderCustom: true,
				onPickScreenshotFolder: () => {
					folderActions.push('pick');
				},
				onClearScreenshotFolder: () => {
					folderActions.push('clear');
				},
			}
		);
		expect(folderDisplay.value).toBe('My Shots');
		const clear = root.querySelector<HTMLButtonElement>('[data-screenshot-clear]')!;
		expect(clear.hidden).toBe(false);
		expect(clear.disabled).toBe(false);
		clear.dispatchEvent(new Event('click'));
		folderDisplay.dispatchEvent(new Event('click'));
		expect(folderActions).toEqual(['clear', 'pick']);
	});

	it('opens one Cores dialog with a status list and keyboard selection', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const manage = root.querySelector<HTMLButtonElement>('[aria-label="Manage emulator cores"]')!;
		manage.focus();
		manage.click();
		const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
		await vi.waitFor(() => expect(headerBadge(dialog).textContent).toBe('0 of 4 installed'));
		expect(dialog.classList.contains('cores-dialog')).toBe(true);
		expect(dialog.querySelector('.dialog-header .dialog-title')?.textContent).toContain('Cores');
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		expect(tabs).toHaveLength(4);
		expect(tabs.map((tab) => tab.querySelector('.core-name')?.textContent)).toEqual([
			'mGBA',
			'Snes9x',
			'melonDS',
			'FCEUmm',
		]);
		expect(tabs.map((tab) => tab.querySelector('.core-platform')?.textContent)).toEqual([
			'Game Boy / GBC / GBA',
			'SNES',
			'Nintendo DS',
			'NES / Famicom',
		]);
		expect(tabs[0].getAttribute('aria-selected')).toBe('true');
		expect(tabs[0].tabIndex).toBe(0);
		expect(tabs[1].getAttribute('aria-selected')).toBe('false');
		expect(tabs[1].tabIndex).toBe(-1);
		expect(dialog.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="mgba"]')?.hidden).toBe(false);
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="snes"]')?.hidden).toBe(true);
		expect(rowBadge(dialog, 'mgba').textContent).toBe('Not installed');
		expect(rowBadge(dialog, 'snes').dataset.tone).toBe('neutral');

		tabs[0].focus();
		tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(tabs[1].getAttribute('aria-selected')).toBe('true');
		expect(tabs[1].tabIndex).toBe(0);
		expect(tabs[0].tabIndex).toBe(-1);
		expect(document.activeElement).toBe(tabs[1]);
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="snes"]')?.hidden).toBe(false);
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="mgba"]')?.hidden).toBe(true);
		expect(dialog.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);

		tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
		expect(tabs[3].getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tabs[3]);
		tabs[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(tabs[0].getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tabs[0]);
		tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
		expect(tabs[3].getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tabs[3]);
		tabs[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
		expect(tabs[0].getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(tabs[0]);

		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
		expect(document.querySelector('[role="dialog"]')).toBeNull();
		expect(document.activeElement).toBe(manage);
	});

	it('preselects the core for a system when opened from the selected-game card', async () => {
		document.body.innerHTML = '<div id="dialog-root"></div>';
		openCoresDialogForSystem('snes');
		const dialog = document.querySelector<HTMLElement>('.dialog-overlay .dialog')!;
		await vi.waitFor(() => expect(headerBadge(dialog).textContent).toBe('0 of 4 installed'));
		expect(rowTab(dialog, 'snes').getAttribute('aria-selected')).toBe('true');
		expect(rowTab(dialog, 'mgba').getAttribute('aria-selected')).toBe('false');
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="snes"]')?.hidden).toBe(false);
		expect(dialog.querySelector<HTMLElement>('[data-core-panel="mgba"]')?.hidden).toBe(true);
		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
	});

	it('offers the pinned mGBA download and package details, then manages the imported core', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		mgbaCore.importMgbaCore
			.mockRejectedValueOnce(new Error('Unsupported core file. Choose mgba.wasm from mGBA WASM 0.3.1.'))
			.mockImplementationOnce(async () => {
				mgbaCore.getMgbaCoreStatus.mockResolvedValue('installed');
			});
		mgbaCore.removeMgbaCore.mockImplementation(async () => {
			mgbaCore.getMgbaCoreStatus.mockResolvedValue('missing');
		});
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const dialog = openCores(root);
		const panel = dialog.querySelector<HTMLElement>('[data-core-panel="mgba"]')!;
		expect(panel.querySelector('.core-prompt .field-label')?.textContent).toBe('Download the core here:');
		const downloadActions = panel.querySelector<HTMLElement>('.core-prompt-actions')!;
		const download = downloadActions.querySelector<HTMLAnchorElement>('.btn')!;
		expect(download.href).toBe('https://registry.npmjs.org/@wasm-gaming/mgba-wasm/-/mgba-wasm-0.3.1.tgz');
		expect(download.textContent).toBe('Download mGBA WASM 0.3.1');
		expect(download.querySelector('svg.icon')?.getAttribute('aria-hidden')).toBe('true');
		const packageDetails = downloadActions.querySelector<HTMLAnchorElement>('.mgba-core-download')!;
		expect(packageDetails.href).toBe('https://www.npmjs.com/package/@wasm-gaming/mgba-wasm/v/0.3.1');
		expect(packageDetails.textContent).toBe('Package details ↗');
		expect(downloadActions.children).toHaveLength(2);
		const instructions = panel.querySelector('.core-instructions');
		expect(instructions?.textContent).toContain('Extract the archive, then import this file:');
		expect(instructions?.querySelector('code')?.textContent).toBe('package/dist/mgba/mgba.wasm');
		const actions = panel.querySelector('.core-actions')!;
		const divider = actions.nextElementSibling;
		expect(divider?.getAttribute('role')).toBe('separator');
		expect(divider?.nextElementSibling?.classList.contains('core-description')).toBe(true);
		const choose = panel.querySelector<HTMLButtonElement>('[aria-label="Import mGBA core"]')!;
		const remove = panel.querySelector<HTMLButtonElement>('[aria-label="Remove mGBA core"]')!;
		const file = new File(['core'], 'mgba.wasm');
		await vi.waitFor(() => expect(choose.disabled).toBe(false));
		expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		expect(rowBadge(dialog, 'mgba').textContent).toBe('Not installed');
		expect(rowBadge(dialog, 'mgba').dataset.tone).toBe('neutral');
		expect(remove.disabled).toBe(true);
		selectFile(dialog, file);
		await vi.waitFor(() => {
			const error = panel.querySelector<HTMLElement>('.core-message[role="alert"]');
			expect(error?.hidden).toBe(false);
			expect(error?.textContent).toContain('Unsupported core file. Choose mgba.wasm');
			expect(error?.querySelector('svg.icon')?.getAttribute('aria-hidden')).toBe('true');
			expect(error?.querySelector('.core-message-text code')?.textContent).toBe('mgba.wasm');
			expect(error?.previousElementSibling?.classList.contains('core-detail-scroll')).toBe(true);
			expect(choose.disabled).toBe(false);
		});
		expect(remove.disabled).toBe(true);
		selectFile(dialog, file);
		await vi.waitFor(() => {
			expect(remove.disabled).toBe(false);
			expect(panel.querySelector<HTMLElement>('.core-message[role="alert"]')?.hidden).toBe(true);
		});
		expect(mgbaCore.importMgbaCore).toHaveBeenLastCalledWith(file);
		expect(panel.textContent).toContain('Installed · 0.3.1');
		expect(rowBadge(dialog, 'mgba').textContent).toBe('Installed');
		expect(rowBadge(dialog, 'mgba').dataset.tone).toBe('accent');
		expect(headerBadge(dialog).textContent).toBe('1 of 4 installed');
		expect(headerBadge(dialog).dataset.tone).toBe('accent');
		remove.click();
		await vi.waitFor(() => expect(rowBadge(dialog, 'mgba').textContent).toBe('Not installed'));
		expect(panel.textContent).toContain('Not installed');
		expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		expect(remove.disabled).toBe(true);
		expect(mgbaCore.removeMgbaCore).toHaveBeenCalledOnce();
		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
	});

	it('links to the stripped Snes9x build and manages the imported core', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		snesCore.importSnesCore.mockRejectedValueOnce(
			new Error('Unsupported core file. Choose the standalone snes9x.wasm built for Orcade.')
		);
		snesCore.removeSnesCore.mockImplementation(async () => {
			snesCore.getSnesCoreStatus.mockResolvedValue('missing');
		});
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const manage = root.querySelector<HTMLButtonElement>('[aria-label="Manage emulator cores"]')!;
		manage.focus();
		manage.click();
		const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
		const panel = selectCore(dialog, 'snes');
		const source = panel.querySelector('a')!;
		expect(source.href).toBe(
			'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-snes9x-core'
		);
		expect(source.textContent).toBe('Manual build instructions ↗');
		expect(panel.textContent).toContain('Then import this file:');
		expect(panel.querySelector('code')?.textContent).toBe('.orca/core-builds/snes9x/snes9x.wasm');
		expect(dialog.querySelector<HTMLInputElement>('input[type="file"]')?.accept).toBe('.wasm');
		const choose = panel.querySelector<HTMLButtonElement>('[aria-label="Import Snes9x core"]')!;
		const remove = panel.querySelector<HTMLButtonElement>('[aria-label="Remove Snes9x core"]')!;
		await vi.waitFor(() => {
			expect(choose.disabled).toBe(false);
			expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		});
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		expect(rowBadge(dialog, 'snes').textContent).toBe('Not installed');
		expect(rowBadge(dialog, 'snes').dataset.tone).toBe('neutral');
		expect(remove.disabled).toBe(true);
		// Picker cancellation leaves the status unchanged.
		selectFile(dialog, null);
		await Promise.resolve();
		expect(snesCore.importSnesCore).not.toHaveBeenCalled();
		expect(panel.querySelector<HTMLElement>('.core-message[role="alert"]')?.hidden).toBe(true);
		selectFile(dialog, new File(['wasm'], 'bad.wasm'));
		await vi.waitFor(() => {
			const error = panel.querySelector('.core-message[role="alert"]');
			expect(error?.textContent).toContain('Unsupported core file. Choose the standalone snes9x.wasm');
			expect(error?.querySelector('.core-message-text code')?.textContent).toBe('snes9x.wasm');
		});
		expect(remove.disabled).toBe(true);
		// Selecting a valid file after an error, including the same file again, works.
		snesCore.importSnesCore.mockImplementationOnce(async () => {
			snesCore.getSnesCoreStatus.mockResolvedValue('installed');
		});
		selectFile(dialog, new File(['wasm'], 'bad.wasm'));
		await vi.waitFor(() => expect(rowBadge(dialog, 'snes').textContent).toBe('Installed'));
		expect(panel.textContent).toContain('Installed · 0.3.1');
		expect(rowBadge(dialog, 'snes').dataset.tone).toBe('accent');
		expect(headerBadge(dialog).textContent).toBe('1 of 4 installed');
		expect(headerBadge(dialog).dataset.tone).toBe('accent');
		expect(remove.disabled).toBe(false);
		remove.click();
		await vi.waitFor(() => expect(snesCore.removeSnesCore).toHaveBeenCalledOnce());
		await vi.waitFor(() => expect(rowBadge(dialog, 'snes').textContent).toBe('Not installed'));
		expect(panel.textContent).toContain('Not installed');
		expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
		expect(document.activeElement).toBe(manage);
	});

	it('shows an unavailable badge when the status lookup fails', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		mgbaCore.getMgbaCoreStatus.mockRejectedValueOnce(new Error('Storage unavailable.'));
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const dialog = openCores(root);
		await vi.waitFor(() => {
			expect(rowBadge(dialog, 'mgba').textContent).toBe('Unavailable');
			expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		});
		expect(rowBadge(dialog, 'mgba').dataset.tone).toBe('muted');
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		expect(dialog.querySelector('[data-core-panel="mgba"] .core-message[role="alert"]')?.textContent).toContain(
			'Storage unavailable.'
		);
		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
	});

	it('copies the core build prompts and links to manual instructions', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		try {
			renderSettings(root, DEFAULT_SETTINGS, () => {});
			const dialog = openCores(root);
			const panel = selectCore(dialog, 'melonds');
			await vi.waitFor(() => {
				expect(rowBadge(dialog, 'melonds').textContent).toBe('Not installed');
				expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
			});
			expect(headerBadge(dialog).dataset.tone).toBe('neutral');
			expect(rowBadge(dialog, 'melonds').dataset.tone).toBe('neutral');
			const source = panel.querySelector('a')!;
			expect(panel.querySelector('.core-description')?.textContent).toBe('Required to play Nintendo DS games.');
			expect(source.href).toBe(
				'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-melonds-core'
			);
			expect(source.textContent).toBe('Manual build instructions ↗');
			expect(dialog.querySelector('textarea')).toBeNull();
			expect(panel.textContent).toContain('Build prompt for your coding agent');
			const actions = panel.querySelector<HTMLElement>('.core-prompt-actions')!;
			const copy = panel.querySelector<HTMLButtonElement>('[aria-label="Copy melonDS core build prompt"]')!;
			const copyStatus = panel.querySelector<HTMLElement>('.core-prompt [role="status"]')!;
			expect(copy.textContent).toBe('Copy prompt');
			expect(copy.querySelector('svg.icon')).not.toBeNull();
			expect(actions.contains(copy)).toBe(true);
			expect(actions.contains(source)).toBe(true);
			expect(actions.children).toHaveLength(2);
			expect(panel.querySelector('.core-prompt-actions .storage-summary')).toBeNull();
			expect(panel.textContent).toContain('Then import this file:');
			expect(panel.querySelector('.mgba-core-path')?.textContent).toBe('melonds.wasm');
			copy.click();
			await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(MELONDS_BUILD_PROMPT));
			await vi.waitFor(() => expect(copy.hasAttribute('data-copied')).toBe(true));
			expect(copy.textContent).toBe('Prompt copied');
			expect(copy.querySelector('svg.icon path')?.getAttribute('d')).toBe('M4 12l5 5L20 6');
			expect(copyStatus.textContent).toBe('Prompt copied.');
			expect(actions.children).toHaveLength(2);
			expect(panel.querySelector('.core-prompt-actions .storage-summary')).toBeNull();
			const execCommand = vi.fn().mockReturnValue(true);
			Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
			writeText.mockRejectedValueOnce(new Error('denied'));
			copy.click();
			await vi.waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'));
			await vi.waitFor(() => expect(copy.hasAttribute('data-copied')).toBe(true));
			expect(copy.textContent).toBe('Prompt copied');
			expect(copyStatus.textContent).toContain('Prompt copied.');
			expect(dialog.querySelector('textarea')).toBeNull();
			execCommand.mockReturnValue(false);
			writeText.mockRejectedValueOnce(new Error('denied'));
			copy.click();
			await vi.waitFor(() => expect(copy.hasAttribute('data-failed')).toBe(true));
			expect(copy.hasAttribute('data-copied')).toBe(false);
			expect(copy.textContent).toBe("Couldn't copy");
			expect(copyStatus.textContent).toBe('Could not copy the prompt. Use the manual build instructions.');
			expect(actions.children).toHaveLength(2);
			expect(dialog.querySelector('textarea')).toBeNull();

			writeText.mockClear();
			const snesPanel = selectCore(dialog, 'snes');
			snesPanel.querySelector<HTMLButtonElement>('[aria-label="Copy Snes9x core build prompt"]')!.click();
			await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(SNES9X_BUILD_PROMPT));
			dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
			delete (document as unknown as { execCommand?: unknown }).execCommand;
		}
	});

	it('resets melonDS copy feedback after the timeout and restarts it on repeat clicks', async () => {
		vi.useFakeTimers();
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		try {
			renderSettings(root, DEFAULT_SETTINGS, () => {});
			const dialog = openCores(root);
			const panel = selectCore(dialog, 'melonds');
			await vi.advanceTimersByTimeAsync(0);
			const copy = panel.querySelector<HTMLButtonElement>('[aria-label="Copy melonDS core build prompt"]')!;
			const copyStatus = panel.querySelector<HTMLElement>('.core-prompt [role="status"]')!;
			copy.click();
			await vi.advanceTimersByTimeAsync(0);
			expect(copy.textContent).toBe('Prompt copied');
			expect(copy.hasAttribute('data-copied')).toBe(true);
			expect(copyStatus.textContent).toBe('Prompt copied.');
			vi.advanceTimersByTime(2000);
			expect(copy.textContent).toBe('Copy prompt');
			expect(copy.hasAttribute('data-copied')).toBe(false);
			expect(copy.querySelector('svg.icon path')?.getAttribute('d')).toContain('M10 8h10');
			expect(copyStatus.textContent).toBe('');
			copy.click();
			await vi.advanceTimersByTimeAsync(0);
			expect(copyStatus.textContent).toBe('Prompt copied.\u00A0');
			copy.click();
			await vi.advanceTimersByTimeAsync(0);
			expect(copy.textContent).toBe('Prompt copied');
			expect(copyStatus.textContent).toBe('Prompt copied.');
			vi.advanceTimersByTime(1999);
			expect(copy.textContent).toBe('Prompt copied');
			vi.advanceTimersByTime(1);
			expect(copy.textContent).toBe('Copy prompt');
			expect(copyStatus.textContent).toBe('');
			dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
		}
	});

	it('disables duplicate melonDS actions while pending and refreshes from storage', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		melondsCore.getMelonDsCoreStatus.mockResolvedValue('invalid');
		let finish!: () => void;
		const pending = new Promise<void>((resolve) => {
			finish = resolve;
		});
		melondsCore.importMelonDsCore
			.mockRejectedValueOnce(
				new Error('Unsupported core file. Choose melonds.wasm from the pinned DS Anywhere build (53c7c6cb).')
			)
			.mockReturnValueOnce(pending);
		renderSettings(root, DEFAULT_SETTINGS, () => {});
		const dialog = openCores(root);
		const panel = selectCore(dialog, 'melonds');
		await vi.waitFor(() => {
			expect(rowBadge(dialog, 'melonds').textContent).toBe('Incompatible');
			expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
		});
		expect(rowBadge(dialog, 'melonds').dataset.tone).toBe('danger');
		expect(headerBadge(dialog).dataset.tone).toBe('neutral');
		expect(panel.textContent).toContain('Incompatible file');
		const choose = panel.querySelector<HTMLButtonElement>('[aria-label="Import melonDS core"]')!;
		const remove = panel.querySelector<HTMLButtonElement>('[aria-label="Remove melonDS core"]')!;
		const file = new File(['core'], 'melonds.wasm');
		await vi.waitFor(() => expect(choose.disabled).toBe(false));
		expect(remove.disabled).toBe(false);
		selectFile(dialog, file);
		await vi.waitFor(() => {
			const error = panel.querySelector<HTMLElement>('.core-message[role="alert"]');
			expect(error?.hidden).toBe(false);
			expect(error?.textContent).toContain('Unsupported core file. Choose melonds.wasm');
			expect(error?.querySelector('.core-message-text code')?.textContent).toBe('melonds.wasm');
		});
		selectFile(dialog, file);
		await vi.waitFor(() => expect(choose.disabled).toBe(true));
		expect(remove.disabled).toBe(true);
		melondsCore.getMelonDsCoreStatus.mockResolvedValue('installed');
		finish();
		await vi.waitFor(() => expect(remove.disabled).toBe(false));
		expect(choose.disabled).toBe(false);
		expect(panel.textContent).toContain('Installed · 53c7c6cb');
		expect(rowBadge(dialog, 'melonds').textContent).toBe('Installed');
		expect(rowBadge(dialog, 'melonds').dataset.tone).toBe('accent');
		expect(headerBadge(dialog).textContent).toBe('1 of 4 installed');
		expect(headerBadge(dialog).dataset.tone).toBe('accent');
		expect(melondsCore.importMelonDsCore).toHaveBeenCalledWith(file);
		dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
	});

	it('links to the FCEUmm build, copies its prompt, and manages the imported core', async () => {
		document.body.innerHTML = '<div id="settings"></div>';
		const root = document.getElementById('settings')!;
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		try {
			fceummCore.importFceummCore.mockRejectedValueOnce(
				new Error('Unsupported core file. Choose the fceumm.wasm built for Orcade.')
			);
			renderSettings(root, DEFAULT_SETTINGS, () => {});
			const dialog = openCores(root);
			const panel = selectCore(dialog, 'fceumm');
			const source = panel.querySelector('a')!;
			expect(source.href).toBe(
				'https://github.com/humanbydefinition/orcade/blob/main/docs/emulator-cores.md#build-the-fceumm-core'
			);
			expect(source.textContent).toBe('Manual build instructions ↗');
			expect(panel.querySelector('.core-description')?.textContent).toBe(
				'Required to play NES and Famicom cartridge games.'
			);
			expect(panel.textContent).toContain('Then import this file:');
			expect(panel.querySelector('code')?.textContent).toBe('.orca/core-builds/fceumm/fceumm.wasm');
			const choose = panel.querySelector<HTMLButtonElement>('[aria-label="Import FCEUmm core"]')!;
			const remove = panel.querySelector<HTMLButtonElement>('[aria-label="Remove FCEUmm core"]')!;
			await vi.waitFor(() => expect(choose.disabled).toBe(false));
			expect(rowBadge(dialog, 'fceumm').textContent).toBe('Not installed');

			panel.querySelector<HTMLButtonElement>('[aria-label="Copy FCEUmm core build prompt"]')!.click();
			await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(FCEUMM_BUILD_PROMPT));

			const file = new File(['wasm'], 'fceumm.wasm');
			selectFile(dialog, file);
			await vi.waitFor(() => {
				const error = panel.querySelector('.core-message[role="alert"]');
				expect(error?.textContent).toContain('Unsupported core file. Choose the fceumm.wasm built for Orcade.');
				expect(error?.querySelector('.core-message-text code')?.textContent).toBe('fceumm.wasm');
			});
			fceummCore.importFceummCore.mockImplementationOnce(async () => {
				fceummCore.getFceummCoreStatus.mockResolvedValue('installed');
			});
			selectFile(dialog, file);
			await vi.waitFor(() => expect(rowBadge(dialog, 'fceumm').textContent).toBe('Installed'));
			expect(panel.textContent).toContain('Installed · fb919fb6');
			expect(headerBadge(dialog).textContent).toBe('1 of 4 installed');
			fceummCore.removeFceummCore.mockImplementationOnce(async () => {
				fceummCore.getFceummCoreStatus.mockResolvedValue('missing');
			});
			remove.click();
			await vi.waitFor(() => expect(rowBadge(dialog, 'fceumm').textContent).toBe('Not installed'));
			expect(headerBadge(dialog).textContent).toBe('0 of 4 installed');
			dialog.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click();
		} finally {
			delete (navigator as unknown as { clipboard?: unknown }).clipboard;
		}
	});
});
