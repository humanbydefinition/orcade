import type { GameRecord } from '../catalog/types';
import { displayName, formatPlaytime, formatRelativeTime, formatSize } from '../catalog/game-list';
import { systemDef } from '../../shared/systems';
import { badge, iconButton } from '../../ui/controls';
import { el } from '../../ui/dom';
import { icon, type IconName } from '../../ui/icons';

/**
 * Create a neutral sub-row pill with a leading icon and an ellipsizing label.
 *
 * @param iconName Leading Lucide glyph for the segment.
 * @param label Segment text, also used as the label tooltip.
 * @param title Category tooltip for the whole pill.
 * @returns Styled badge element.
 */
function iconPill(iconName: IconName, label: string, title: string): HTMLSpanElement {
	const pill = badge(
		el(
			'span',
			{ class: 'badge-with-icon' },
			icon(iconName, 12),
			el('span', { class: 'badge-label', title: label }, label)
		)
	);
	pill.title = title;
	return pill;
}

/** Callbacks invoked when the user activates a library row or opens its context menu. */
export type LibraryRowActions = {
	play(record: GameRecord): void;
	menu(record: GameRecord, anchor: HTMLElement): void;
};

/** A reusable row whose actions always address its latest cartridge record. */
export class LibraryRow {
	readonly element: HTMLLIElement;
	private readonly main: HTMLButtonElement;
	private readonly menu: HTMLButtonElement;
	private contentSignature = '';
	private labelSuffix = '';
	private active = false;
	private record: GameRecord;

	constructor(record: GameRecord, active: boolean, actions: LibraryRowActions) {
		this.record = record;
		this.element = el('li', { class: 'game-row' });
		this.main = el('button', { class: 'row-main', attrs: { type: 'button' } });
		this.main.type = 'button';
		this.main.addEventListener('click', () => actions.play(this.record));
		this.menu = iconButton('ellipsis', '', (event) => {
			event.stopPropagation();
			actions.menu(this.record, this.menu);
		});
		this.menu.classList.add('row-menu');
		this.element.append(this.main, this.menu);
		this.update(record, active);
	}

	/**
	 * Reconcile the row's DOM and accessibility attributes with the latest game record and active state.
	 *
	 * @param record Latest game record to display.
	 * @param active Whether this cartridge is currently selected in the library.
	 */
	update(record: GameRecord, active: boolean): void {
		this.record = record;
		const played = formatRelativeTime(record.lastPlayedAt);
		const playtimeBucket =
			!Number.isFinite(record.playtimeMs) || record.playtimeMs <= 0 ? -1 : Math.floor(record.playtimeMs / 60_000);
		const name = displayName(record);
		const contentSignature = JSON.stringify([
			record.contentId,
			name,
			record.system,
			record.size,
			played,
			playtimeBucket,
			record.variantLabel,
			record.versionCount,
			record.locations.length,
			record.missing,
			record.favorite,
		]);
		if (contentSignature === this.contentSignature) {
			if (active !== this.active) {
				this.active = active;
				this.element.dataset.active = String(active);
				this.main.setAttribute('aria-label', `${active ? 'Selected: ' : ''}${this.labelSuffix}`);
			}
			return;
		}
		this.contentSignature = contentSignature;
		this.active = active;
		const playtime = formatPlaytime(record.playtimeMs);
		this.labelSuffix = `${name}${record.variantLabel ? `, ${record.variantLabel}` : ''}${playtime ? `, playtime ${playtime}` : ''}`;
		this.element.dataset.id = record.contentId;
		this.element.dataset.active = String(active);
		this.element.dataset.missing = String(record.missing);
		this.main.setAttribute('aria-label', `${active ? 'Selected: ' : ''}${this.labelSuffix}`);
		const tile = el('span', {
			class: 'cart-tile',
			text: systemDef(record.system).short,
			dataset: { system: record.system },
		});
		const text = el('div', { class: 'row-text' });
		const title = el('span', { class: 'row-title', title: name });
		title.appendChild(el('span', { class: 'row-name', text: name }));
		if (record.variantLabel) title.appendChild(badge(record.variantLabel, 'neutral'));
		if ((record.versionCount ?? 1) > 1) title.appendChild(badge(`${record.versionCount} versions`, 'accent'));
		if (record.favorite) {
			const favorite = badge(icon('star', 12), 'neutral');
			favorite.classList.add('badge-favorite');
			favorite.title = 'Favorite';
			favorite.setAttribute('aria-label', 'Favorite');
			favorite.setAttribute('role', 'img');
			title.appendChild(favorite);
		}
		text.appendChild(title);
		const sub = el('span', { class: 'row-sub' });
		if (playtime) sub.appendChild(iconPill('clock', playtime, 'Playtime'));
		if (played) sub.appendChild(iconPill('history', played, 'Last played'));
		if (record.size > 0) {
			// Keep the row-size class so the narrow-panel rule still hides this pill first.
			const sizePill = iconPill('hard-drive', formatSize(record.size), 'File size');
			sizePill.classList.add('row-size');
			sub.appendChild(sizePill);
		}
		if (record.locations.length > 1) sub.appendChild(badge(`${record.locations.length} locations`, 'neutral'));
		if (record.missing) sub.appendChild(badge('Missing', 'danger'));
		text.appendChild(sub);
		this.main.replaceChildren(tile, text);
		const label = `Actions for ${name}`;
		this.menu.setAttribute('aria-label', label);
		this.menu.title = label;
	}

	/**
	 * Patch playtime in place without discarding view-level annotations like `versionCount`.
	 *
	 * @param playtimeMs Updated cumulative playtime in milliseconds.
	 */
	updatePlaytime(playtimeMs: number): void {
		this.update({ ...this.record, playtimeMs }, this.active);
	}
}
