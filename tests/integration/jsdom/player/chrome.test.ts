// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';
import { createPlayerChrome, queryPlayerChromeElements } from '../../../../src/player/ui/chrome';
import { DEFAULT_SETTINGS, type Settings } from '../../../../src/settings/settings';
import { PLAYER_CHROME_BODY } from '../../../harness/dom-fixtures';
import '../../../setup/jsdom';

describe('player chrome', () => {
	it('renders status, transport states, agent banner, and panel/editor overlays', () => {
		document.body.innerHTML = PLAYER_CHROME_BODY;
		const lifecycle = new PanelLifecycle();
		try {
			const elements = queryPlayerChromeElements('Test');
			let settings: Settings = { ...DEFAULT_SETTINGS };
			const chrome = createPlayerChrome({
				elements,
				lifecycle,
				getSettings: () => settings,
				onUpdateSetting: async (key, value) => {
					settings = { ...settings, [key]: value };
				},
				onVolumeChange: () => {},
				isStarted: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onRestart: () => {},
				onScreenshot: async () => null,
				onStop: () => {},
			});

			// Empty editor state hides resume button.
			chrome.render({
				title: null,
				hasCartridge: false,
				busy: false,
				view: null,
				emptyText: 'Waiting…',
				idleText: 'Press Play.',
			});
			expect(elements.statusElement.textContent).toBe('Idle');
			expect(elements.statusElement.dataset.tone).toBe('neutral');
			expect(elements.resumeButton.hidden).toBe(true);
			expect(elements.overlayElement.classList.contains('hidden')).toBe(false);

			// Conflict overlay in editor surface.
			chrome.render({
				title: 'Metroid',
				hasCartridge: true,
				busy: false,
				view: {
					started: false,
					paused: false,
					pausedBy: null,
					agentBlocked: false,
					slots: [],
					autoSlot: null,
					reason: 'already-playing',
					conflict: { title: 'Metroid', source: 'panel' },
				},
				emptyText: 'Waiting…',
				idleText: 'Press Play.',
				showIdleFailure: true,
			});
			expect(elements.overlayTitle.textContent).toBe('Already playing');
			expect(elements.resumeButton.textContent).toBe('Try again');
			expect(elements.resumeButton.hidden).toBe(false);

			// Playing state hides overlay; agent pause shows agent banner and warning tone.
			chrome.render({
				title: 'Metroid',
				hasCartridge: true,
				busy: false,
				view: {
					started: true,
					paused: true,
					pausedBy: 'agent',
					agentBlocked: true,
					slots: [],
					autoSlot: null,
				},
				emptyText: 'Add ROM',
				emptyButtonLabel: 'Add ROM',
				idleText: 'Press Play.',
			});
			expect(elements.statusElement.textContent).toBe('Agent needs you');
			expect(elements.statusElement.dataset.tone).toBe('warning');
			expect(elements.agentElement.classList.contains('hidden')).toBe(false);
			expect(elements.overlayTitle.textContent).toBe('Agent needs you');
			expect(elements.resumeButton.textContent).toBe('Resume');

			chrome.render({
				title: 'Metroid',
				hasCartridge: true,
				busy: false,
				view: { started: true, paused: false, pausedBy: null, agentBlocked: false, slots: [], autoSlot: null },
				emptyText: 'Add ROM',
				emptyButtonLabel: 'Add ROM',
				idleText: 'Press Play.',
			});
			expect(elements.statusElement.textContent).toBe('Playing');
			expect(elements.statusElement.dataset.tone).toBe('success');
			expect(elements.overlayElement.classList.contains('hidden')).toBe(true);
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows an Open Cores card instead of Play when the selected system core is not ready', () => {
		document.body.innerHTML = PLAYER_CHROME_BODY;
		const lifecycle = new PanelLifecycle();
		try {
			const elements = queryPlayerChromeElements('Test');
			const chrome = createPlayerChrome({
				elements,
				lifecycle,
				getSettings: () => ({ ...DEFAULT_SETTINGS }),
				onUpdateSetting: async () => {},
				onVolumeChange: () => {},
				isStarted: () => false,
				onPlay: () => {},
				onTogglePause: () => {},
				onRestart: () => {},
				onScreenshot: async () => null,
				onStop: () => {},
			});
			const base = {
				title: 'Metroid',
				hasCartridge: true,
				busy: false,
				view: null,
				emptyText: 'Add ROM',
				idleText: 'Press Play.',
			};

			chrome.render({
				...base,
				coreRequirement: { name: 'mGBA', status: 'missing' },
			});
			expect(elements.overlayTitle.textContent).toBe('Metroid');
			expect(elements.overlayText.textContent).toBe(
				"The mGBA core isn't installed.\nInstall it to play this game."
			);
			expect(elements.overlayText.querySelector('code')?.textContent).toBe('mGBA');
			expect(elements.resumeButton.textContent).toBe('Open Cores');
			expect(elements.resumeButton.hidden).toBe(false);
			expect(elements.resumeButton.disabled).toBe(false);

			chrome.render({
				...base,
				coreRequirement: { name: 'Snes9x', status: 'invalid' },
			});
			expect(elements.overlayText.textContent).toBe(
				'The installed Snes9x core is incompatible.\nReplace it to play this game.'
			);
			expect(elements.overlayText.querySelector('code')?.textContent).toBe('Snes9x');
			expect(elements.resumeButton.textContent).toBe('Open Cores');

			chrome.render({
				...base,
				coreRequirement: { name: 'melonDS', status: 'unavailable' },
			});
			expect(elements.overlayText.textContent).toBe(
				'The melonDS core could not be checked.\nOpen Cores to review it.'
			);
			expect(elements.overlayText.querySelector('code')?.textContent).toBe('melonDS');
			expect(elements.resumeButton.textContent).toBe('Open Cores');

			chrome.render({ ...base, coreRequirement: null });
			expect(elements.overlayText.textContent).toBe('Press Play.');
			expect(elements.resumeButton.textContent).toBe('Play');
		} finally {
			lifecycle.dispose();
		}
	});

	it('excludes summary/a on stage click and Space/Tab, and cleans up on dispose', async () => {
		document.body.innerHTML = PLAYER_CHROME_BODY;
		const lifecycle = new PanelLifecycle();
		try {
			const elements = queryPlayerChromeElements('Test');
			const canvas = elements.canvasBox.querySelector('canvas') as HTMLElement;
			let canvasFocuses = 0;
			canvas.focus = () => {
				canvasFocuses += 1;
			};

			let settings: Settings = { ...DEFAULT_SETTINGS, volume: 0.8, fastForward: '1', muteWhenFastForward: true };
			let toggles = 0;
			const volumes: number[] = [];
			const chrome = createPlayerChrome({
				elements,
				lifecycle,
				getSettings: () => settings,
				onUpdateSetting: async (key, value) => {
					settings = { ...settings, [key]: value };
				},
				onVolumeChange: (v) => volumes.push(v),
				isStarted: () => true,
				onPlay: () => {},
				onTogglePause: () => {
					toggles += 1;
				},
				onRestart: () => {},
				onScreenshot: async () => null,
				onStop: () => {},
			});

			// Stage click focuses canvas, except on summary / a / button / input.
			elements.stageElement.dispatchEvent(new Event('click', { bubbles: true }));
			expect(canvasFocuses).toBe(1);
			document.getElementById('stage-summary')!.dispatchEvent(new Event('click', { bubbles: true }));
			document.getElementById('stage-link')!.dispatchEvent(new Event('click', { bubbles: true }));
			expect(canvasFocuses).toBe(1);

			// Space toggles pause on canvas, ignored on summary and a.
			const fireKey = (target: EventTarget, code: string) => {
				const event = new KeyboardEvent('keydown', {
					bubbles: true,
					cancelable: true,
					code,
					metaKey: false,
					ctrlKey: false,
					altKey: false,
					repeat: false,
				});
				target.dispatchEvent(event);
			};
			fireKey(document.getElementById('stage-summary')!, 'Space');
			fireKey(document.getElementById('stage-link')!, 'Space');
			expect(toggles).toBe(0);

			fireKey(canvas, 'Space');
			expect(toggles).toBe(1);

			// Tab cycles fastForward 1 -> 2 -> 4 -> 1 and silences volume when muteWhenFastForward is true.
			expect(chrome.effectiveVolume()).toBe(0.8);
			fireKey(canvas, 'Tab');
			await Promise.resolve();
			expect(settings.fastForward).toBe('2');
			expect(chrome.effectiveVolume()).toBe(0);
			await chrome.cycleFastForward();
			expect(settings.fastForward).toBe('4');
			await chrome.cycleFastForward();
			expect(settings.fastForward).toBe('1');
			expect(chrome.effectiveVolume()).toBe(0.8);

			// Mute toggle silences and restores.
			chrome.toggleMute();
			expect(chrome.effectiveVolume()).toBe(0);
			expect(volumes).toEqual([0]);

			// Disposing lifecycle removes listeners.
			lifecycle.dispose();
			fireKey(canvas, 'Space');
			expect(toggles).toBe(1);
			elements.stageElement.dispatchEvent(new Event('click', { bubbles: true }));
			expect(canvasFocuses).toBe(1);
		} finally {
			lifecycle.dispose();
		}
	});
});
