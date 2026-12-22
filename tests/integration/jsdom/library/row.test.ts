import { makeContentRecord } from '../../../harness/content-record';
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import '../../../setup/jsdom';
import type { GameRecord } from '../../../../src/library/catalog/types';
import { LibraryRow } from '../../../../src/library/ui/row';

describe('LibraryRow', () => {
	it('keeps its controls and acts on the latest record', () => {
		const record: GameRecord = {
			...makeContentRecord({ contentId: 'game', system: 'gba', title: 'Game', size: 1024 }),
			locations: [],
			sourceId: 'card',
			relativePath: 'game.gba',
			fileName: 'game.gba',
			missing: false,
			playtimeMs: 0,
		};
		let played: GameRecord | null = null;
		let menuRecord: GameRecord | null = null;
		const row = new LibraryRow(record, false, {
			play: (current) => {
				played = current;
			},
			menu: (current) => {
				menuRecord = current;
			},
		});

		const play = row.element.querySelector<HTMLButtonElement>('.row-main')!;
		const menu = row.element.querySelector<HTMLButtonElement>('.row-menu')!;
		expect(play.getAttribute('aria-label')).toBe('Game');

		const updated = { ...record, customTitle: 'Renamed', favorite: true };
		row.update(updated, true);
		expect(row.element.querySelector('.row-main')).toBe(play);
		expect(row.element.querySelector('.row-menu')).toBe(menu);
		expect(play.getAttribute('aria-label')).toBe('Selected: Renamed');
		expect(menu.getAttribute('aria-label')).toBe('Actions for Renamed');
		expect(row.element.querySelector('.badge-favorite')?.getAttribute('aria-label')).toBe('Favorite');
		expect(row.element.querySelector('.row-title')?.contains(row.element.querySelector('.badge-favorite'))).toBe(
			true
		);

		play.dispatchEvent(new Event('click'));
		menu.dispatchEvent(new Event('click'));
		expect(played).toBe(updated);
		expect(menuRecord).toBe(updated);

		row.update({ ...updated, playtimeMs: 1000 }, true);
		expect(play.getAttribute('aria-label')).toContain('playtime Less than 1 min');

		// Active-only toggles and sub-minute playtime ticks reuse existing row children.
		const titleNode = row.element.querySelector('.row-title');
		row.update({ ...updated, playtimeMs: 1000 }, false);
		expect(row.element.querySelector('.row-title')).toBe(titleNode);
		expect(row.element.dataset.active).toBe('false');
		expect(play.getAttribute('aria-label')?.startsWith('Selected: ')).toBe(false);

		row.update({ ...updated, playtimeMs: 25_000 }, false);
		expect(row.element.querySelector('.row-title')).toBe(titleNode);

		row.update({ ...updated, playtimeMs: 60_000 }, false);
		expect(play.getAttribute('aria-label')).toContain('playtime 1m');

		// updatePlaytime preserves view-level annotations such as versionCount.
		row.update({ ...updated, playtimeMs: 60_000, versionCount: 2 }, true);
		expect(row.element.textContent).toMatch(/2 versions/);

		row.updatePlaytime(180_000);
		expect(row.element.textContent).toMatch(/2 versions/);
		expect(play.getAttribute('aria-label')).toContain('Selected: Renamed');
		expect(play.getAttribute('aria-label')).toContain('playtime 3m');

		// Playtime, size, and last-played render as icon pills in the sub-row.
		expect(row.element.querySelector('.row-sub .row-size')?.textContent).toContain('1 KB');
		row.update({ ...updated, playtimeMs: 180_000, lastPlayedAt: Date.now() }, true);
		const pills = row.element.querySelectorAll('.row-sub .badge-with-icon');
		expect(pills).toHaveLength(3);
		expect(pills[0].querySelector('svg')?.getAttribute('class')).toContain('icon');
		expect(pills[0].textContent).toBe('3m');
		expect(pills[1].textContent).toBe('just now');
		expect(pills[2].textContent).toBe('1 KB');
	});
});
