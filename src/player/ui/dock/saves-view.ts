import type { SessionView } from '../../../session/controller';
import { formatBatterySize, readBatterySaveFile } from '../../../saves/battery-codec';
import { readSaveStateFile } from '../../../saves/state-transfer';
import type { RomSystem } from '../../../shared/systems';
import { AUTO_SLOT, MANUAL_SLOTS } from '../../../saves/slots';
import { button, iconButton } from '../../../ui/controls';
import { openConfirm } from '../../../ui/dialog';
import { el, saveFileBytes } from '../../../ui/dom';
import { openMenu, type MenuHandle } from '../../../ui/menu';
import { showToast } from '../../../ui/toast';

type SlotRow = {
	element: HTMLElement;
	time: HTMLSpanElement;
	save: HTMLButtonElement | null;
	load: HTMLButtonElement | null;
	exp: HTMLButtonElement | null;
	imp: HTMLButtonElement | null;
	remove: HTMLButtonElement | null;
	more?: HTMLButtonElement;
	savedAt: number | null;
	thumbBlob: Blob | null;
	thumbUrl: string | null;
};

/** Action callbacks wired to the manual save slots, auto-save, and battery save controls. */
export type SavesActions = {
	save: (slot: number) => void;
	load: (slot: number) => void;
	exp: (slot: number) => Promise<{ bytes: Uint8Array; fileName: string } | null>;
	imp: (slot: number, data: ArrayBuffer) => Promise<void>;
	remove: (slot: number) => Promise<void>;
	expBattery?: () => Promise<{ bytes: Uint8Array; fileName: string } | null>;
	impBattery?: (data: ArrayBuffer) => Promise<void>;
	getBatterySystem?: () => RomSystem | null;
};

/** Manual save slots per game (the auto-save slot is separate, in the engine). */
type TransferTarget = number | 'battery';

const SLOT_COUNT = MANUAL_SLOTS.length;

function formatTime(at: number | null): string {
	if (!at) return 'empty';
	try {
		return new Date(at).toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
		});
	} catch {
		return 'saved';
	}
}

function isFocusVisible(element: Element): boolean {
	try {
		return element.matches(':focus-visible');
	} catch {
		return false;
	}
}

/**
 * Owns the existing Saves DOM and updates its controls without replacing them.
 * Hovering or keyboard-focusing a saved slot row opens a HoverCard-style
 * preview of its snapshot thumbnail (shadcn/Orca hover-card pattern).
 */
export class SavesView {
	private rows: SlotRow[] | null = null;
	private autoRow: SlotRow | null = null;
	private batteryRow: {
		element: HTMLElement;
		time: HTMLSpanElement;
		exp: HTMLButtonElement;
		imp: HTMLButtonElement;
	} | null = null;
	private empty = false;
	private preview: HTMLDivElement | null = null;
	private previewImg: HTMLImageElement | null = null;
	private previewRow: SlotRow | null = null;
	private slotMenu: MenuHandle | null = null;
	private openTimer: number | undefined;
	private closeTimer: number | undefined;
	private openDelay = 600;
	private closeDelay = 150;

	private readonly fileInput: HTMLInputElement;
	private pendingImportSlot: TransferTarget | null = null;
	private readonly onFileChange = (): void => {
		void this.readImportFile();
	};
	private readonly onKeyDown = (event: KeyboardEvent): void => {
		if (this.previewRow && event.key === 'Escape') this.closePreview();
	};
	private readonly onScroll = (): void => {
		if (this.previewRow) this.closePreview();
	};
	private readonly onResize = (): void => {
		this.closePreview();
	};

	constructor(
		private readonly slots: HTMLElement,
		private readonly note: HTMLElement,
		private readonly actions: SavesActions
	) {
		this.fileInput = document.createElement('input') as HTMLInputElement;
		this.fileInput.type = 'file';
		this.fileInput.hidden = true;
		this.fileInput.addEventListener('change', this.onFileChange);
		slots.appendChild(this.fileInput);
		document.addEventListener('keydown', this.onKeyDown);
		document.addEventListener('scroll', this.onScroll, true);
		document.defaultView?.addEventListener('resize', this.onResize);
	}

	/**
	 * Update slot timestamps, thumbnails, battery-save metadata, and button enabled states in place.
	 *
	 * @param view Latest session snapshot, or `null` when no session is loaded.
	 * @param hasGames Whether the library contains at least one selectable game.
	 */
	render(view: SessionView | null, hasGames: boolean): void {
		if (!view && !hasGames) {
			if (!this.empty) {
				this.dismissOverlays();
				this.slots.replaceChildren(
					el(
						'div',
						{ class: 'empty-state' },
						el('span', { class: 'empty-text', text: 'No cartridge selected.' })
					)
				);
				this.revokeThumbs();
				this.rows = null;
				this.autoRow = null;
				this.batteryRow = null;
				this.empty = true;
			}
			this.note.classList.add('hidden');
			return;
		}
		if (!this.rows || !this.autoRow) this.build();
		const started = Boolean(view?.started);
		for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
			const saved = view?.slots.find((entry) => entry.slot === slot) ?? null;
			const row = this.rows![slot];
			row.savedAt = saved?.savedAt ?? null;
			this.setThumb(row, saved?.thumbnail ?? null);
			const time = formatTime(saved?.savedAt ?? null);
			if (row.time.textContent !== time) row.time.textContent = time;
			if (row.save) row.save.disabled = !started;
			if (row.load) row.load.disabled = !started || !saved?.savedAt;
			if (row.exp) row.exp.disabled = !saved?.savedAt;
			if (row.imp) row.imp.disabled = !started;
			if (row.remove) row.remove.disabled = !saved?.savedAt || Boolean(saved?.locked);
			if (row.more) row.more.disabled = !started && !saved?.savedAt;
			this.refreshPreview(row);
		}
		if (this.autoRow) {
			if (this.autoRow.load) this.autoRow.load.disabled = !view?.started || !view?.autoSlot?.savedAt;
			if (this.autoRow.exp) this.autoRow.exp.disabled = !view?.autoSlot?.savedAt;
			if (this.autoRow.imp) this.autoRow.imp.disabled = !view?.started;
			this.autoRow.savedAt = view?.autoSlot?.savedAt ?? null;
			this.setThumb(this.autoRow, view?.autoSlot?.thumbnail ?? null);
			const autoTime = formatTime(view?.autoSlot?.savedAt ?? null);
			if (this.autoRow.time.textContent !== autoTime) this.autoRow.time.textContent = autoTime;
			this.refreshPreview(this.autoRow);
		}
		if (this.batteryRow) {
			const info = view?.batterySave ?? null;
			const supported = info?.supported !== false;
			const sizeText = info && info.size > 0 ? formatBatterySize(info.size) : '';
			const timeText = info?.savedAt ? formatTime(info.savedAt) : '';
			const detail = !started
				? 'empty'
				: !supported
					? 'not used'
					: sizeText && timeText
						? `${sizeText} · ${timeText}`
						: sizeText || 'empty';
			if (this.batteryRow.time.textContent !== detail) this.batteryRow.time.textContent = detail;
			this.batteryRow.exp.disabled = !started || !supported || !this.actions.expBattery;
			this.batteryRow.imp.disabled = !started || !supported || !this.actions.impBattery;
		}
		const note = view?.error ?? '';
		if (this.note.textContent !== note) this.note.textContent = note;
		this.note.classList.toggle('hidden', !note);
	}

	private createTransferButtons(
		target: TransferTarget,
		exportTitle: string,
		importTitle: string
	): { exp: HTMLButtonElement; imp: HTMLButtonElement } {
		const exp = button({
			label: 'Export',
			title: exportTitle,
			onClick: () => {
				void this.exportTarget(target);
			},
		});
		const imp = button({
			label: 'Import',
			title: importTitle,
			onClick: () => this.beginImport(target),
		});
		if (target === 'battery') {
			exp.dataset.batteryExp = 'true';
			imp.dataset.batteryImp = 'true';
		} else {
			exp.dataset.exp = String(target);
			imp.dataset.imp = String(target);
		}
		return { exp, imp };
	}

	private build(): void {
		const rows: SlotRow[] = [];
		const manual = el('div', { class: 'slots-manual' });
		for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
			const row = el('div', { class: 'slot' });
			row.appendChild(el('span', { class: 'slot-label', text: `Slot ${slot + 1}` }));
			const time = el('span', { class: 'slot-time' });
			const save = button({ label: 'Save', onClick: () => this.actions.save(slot) });
			const load = button({ label: 'Load', onClick: () => this.actions.load(slot) });
			const { exp, imp } = this.createTransferButtons(
				slot,
				'Download this slot as a state file',
				'Import a compatible save state into this slot'
			);
			const remove = iconButton(
				'trash',
				`Delete save state in Slot ${slot + 1}`,
				() => {
					void this.confirmRemove(slot);
				},
				{ variant: 'danger', size: 'icon' }
			);
			remove.classList.add('slot-delete');
			for (const control of [exp, imp, remove]) control.classList.add('slot-secondary');
			save.dataset.save = String(slot);
			load.dataset.load = String(slot);
			remove.dataset.remove = String(slot);
			const more = iconButton(
				'ellipsis',
				`More actions for Slot ${slot + 1}`,
				() => {
					if (more.getAttribute('aria-expanded') === 'true') {
						this.slotMenu?.close();
						return;
					}
					this.closePreview();
					this.slotMenu = openMenu(
						more,
						[
							{ label: 'Export', icon: 'download', disabled: exp.disabled, onSelect: () => exp.click() },
							{ label: 'Import', icon: 'upload', disabled: imp.disabled, onSelect: () => imp.click() },
							{
								label: 'Delete',
								icon: 'trash',
								danger: true,
								disabled: remove.disabled,
								onSelect: () => remove.click(),
							},
						],
						{
							align: 'end',
							onClose: () => {
								more.setAttribute('aria-expanded', 'false');
								this.slotMenu = null;
							},
						}
					);
					more.setAttribute('aria-expanded', 'true');
				},
				{ variant: 'default' }
			);
			more.classList.add('slot-more');
			more.setAttribute('aria-haspopup', 'menu');
			more.setAttribute('aria-expanded', 'false');
			row.append(time, el('div', { class: 'slot-actions' }, save, load, exp, imp, remove, more));
			manual.appendChild(row);
			const slotRow: SlotRow = {
				element: row,
				time,
				save,
				load,
				exp,
				imp,
				remove,
				more,
				savedAt: null,
				thumbBlob: null,
				thumbUrl: null,
			};
			rows.push(slotRow);
			this.watchRow(slotRow);
		}
		const auto = el('div', { class: 'slot auto' });
		auto.appendChild(el('span', { class: 'slot-label', text: 'Auto' }));
		const autoTime = el('span', { class: 'slot-time' });
		// The auto slot is written by the system; Load is the manual recovery
		// action (rewind to the last auto-save without restarting the session).
		const load = button({ label: 'Load', onClick: () => this.actions.load(AUTO_SLOT) });
		load.dataset.load = '9';
		const { exp: autoExp, imp: autoImp } = this.createTransferButtons(
			9,
			'Download the auto-save as a state file',
			'Import a compatible save state into the auto slot'
		);
		auto.append(autoTime, el('div', { class: 'slot-actions' }, load, autoExp, autoImp));
		this.autoRow = {
			element: auto,
			time: autoTime,
			save: null,
			load,
			exp: autoExp,
			imp: autoImp,
			remove: null,
			savedAt: null,
			thumbBlob: null,
			thumbUrl: null,
		};
		this.watchRow(this.autoRow);
		const battery = el('div', { class: 'slot auto battery' });
		battery.appendChild(el('span', { class: 'slot-label', text: 'Battery' }));
		const batteryTime = el('span', { class: 'slot-time' });
		const { exp: batteryExp, imp: batteryImp } = this.createTransferButtons(
			'battery',
			'Download the portable in-game battery save (.sav / .srm)',
			'Import a portable in-game battery save (.sav or .srm)'
		);
		battery.append(batteryTime, el('div', { class: 'slot-actions' }, batteryExp, batteryImp));
		this.batteryRow = { element: battery, time: batteryTime, exp: batteryExp, imp: batteryImp };
		this.slots.replaceChildren(battery, auto, manual, this.fileInput);
		this.rows = rows;
		this.empty = false;
	}

	private async confirmRemove(slot: number): Promise<void> {
		const confirmed = await openConfirm({
			title: `Delete save state in Slot ${slot + 1}?`,
			description: `This permanently deletes the save state in Slot ${slot + 1}. This cannot be undone.`,
			confirmLabel: 'Delete',
			danger: true,
		});
		if (!confirmed) return;
		this.closePreview();
		try {
			await this.actions.remove(slot);
		} catch (error) {
			this.note.textContent = error instanceof Error ? error.message : 'The save state could not be deleted.';
			this.note.classList.remove('hidden');
		}
	}

	private async exportTarget(target: TransferTarget): Promise<void> {
		const out = target === 'battery' ? await this.actions.expBattery?.() : await this.actions.exp(target);
		if (!out) return;
		const label = target === 'battery' ? 'Battery save' : 'State';
		try {
			const status = await saveFileBytes(out.bytes, out.fileName, 'application/octet-stream');
			if (status === 'saved') showToast(`${label} exported — ${out.fileName}`, { tone: 'success' });
			else if (status === 'downloaded') showToast(`${label} downloaded — ${out.fileName}`, { tone: 'success' });
		} catch {
			this.note.textContent = `The ${label.toLowerCase()} file could not be saved.`;
			this.note.classList.remove('hidden');
		}
	}

	private beginImport(target: TransferTarget): void {
		this.pendingImportSlot = target;
		this.fileInput.accept = target === 'battery' ? '.sav,.srm' : '';
		this.fileInput.value = '';
		this.fileInput.click();
	}

	private async readImportFile(): Promise<void> {
		const slot = this.pendingImportSlot;
		const file = this.fileInput.files?.[0];
		this.pendingImportSlot = null;
		if (slot === null || !file) return;
		try {
			if (slot === 'battery') {
				await this.actions.impBattery?.(
					await readBatterySaveFile(file, this.actions.getBatterySystem?.() ?? undefined)
				);
			} else {
				await this.actions.imp(slot, await readSaveStateFile(file));
			}
		} catch (error) {
			this.note.textContent =
				error instanceof Error
					? error.message
					: slot === 'battery'
						? 'The battery save file could not be read.'
						: 'The state file could not be read.';
			this.note.classList.remove('hidden');
		}
		this.fileInput.value = '';
	}

	private setThumb(row: SlotRow, blob: Blob | null): void {
		if (row.thumbBlob === blob) return;
		if (row.thumbUrl) URL.revokeObjectURL(row.thumbUrl);
		row.thumbBlob = blob;
		row.thumbUrl = blob && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
	}

	private revokeThumbs(): void {
		for (const row of [...(this.rows ?? []), ...(this.autoRow ? [this.autoRow] : [])]) {
			if (row.thumbUrl) URL.revokeObjectURL(row.thumbUrl);
			row.thumbUrl = null;
			row.thumbBlob = null;
		}
	}

	private watchRow(row: SlotRow): void {
		row.element.addEventListener('pointerenter', () => this.scheduleOpen(row));
		row.element.addEventListener('pointerleave', () => this.scheduleClose());
		row.element.addEventListener('pointerdown', () => this.closePreview());
		row.element.addEventListener('focusin', () => {
			const active = document.activeElement;
			if (active && row.element.contains(active) && isFocusVisible(active)) this.scheduleOpen(row);
		});
		row.element.addEventListener('focusout', (event) => {
			const next = (event as FocusEvent).relatedTarget as Element | null;
			if (!next || !row.element.contains(next)) this.scheduleClose();
		});
	}

	private ensurePreview(): HTMLDivElement {
		if (!this.preview) {
			const img = el('img', { class: 'slot-preview-img', attrs: { alt: '' } });
			this.preview = el('div', { class: 'slot-preview', attrs: { 'aria-hidden': 'true' } }, img);
			this.previewImg = img;
			// The card is not hoverable: entering it dismisses the preview. Only
			// hovering the slot row itself keeps it open.
			this.preview.addEventListener('pointerenter', () => this.closePreview());
			document.body.appendChild(this.preview);
		}
		return this.preview;
	}

	private scheduleOpen(row: SlotRow): void {
		this.cancelClose();
		if (!row.thumbUrl) return;
		globalThis.clearTimeout(this.openTimer);
		if (this.previewRow === row && this.preview && !this.preview.hidden) return;
		this.openTimer = globalThis.setTimeout(() => this.openPreview(row), this.openDelay);
	}

	private scheduleClose(): void {
		globalThis.clearTimeout(this.openTimer);
		if (!this.previewRow) return;
		this.cancelClose();
		this.closeTimer = globalThis.setTimeout(() => this.closePreview(), this.closeDelay);
	}

	private cancelClose(): void {
		globalThis.clearTimeout(this.closeTimer);
	}

	private openPreview(row: SlotRow): void {
		if (!row.thumbUrl || !row.savedAt) return;
		const preview = this.ensurePreview();
		this.previewRow = row;
		if (this.previewImg) this.previewImg.src = row.thumbUrl;
		preview.hidden = false;
		this.placePreview(row);
		if (this.previewImg) {
			this.previewImg.onload = () => {
				if (this.previewRow === row) this.placePreview(row);
			};
		}
	}

	private refreshPreview(row: SlotRow): void {
		if (this.previewRow !== row) return;
		if (!row.thumbUrl || !row.savedAt) {
			this.closePreview();
			return;
		}
		if (this.previewImg && this.previewImg.src !== row.thumbUrl) this.previewImg.src = row.thumbUrl;
		this.placePreview(row);
	}

	private closePreview(): void {
		globalThis.clearTimeout(this.openTimer);
		globalThis.clearTimeout(this.closeTimer);
		this.previewRow = null;
		if (this.preview) this.preview.hidden = true;
	}

	/** Close the slot menu and thumbnail preview when leaving Saves. */
	dismissOverlays(): void {
		this.slotMenu?.close();
		this.closePreview();
	}

	/** Remove global listeners, revoke thumbnail object URLs, and detach the preview card. */
	dispose(): void {
		this.fileInput.removeEventListener('change', this.onFileChange);
		document.removeEventListener('keydown', this.onKeyDown);
		document.removeEventListener('scroll', this.onScroll, true);
		document.defaultView?.removeEventListener('resize', this.onResize);
		this.dismissOverlays();
		this.revokeThumbs();
		this.preview?.remove();
		this.preview = null;
		this.previewImg = null;
	}

	private placePreview(row: SlotRow): void {
		const preview = this.preview;
		if (!preview || preview.hidden) return;
		const target = row.element.getBoundingClientRect();
		const vw = globalThis.innerWidth || document.documentElement.clientWidth;
		const vh = globalThis.innerHeight || document.documentElement.clientHeight;
		const width = preview.offsetWidth || 256;
		const height = preview.offsetHeight || 180;
		const margin = 8;
		const offset = 8;
		let x: number;
		let y: number;
		if (target.width < vw * 0.6) {
			// Two-column row: open toward the panel interior.
			x = target.left < vw / 2 ? target.right + offset : target.left - width - offset;
			y = target.top;
		} else {
			x = target.left;
			y = target.bottom + offset;
			if (y + height > vh - margin) y = target.top - height - offset;
		}
		x = Math.min(Math.max(x, margin), Math.max(margin, vw - width - margin));
		y = Math.min(Math.max(y, margin), Math.max(margin, vh - height - margin));
		preview.style.left = `${x}px`;
		preview.style.top = `${y}px`;
	}
}
