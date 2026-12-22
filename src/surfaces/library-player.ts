// Shared library surface for the sidebar panel and the Orcade Player
// launcher editor: library state, importer/dialogs/view wiring, play/start
// logic, chrome rendering, last-game restore, and column stage sizing.
// Entry files own only their frame creation, document kind, and extras such
// as panel maximize. The frame and the surface reference each other through
// a two-phase attach: the surface is created first, the frame callbacks read
// it at call time, then attachFrame binds the frame into the surface.
import {
	inspectCartridge as inspectCartridgeDefault,
	verifyCartridge as verifyCartridgeDefault,
} from '../library/catalog/cartridge';
import type { SessionView } from '../session/controller';
import { emptyDatIndex } from '../library/dat/match-index';
import {
	getBlob as getBlobDefault,
	listGames as listGamesDefault,
	listSources as listSourcesDefault,
	updateContent as updateContentDefault,
} from '../storage/indexed-db/catalog';
import { getPref as getPrefDefault, setPref as setPrefDefault } from '../storage/indexed-db/preferences';
import type { GameRecord } from '../library/catalog/types';
import { createLibraryDialogs } from '../library/ui/dialogs';
import {
	createLibraryImporter,
	loadInitialLibraryData as loadInitialLibraryDataDefault,
	type LibraryState,
} from '../library/ui/import-controls';
import { displayName } from '../library/catalog/game-list';
import { recordPlayStarted } from '../library/workflows/record-play-started';
import { createLibraryView } from '../library/ui/view';
import type { PanelLifecycle } from '../ui/lifecycle';
import type { CoreRequirement, PlayerChromeElements } from '../player/ui/chrome';
import { CORES_DIALOG_CLOSED_EVENT } from '../player/ui/dock/core-dialog';
import { openCoresDialogForSystem } from '../player/ui/dock/core-configs';
import {
	checkCoreAvailability,
	coreInstallationForSystem,
	getCoreInstallSummary,
	type CoreAvailability,
	type CoreInstallSummary,
} from '../emulators/core-availability';
import type { ActiveBatteryTarget, PlayerFrame, SessionStartPayload } from '../player/frame/frame';
import { DEFAULT_SETTINGS, type Settings } from '../settings/settings';
import { applyCanvasBoxSize, computeStage, createStageScheduler, resolveStageScreen } from '../display/stage';
import { sessionSourceLabel } from '../player/ui/takeover-dialog';
import { randomId } from '../shared/id';
import { messageOf } from '../shared/message';
import type { RomSystem } from '../shared/systems';
import { showToast } from '../ui/toast';

/** IndexedDB preference key storing the last selected cartridge content ID. */
export const LAST_ID_PREF_KEY = 'lastId';

/** Optional dependency overrides for {@link createLibrarySurface}, primarily used in tests. */
export type LibrarySurfaceDeps = {
	getBlob?: typeof getBlobDefault;
	verifyCartridge?: typeof verifyCartridgeDefault;
	inspectCartridge?: typeof inspectCartridgeDefault;
	listGames?: typeof listGamesDefault;
	listSources?: typeof listSourcesDefault;
	updateContent?: typeof updateContentDefault;
	getPref?: typeof getPrefDefault;
	setPref?: typeof setPrefDefault;
	loadInitialLibraryData?: typeof loadInitialLibraryDataDefault;
	getCoreAvailability?: (system: RomSystem) => Promise<CoreAvailability>;
	getCoreSummary?: () => Promise<CoreInstallSummary>;
	openCores?: (system?: RomSystem | null) => void;
};

/** Configuration, DOM containers, copy, and optional dependency overrides for {@link createLibrarySurface}. */
export type LibrarySurfaceOptions = {
	lifecycle: PanelLifecycle;
	elements: {
		app: HTMLElement;
		chrome: PlayerChromeElements;
		tabsElement: HTMLDivElement;
		searchWrap: HTMLDivElement;
		toolbarActions: HTMLDivElement;
		listElement: HTMLDivElement;
		fileInput: HTMLInputElement;
		folderInput: HTMLInputElement;
		datInput: HTMLInputElement | null;
		nowPlaying?: HTMLElement | null;
		libraryElement?: HTMLElement | null;
		libraryToolbar?: HTMLElement | null;
	};
	texts: { emptyText: string; emptyButtonLabel: string; idleText: string };
	onVisibleRefresh?: 'playtime' | 'full';
	isMaximized?: () => boolean;
	deps?: LibrarySurfaceDeps;
};

/** Public controller interface exposed by a mounted library surface to its host frame. */
export type LibrarySurface = {
	state: LibraryState;
	attachFrame(frame: PlayerFrame): void;
	buildToolbar(): void;
	boot(): Promise<void>;
	renderAll(): void;
	renderPlayer(): void;
	scheduleStage(): void;
	applyStage(): void;
	playRecord(record: GameRecord): Promise<void>;
	playActive(): void;
	handleResume(): void;
	handleStartFailed(view: SessionView | null, generation: number): void;
	handleSettingsApplied(next: Settings, keys: (keyof Settings)[]): void;
	handleVisible(): void;
	focusSearch(): boolean;
	hasActiveRecord(): boolean;
	activeRecord(): GameRecord | null;
	getActiveSystem(): RomSystem | null;
	getActiveBatteryTarget(): ActiveBatteryTarget | null;
};

const isVisible = (node: HTMLElement | null | undefined): node is HTMLElement =>
	Boolean(node && !node.hidden && getComputedStyle(node).display !== 'none');

/**
 * Create the shared library surface wiring library state, importer, dialogs, list view, playback startup, and stage sizing.
 *
 * @param options Lifecycle handle, DOM elements, empty/idle copy, visibility refresh mode, and optional dependency overrides.
 * @returns Library surface controller ready for two-phase frame attachment and boot.
 */
export function createLibrarySurface(options: LibrarySurfaceOptions): LibrarySurface {
	const { lifecycle, elements } = options;
	const deps = {
		getBlob: options.deps?.getBlob ?? getBlobDefault,
		verifyCartridge: options.deps?.verifyCartridge ?? verifyCartridgeDefault,
		inspectCartridge: options.deps?.inspectCartridge ?? inspectCartridgeDefault,
		listGames: options.deps?.listGames ?? listGamesDefault,
		listSources: options.deps?.listSources ?? listSourcesDefault,
		updateContent: options.deps?.updateContent ?? updateContentDefault,
		getPref: options.deps?.getPref ?? getPrefDefault,
		setPref: options.deps?.setPref ?? setPrefDefault,
		loadInitialLibraryData: options.deps?.loadInitialLibraryData ?? loadInitialLibraryDataDefault,
		getCoreAvailability: options.deps?.getCoreAvailability ?? checkCoreAvailability,
		getCoreSummary: options.deps?.getCoreSummary ?? getCoreInstallSummary,
		openCores:
			options.deps?.openCores ??
			((system?: RomSystem | null) => {
				openCoresDialogForSystem(system);
			}),
	};
	let frame: PlayerFrame | null = null;
	let switchingGame = false;
	let toolbarBuilt = false;
	const coreAvailability = new Map<RomSystem, CoreAvailability>();
	const corePending = new Set<RomSystem>();
	let coreGeneration = 0;

	function requestCoreAvailability(system: RomSystem, force = false): void {
		if (corePending.has(system)) return;
		if (!force && coreAvailability.has(system)) return;
		const generation = coreGeneration;
		corePending.add(system);
		void Promise.resolve()
			.then(() => deps.getCoreAvailability(system))
			.then(
				(status) => {
					if (generation !== coreGeneration) return;
					corePending.delete(system);
					coreAvailability.set(system, status);
				},
				() => {
					if (generation !== coreGeneration) return;
					corePending.delete(system);
					coreAvailability.set(system, 'unavailable');
				}
			)
			.finally(() => {
				if (generation === coreGeneration && !lifecycle.disposed) renderPlayer();
			});
	}

	function refreshCoreAvailability(): void {
		coreGeneration += 1;
		corePending.clear();
		const record = state.activeRecord();
		if (record) requestCoreAvailability(record.system, true);
		else if (!lifecycle.disposed) renderPlayer();
	}

	function persistLastId(id: string | null): void {
		if (!id) return;
		void deps.setPref(LAST_ID_PREF_KEY, id).catch(() => {
			/* No persistence. */
		});
	}

	async function readLastId(): Promise<string | null> {
		const pref = await deps.getPref<string | null>(LAST_ID_PREF_KEY, null).catch(() => null);
		return typeof pref === 'string' && pref ? pref : null;
	}

	const state: LibraryState = {
		games: [],
		sources: [],
		datIndex: emptyDatIndex(),
		activeId: null,
		activeRecord: () => state.games.find((record) => record.contentId === state.activeId) ?? null,
		refresh: async () => {
			const [nextGames, nextSources] = await Promise.all([deps.listGames(), deps.listSources()]);
			state.games = nextGames;
			state.sources = nextSources;
			// Keep a running session bound even if its record is removed; only re-select when idle.
			if (state.activeId && !frame?.controller && !state.games.some((r) => r.contentId === state.activeId)) {
				state.activeId = state.games[0]?.contentId ?? null;
				persistLastId(state.activeId);
			}
			renderAll();
		},
	};

	const importer = createLibraryImporter({
		state,
		app: elements.app,
		fileInput: elements.fileInput,
		folderInput: elements.folderInput,
		datInput: elements.datInput,
		lifecycle,
		isIdle: () => !frame?.controller && !frame?.busy,
		onSelectNewGame: (contentId) => {
			state.activeId = contentId;
			persistLastId(contentId);
			renderAll();
		},
		onImportProgress: (progress) => libraryView.setListProgress(progress),
		onDropActiveChange: (active) => libraryView.setDropActive(active),
	});

	const dialogs = createLibraryDialogs({
		state,
		lifecycle,
		datInput: elements.datInput,
		getController: () => frame?.controller ?? null,
		isSessionActiveFor: (id) => frame?.isSessionActiveFor(id) ?? false,
		loadRom: deps.getBlob,
		onStopSession: () => frame?.stopSession() ?? Promise.resolve(),
		onPickFolder: () => importer.pickFolder(),
		onRescanSource: (source) => importer.rescanSource(source),
		onClearDatLibrary: () => importer.clearDatLibrary(),
	});

	const libraryView = createLibraryView({
		state,
		tabsElement: elements.tabsElement,
		searchWrap: elements.searchWrap,
		toolbarActions: elements.toolbarActions,
		listElement: elements.listElement,
		libraryElement: elements.libraryElement ?? null,
		fileInput: elements.fileInput,
		lifecycle,
		getSettings: () => frame?.settings ?? DEFAULT_SETTINGS,
		getView: () => frame?.lastView ?? null,
		isSessionActiveFor: (id) => frame?.isSessionActiveFor(id) ?? false,
		onPlay: (record) => {
			void playRecord(record);
		},
		onTogglePause: () => {
			void frame?.controller?.toggleUser();
		},
		onPickFolder: () => importer.pickFolder(),
		onRescanAll: () => {
			void importer.rescanAll();
		},
		onShowSources: () => {
			void dialogs.showSources();
		},
		onShowCores: () => {
			deps.openCores();
		},
		onShowStorage: () => {
			void dialogs.showStorage();
		},
		getCoreSummary: deps.getCoreSummary,
		onExportBattery: (record) => {
			void dialogs.exportRecordBatterySave(record);
		},
		onImportBattery: (record) => dialogs.beginImportRecordBatterySave(record),
		onShowLocations: (record) => {
			void dialogs.showLocations(record);
		},
		onRename: (record) => {
			void dialogs.renameRecord(record);
		},
		onRemove: (record) => {
			void dialogs.removeRecord(record);
		},
	});

	const scheduleStage = createStageScheduler(applyStage, lifecycle);

	function applyStage(): void {
		if (!frame) return;
		const app = elements.app;
		const chrome = elements.chrome;
		const appWidth = app.clientWidth;
		const appHeight = app.clientHeight;
		if (appHeight < 40 || appWidth < 40) return;
		const maximize = options.isMaximized?.() ?? false;
		const screen = resolveStageScreen(state.activeRecord()?.system ?? 'gba');

		// Batch all layout reads before any DOM/style writes to prevent forced reflows.
		const style = getComputedStyle(app);
		const gap = parseFloat(style.rowGap || style.gap || '8') || 8;
		const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
		const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);

		let chromeHeight = 0;
		let gaps = 0;
		for (const part of [elements.nowPlaying, chrome.transportElement, chrome.utilityDock]) {
			if (!isVisible(part)) continue;
			chromeHeight += part.getBoundingClientRect().height;
			gaps += 1;
		}
		if (isVisible(elements.libraryElement)) {
			chromeHeight += (elements.libraryToolbar?.getBoundingClientRect().height ?? 0) + 8;
			gaps += 1;
		}

		const metrics = computeStage({
			width: appWidth - padX,
			height: appHeight - padY,
			chrome: chromeHeight + gap * gaps,
			aspect: screen.aspect,
			screenWidth: screen.screenWidth,
			screenHeight: screen.screenHeight,
			gap: 0,
			pixelPerfect: frame.settings.pixelPerfect,
			maximize,
		});

		const short = String(appHeight < 560);
		if (app.dataset.short !== short) app.dataset.short = short;
		chrome.stageElement.style.height = maximize ? '' : `${metrics.height}px`;
		applyCanvasBoxSize(
			chrome.canvasBox,
			metrics.boxWidth && metrics.boxHeight ? { width: metrics.boxWidth, height: metrics.boxHeight } : null
		);
	}

	function coreRequirementFor(record: GameRecord | null): CoreRequirement | null {
		if (!record) return null;
		requestCoreAvailability(record.system);
		const status = coreAvailability.get(record.system);
		if (!status || status === 'installed') return null;
		return { name: coreInstallationForSystem(record.system).name, status };
	}

	function renderPlayer(): void {
		if (!frame) return;
		const record = state.activeRecord();
		frame.chrome.render({
			title: record ? displayName(record) : null,
			hasCartridge: Boolean(record),
			busy: frame.busy,
			view: frame.lastView,
			emptyText: options.texts.emptyText,
			emptyButtonLabel: options.texts.emptyButtonLabel,
			idleText: options.texts.idleText,
			coreRequirement: coreRequirementFor(record),
		});
		frame.utilityWidget?.renderSaves(frame.lastView, state.games.length > 0);
	}

	function renderAll(): void {
		libraryView.render();
		renderPlayer();
		scheduleStage();
	}

	async function bytesFor(record: GameRecord): Promise<{ bytes: ArrayBuffer; sha1: string } | null> {
		const bytes = await deps.getBlob(record.contentId);
		if (!bytes) return null;
		const sha1 = await deps.verifyCartridge(bytes, record.sha1 || record.contentId);
		return sha1 ? { bytes, sha1 } : null;
	}

	async function startRecord(record: GameRecord, existingGeneration?: number): Promise<void> {
		if (!frame) return;
		await frame.startSession(async () => {
			const loaded = await bytesFor(record);
			if (!loaded) throw new Error('The ROM is missing. Add it again, or rescan its folder.');
			const inspection = await deps.inspectCartridge(loaded.bytes, record.fileName, {
				sha1: loaded.sha1,
				headerBytes: record.headerBytes,
				known: {
					crc32: record.crc32,
					canonicalSha1: record.canonicalSha1,
					canonicalCrc32: record.canonicalCrc32,
					canonicalSize: record.canonicalSize,
				},
			});
			if (!inspection) throw new Error('The cartridge could not be read.');
			const payload: SessionStartPayload = {
				sessionId: randomId(),
				bytes: loaded.bytes,
				rom: inspection.header,
				sha1: loaded.sha1,
				system: record.system,
				displayName: displayName(record),
				onStarted: async () => {
					await recordPlayStarted(record.contentId, { updateContent: deps.updateContent });
					await state.refresh();
				},
			};
			return payload;
		}, existingGeneration);
	}

	async function playRecord(record: GameRecord): Promise<void> {
		if (!frame || frame.busy || switchingGame) return;
		switchingGame = true;
		try {
			if (record.missing) {
				showToast('That file is no longer in the folder. Rescan the source.', {
					tone: 'warning',
					action: {
						label: 'Rescan',
						onSelect: () => {
							void importer.rescanAll();
						},
					},
				});
				return;
			}
			if (state.activeId === record.contentId && frame.lastView?.started) {
				if (frame.lastView.paused) await frame.controller?.toggleUser();
				return;
			}
			if (state.activeId !== record.contentId) {
				const generation = frame.playbackGate.begin();
				await frame.stopSession(false);
				if (!frame.playbackGate.isCurrent(generation)) return;
				state.activeId = record.contentId;
				persistLastId(state.activeId);
				renderAll();
				await startRecord(record, generation);
				return;
			}
			await startRecord(record);
		} finally {
			switchingGame = false;
		}
	}

	function playActive(): void {
		const record = state.activeRecord();
		if (!record) return;
		if (coreRequirementFor(record)) {
			deps.openCores(record.system);
			return;
		}
		void startRecord(record);
	}

	function handleResume(): void {
		if (state.games.length === 0) {
			elements.fileInput.click();
			return;
		}
		if (frame?.lastView?.started) {
			void frame.controller?.toggleUser();
			return;
		}
		const record = state.activeRecord();
		if (!record) return;
		if (coreRequirementFor(record)) {
			deps.openCores(record.system);
			return;
		}
		void startRecord(record);
	}

	function handleStartFailed(view: SessionView | null, generation: number): void {
		if (!frame) return;
		const held = view?.reason === 'already-playing' ? view.conflict : undefined;
		const failure = held
			? `“${held.title}” is already playing in ${sessionSourceLabel(held.source)}.`
			: view?.error;
		if (failure && frame.playbackGate.isCurrent(generation)) showToast(failure, { tone: 'error' });
	}

	function handleSettingsApplied(_next: Settings, keys: (keyof Settings)[]): void {
		if (keys.includes('onePerGame') || keys.includes('regionOrder')) libraryView.render();
	}

	function handleVisible(): void {
		refreshCoreAvailability();
		if (options.onVisibleRefresh === 'full') void state.refresh();
		else libraryView.refreshPlaytime();
	}

	function buildToolbar(): void {
		if (toolbarBuilt) return;
		toolbarBuilt = true;
		libraryView.buildToolbar();
	}

	async function boot(): Promise<void> {
		buildToolbar();
		try {
			const initial = await deps.loadInitialLibraryData();
			if (lifecycle.disposed) return;
			state.sources = initial.sources;
			state.games = initial.games;
			state.datIndex = initial.datIndex;
			const lastId = await readLastId();
			if (lifecycle.disposed) return;
			state.activeId =
				state.games.find((g) => g.contentId === lastId)?.contentId ?? state.games[0]?.contentId ?? null;
			libraryView.mountTabs(initial.filter, initial.sort);
		} catch (error) {
			if (lifecycle.disposed) return;
			showToast(`Library unavailable: ${messageOf(error)}`, { tone: 'error' });
		}

		renderAll();
		importer.bindInputs();
		lifecycle.listen(elements.chrome.resumeButton, 'click', handleResume);
		lifecycle.listen(window, CORES_DIALOG_CLOSED_EVENT, refreshCoreAvailability);
	}

	return {
		state,
		attachFrame: (attached) => {
			frame = attached;
		},
		buildToolbar,
		boot,
		renderAll,
		renderPlayer,
		scheduleStage,
		applyStage,
		playRecord,
		playActive,
		handleResume,
		handleStartFailed,
		handleSettingsApplied,
		handleVisible,
		focusSearch: () => libraryView.focusSearch(),
		hasActiveRecord: () => Boolean(state.activeRecord()),
		activeRecord: () => state.activeRecord(),
		getActiveSystem: () => state.activeRecord()?.system ?? null,
		getActiveBatteryTarget: () => {
			const record = state.activeRecord();
			return record
				? {
						title: displayName(record),
						system: record.system,
						contentId: record.contentId,
						allowStoredFallback: true,
						loadRom: () => deps.getBlob(record.contentId),
					}
				: null;
		},
	};
}
