// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { LIBRARY_SURFACE_BODY } from '../../../harness/dom-fixtures';
import { mountLauncherSurface } from '../../../../src/surfaces/launcher';
import { queryPlayerChromeElements } from '../../../../src/player/ui/chrome';
import type { PlayerFrame } from '../../../../src/player/frame/frame';
import { DEFAULT_SETTINGS } from '../../../../src/settings/settings';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';

function fakeFrame(): PlayerFrame {
	return {
		controller: null,
		lastView: null,
		busy: false,
		settings: { ...DEFAULT_SETTINGS },
		chrome: { render: () => {} },
		utilityWidget: {
			close: vi.fn(),
			renderSaves: () => {},
		},
		playbackGate: {
			begin: () => 1,
			isCurrent: () => true,
		},
		startSession: async () => {},
		stopSession: async () => {},
		isSessionActiveFor: () => false,
		hasBoundaryCode: () => false,
	} as unknown as PlayerFrame;
}

describe('launcher surface', () => {
	beforeEach(() => {
		document.body.innerHTML = `${LIBRARY_SURFACE_BODY}<button id="expand" hidden></button>`;
		vi.stubGlobal('getComputedStyle', () => ({
			display: 'block',
			rowGap: '8px',
			gap: '8px',
			paddingLeft: '0px',
			paddingRight: '0px',
			paddingTop: '0px',
			paddingBottom: '0px',
		}));
		vi.stubGlobal('requestAnimationFrame', () => 1);
		vi.stubGlobal('cancelAnimationFrame', () => {});
	});

	it('shows the expand control and shares maximize state with the frame callback', () => {
		const lifecycle = new PanelLifecycle();
		const app = document.getElementById('app') as HTMLElement;
		const expand = document.getElementById('expand') as HTMLButtonElement;
		const changes: boolean[] = [];
		const frame = fakeFrame();
		try {
			const mounted = mountLauncherSurface({
				lifecycle,
				frame,
				appElement: app,
				chromeElements: queryPlayerChromeElements('Test'),
				expandButton: expand,
				onMaximizeChange: (value) => changes.push(value),
			});
			expect(expand.hidden).toBe(false);
			expect(mounted.maximize.isMaximized()).toBe(false);
			expect(app.dataset.mode).toBe('normal');
			expand.click();
			expect(mounted.maximize.isMaximized()).toBe(true);
			expect(app.dataset.mode).toBe('game');
			expect(expand.getAttribute('aria-label')).toBe('Restore library');
			expect(changes).toEqual([false, true]);
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			expect(mounted.maximize.isMaximized()).toBe(false);
			expect(app.dataset.mode).toBe('normal');
		} finally {
			lifecycle.dispose();
		}
	});
});
