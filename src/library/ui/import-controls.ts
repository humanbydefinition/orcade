// Sidebar library import controls: file and folder input handling, drag-and-drop,
// progress/dialogs, and delegation to callable import/rescan/DAT workflows.
import { buildDatIndex } from '../dat/match-index';
import type { DatIndex } from '../dat/types';
import { ensureImportsSource } from '../../storage/indexed-db/catalog';
import { getPref as getPrefAdapter } from '../../storage/indexed-db/preferences';
import { listDatEntries as listDatEntriesAdapter } from '../../storage/indexed-db/dat';
import { listGames as listGamesAdapter, listSources as listSourcesAdapter } from '../../storage/indexed-db/catalog';
import type { LibraryFilter, LibrarySort } from '../catalog/game-list';
import type { GameRecord, LibrarySource } from '../catalog/types';
import type { PanelLifecycle } from '../../ui/lifecycle';
import { folderRoot } from '../workflows/scan-files';
import { importCartridgeFiles } from '../workflows/import-cartridges';
import { commitFolderScan, planFolderScan } from '../workflows/rescan-source';
import { clearDatCatalog, importDatCatalog } from '../workflows/update-dat';
import { messageOf } from '../../shared/message';
import { openConfirm, openDialog } from '../../ui/dialog';
import { progressBar } from '../../ui/progress';
import { showToast } from '../../ui/toast';

/** Shared mutable library state synchronized across the importer, dialogs, view, and surface. */
export type LibraryState = {
	games: GameRecord[];
	sources: LibrarySource[];
	datIndex: DatIndex;
	activeId: string | null;
	activeRecord(): GameRecord | null;
	refresh(): Promise<void>;
};

type FsEntry = {
	isFile: boolean;
	isDirectory: boolean;
	file?: (callback: (file: File) => void, error?: (error: unknown) => void) => void;
	createReader?: () => { readEntries: (cb: (entries: FsEntry[]) => void, err?: (error: unknown) => void) => void };
};

/**
 * Check whether an error represents a user-cancelled or aborted operation.
 *
 * @param error Thrown error or rejection reason to inspect.
 * @returns `true` if the error name is `'AbortError'` or its message mentions abort.
 */
export function isAbort(error: unknown): boolean {
	const message = messageOf(error).toLowerCase();
	return message.includes('abort') || (error as { name?: string } | null)?.name === 'AbortError';
}

/**
 * Check whether a file name ends with a `.dat` or `.xml` catalog extension.
 *
 * @param name File name to inspect.
 * @returns `true` if `name` has a `.dat` or `.xml` extension (case-insensitive).
 */
export const isDatFileName = (name: string): boolean => /\.(dat|xml)$/i.test(name);

/**
 * Load library sources, games, DAT index, and persisted filter/sort preferences in parallel on boot.
 *
 * @returns Initial sources, games, built DAT index, and saved filter and sort preferences.
 */
export async function loadInitialLibraryData() {
	const [sources, games, datEntries, filter, sort] = await Promise.all([
		listSourcesAdapter(),
		listGamesAdapter(),
		listDatEntriesAdapter(),
		getPrefAdapter<LibraryFilter>('filter', 'all'),
		getPrefAdapter<LibrarySort>('sort', 'name'),
	]);
	return { sources, games, datIndex: buildDatIndex(datEntries), filter, sort };
}

function hasFileDrag(transfer: DataTransfer | null): boolean {
	if (!transfer) return false;
	const types = transfer.types ? Array.from(transfer.types) : [];
	if (types.includes('Files')) return true;
	const items = transfer.items ? Array.from(transfer.items) : [];
	return items.some((item) => item.kind === 'file');
}

function filesFromDrop(transfer: DataTransfer): Promise<File[]> {
	const entries = Array.from(transfer.items ?? [])
		.map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null))
		.filter(Boolean) as unknown as FsEntry[];
	if (entries.length === 0) return Promise.resolve(Array.from(transfer.files ?? []));

	const files: File[] = [];
	const readFile = (entry: FsEntry): Promise<void> =>
		new Promise((resolve) =>
			entry.file?.(
				(file) => {
					files.push(file);
					resolve();
				},
				() => resolve()
			)
		);
	const readDirectory = (entry: FsEntry): Promise<void> =>
		new Promise((resolve) => {
			const reader = entry.createReader?.();
			if (!reader) return resolve();
			const readBatch = (): void => {
				reader.readEntries(
					(batch) => {
						if (batch.length === 0) return resolve();
						Promise.all(
							batch.map((child) => (child.isDirectory ? readDirectory(child) : readFile(child)))
						).then(readBatch, () => resolve());
					},
					() => resolve()
				);
			};
			readBatch();
		});
	return Promise.all(entries.map((entry) => (entry.isDirectory ? readDirectory(entry) : readFile(entry)))).then(
		() => files
	);
}

/** Progress snapshot for a running folder commit, shown as an overlay on the library list. */
export type ImportProgress = {
	label: string;
	done: number;
	total: number;
	current?: string;
};

/** DOM elements, library state, and callbacks required to wire ROM, folder, and DAT imports. */
export type LibraryImporterOptions = {
	state: LibraryState;
	app: HTMLElement;
	fileInput: HTMLInputElement;
	folderInput: HTMLInputElement;
	datInput: HTMLInputElement | null;
	lifecycle: PanelLifecycle;
	isIdle: () => boolean;
	onSelectNewGame: (contentId: string) => void;
	onImportProgress: (progress: ImportProgress | null) => void;
	onDropActiveChange?: (active: boolean) => void;
};

/** Guided rescan-all queue: folder sources still waiting for a fresh picker choice, in library order. */
type RescanQueue = {
	sources: LibrarySource[];
	index: number;
	completed: number;
};

/**
 * Create the library importer handling loose-file imports, folder snapshot rescans, drag-and-drop, and DAT catalogs.
 *
 * @param options Library state, file/folder/DAT inputs, lifecycle handle, and selection callback.
 * @returns Importer actions and input-binding helper.
 */
export function createLibraryImporter(options: LibraryImporterOptions) {
	const { state, lifecycle } = options;
	let pendingFolderTarget: LibrarySource | null = null;
	let rescanQueue: RescanQueue | null = null;
	let dragDepth = 0;
	let dropActive = false;

	function setDropActive(active: boolean): void {
		if (dropActive === active) return;
		dropActive = active;
		options.onDropActiveChange?.(active);
	}

	function clearDragState(): void {
		dragDepth = 0;
		setDropActive(false);
	}

	lifecycle.add(() => {
		rescanQueue = null;
		pendingFolderTarget = null;
		dragDepth = 0;
		dropActive = false;
	});

	/**
	 * Resolve the queue's current source against live library state, falling back to the queued snapshot.
	 *
	 * @param queue Active guided rescan queue.
	 * @returns Current queue source with the freshest known name for its ID.
	 */
	function queueSource(queue: RescanQueue): LibrarySource {
		const queued = queue.sources[queue.index];
		return state.sources.find((source) => source.id === queued.id) ?? queued;
	}

	/** Clear any guided rescan queue and pending picker target without notifying the user. */
	function clearRescanQueue(): void {
		rescanQueue = null;
		pendingFolderTarget = null;
	}

	/**
	 * Stop a guided rescan and report how many folders were refreshed before the stop.
	 *
	 * @param queue Queue to stop, when the caller captured it from an async step.
	 */
	function stopRescanQueue(queue?: RescanQueue): void {
		if (!rescanQueue || (queue && rescanQueue !== queue)) return;
		const { completed, sources } = rescanQueue;
		clearRescanQueue();
		showToast(
			completed > 0
				? `Rescan stopped: ${completed} of ${sources.length} ${completed === 1 ? 'folder' : 'folders'} refreshed.`
				: 'Rescan stopped. No folders were refreshed.',
			{ tone: 'info' }
		);
	}

	/**
	 * Finish a guided rescan after its last folder was refreshed.
	 *
	 * @param queue Completed queue.
	 */
	function finishRescanQueue(queue: RescanQueue): void {
		if (rescanQueue !== queue) return;
		const total = queue.sources.length;
		clearRescanQueue();
		showToast(`Rescan complete: ${total} ${total === 1 ? 'folder' : 'folders'} refreshed.`, { tone: 'success' });
	}

	/**
	 * Announce the current queue folder, then open the folder picker when the user confirms.
	 * The native picker cannot carry the folder name, so this dialog names it before the picker opens.
	 * Cancelling the dialog stops the whole queue.
	 *
	 * @param queue Queue whose current step to announce.
	 */
	async function promptRescanStep(queue: RescanQueue): Promise<void> {
		if (rescanQueue !== queue || lifecycle.disposed) return;
		const source = queueSource(queue);
		const total = queue.sources.length;
		const confirmed = await openConfirm({
			title: total > 1 ? `Choose “${source.name}” — ${queue.index + 1} of ${total}` : `Choose “${source.name}”`,
			description:
				'Pick this folder when the file chooser opens. Changed files are copied into the plugin library again.',
			confirmLabel: 'Choose folder',
			cancelLabel: 'Stop rescan',
		});
		if (!confirmed) {
			stopRescanQueue(queue);
			return;
		}
		if (rescanQueue !== queue || lifecycle.disposed) return;
		pendingFolderTarget = source;
		options.folderInput.click();
	}

	/**
	 * Advance a guided rescan after a queue pick was processed. Only a committed refresh advances;
	 * a cancelled refresh confirm or an empty scan stops the chain.
	 *
	 * @param queue Queue captured when the picker returned, or `null` for a non-queue pick.
	 * @param refreshed Whether the picked folder scan was committed.
	 */
	async function advanceRescanQueue(queue: RescanQueue | null, refreshed: boolean): Promise<void> {
		if (!queue || rescanQueue !== queue) return;
		if (!refreshed) {
			stopRescanQueue(queue);
			return;
		}
		queue.completed += 1;
		queue.index += 1;
		if (queue.index >= queue.sources.length) finishRescanQueue(queue);
		else await promptRescanStep(queue);
	}

	async function importFiles(files: File[]): Promise<void> {
		const ui: {
			dialog: ReturnType<typeof openDialog> | null;
			progress: ReturnType<typeof progressBar> | null;
		} = { dialog: null, progress: null };
		try {
			const summary = await importCartridgeFiles(files, {
				datIndex: state.datIndex,
				ensureSource: () => ensureImportsSource(state.sources),
				onCandidates: (count) => {
					if (count <= 8) return;
					ui.dialog = openDialog({
						title: `Adding ${count} cartridges`,
						description: 'Hashing each file and adding it to the library.',
						dismissible: false,
					});
					ui.progress = progressBar({ value: 0, label: 'Starting…' });
					ui.dialog.body.appendChild(ui.progress.element);
				},
				onProgress: ({ done, total, fileName }) => {
					ui.progress?.set(done / total);
					ui.progress?.setLabel(`Reading ${fileName}`);
				},
			});
			const firstId = summary.firstId;
			if (!summary.found) {
				ui.dialog?.close();
				showToast('No cartridge files found. Pick ROMs, or a .zip with a cartridge inside.', {
					tone: 'warning',
				});
				return;
			}
			ui.dialog?.close();
			await state.refresh();
			if (firstId && options.isIdle()) options.onSelectNewGame(firstId);
			const parts = [`${summary.addedGames} new`];
			if (summary.linked) parts.push(`${summary.linked} linked`);
			if (summary.duplicates) parts.push(`${summary.duplicates} already present`);
			showToast(`Library: ${parts.join(', ')}.`, { tone: 'success' });
		} catch (error) {
			ui.dialog?.close();
			showToast(messageOf(error), { tone: 'error' });
		}
	}

	function pickFolder(): void {
		// Adding a folder supersedes any guided rescan still waiting for a picker choice.
		clearRescanQueue();
		options.folderInput.click();
	}

	/**
	 * Scan a picked folder and, after confirmation, commit it as a new source or a rescan of `initialTarget`.
	 *
	 * @param files Files returned by the folder picker.
	 * @param initialTarget Source to refresh, or `null` to add or match a folder snapshot.
	 * @returns `true` when the scan was committed, `false` when cancelled or no cartridges were found.
	 */
	async function importFolderSnapshot(files: File[], initialTarget: LibrarySource | null): Promise<boolean> {
		if (files.length === 0) return false;
		const root = folderRoot(files);
		const dialog =
			files.length > 25
				? openDialog({
						title: `Reading ${root}`,
						description: 'Hashing new and changed cartridges.',
						dismissible: false,
					})
				: null;
		const progress = dialog ? progressBar({ value: 0, label: 'Starting…' }) : null;
		if (dialog && progress) dialog.body.appendChild(progress.element);

		let plan;
		try {
			plan = await planFolderScan({
				files,
				target: initialTarget,
				sources: state.sources,
				deps: {
					onScanProgress: (done, total, current) => {
						progress?.set(done / total);
						progress?.setLabel(`${done} of ${total} · ${current}`);
					},
				},
			});
		} finally {
			dialog?.close();
		}

		if (plan.scan.locations.length === 0) {
			showToast(`No cartridges found in “${root}”.`, { tone: 'warning' });
			return false;
		}

		const diagnosticNote = plan.scan.unreadablePaths.length
			? ` ${plan.scan.unreadablePaths.length} unreadable ${plan.scan.unreadablePaths.length === 1 ? 'archive was' : 'archives were'} skipped and kept unchanged.`
			: '';
		const confirmed = await openConfirm({
			title: plan.target ? `Refresh “${plan.finalName}”?` : `Add “${plan.finalName}”?`,
			description: `${plan.summary}.${diagnosticNote} ${plan.target ? 'Changed files are copied again.' : 'Orca cannot keep folder access open, so files are copied into the plugin library.'}`,
			confirmLabel: plan.target
				? 'Refresh library'
				: `Add ${plan.newIds.size || plan.scan.locations.length} games`,
		});
		if (!confirmed) return false;

		const label = plan.target ? 'Refreshing library' : 'Adding games';
		const total = plan.scan.locations.length;
		const startedAt = performance.now();
		let queuedAt = 0;
		options.onImportProgress({ label, done: 0, total });
		let result: Awaited<ReturnType<typeof commitFolderScan>>;
		try {
			result = await commitFolderScan(plan, state.datIndex, {
				onProgress: (done, _total, current) => {
					options.onImportProgress({ label, done, total, current });
					if (done >= total && !queuedAt) {
						queuedAt = performance.now();
						console.info(`[orcade][import] queued ${total} files in ${Math.round(queuedAt - startedAt)}ms`);
					}
				},
			});
			const committedAt = performance.now();
			console.info(
				`[orcade][import] commit finished in ${Math.round(committedAt - (queuedAt || startedAt))}ms (total ${Math.round(committedAt - startedAt)}ms)`
			);
			await state.refresh();
			console.info(`[orcade][import] library refreshed in ${Math.round(performance.now() - committedAt)}ms`);
		} finally {
			options.onImportProgress(null);
		}
		if (!plan.target && result.firstId && options.isIdle()) options.onSelectNewGame(result.firstId);

		const parts = [`${result.addedGames} new`];
		if (result.linked) parts.push(`${result.linked} linked`);
		if (result.moved) parts.push(`${result.moved} moved`);
		if (result.missing) parts.push(`${result.missing} missing`);
		showToast(`${plan.target ? 'Refreshed' : 'Added'} ${plan.finalName}: ${parts.join(', ')}.`, {
			tone: result.missing || plan.scan.unreadablePaths.length ? 'warning' : 'success',
		});
		if (plan.scan.diagnostics.length > 0) {
			showToast(
				`Skipped unreadable archive ${plan.scan.diagnostics.map((item) => item.fileName).join(', ')}. Existing entries were kept.`,
				{ tone: 'warning' }
			);
		}
		return true;
	}

	async function rescanSource(source: LibrarySource): Promise<void> {
		if (source.kind !== 'folder') return;
		// A single-source rescan supersedes any guided rescan still waiting for a picker choice.
		clearRescanQueue();
		pendingFolderTarget = source;
		showToast(`Choose “${source.name}” to refresh it.`, { tone: 'info' });
		options.folderInput.click();
	}

	async function rescanAll(): Promise<void> {
		const snapshots = state.sources.filter((s) => s.kind === 'folder');
		if (snapshots.length === 0) {
			showToast('Add a folder first. Only folder libraries can be rescanned.', { tone: 'warning' });
			return;
		}
		if (rescanQueue) {
			const current = queueSource(rescanQueue);
			showToast(
				`Rescan already in progress: choose “${current.name}” — ${rescanQueue.index + 1} of ${rescanQueue.sources.length}.`,
				{ tone: 'info' }
			);
			return;
		}
		// Folder access cannot stay open between visits, so guide the picker visits one by one.
		const queue: RescanQueue = { sources: [...snapshots], index: 0, completed: 0 };
		rescanQueue = queue;
		await promptRescanStep(queue);
	}

	async function importDatFile(file: File): Promise<void> {
		try {
			const result = await importDatCatalog(file);
			if (!result) {
				showToast('No game entries found in that DAT.', { tone: 'warning' });
				return;
			}
			state.datIndex = result.index;
			await state.refresh();
			showToast(`DAT imported: ${result.summary}.`, { tone: 'success' });
		} catch (error) {
			showToast(messageOf(error), { tone: 'error' });
		}
	}

	async function clearDatLibrary(): Promise<void> {
		state.datIndex = await clearDatCatalog();
		await state.refresh();
		showToast('No-Intro DATs removed.', { tone: 'success' });
	}

	function bindInputs(): void {
		lifecycle.listen(options.fileInput, 'change', () => {
			const files = Array.from(options.fileInput.files ?? []);
			options.fileInput.value = '';
			void importFiles(files);
		});
		lifecycle.listen(options.folderInput, 'change', () => {
			const files = Array.from(options.folderInput.files ?? []);
			options.folderInput.value = '';
			const target = pendingFolderTarget;
			pendingFolderTarget = null;
			// Only a pick made for the queue's current source may advance the guided rescan.
			const queue =
				rescanQueue && target && target.id === rescanQueue.sources[rescanQueue.index].id ? rescanQueue : null;
			if (files.length === 0) {
				// Some browsers fire change instead of cancel for a dismissed picker.
				if (queue) stopRescanQueue(queue);
				return;
			}
			void (async () => {
				try {
					const refreshed = await importFolderSnapshot(files, target);
					await advanceRescanQueue(queue, refreshed);
				} catch (error) {
					// The error toast explains the stop; advancing would rescan past a failed folder.
					if (queue && rescanQueue === queue) clearRescanQueue();
					if (!isAbort(error)) showToast(messageOf(error), { tone: 'error' });
				}
			})();
		});
		lifecycle.listen(options.folderInput, 'cancel', () => {
			const queue =
				rescanQueue &&
				pendingFolderTarget &&
				pendingFolderTarget.id === rescanQueue.sources[rescanQueue.index].id
					? rescanQueue
					: null;
			pendingFolderTarget = null;
			if (queue) stopRescanQueue(queue);
		});
		if (options.datInput) {
			const datInput = options.datInput;
			lifecycle.listen(datInput, 'change', () => {
				const file = datInput.files?.[0];
				datInput.value = '';
				if (file) void importDatFile(file);
			});
		}
		lifecycle.listen(options.app, 'dragenter', (event) => {
			if (!hasFileDrag(event.dataTransfer)) return;
			event.preventDefault();
			dragDepth += 1;
			setDropActive(true);
		});
		lifecycle.listen(options.app, 'dragover', (event) => {
			if (!hasFileDrag(event.dataTransfer)) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
		});
		lifecycle.listen(options.app, 'dragleave', () => {
			if (!dropActive) return;
			dragDepth = Math.max(0, dragDepth - 1);
			if (dragDepth === 0) setDropActive(false);
		});
		lifecycle.listen(window, 'dragend', clearDragState);
		lifecycle.listen(window, 'blur', clearDragState);
		lifecycle.listen(options.app, 'drop', (event) => {
			event.preventDefault();
			clearDragState();
			if (!event.dataTransfer) return;
			void filesFromDrop(event.dataTransfer)
				.then(async (files) => {
					for (const dat of files.filter((file) => isDatFileName(file.name))) await importDatFile(dat);
					const roms = files.filter((file) => !isDatFileName(file.name));
					if (roms.length > 0) await importFiles(roms);
				})
				.catch((error) => {
					if (!isAbort(error)) showToast(messageOf(error), { tone: 'error' });
				});
		});
	}

	return {
		bindInputs,
		importFiles,
		pickFolder,
		importFolderSnapshot,
		rescanAll,
		rescanSource,
		importDatFile,
		clearDatLibrary,
	};
}
