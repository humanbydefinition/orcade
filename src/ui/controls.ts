// shadcn-style controls: one visual class per variant, full-row hit targets, and
// role/aria attributes where the native element is not enough.
import { el, type Child } from './dom';
import { icon, type IconName } from './icons';

/** Visual style variant applied to a {@link button} control. */
export type ButtonVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'destructive';

/** Size preset applied to a {@link button} control. */
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

/** Configuration for constructing a styled button via {@link button}. */
export type ButtonOptions = {
	label?: string;
	icon?: IconName;
	variant?: ButtonVariant;
	size?: ButtonSize;
	title?: string;
	ariaLabel?: string;
	disabled?: boolean;
	onClick?: (event: MouseEvent) => void;
};

/**
 * Create a styled `<button type="button">` element with optional icon, label, and click handler.
 *
 * @param options Button label, icon, visual variant, size, accessibility labels, and click callback.
 * @returns Configured button element.
 */
export function button(options: ButtonOptions): HTMLButtonElement {
	const variant = options.variant ?? 'default';
	const size = options.size ?? 'md';
	const classNames = ['btn', `btn-${variant}`, `btn-${size}`];
	if (!options.label && size !== 'icon') classNames.push('btn-icon');

	const node = el('button', {
		class: classNames.join(' '),
		title: options.title,
		attrs: {
			type: 'button',
			'aria-label': options.ariaLabel ?? (options.label ? null : options.title),
		},
	});
	node.type = 'button';
	node.disabled = Boolean(options.disabled);
	if (options.icon) node.appendChild(icon(options.icon, size === 'sm' ? 14 : 16));
	if (options.label) node.appendChild(el('span', { class: 'btn-label', text: options.label }));
	if (options.onClick) node.addEventListener('click', options.onClick);
	return node;
}

/**
 * Create an icon-only button with matching `title` and `aria-label` attributes.
 *
 * @param name Inline icon name to render inside the button.
 * @param label Accessible label and tooltip text for the button.
 * @param onClick Click handler attached to the button.
 * @param options Optional visual variant, size, and disabled overrides.
 * @returns Configured icon button element.
 */
export function iconButton(
	name: IconName,
	label: string,
	onClick: (event: MouseEvent) => void,
	options: { variant?: ButtonVariant; size?: ButtonSize; disabled?: boolean } = {}
): HTMLButtonElement {
	return button({
		icon: name,
		ariaLabel: label,
		title: label,
		size: options.size ?? 'icon',
		variant: options.variant ?? 'ghost',
		disabled: options.disabled,
		onClick,
	});
}

/** Configuration for constructing a toggle switch row via {@link switchRow}. */
export type SwitchOptions = {
	label: string;
	hint?: string;
	checked: boolean;
	disabled?: boolean;
	onChange: (checked: boolean) => void;
};

/**
 * Create a whole-row ARIA switch button where the label is part of the hit target.
 *
 * @param options Switch label, optional hint text, initial state, and change callback.
 * @returns Button element with `role="switch"` and synced `aria-checked` state.
 */
export function switchRow(options: SwitchOptions): HTMLButtonElement {
	const node = el('button', {
		class: 'switch-row',
		attrs: { type: 'button', role: 'switch', 'aria-checked': String(options.checked) },
	});
	node.type = 'button';
	node.disabled = Boolean(options.disabled);
	node.dataset.checked = String(options.checked);

	const copy = el('span', { class: 'switch-copy' });
	copy.appendChild(el('span', { class: 'switch-label', text: options.label }));
	if (options.hint) copy.appendChild(el('span', { class: 'switch-hint', text: options.hint }));
	node.appendChild(copy);

	const track = el('span', { class: 'switch-track', attrs: { 'aria-hidden': 'true' } });
	track.appendChild(el('span', { class: 'switch-thumb' }));
	node.appendChild(track);

	node.addEventListener('click', () => {
		const next = node.getAttribute('aria-checked') !== 'true';
		node.setAttribute('aria-checked', String(next));
		node.dataset.checked = String(next);
		options.onChange(next);
	});
	return node;
}

/** Configuration for constructing a labeled `<select>` row via {@link selectRow}. */
export type SelectRowOptions = {
	label: string;
	value: string;
	options: { value: string; label: string }[];
	onChange: (value: string) => void;
};

/**
 * Frame a native select with the shared trigger styling and decorative chevron.
 *
 * @param select Select control to wrap.
 * @returns The select and its chevron in a shared wrapper.
 */
export function wrapSelect(select: HTMLSelectElement): HTMLSpanElement {
	select.classList.add('select');
	return el('span', { class: 'select-wrap' }, select, icon('chevron-down', 16));
}

/**
 * Create a labeled field row containing a styled native `<select>` control.
 *
 * @param options Row label, initial value, selectable entries, and change callback.
 * @returns Label element wrapping the field caption and select control.
 */
export function selectRow(options: SelectRowOptions): HTMLLabelElement {
	const row = el('label', { class: 'field-row' });
	row.appendChild(el('span', { class: 'field-label', text: options.label }));
	const select = el('select');
	for (const entry of options.options) {
		const option = el('option', { text: entry.label, attrs: { value: entry.value } });
		if (entry.value === options.value) option.selected = true;
		select.appendChild(option);
	}
	select.addEventListener('change', () => options.onChange(select.value));
	row.appendChild(wrapSelect(select));
	return row;
}

/** Semantic color tone applied to a {@link badge} element. */
export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

/**
 * Create a compact status badge element with optional semantic tone styling.
 *
 * @param text Badge text or child node to display.
 * @param tone Semantic color tone class suffix.
 * @returns Styled badge `<span>` element.
 */
export function badge(text: Child, tone: BadgeTone = 'neutral'): HTMLSpanElement {
	// Wrap string labels so a shrinking badge can ellipsize its text (bare
	// text nodes in a flex container clip instead of showing an ellipsis).
	const label =
		typeof text === 'string' || typeof text === 'number'
			? el('span', { class: 'badge-label', title: String(text) }, String(text))
			: text;
	return el('span', { class: `badge badge-${tone}` }, label);
}

/**
 * Create a horizontal visual separator element with `role="separator"`.
 *
 * @returns Separator `<div>` element.
 */
export function separator(): HTMLDivElement {
	return el('div', { class: 'separator', attrs: { role: 'separator' } });
}

/**
 * Create a styled `<kbd>` element representing a keycap or shortcut label.
 *
 * @param text Key label text to display.
 * @returns Styled `<kbd>` element.
 */
export function keycap(text: string): HTMLElement {
	return el('kbd', { class: 'kbd', text });
}

/**
 * Create a decorative `aria-hidden` loading spinner element.
 *
 * @returns Spinner `<span>` element.
 */
export function spinner(): HTMLSpanElement {
	return el('span', { class: 'spinner', attrs: { 'aria-hidden': 'true' } });
}
