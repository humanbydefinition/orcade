// The .orcade launcher surface: library in an editor tab with the shared
// maximize control and search shortcut.
import { createLibrarySurface, type LibrarySurface } from './library-player';
import { must } from '../ui/dom';
import { isTypingTarget, type PlayerChromeElements } from '../player/ui/chrome';
import { createMaximizeControl, type MaximizeControl } from '../player/ui/maximize-control';
import type { PanelLifecycle } from '../ui/lifecycle';
import type { PlayerFrame } from '../player/frame/frame';

/** Mount options for the Orcade launcher surface. */
export type LauncherSurfaceOptions = {
	lifecycle: PanelLifecycle;
	frame: PlayerFrame;
	appElement: HTMLElement;
	chromeElements: PlayerChromeElements;
	expandButton: HTMLButtonElement;
	/** Called when the maximize state changes so the frame can gate Escape. */
	onMaximizeChange?: (maximized: boolean) => void;
};

/**
 * Create the library surface used by the `.orcade` launcher tab and bind its
 * maximize, Escape, and search-shortcut controls.
 *
 * @param options Lifecycle, shared player frame, and launcher DOM elements.
 * @returns Created library surface and maximize controller.
 */
export function mountLauncherSurface(options: LauncherSurfaceOptions): {
	surface: LibrarySurface;
	maximize: MaximizeControl;
} {
	const { lifecycle, frame, appElement, chromeElements, expandButton } = options;
	let surface: LibrarySurface | null = null;
	const maximize = createMaximizeControl({
		app: appElement,
		button: expandButton,
		lifecycle,
		closeUtilityWidget: () => frame.utilityWidget?.close(false),
		onLayoutChange: () => {
			surface?.scheduleStage();
			options.onMaximizeChange?.(maximize.isMaximized());
		},
	});
	surface = createLibrarySurface({
		lifecycle,
		elements: {
			app: appElement,
			chrome: chromeElements,
			tabsElement: must<HTMLDivElement>('system-tabs', 'Orcade editor'),
			searchWrap: must<HTMLDivElement>('search-wrap', 'Orcade editor'),
			toolbarActions: must<HTMLDivElement>('toolbar-actions', 'Orcade editor'),
			listElement: must<HTMLDivElement>('list', 'Orcade editor'),
			fileInput: must<HTMLInputElement>('file', 'Orcade editor'),
			folderInput: must<HTMLInputElement>('folder', 'Orcade editor'),
			datInput: document.getElementById('dat') as HTMLInputElement | null,
			nowPlaying: document.querySelector<HTMLElement>('.now-playing'),
			libraryElement: document.getElementById('library'),
			libraryToolbar: document.querySelector<HTMLElement>('.library-toolbar'),
		},
		texts: {
			emptyText: 'Add a Game Boy, SNES or Nintendo DS ROM, or a folder of them.',
			emptyButtonLabel: 'Add ROM',
			idleText: 'Press Play to start the game in this tab.',
		},
		onVisibleRefresh: 'full',
		isMaximized: () => maximize.isMaximized(),
	});
	surface.attachFrame(frame);
	expandButton.hidden = false;
	maximize.setMaximized(false);
	lifecycle.listen(document, 'keydown', (event) => {
		if (
			event.key === 'Escape' &&
			maximize.isMaximized() &&
			!document.querySelector('.dialog-overlay') &&
			!document.querySelector('.menu')
		) {
			maximize.setMaximized(false);
			return;
		}
		if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
		if (
			event.key === '/' &&
			!document.querySelector('.dialog-overlay') &&
			!(frame.lastView?.started && frame.hasBoundaryCode(event.code))
		) {
			if (surface?.focusSearch()) event.preventDefault();
		}
	});
	return { surface, maximize };
}
