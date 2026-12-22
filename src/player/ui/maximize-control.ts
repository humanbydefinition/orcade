// Shared maximize/restore control for the sidebar panel and launcher surface.
import type { PanelLifecycle } from '../../ui/lifecycle';
import { icon } from '../../ui/icons';

/** Configuration for {@link createMaximizeControl}. */
export type MaximizeControlOptions = {
	app: HTMLElement;
	button: HTMLButtonElement;
	lifecycle: PanelLifecycle;
	closeUtilityWidget?: () => void;
	onLayoutChange?: () => void;
};

/** Handle returned by {@link createMaximizeControl}. */
export type MaximizeControl = {
	isMaximized(): boolean;
	setMaximized(value: boolean): void;
	toggle(): void;
};

/**
 * Bind the shared game/library maximize control to a frame's app and button.
 *
 * @param options App root, expand button, lifecycle, and layout callbacks.
 * @returns Controller for reading, setting, and toggling the maximized state.
 */
export function createMaximizeControl(options: MaximizeControlOptions): MaximizeControl {
	let maximized = false;

	function setMaximized(value: boolean): void {
		if (value) options.closeUtilityWidget?.();
		maximized = value;
		options.app.dataset.mode = value ? 'game' : 'normal';
		options.button.replaceChildren(icon(value ? 'minimize' : 'maximize'));
		const label = value ? 'Restore library' : 'Maximise game';
		options.button.setAttribute('aria-label', label);
		options.button.title = label;
		options.onLayoutChange?.();
	}

	options.lifecycle.listen(options.button, 'click', () => setMaximized(!maximized));

	return {
		isMaximized: () => maximized,
		setMaximized,
		toggle: () => setMaximized(!maximized),
	};
}
