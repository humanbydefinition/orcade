import type { PanelLifecycle } from './lifecycle';

/**
 * Show the startup covers until the initial content is ready.
 * The CSS exit is decorative and never gates input or playback.
 *
 * @param app Root of the sidebar or editor.
 * @param lifecycle Lifetime of the current frame.
 * @returns Function that releases the shell, optionally after a failed boot.
 */
export function mountStartup(app: HTMLElement, lifecycle: PanelLifecycle): (failed?: boolean) => void {
	const status = app.querySelector<HTMLElement>('.startup-status');
	const locked = app.querySelectorAll<HTMLElement>('[data-startup-lock]');
	const loading = setTimeout(() => {
		if (status) status.textContent = 'Opening Orcade…';
	}, 600);
	lifecycle.add(() => clearTimeout(loading));

	return (failed = false) => {
		if (lifecycle.disposed || app.dataset.startup !== 'pending') return;
		clearTimeout(loading);
		for (const node of locked) {
			node.removeAttribute('inert');
			node.removeAttribute('aria-hidden');
			node.removeAttribute('data-startup-lock');
			node.removeAttribute('aria-busy');
		}
		app.dataset.startup = 'ready';
		if (status?.textContent) status.textContent = failed ? '' : 'Orcade is ready.';
	};
}
