// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { SessionView } from '../../../../../src/session/controller';
import { SavesView } from '../../../../../src/player/ui/dock/saves-view';
import '../../../../setup/jsdom';

describe('saves view', () => {
	it('save controls keep their nodes while playback and slot state change', () => {
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const calls: string[] = [];
		const view = new SavesView(slots, note, {
			save: (slot) => calls.push(`save ${slot}`),
			load: (slot) => calls.push(`load ${slot}`),
			exp: async (slot) => {
				calls.push(`export ${slot}`);
				return null;
			},
			imp: async (slot, data) => {
				calls.push(`import ${slot} ${data.byteLength}`);
			},
			remove: async (slot) => {
				calls.push(`remove ${slot}`);
			},
		});
		view.render(null, false);
		expect(slots.textContent).toBe('No cartridge selected.');
		const state: SessionView = {
			started: true,
			paused: false,
			pausedBy: null,
			agentBlocked: false,
			slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
			autoSlot: null,
		};
		view.render(state, true);
		expect(slots.querySelectorAll('.slot')).toHaveLength(10);
		expect(slots.querySelectorAll('.slots-manual .slot')).toHaveLength(8);
		expect(slots.querySelector('.slots-manual')?.contains(slots.querySelector('[data-save="7"]'))).toBe(true);
		expect([...slots.querySelectorAll('.slot-label')].map((node) => node.textContent)).toEqual([
			'Battery',
			'Auto',
			'Slot 1',
			'Slot 2',
			'Slot 3',
			'Slot 4',
			'Slot 5',
			'Slot 6',
			'Slot 7',
			'Slot 8',
		]);
		// No auto-save exists yet, so Auto Load stays disabled.
		expect(slots.querySelector<HTMLButtonElement>('[data-load="9"]')!.disabled).toBe(true);
		const save = slots.querySelector<HTMLButtonElement>('[data-save="0"]')!;
		const load = slots.querySelector<HTMLButtonElement>('[data-load="0"]')!;
		expect(save.disabled).toBe(false);
		expect(load.disabled).toBe(false);
		view.render({ ...state, paused: true, pausedBy: 'user', error: 'Save failed.' }, true);
		expect(slots.querySelector('[data-save="0"]')).toBe(save);
		expect(slots.querySelector('[data-load="0"]')).toBe(load);
		expect(note.textContent).toBe('Save failed.');
		save.dispatchEvent(new Event('click'));
		load.dispatchEvent(new Event('click'));
		expect(calls).toEqual(['save 0', 'load 0']);
		slots.querySelector<HTMLButtonElement>('[data-save="7"]')!.dispatchEvent(new Event('click'));
		expect(calls.at(-1)).toBe('save 7');
		view.render({ ...state, slots: [] }, true);
		expect(slots.querySelector('[data-load="0"]')).toBe(load);
		expect(load.disabled).toBe(true);
		expect(note.classList.contains('hidden')).toBe(true);
		view.dispose();
	});

	it('transfer buttons follow slot state and export calls the action', async () => {
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const calls: string[] = [];
		const view = new SavesView(slots, note, {
			save: () => {},
			load: (slot) => {
				calls.push(`load ${slot}`);
			},
			exp: async (slot) => {
				calls.push(`export ${slot}`);
				return null;
			},
			imp: async (slot, data) => {
				calls.push(`import ${slot} ${data.byteLength}`);
			},
			remove: async (slot) => {
				calls.push(`remove ${slot}`);
			},
			expBattery: async () => {
				calls.push('export battery');
				return null;
			},
			impBattery: async (data) => {
				calls.push(`import battery ${data.byteLength}`);
			},
		});
		const state: SessionView = {
			started: true,
			paused: false,
			pausedBy: null,
			agentBlocked: false,
			slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
			autoSlot: { slot: 9, savedAt: 43, thumbnail: null, locked: false },
			batterySave: { supported: true, size: 32 * 1024, savedAt: null },
		};
		view.render(state, true);
		expect(slots.querySelector<HTMLButtonElement>('[data-exp="0"]')!.disabled).toBe(false);
		expect(slots.querySelector<HTMLButtonElement>('[data-exp="1"]')!.disabled).toBe(true);
		expect(slots.querySelector<HTMLButtonElement>('[data-imp="1"]')!.disabled).toBe(false);
		expect(slots.querySelector<HTMLButtonElement>('[data-load="9"]')!.disabled).toBe(false);
		expect(slots.querySelector<HTMLButtonElement>('[data-exp="9"]')!.disabled).toBe(false);
		expect(slots.querySelector<HTMLButtonElement>('[data-battery-exp="true"]')!.disabled).toBe(false);
		expect(slots.querySelector<HTMLButtonElement>('[data-battery-imp="true"]')!.disabled).toBe(false);
		expect(slots.querySelector('.slot.battery .slot-time')?.textContent).toBe('32 KB');
		slots.querySelector('[data-exp="0"]')!.dispatchEvent(new Event('click'));
		await Promise.resolve();
		expect(calls).toEqual(['export 0']);
		slots.querySelector('[data-exp="9"]')!.dispatchEvent(new Event('click'));
		await Promise.resolve();
		expect(calls).toEqual(['export 0', 'export 9']);
		slots.querySelector('[data-load="9"]')!.dispatchEvent(new Event('click'));
		expect(calls).toEqual(['export 0', 'export 9', 'load 9']);
		slots.querySelector('[data-battery-exp="true"]')!.dispatchEvent(new Event('click'));
		await Promise.resolve();
		expect(calls).toEqual(['export 0', 'export 9', 'load 9', 'export battery']);
		view.render({ ...state, batterySave: { supported: false, size: 0, savedAt: null } }, true);
		expect(slots.querySelector('.slot.battery .slot-time')?.textContent).toBe('not used');
		expect(slots.querySelector<HTMLButtonElement>('[data-battery-exp="true"]')!.disabled).toBe(true);
		expect(slots.querySelector<HTMLButtonElement>('[data-battery-imp="true"]')!.disabled).toBe(true);
		view.render(null, true);
		expect(slots.querySelector<HTMLButtonElement>('[data-load="9"]')!.disabled).toBe(true);
		expect(slots.querySelector<HTMLButtonElement>('[data-imp="0"]')!.disabled).toBe(true);
		expect(slots.querySelector<HTMLButtonElement>('[data-battery-imp="true"]')!.disabled).toBe(true);
		view.dispose();
	});

	it.each([
		{ selector: '[data-imp="0"]', limit: 128 * 1024 * 1024, label: 'save state' },
		{ selector: '[data-battery-imp="true"]', limit: 2 * 1024 * 1024, label: 'battery save' },
	])('rejects an oversized $label before reading it', async ({ selector, limit, label }) => {
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const importFile = vi.fn();
		const read = vi.fn();
		const view = new SavesView(slots, note, {
			save: () => {},
			load: () => {},
			exp: async () => null,
			imp: importFile,
			remove: async () => {},
			impBattery: importFile,
			getBatterySystem: () => 'gba',
		});
		try {
			view.render(
				{
					started: true,
					paused: false,
					pausedBy: null,
					agentBlocked: false,
					slots: [],
					autoSlot: null,
					batterySave: { supported: true, size: 1024, savedAt: null },
				},
				true
			);
			slots.querySelector<HTMLButtonElement>(selector)!.click();
			const input = slots.querySelector('input[type="file"]')!;
			Object.defineProperty(input, 'files', { value: [{ size: limit + 1, arrayBuffer: read }] });
			input.dispatchEvent(new Event('change'));
			await vi.waitFor(() => expect(note.textContent).toContain(`The ${label} file is too large`));
			expect(read).not.toHaveBeenCalled();
			expect(importFile).not.toHaveBeenCalled();
		} finally {
			view.dispose();
		}
	});

	it.each(['inline', 'menu'])('confirms deletion of a saved manual slot from the %s action', async (action) => {
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const remove = vi.fn(async () => {});
		const view = new SavesView(slots, note, {
			save: () => {},
			load: () => {},
			exp: async () => null,
			imp: async () => {},
			remove,
		});
		const state: SessionView = {
			started: true,
			paused: false,
			pausedBy: null,
			agentBlocked: false,
			slots: [
				{ slot: 0, savedAt: 42, thumbnail: null, locked: false },
				{ slot: 1, savedAt: 43, thumbnail: null, locked: true },
			],
			autoSlot: { slot: 9, savedAt: 44, thumbnail: null, locked: false },
		};
		view.render(state, true);
		const rows = slots.querySelectorAll('.slots-manual .slot');
		expect(rows).toHaveLength(8);
		for (const row of rows) {
			const removeButton = row.querySelector<HTMLButtonElement>('[data-remove]');
			expect(removeButton).not.toBeNull();
			expect(row.querySelectorAll('.slot-secondary')?.[2]).toBe(removeButton);
			expect(removeButton!.querySelector('svg.icon')).not.toBeNull();
			expect(removeButton!.classList.contains('btn-danger')).toBe(true);
		}
		const deleteSlot1 = slots.querySelector<HTMLButtonElement>('[data-remove="0"]')!;
		expect(deleteSlot1.disabled).toBe(false);
		expect(deleteSlot1.getAttribute('aria-label')).toBe('Delete save state in Slot 1');
		expect(slots.querySelector<HTMLButtonElement>('[data-remove="1"]')!.disabled).toBe(true);
		expect(slots.querySelector<HTMLButtonElement>('[data-remove="2"]')!.disabled).toBe(true);
		expect(slots.querySelector('.slot.auto [data-remove]')).toBeNull();
		expect(slots.querySelector('.slot.battery [data-remove]')).toBeNull();

		const openDelete = (): void => {
			if (action === 'inline') {
				deleteSlot1.click();
			} else {
				rows[0].querySelector<HTMLButtonElement>('.slot-more')!.click();
				document.querySelector<HTMLButtonElement>('.menu-item.danger')!.click();
			}
		};

		openDelete();
		await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).not.toBeNull());
		expect(document.querySelector('.dialog-title')?.textContent).toBe('Delete save state in Slot 1?');
		expect(document.querySelector('.dialog-description')?.textContent).toContain('Slot 1');
		const confirm = document.querySelector<HTMLButtonElement>('.dialog-footer .btn-destructive')!;
		expect(confirm.textContent).toContain('Delete');
		document.querySelector<HTMLButtonElement>('.dialog-footer .btn-ghost')!.click();
		await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).toBeNull());
		expect(remove).not.toHaveBeenCalled();

		openDelete();
		await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).not.toBeNull());
		document.querySelector<HTMLButtonElement>('.dialog-footer .btn-destructive')!.click();
		await vi.waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith(0));
		await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).toBeNull());
		view.dispose();
	});

	it('reports a failed slot deletion in the saves note', async () => {
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const view = new SavesView(slots, note, {
			save: () => {},
			load: () => {},
			exp: async () => null,
			imp: async () => {},
			remove: async () => {
				throw new Error('Storage denied.');
			},
		});
		view.render(
			{
				started: true,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [{ slot: 0, savedAt: 42, thumbnail: null, locked: false }],
				autoSlot: null,
			},
			true
		);
		slots.querySelector<HTMLButtonElement>('[data-remove="0"]')!.click();
		await vi.waitFor(() => expect(document.querySelector('.dialog-overlay')).not.toBeNull());
		document.querySelector<HTMLButtonElement>('.dialog-footer .btn-destructive')!.click();
		await vi.waitFor(() => expect(note.textContent).toBe('Storage denied.'));
		expect(note.classList.contains('hidden')).toBe(false);
		view.dispose();
	});

	it('hovering a saved slot opens its thumbnail preview, leaving closes it', async () => {
		vi.useFakeTimers();
		const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:thumbnail');
		const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
		document.body.innerHTML = '<div id="slots"></div><div id="note"></div>';
		const slots = document.getElementById('slots')!;
		const note = document.getElementById('note')!;
		const view = new SavesView(slots, note, {
			save: () => {},
			load: () => {},
			exp: async () => null,
			imp: async () => {},
			remove: async () => {},
		});
		const thumbnail = new Blob(['png'], { type: 'image/png' });
		const state: SessionView = {
			started: true,
			paused: false,
			pausedBy: null,
			agentBlocked: false,
			slots: [{ slot: 0, savedAt: 42, thumbnail, locked: false }],
			autoSlot: null,
		};
		view.render(state, true);
		const rows = slots.querySelectorAll('.slots-manual .slot');
		rows[0].dispatchEvent(new Event('pointerenter'));
		await vi.runOnlyPendingTimersAsync();
		const preview = document.querySelector<HTMLDivElement>('.slot-preview')!;
		expect(preview.hidden).toBe(false);
		expect(createObjectURL).toHaveBeenCalledWith(thumbnail);
		expect(preview.querySelector('img')?.getAttribute('src')).toBe('blob:thumbnail');
		expect(preview.querySelector('.slot-preview-caption')).toBeNull();
		preview.dispatchEvent(new Event('pointerenter'));
		await vi.runOnlyPendingTimersAsync();
		expect(preview.hidden).toBe(true);
		// An empty slot never opens a preview.
		rows[1].dispatchEvent(new Event('pointerenter'));
		await vi.runOnlyPendingTimersAsync();
		expect(preview.hidden).toBe(true);
		view.dispose();
		expect(revokeObjectURL).toHaveBeenCalledWith('blob:thumbnail');
		expect(document.querySelector('.slot-preview')).toBeNull();
	});
});
