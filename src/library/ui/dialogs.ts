// Sidebar library dialogs: Sources, Locations, Rename, Remove, and battery-save
// import/export with lifecycle-bound hidden file input cleanup.
import { exportBatteryFileName, readStoredBatterySave } from '../../saves/battery-save';
import { readBatterySaveFile } from '../../saves/battery-codec';
import type { SessionController } from '../../session/controller';
import {
	deleteContents,
	deleteLocation,
	listRomCopySizes,
	putSource,
	removeSource,
	updateContent,
} from '../../storage/indexed-db/catalog';
import type { GameRecord, LibrarySource } from '../catalog/types';
import { isAbort, type LibraryState } from './import-controls';
import { displayName, formatSize } from '../catalog/game-list';
import { openStorageDialog } from './storage-dialog';
import type { PanelLifecycle } from '../../ui/lifecycle';
import { confirmAndImportBatterySave } from '../../player/ui/battery-import';
import { messageOf } from '../../shared/message';
import { SYSTEMS } from '../../shared/systems';
import { badge, button, iconButton } from '../../ui/controls';
import { openConfirm, openDialog, openPrompt } from '../../ui/dialog';
import { el, saveFileBytes } from '../../ui/dom';
import { showToast } from '../../ui/toast';

/** Dependencies and callbacks required to mount the library management dialogs. */
export type LibraryDialogsOptions = {
	state: LibraryState;
	lifecycle: PanelLifecycle;
	datInput: HTMLInputElement | null;
	getController: () => SessionController | null;
	isSessionActiveFor: (contentId: string) => boolean;
	loadRom: (contentId: string) => Promise<ArrayBuffer | null>;
	onStopSession: () => Promise<void>;
	onPickFolder: () => void;
	onRescanSource: (source: LibrarySource) => Promise<void>;
	onClearDatLibrary: () => Promise<void>;
};

/**
 * Create modal dialog controllers for renaming, removing, inspecting locations/sources, and importing or exporting battery saves.
 *
 * @param options Library state, lifecycle handle, and host callbacks for session and source actions.
 * @returns Dialog action handlers bound to the provided library state and lifecycle.
 */
export function createLibraryDialogs(options: LibraryDialogsOptions) {
	const { state, lifecycle } = options;
	let pendingBatteryImportRecord: GameRecord | null = null;
	let batteryInput: HTMLInputElement | null = null;

	lifecycle.add(() => {
		batteryInput?.remove();
		batteryInput = null;
		pendingBatteryImportRecord = null;
	});

	async function renameRecord(record: GameRecord): Promise<void> {
		const value = await openPrompt({
			title: 'Rename cartridge',
			label: 'Display name',
			value: displayName(record),
			confirmLabel: 'Rename',
		});
		if (!value) return;
		const content = await updateContent(record.contentId, (current) => {
			current.customTitle = value === current.title.trim() ? null : value;
		});
		if (!content) return;
		await state.refresh();
		showToast('Renamed.');
	}

	async function removeRecords(records: GameRecord[]): Promise<void> {
		const ids = records.map((record) => record.contentId);
		if (ids.some(options.isSessionActiveFor)) await options.onStopSession();
		const removed = await deleteContents(ids);
		await state.refresh();
		showToast(
			removed.length
				? `Removed ${removed.length} ${removed.length === 1 ? 'game' : 'games'} from the library.`
				: 'The selected games were already removed.'
		);
	}

	async function removeRecord(record: GameRecord): Promise<void> {
		try {
			const sizes = await listRomCopySizes();
			if (lifecycle.disposed) return;
			openDialog({
				title: 'Remove from library?',
				description: `Orcade will remove “${displayName(record)}” from the library. ${copyRemovalDetails(record, sizes)}`,
				confirmLabel: 'Remove game',
				danger: true,
				onConfirm: () => removeRecords([record]),
			});
		} catch (error) {
			showToast(messageOf(error), { tone: 'error' });
		}
	}

	async function showStorage(): Promise<void> {
		try {
			await state.refresh();
			const sizes = await listRomCopySizes();
			if (!lifecycle.disposed) openStorageDialog(state.games, sizes, removeRecords);
		} catch (error) {
			showToast(messageOf(error), { tone: 'error' });
		}
	}

	function copyRemovalDetails(record: GameRecord, sizes: ReadonlyMap<string, number>): string {
		const size = sizes.get(record.contentId);
		const removal = size ? `This deletes its ${formatSize(size)} stored ROM copy. ` : '';
		const warning = size && record.missing ? ' The library copy may be your only copy.' : '';
		return `${removal}Your original files and saves are kept.${warning}`;
	}

	async function showLocations(record: GameRecord): Promise<void> {
		const body = el('div', { class: 'sources' });
		const dialog = openDialog({
			title: `Locations of ${displayName(record)}`,
			description:
				'One game can have the same bytes in several folders. Removing a location does not touch the file.',
			cancelLabel: 'Close',
			body,
		});

		async function removeLocation(locationId: string): Promise<void> {
			const result = await deleteLocation(locationId, record.contentId);
			await state.refresh();
			const current = state.games.find((game) => game.contentId === record.contentId);
			if (!current) {
				dialog.close();
				return;
			}
			render(current);
			if (result === 'changed') {
				showToast('This location now contains another game.', { tone: 'warning' });
				return;
			}
			if (result !== 'last-location') return;
			const sizes = await listRomCopySizes();
			if (!dialog.element.isConnected) return;
			openDialog({
				title: 'Remove the last location?',
				description: `Removing the last location also removes the game from the library. ${copyRemovalDetails(current, sizes)}`,
				confirmLabel: 'Remove location',
				danger: true,
				async onConfirm() {
					if (options.isSessionActiveFor(record.contentId)) await options.onStopSession();
					const removed = await deleteLocation(locationId, record.contentId, true);
					await state.refresh();
					const remaining = state.games.find((game) => game.contentId === record.contentId);
					if (remaining) render(remaining);
					else dialog.close();
					if (removed === 'changed')
						showToast('This location now contains another game.', { tone: 'warning' });
				},
			});
		}

		function render(game: GameRecord): void {
			body.replaceChildren();
			for (const location of game.locations) {
				const source = state.sources.find((entry) => entry.id === location.sourceId);
				const copy = el(
					'div',
					{ class: 'source-copy' },
					el('div', { class: 'source-name', text: location.fileName }),
					el('div', {
						class: 'source-detail',
						text: `${source?.name ?? 'Library'} · ${location.relativePath}`,
					}),
					location.missing ? badge('Missing', 'danger') : null
				);
				const row = el(
					'div',
					{ class: 'source-row' },
					copy,
					iconButton('trash', `Remove ${location.fileName} from the library`, () => {
						void removeLocation(location.id).catch((error) =>
							showToast(messageOf(error), { tone: 'error' })
						);
					})
				);
				body.appendChild(row);
			}
		}

		render(record);
	}

	async function showSources(): Promise<void> {
		const body = el('div', { class: 'sources' });
		const dialog = openDialog({
			title: 'Library sources',
			description:
				'Folder copies live in the plugin library, so they reopen after a restart. Rescan asks for the folder again.',
			cancelLabel: 'Close',
			body,
		});

		async function confirmRemoveSource(source: LibrarySource): Promise<void> {
			await state.refresh();
			const games = state.games.filter(
				(game) =>
					game.locations.length > 0 && game.locations.every((location) => location.sourceId === source.id)
			);
			const sizes = await listRomCopySizes();
			if (!dialog.element.isConnected) return;
			const bytes = games.reduce((sum, game) => sum + (sizes.get(game.contentId) ?? 0), 0);
			const removal = bytes ? `Orcade will delete ${formatSize(bytes)} of stored ROM copies. ` : '';
			const missing = games.filter((game) => game.missing && sizes.has(game.contentId)).length;
			const warning = missing ? ` The library copy may be your only copy for ${missing} of these games.` : '';
			const ids = new Set(games.map((game) => game.contentId));
			openDialog({
				title: `Remove “${source.name}”?`,
				description: `Games that exist only in this source are removed from the library. ${removal}Your original files and saves are kept.${warning}`,
				confirmLabel: 'Remove source',
				danger: true,
				async onConfirm() {
					if (games.some((game) => options.isSessionActiveFor(game.contentId))) await options.onStopSession();
					const result = await removeSource(source.id, ids);
					await state.refresh();
					showToast(
						`Removed ${result.games} ${result.games === 1 ? 'game' : 'games'} and ${result.locations} ${result.locations === 1 ? 'location' : 'locations'}.`
					);
					if (state.sources.length === 0) dialog.close();
					else render();
				},
			});
		}

		function render(): void {
			body.replaceChildren();
			if (state.sources.length === 0) {
				body.appendChild(
					el('div', { class: 'empty-state', text: 'No sources yet. Add a folder to build a library.' })
				);
			}

			for (const source of state.sources) {
				const count = state.games.filter((g) => g.locations.some((l) => l.sourceId === source.id)).length;
				const fp = source.fingerprint ? ` · ${source.fingerprint.slice(0, 8)}` : '';
				const copy = el(
					'div',
					{ class: 'source-copy' },
					el('div', { class: 'source-name', text: source.name }),
					el('div', {
						class: 'source-detail',
						text: `${count} ${count === 1 ? 'game' : 'games'} · copied${fp}`,
					})
				);
				const actions = el(
					'div',
					{ class: 'source-actions' },
					iconButton('pencil', `Rename ${source.name}`, () => {
						void (async () => {
							const value = await openPrompt({
								title: 'Rename source',
								label: 'Source name',
								value: source.name,
								confirmLabel: 'Rename',
							});
							if (!value) return;
							source.name = value;
							await putSource(source);
							await state.refresh();
							render();
						})();
					}),
					source.kind === 'folder'
						? iconButton('refresh', `Rescan ${source.name}`, () => {
								dialog.close();
								void options
									.onRescanSource(source)
									.then(render)
									.catch((error) => {
										if (!isAbort(error))
											showToast(`${source.name}: ${messageOf(error)}`, { tone: 'error' });
									});
							})
						: null,
					iconButton('trash', `Remove ${source.name}`, () => {
						void confirmRemoveSource(source).catch((error) =>
							showToast(messageOf(error), { tone: 'error' })
						);
					})
				);
				body.appendChild(el('div', { class: 'source-row' }, copy, actions));
			}

			const datSystems = [...new Set(state.datIndex.entries.map((entry) => entry.system))];
			const datDetail = state.datIndex.entries.length
				? datSystems
						.map((system) => {
							const entries = state.datIndex.entries.filter((e) => e.system === system).length;
							const total = state.games.filter((g) => g.system === system).length;
							const matched = state.games.filter((g) => g.system === system && g.datName).length;
							return `${SYSTEMS[system].short} ${entries} entries${total > 0 ? ` · ${matched} of ${total} matched` : ''}`;
						})
						.join(' · ')
				: 'Optional catalogs that identify ROMs by hash and add clean names, regions, and revisions.';
			const datActions = el(
				'div',
				{ class: 'source-actions' },
				state.datIndex.entries.length > 0
					? iconButton('trash', 'Remove all DATs', () => {
							void (async () => {
								const confirmed = await openConfirm({
									title: 'Remove all DATs?',
									description:
										'Regions and revision labels fall back to the file names. The games stay.',
									confirmLabel: 'Remove',
									danger: true,
								});
								if (!confirmed) return;
								dialog.close();
								await options.onClearDatLibrary();
							})();
						})
					: null,
				button({
					label: 'Import DAT…',
					icon: 'plus',
					size: 'sm',
					onClick: () => {
						dialog.close();
						options.datInput?.click();
					},
				})
			);
			body.appendChild(
				el(
					'div',
					{ class: 'source-row' },
					el(
						'div',
						{ class: 'source-copy' },
						el('div', { class: 'source-name', text: 'No-Intro DATs' }),
						el('div', { class: 'source-detail', text: datDetail })
					),
					datActions
				)
			);
			body.appendChild(
				button({
					label: 'Add folder…',
					icon: 'folder',
					onClick: () => {
						dialog.close();
						options.onPickFolder();
					},
				})
			);
		}

		render();
	}

	async function exportRecordBatterySave(record: GameRecord): Promise<void> {
		const activeController = options.isSessionActiveFor(record.contentId) ? options.getController() : null;
		try {
			const out = activeController
				? await activeController.exportBatterySave()
				: await (async () => {
						const stored = await readStoredBatterySave(navigator.storage, record.system, record.contentId);
						if (!stored) {
							showToast('No battery save found for this game yet. Save in-game first.', {
								tone: 'warning',
							});
							return null;
						}
						return {
							bytes: stored.bytes,
							fileName: exportBatteryFileName(displayName(record), record.system),
						};
					})();
			if (!out) return;
			const status = await saveFileBytes(out.bytes, out.fileName, 'application/octet-stream');
			if (status === 'saved') showToast(`Battery save exported — ${out.fileName}`, { tone: 'success' });
			else if (status === 'downloaded')
				showToast(`Battery save downloaded — ${out.fileName}`, { tone: 'success' });
		} catch (error) {
			showToast(messageOf(error), { tone: 'error' });
		}
	}

	async function importBatteryBytesForRecord(record: GameRecord, data: ArrayBuffer): Promise<void> {
		await confirmAndImportBatterySave({
			data,
			title: displayName(record),
			system: record.system,
			contentId: record.contentId,
			allowStoredFallback: true,
			loadRom: () => options.loadRom(record.contentId),
			isActiveSession: () => options.isSessionActiveFor(record.contentId),
			importActive: (payload) => options.getController()?.importBatterySave(payload) ?? Promise.resolve(false),
		});
	}

	function beginImportRecordBatterySave(record: GameRecord): void {
		if (lifecycle.disposed) return;
		if (!batteryInput) {
			batteryInput = el('input', { attrs: { type: 'file', accept: '.sav,.srm', hidden: true } });
			document.body.appendChild(batteryInput);
			lifecycle.listen(batteryInput, 'change', () => {
				const target = pendingBatteryImportRecord;
				const file = batteryInput?.files?.[0];
				pendingBatteryImportRecord = null;
				if (batteryInput) batteryInput.value = '';
				if (!target || !file) return;
				void readBatterySaveFile(file, target.system)
					.then((data) => importBatteryBytesForRecord(target, data))
					.catch((error) => {
						showToast(messageOf(error), { tone: 'error' });
					});
			});
		}
		pendingBatteryImportRecord = record;
		batteryInput.value = '';
		batteryInput.click();
	}

	return {
		renameRecord,
		removeRecord,
		showStorage,
		showLocations,
		showSources,
		exportRecordBatterySave,
		beginImportRecordBatterySave,
	};
}
