// Transient status messages. Kept to three at a time and announced politely.
import { el } from './dom';
import { iconButton } from './controls';

/** Visual tone and ARIA politeness level for a toast notification. */
export type ToastTone = 'info' | 'success' | 'warning' | 'error';

/** Optional tone, auto-dismiss timeout, and inline action button for {@link showToast}. */
export type ToastOptions = {
	tone?: ToastTone;
	timeout?: number;
	action?: { label: string; onSelect: () => void };
};

const dismissers = new WeakMap<Element, () => void>();

/**
 * Display a transient toast message in `#toast-root`, keeping at most three toasts visible at once.
 *
 * @param message Text message to announce to the user.
 * @param options Optional tone, timeout in milliseconds (`0` disables auto-dismiss), and action button.
 */
export function showToast(message: string, options: ToastOptions = {}): void {
	const root = document.getElementById('toast-root');
	if (!root) return;

	while (root.children.length >= 3) {
		const oldest = root.firstElementChild;
		if (!oldest) break;
		const dismissOldest = dismissers.get(oldest);
		if (dismissOldest) dismissOldest();
		else oldest.remove();
	}

	const tone = options.tone ?? 'info';
	const toast = el('div', {
		class: `toast toast-${tone}`,
		attrs: { role: tone === 'error' ? 'alert' : 'status' },
	});
	toast.appendChild(el('span', { class: 'toast-text', text: message }));

	if (options.action) {
		const action = el('button', { class: 'toast-action', attrs: { type: 'button' } });
		action.type = 'button';
		action.textContent = options.action.label;
		action.addEventListener('click', () => {
			options.action?.onSelect();
			dismiss();
		});
		toast.appendChild(action);
	}

	toast.appendChild(iconButton('x', 'Dismiss message', () => dismiss(), { variant: 'ghost' }));

	let timer: number | undefined;
	function dismiss(): void {
		if (timer !== undefined) window.clearTimeout(timer);
		timer = undefined;
		dismissers.delete(toast);
		toast.remove();
	}
	dismissers.set(toast, dismiss);

	const timeout = options.timeout ?? (tone === 'error' ? 8000 : 4500);
	if (timeout > 0) timer = window.setTimeout(dismiss, timeout);

	root.appendChild(toast);
}
