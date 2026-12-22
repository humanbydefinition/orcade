// Sidebar panel surface composition: shared player frame + library surface,
// sidebar maximize toggle, search shortcut, and stage resize observation.
import { createLibrarySurface } from './library-player';
import { PanelLifecycle } from '../ui/lifecycle';
import { isTypingTarget, queryPlayerChromeElements } from '../player/ui/chrome';
import { createPlayerFrame } from '../player/frame/frame';
import { createMaximizeControl } from '../player/ui/maximize-control';
import { must } from '../ui/dom';
import { mountStartup } from '../ui/startup';
import { showToast } from '../ui/toast';
import { messageOf } from '../shared/message';

/**
 * Mount the sidebar panel surface into the current document.
 *
 * @returns Disposal callback that tears down the surface and stops its session.
 */
export function mountSidebar(): () => void {
	const app = must<HTMLDivElement>('app');
	const chromeElements = queryPlayerChromeElements('Orcade');
	const expandButton = must<HTMLButtonElement>('expand');
	const tabsElement = must<HTMLDivElement>('system-tabs');
	const searchWrap = must<HTMLDivElement>('search-wrap');
	const toolbarActions = must<HTMLDivElement>('toolbar-actions');
	const listElement = must<HTMLDivElement>('list');
	const nowPlaying = document.querySelector<HTMLElement>('.now-playing') as HTMLElement;
	const libraryElement = document.getElementById('library') as HTMLElement | null;
	const libraryToolbar = document.querySelector<HTMLElement>('.library-toolbar');
	const fileInput = must<HTMLInputElement>('file');
	const folderInput = must<HTMLInputElement>('folder');
	const datInput = document.getElementById('dat') as HTMLInputElement | null;
	const lifecycle = new PanelLifecycle();
	const reveal = mountStartup(app, lifecycle);
	let maximize: ReturnType<typeof createMaximizeControl> | null = null;

	const surface = createLibrarySurface({
		lifecycle,
		elements: {
			app,
			chrome: chromeElements,
			tabsElement,
			searchWrap,
			toolbarActions,
			listElement,
			fileInput,
			folderInput,
			datInput,
			nowPlaying,
			libraryElement,
			libraryToolbar,
		},
		texts: {
			emptyText: 'Add a Game Boy, SNES or Nintendo DS ROM, or a folder of them.',
			emptyButtonLabel: 'Add ROM',
			idleText: 'Press Play. The game runs in this sidebar panel.',
		},
		onVisibleRefresh: 'playtime',
		isMaximized: () => maximize?.isMaximized() ?? false,
	});

	const frame = createPlayerFrame({
		source: 'panel',
		elements: chromeElements,
		lifecycle,
		getActiveSystem: () => surface.getActiveSystem(),
		getActiveBatteryTarget: () => surface.getActiveBatteryTarget(),
		onPlay: () => surface.playActive(),
		onRender: () => surface.renderPlayer(),
		onScheduleStage: () => surface.scheduleStage(),
		onSettingsApplied: (next, keys) => surface.handleSettingsApplied(next, keys),
		onStartFailed: (view, generation) => surface.handleStartFailed(view, generation),
		onVisible: () => surface.handleVisible(),
		isEscapeBlocked: () => maximize?.isMaximized() ?? false,
	});
	surface.attachFrame(frame);

	maximize = createMaximizeControl({
		app,
		button: expandButton,
		lifecycle,
		closeUtilityWidget: () => frame.utilityWidget?.close(false),
		onLayoutChange: () => surface.scheduleStage(),
	});

	async function boot(): Promise<void> {
		surface.buildToolbar();
		await frame.boot();
		if (lifecycle.disposed) return;
		await surface.boot();
		if (lifecycle.disposed) return;

		maximize?.setMaximized(false);
		lifecycle.listen(document, 'keydown', (event) => {
			if (
				event.key === 'Escape' &&
				maximize?.isMaximized() &&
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
				if (surface.focusSearch()) event.preventDefault();
			}
		});

		const resizeObserver = new ResizeObserver(() => surface.scheduleStage());
		resizeObserver.observe(app);
		lifecycle.add(() => resizeObserver.disconnect());
		surface.applyStage();
		reveal();
	}

	void boot().catch((error: unknown) => {
		if (lifecycle.disposed) return;
		showToast(`Orcade could not open the sidebar. ${messageOf(error)}`, { tone: 'error' });
		reveal(true);
	});
	return () => {
		lifecycle.dispose();
		void frame.stopSession();
	};
}
