// A roving-tabindex tab list. Arrow keys move and select, Home/End jump.
import { el } from './dom';
import { icon, type IconName } from './icons';

/** Descriptor for a single tab button in a {@link createTabs} tab list. */
export type TabItem = {
	id: string;
	label: string;
	count?: number;
	icon?: IconName;
};

/** Handle returned by {@link createTabs} for reading the tablist element and updating its items. */
export type TabsHandle = {
	element: HTMLDivElement;
	setItems(items: TabItem[], value?: string): void;
};

/** Configuration for constructing a roving-tabindex tab list via {@link createTabs}. */
export type TabsOptions = {
	label: string;
	items: TabItem[];
	value: string;
	panelId?: string;
	onChange: (id: string) => void;
};

type TabNode = {
	id: string;
	button: HTMLButtonElement;
	iconName: IconName | undefined;
	iconNode: SVGSVGElement | null;
	labelNode: HTMLSpanElement;
	countNode: HTMLSpanElement | null;
};

/**
 * Create an accessible roving-tabindex tab list supporting arrow, Home, and End navigation.
 *
 * @param options Accessible label, initial tab items, active tab ID, optional panel ID, and selection callback.
 * @returns Handle exposing the tablist container and an in-place `setItems()` updater.
 */
export function createTabs(options: TabsOptions): TabsHandle {
	let items = options.items;
	let value = options.value;
	let nodes: TabNode[] = [];

	const element = el('div', {
		class: 'tabs',
		role: 'tablist',
		attrs: { 'aria-label': options.label },
	});

	function syncNode(entry: TabNode, item: TabItem): void {
		const selected = item.id === value;
		if (entry.button.getAttribute('aria-label') !== item.label) {
			entry.button.setAttribute('aria-label', item.label);
		}
		entry.button.setAttribute('aria-selected', String(selected));
		entry.button.tabIndex = selected ? 0 : -1;

		if (entry.iconName !== item.icon) {
			entry.iconNode?.remove();
			entry.iconName = item.icon;
			if (item.icon) {
				entry.iconNode = icon(item.icon, 16);
				entry.button.insertBefore(entry.iconNode, entry.labelNode);
			} else {
				entry.iconNode = null;
			}
		}

		if (entry.labelNode.textContent !== item.label) {
			entry.labelNode.textContent = item.label;
		}

		if (typeof item.count === 'number') {
			const text = String(item.count);
			if (!entry.countNode) {
				entry.countNode = el('span', { class: 'tab-count', text });
				entry.button.appendChild(entry.countNode);
			} else if (entry.countNode.textContent !== text) {
				entry.countNode.textContent = text;
			}
		} else if (entry.countNode) {
			entry.countNode.remove();
			entry.countNode = null;
		}
	}

	function syncSelection(): void {
		for (const entry of nodes) {
			const selected = entry.id === value;
			entry.button.setAttribute('aria-selected', String(selected));
			entry.button.tabIndex = selected ? 0 : -1;
		}
	}

	function rebuild(): void {
		element.replaceChildren();
		nodes = items.map((item) => {
			const selected = item.id === value;
			const tab = el('button', {
				class: 'tab',
				role: 'tab',
				attrs: {
					type: 'button',
					'aria-label': item.label,
					'aria-selected': String(selected),
					'aria-controls': options.panelId ?? null,
					tabindex: selected ? 0 : -1,
				},
				dataset: { tab: item.id },
			});
			tab.type = 'button';
			const iconNode = item.icon ? icon(item.icon, 16) : null;
			if (iconNode) tab.appendChild(iconNode);
			const labelNode = el('span', { class: 'tab-label', text: item.label });
			tab.appendChild(labelNode);
			const countNode =
				typeof item.count === 'number' ? el('span', { class: 'tab-count', text: String(item.count) }) : null;
			if (countNode) tab.appendChild(countNode);
			tab.addEventListener('click', () => select(item.id));
			element.appendChild(tab);
			return {
				id: item.id,
				button: tab,
				iconName: item.icon,
				iconNode,
				labelNode,
				countNode,
			};
		});
	}

	function select(id: string): void {
		if (id === value) return;
		value = id;
		syncSelection();
		options.onChange(id);
	}

	element.addEventListener('keydown', (event) => {
		const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
		if (!keys.includes(event.key)) return;
		event.preventDefault();
		const index = items.findIndex((item) => item.id === value);
		if (index < 0) return;
		let next = index;
		if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
		if (event.key === 'ArrowRight') next = (index + 1) % items.length;
		if (event.key === 'Home') next = 0;
		if (event.key === 'End') next = items.length - 1;
		const id = items[next]?.id;
		if (!id) return;
		select(id);
		nodes[next]?.button.focus();
	});

	rebuild();

	return {
		element,
		setItems(next, selected = value) {
			const nextValue = next.some((item) => item.id === selected) ? selected : (next[0]?.id ?? selected);
			const unchanged =
				value === nextValue &&
				items.length === next.length &&
				items.every(
					(item, index) =>
						item.id === next[index].id &&
						item.label === next[index].label &&
						item.count === next[index].count &&
						item.icon === next[index].icon
				);
			if (unchanged) return;
			const focused = element.contains(document.activeElement);
			const previousValue = value;
			const sameIds = nodes.length === next.length && nodes.every((entry, index) => entry.id === next[index].id);
			items = next;
			value = nextValue;
			if (sameIds) {
				for (let index = 0; index < next.length; index += 1) {
					syncNode(nodes[index], next[index]);
				}
				if (focused && previousValue !== value) {
					nodes.find((entry) => entry.id === value)?.button.focus();
				}
			} else {
				rebuild();
				if (focused) nodes.find((entry) => entry.id === value)?.button.focus();
			}
		},
	};
}
