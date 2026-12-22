// A focus-trapped dialog. Used for imports, confirms, renames and source management.
import { el } from './dom';
import { button, iconButton, spinner } from './controls';

/** Configuration for opening a modal dialog via {@link openDialog}. */
export type DialogOptions = {
	title: string;
	/** Optional badge or pill shown next to the dialog title. */
	titleBadge?: Node;
	description?: string;
	body?: Node;
	confirmLabel?: string;
	cancelLabel?: string;
	danger?: boolean;
	dismissible?: boolean;
	onConfirm?: () => void | Promise<void>;
	onCancel?: () => void;
	onClose?: () => void;
};

/** Handle for an open modal dialog returned by {@link openDialog}. */
export type DialogHandle = {
	element: HTMLDivElement;
	body: HTMLDivElement;
	close(): void;
};

let openCount = 0;

function focusables(root: HTMLElement): HTMLElement[] {
	return Array.from(
		root.querySelectorAll<HTMLElement>(
			'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
		)
	).filter((node) => node.offsetParent !== null);
}

/**
 * Open a focus-trapped modal dialog with optional async confirm handling and error display.
 *
 * @param options Dialog content, button labels, dismissal behavior, and lifecycle callbacks.
 * @returns Handle providing the overlay element, body container, and `close()` method.
 */
export function openDialog(options: DialogOptions): DialogHandle {
	const previous = document.activeElement as HTMLElement | null;
	const dismissible = options.dismissible !== false;
	let busy = false;
	let closed = false;

	const root = document.getElementById('dialog-root') ?? document.body;
	const titleId = `dialog-title-${++openCount}`;

	const body = el('div', { class: 'dialog-body' });
	if (options.body) body.appendChild(options.body);

	const description = el('p', {
		class: 'dialog-description',
		text: options.description ?? '',
	});
	description.hidden = !options.description;

	const error = el('p', { class: 'dialog-error', attrs: { role: 'alert' } });
	error.hidden = true;

	const cancelButton = button({
		label: options.cancelLabel ?? 'Cancel',
		variant: 'ghost',
		size: 'lg',
		onClick: () => dismiss(),
	});
	const confirmButton = button({
		label: options.confirmLabel ?? 'Continue',
		variant: options.danger ? 'destructive' : 'primary',
		size: 'lg',
		onClick: () => void confirm(),
	});
	confirmButton.hidden = !options.confirmLabel && !options.onConfirm;

	const footer = el('div', { class: 'dialog-footer' }, cancelButton, confirmButton);

	const dialog = el('div', {
		class: 'dialog',
		role: 'dialog',
		attrs: { 'aria-modal': 'true', 'aria-labelledby': titleId },
	});
	const header = el('div', { class: 'dialog-header' });
	const heading = el(
		'h2',
		{ class: 'dialog-title', id: titleId },
		options.title,
		options.titleBadge ? el('span', { class: 'dialog-title-badge' }, options.titleBadge) : null
	);
	header.appendChild(heading);
	header.appendChild(iconButton('x', 'Close dialog', () => dismiss(), { variant: 'ghost' }));

	dialog.append(header, description, body, error, footer);

	const overlay = el('div', { class: 'dialog-overlay', attrs: { 'data-state': 'open' } }, dialog);
	overlay.addEventListener('pointerdown', (event) => {
		if (event.target === overlay) dismiss();
	});

	function onKeyDown(event: KeyboardEvent): void {
		const overlays = document.querySelectorAll('.dialog-overlay');
		if (overlays[overlays.length - 1] !== overlay) return;
		if (event.key === 'Escape' && dismissible && !busy) {
			event.preventDefault();
			// Escape acts on the top layer only: keep bubble-phase handlers
			// underneath (e.g. the utility popover) from also closing.
			event.stopPropagation();
			dismiss();
			return;
		}
		if (event.key !== 'Tab') return;
		const list = focusables(dialog);
		if (list.length === 0) return;
		const first = list[0];
		const last = list[list.length - 1];
		if (!dialog.contains(document.activeElement)) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		} else if (event.shiftKey && document.activeElement === first) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	function close(): void {
		if (closed) return;
		closed = true;
		overlay.remove();
		document.removeEventListener('keydown', onKeyDown, true);
		options.onClose?.();
		if (previous?.isConnected) previous.focus();
	}

	function dismiss(): void {
		if (!dismissible || busy || closed) return;
		options.onCancel?.();
		close();
	}

	async function confirm(): Promise<void> {
		if (busy) return;
		try {
			const result = options.onConfirm?.();
			if (!(result instanceof Promise)) {
				close();
				return;
			}
			busy = true;
			const label = confirmButton.querySelector('.btn-label');
			const original = label?.textContent ?? '';
			confirmButton.disabled = true;
			cancelButton.disabled = true;
			confirmButton.replaceChildren(spinner(), el('span', { class: 'btn-label', text: 'Working…' }));
			error.hidden = true;
			try {
				await result;
			} catch (failure) {
				busy = false;
				error.textContent = failure instanceof Error ? failure.message : String(failure);
				error.hidden = false;
				confirmButton.disabled = false;
				cancelButton.disabled = false;
				confirmButton.replaceChildren(el('span', { class: 'btn-label', text: original || 'Retry' }));
				return;
			}
			busy = false;
			close();
		} catch (failure) {
			error.textContent = failure instanceof Error ? failure.message : String(failure);
			error.hidden = false;
		}
	}

	root.appendChild(overlay);
	document.addEventListener('keydown', onKeyDown, true);

	const firstField = Array.from(
		dialog.querySelectorAll<HTMLElement>('.dialog-body input, .dialog-body select, .dialog-body textarea')
	).find((node) => !node.hidden && !node.closest('[hidden]'));
	(firstField ?? (options.onConfirm ? confirmButton : cancelButton)).focus();

	return {
		element: overlay,
		body,
		close,
	};
}

/**
 * Open a modal confirmation dialog and resolve with the user's choice.
 *
 * @param options Dialog title, optional description and cancel button label, confirm button label, and danger styling flag.
 * @returns `true` if confirmed, or `false` if cancelled or dismissed.
 */
export function openConfirm(options: {
	title: string;
	description?: string;
	confirmLabel: string;
	cancelLabel?: string;
	danger?: boolean;
}): Promise<boolean> {
	return new Promise((resolve) => {
		let settled = false;
		openDialog({
			title: options.title,
			description: options.description,
			confirmLabel: options.confirmLabel,
			cancelLabel: options.cancelLabel,
			danger: options.danger,
			onConfirm: () => {
				settled = true;
				resolve(true);
			},
			onClose: () => {
				if (settled) return;
				settled = true;
				resolve(false);
			},
		});
	});
}

/**
 * Open a modal single-line text prompt dialog requiring a non-empty trimmed value.
 *
 * @param options Dialog text, optional input validation, and lifetime signal.
 * @returns Trimmed input string when submitted, or `null` if cancelled or dismissed.
 */
export function openPrompt(options: {
	title: string;
	label: string;
	value?: string;
	confirmLabel?: string;
	placeholder?: string;
	validate?: (value: string) => string | undefined;
	signal?: AbortSignal;
}): Promise<string | null> {
	if (options.signal?.aborted) return Promise.resolve(null);
	return new Promise((resolve) => {
		let settled = false;
		const input = el('input', { class: 'input' });
		input.type = 'text';
		input.value = options.value ?? '';
		input.placeholder = options.placeholder ?? '';
		input.setAttribute('aria-label', options.label);

		const field = el('label', { class: 'field' });
		field.appendChild(el('span', { class: 'field-label', text: options.label }));
		field.appendChild(input);

		const dialog = openDialog({
			title: options.title,
			body: field,
			confirmLabel: options.confirmLabel ?? 'Save',
			onConfirm: () => {
				const value = input.value.trim();
				const error = options.validate?.(value) ?? (value ? undefined : 'Enter a name first.');
				if (error) throw new Error(error);
				settled = true;
				resolve(value);
			},
			onClose: () => {
				options.signal?.removeEventListener('abort', close);
				if (settled) return;
				settled = true;
				resolve(null);
			},
		});
		function close(): void {
			dialog.close();
		}
		options.signal?.addEventListener('abort', close, { once: true });
		input.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter') return;
			event.preventDefault();
			const confirm = dialog.element.querySelector<HTMLButtonElement>('.btn-primary');
			confirm?.click();
		});
		input.select?.();
	});
}
