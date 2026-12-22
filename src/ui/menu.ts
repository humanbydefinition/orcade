// A small popover menu for row actions and sort choices.
import { clamp, el } from './dom';
import { icon, type IconName } from './icons';

/** Definition for a single selectable action row inside a popover menu. */
export type MenuItem = {
	label: string;
	hint?: string | Promise<string>;
	icon?: IconName;
	danger?: boolean;
	disabled?: boolean;
	checked?: boolean;
	onSelect: () => void;
};

/** Handle returned by {@link openMenu} for programmatically closing the menu. */
export type MenuHandle = { close(): void };

let activeClose: ((restoreFocus?: boolean) => void) | null = null;

/**
 * Open a keyboard-navigable popover menu anchored to a trigger element, closing any prior menu.
 *
 * @param anchor Trigger element used to position the menu and restore focus on close.
 * @param items Action rows rendered inside the menu.
 * @param options Optional alignment, accessible label, and callback when the menu closes.
 * @returns Handle with a `close()` method for dismissing the menu.
 */
export function openMenu(
	anchor: HTMLElement,
	items: MenuItem[],
	options: { align?: 'start' | 'end'; label?: string; onClose?: () => void } = {}
): MenuHandle {
	activeClose?.(false);
	document.querySelector('.menu')?.remove();

	const menu = el('div', {
		class: 'menu',
		role: 'menu',
		attrs: { 'aria-label': options.label ?? anchor.getAttribute('aria-label') ?? 'Actions' },
	});

	const buttons: HTMLButtonElement[] = [];
	for (const item of items) {
		const row = el('button', {
			class: `menu-item${item.danger ? ' danger' : ''}`,
			role: 'menuitem',
			attrs: { type: 'button', tabindex: -1, 'aria-disabled': String(Boolean(item.disabled)) },
		});
		row.type = 'button';
		row.disabled = Boolean(item.disabled);
		row.appendChild(
			el('span', { class: 'menu-icon' }, item.icon ? icon(item.icon) : item.checked ? icon('check') : null)
		);
		const copy = el('span', { class: 'menu-copy' });
		copy.appendChild(el('span', { class: 'menu-label', text: item.label }));
		if (item.hint) {
			const hint = el('span', {
				class: 'menu-hint',
				text: typeof item.hint === 'string' ? item.hint : 'Checking…',
			});
			copy.appendChild(hint);
			if (typeof item.hint !== 'string') {
				void item.hint.then(
					(text) => updateHint(text),
					() => updateHint('Status unavailable')
				);
			}
			function updateHint(text: string): void {
				if (!hint.isConnected || !anchor.isConnected) return;
				hint.textContent = text;
				position();
			}
		}
		row.appendChild(copy);
		if (item.checked) row.dataset.checked = 'true';
		row.addEventListener('click', () => {
			close();
			item.onSelect();
		});
		buttons.push(row);
		menu.appendChild(row);
	}

	document.body.appendChild(menu);

	position();

	function position(): void {
		const rect = anchor.getBoundingClientRect();
		const size = menu.getBoundingClientRect();
		const left = options.align === 'end' ? rect.right - size.width : rect.left;
		menu.style.left = `${Math.round(clamp(left, 8, window.innerWidth - size.width - 8))}px`;
		let top = rect.bottom + 6;
		if (top + size.height > window.innerHeight - 8) {
			top = Math.max(8, rect.top - size.height - 6);
		}
		menu.style.top = `${Math.round(top)}px`;
	}

	const focusables = buttons.filter((button) => !button.disabled);
	focusables[0]?.focus();
	let closed = false;

	function close(restoreFocus = true): void {
		if (closed) return;
		closed = true;
		menu.remove();
		document.removeEventListener('pointerdown', onPointerDown, true);
		menu.removeEventListener('keydown', onKeyDown);
		window.removeEventListener('resize', onWindowChange);
		window.removeEventListener('scroll', onWindowChange, true);
		if (activeClose === close) activeClose = null;
		if (restoreFocus && anchor.isConnected) anchor.focus();
		options.onClose?.();
	}

	function onWindowChange(): void {
		close();
	}

	function onPointerDown(event: PointerEvent): void {
		const target = event.target as Node | null;
		if (target && (menu.contains(target) || anchor.contains(target))) return;
		close();
	}

	function onKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
			return;
		}
		if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) return;
		if (event.key === 'Tab') {
			close();
			return;
		}
		event.preventDefault();
		const index = focusables.indexOf(document.activeElement as HTMLButtonElement);
		let next = index;
		if (event.key === 'ArrowDown') next = (index + 1) % focusables.length;
		if (event.key === 'ArrowUp') next = (index - 1 + focusables.length) % focusables.length;
		if (event.key === 'Home') next = 0;
		if (event.key === 'End') next = focusables.length - 1;
		focusables[next]?.focus();
	}

	menu.addEventListener('keydown', onKeyDown);
	document.addEventListener('pointerdown', onPointerDown, true);
	window.addEventListener('resize', onWindowChange);
	window.addEventListener('scroll', onWindowChange, true);
	activeClose = close;

	return { close: () => close() };
}
