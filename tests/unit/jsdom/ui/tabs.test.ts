// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import '../../../setup/jsdom';
import { createTabs } from '../../../../src/ui/tabs';

describe('createTabs', () => {
	beforeEach(() => {
		document.body.innerHTML = '<div id="tabs"></div>';
	});

	it('renders icons with an accessible label', () => {
		const tabs = createTabs({
			label: 'Systems',
			items: [
				{ id: 'all', label: 'All', count: 4 },
				{ id: 'favorite', label: 'Favorites', count: 1, icon: 'star' },
			],
			value: 'all',
			onChange: () => {},
		});
		document.getElementById('tabs')!.appendChild(tabs.element);

		const favorite = document.querySelector<HTMLButtonElement>('[data-tab="favorite"]')!;
		expect(favorite.getAttribute('aria-label')).toBe('Favorites');
		expect(favorite.querySelector('svg')).not.toBeNull();
		expect(favorite.textContent).toContain('Favorites');
	});

	it('preserves DOM nodes, icons, and focus across tab switches and matching-ID setItems updates', () => {
		const changes: string[] = [];
		const tabs = createTabs({
			label: 'Systems',
			items: [
				{ id: 'all', label: 'All', count: 4 },
				{ id: 'favorite', label: 'Favorites', count: 1, icon: 'star' },
			],
			value: 'all',
			onChange: (id) => changes.push(id),
		});
		document.getElementById('tabs')!.appendChild(tabs.element);

		const allButton = document.querySelector<HTMLButtonElement>('[data-tab="all"]')!;
		const favoriteButton = document.querySelector<HTMLButtonElement>('[data-tab="favorite"]')!;
		const favoriteSvg = favoriteButton.querySelector('svg')!;

		// Clicking a tab updates selection in place without recreating buttons or SVG icons.
		favoriteButton.focus();
		favoriteButton.click();
		expect(changes).toEqual(['favorite']);
		expect(document.querySelector('[data-tab="all"]')).toBe(allButton);
		expect(document.querySelector('[data-tab="favorite"]')).toBe(favoriteButton);
		expect(favoriteButton.querySelector('svg')).toBe(favoriteSvg);
		expect(favoriteButton.getAttribute('aria-selected')).toBe('true');
		expect(favoriteButton.getAttribute('tabindex')).toBe('0');
		expect(allButton.getAttribute('aria-selected')).toBe('false');
		expect(allButton.getAttribute('tabindex')).toBe('-1');
		expect(document.activeElement).toBe(favoriteButton);

		// setItems with matching IDs updates labels and counts in place while keeping focus.
		tabs.setItems([
			{ id: 'all', label: 'All games', count: 5 },
			{ id: 'favorite', label: 'Starred', count: 2, icon: 'star' },
		]);
		expect(document.querySelector('[data-tab="all"]')).toBe(allButton);
		expect(document.querySelector('[data-tab="favorite"]')).toBe(favoriteButton);
		expect(favoriteButton.querySelector('svg')).toBe(favoriteSvg);
		expect(allButton.querySelector('.tab-label')?.textContent).toBe('All games');
		expect(allButton.querySelector('.tab-count')?.textContent).toBe('5');
		expect(favoriteButton.getAttribute('aria-label')).toBe('Starred');
		expect(favoriteButton.querySelector('.tab-count')?.textContent).toBe('2');
		expect(document.activeElement).toBe(favoriteButton);

		// Arrow key navigation moves selection and focus without recreating buttons.
		tabs.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
		expect(changes).toEqual(['favorite', 'all']);
		expect(document.querySelector('[data-tab="all"]')).toBe(allButton);
		expect(document.activeElement).toBe(allButton);

		// Programmatic selection change via setItems moves focus to the newly selected tab in place.
		tabs.setItems(
			[
				{ id: 'all', label: 'All games' },
				{ id: 'favorite', label: 'Starred', count: 2, icon: 'star' },
			],
			'favorite'
		);
		expect(document.querySelector('[data-tab="all"]')).toBe(allButton);
		expect(allButton.querySelector('.tab-count')).toBeNull();
		expect(document.querySelector('[data-tab="favorite"]')).toBe(favoriteButton);
		expect(favoriteButton.querySelector('svg')).toBe(favoriteSvg);
		expect(document.activeElement).toBe(favoriteButton);

		// Changing tab IDs rebuilds cleanly and keeps focus on the selected tab.
		tabs.setItems(
			[
				{ id: 'favorite', label: 'Starred', icon: 'star' },
				{ id: 'gba', label: 'GBA', count: 3 },
			],
			'gba'
		);
		const gbaButton = document.querySelector<HTMLButtonElement>('[data-tab="gba"]')!;
		expect(gbaButton.getAttribute('aria-selected')).toBe('true');
		expect(document.activeElement).toBe(gbaButton);
	});
});
