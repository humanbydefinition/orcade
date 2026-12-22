// Determinate and indeterminate progress, used by folder scans.
import { el } from './dom';

/** Handle returned by {@link progressBar} for updating progress value and label. */
export type ProgressHandle = {
	element: HTMLDivElement;
	set(value: number | null): void;
	setLabel(text: string): void;
};

/**
 * Create a determinate or indeterminate ARIA progress bar element.
 *
 * @param options Optional initial label text and normalized progress value (`0`–`1`, or `null` for indeterminate).
 * @returns Handle exposing the root element along with `set()` and `setLabel()` updaters.
 */
export function progressBar(options: { label?: string; value?: number | null } = {}): ProgressHandle {
	const label = el('div', { class: 'progress-label', text: options.label ?? '' });
	const fill = el('div', { class: 'progress-fill' });
	const track = el('div', { class: 'progress-track' }, fill);
	const element = el('div', {
		class: 'progress',
		attrs: {
			role: 'progressbar',
			'aria-valuemin': 0,
			'aria-valuemax': 100,
			'aria-label': options.label ?? 'Progress',
		},
	});
	element.append(label, track);

	function set(value: number | null): void {
		const indeterminate = value === null;
		element.dataset.state = indeterminate ? 'indeterminate' : 'determinate';
		if (indeterminate) {
			element.removeAttribute('aria-valuenow');
			fill.style.width = '35%';
			fill.style.transform = '';
			return;
		}
		const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
		element.setAttribute('aria-valuenow', String(percent));
		fill.style.width = '100%';
		fill.style.transform = `scaleX(${percent / 100})`;
	}

	set(options.value ?? null);

	return {
		element,
		set,
		setLabel(text) {
			label.textContent = text;
			element.setAttribute('aria-label', text);
		},
	};
}
