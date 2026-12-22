// Orcade editor tab: plays the ROM file Orca opened in this tab through the
// shared player frame runtime. Identity is the content hash, so a library game
// keeps its saves and an unimported file attaches to the same saves when added.
import { inspectCartridge, type CartridgeInspection } from '../library/catalog/cartridge';
import { buildDatIndex, emptyDatIndex } from '../library/dat/match-index';
import type { DatIndex } from '../library/dat/types';
import { findGameBySha1 } from '../storage/indexed-db/catalog';
import type { GameRecord } from '../library/catalog/types';
import { ensureImportsSource, importCartridges } from '../storage/indexed-db/catalog';
import { listDatEntries } from '../storage/indexed-db/dat';
import { buildCartridgeImport } from '../library/workflows/import-cartridges';
import { recordPlayStarted } from '../library/workflows/record-play-started';
import type { LibrarySurface } from './library-player';
import { mountLauncherSurface } from './launcher';
import { displayName } from '../library/catalog/game-list';
import { PanelLifecycle } from '../ui/lifecycle';
import { mountStartup } from '../ui/startup';
import { queryPlayerChromeElements, type CoreRequirement } from '../player/ui/chrome';
import { CORES_DIALOG_CLOSED_EVENT } from '../player/ui/dock/core-dialog';
import { openCoresDialogForSystem } from '../player/ui/dock/core-configs';
import {
	checkCoreAvailability,
	coreInstallationForSystem,
	type CoreAvailability,
} from '../emulators/core-availability';
import { createPlayerFrame } from '../player/frame/frame';
import { checkRomSize } from '../library/workflows/scan-files';
import { AUTO_SLOT } from '../saves/slots';
import { applyCanvasBoxSize, computePixelPerfectBox, createStageScheduler, resolveStageScreen } from '../display/stage';
import { randomId } from '../shared/id';
import { messageOf } from '../shared/message';
import { friendlyTitle } from '../shared/rom';
import { sanitizeFileName } from '../shared/file-name';
import { systemDef, systemFromExtension, type RomSystem } from '../shared/systems';
import { el, must } from '../ui/dom';
import { icon } from '../ui/icons';
import { showToast } from '../ui/toast';

type CurrentRom = {
	rom: ArrayBuffer | Blob;
	inspection: CartridgeInspection;
	record: GameRecord | null;
	displayTitle: string;
	fileName: string;
};

/** Stable session ID for this tab + ROM so recreated frames reclaim their lease silently. */
function editorSessionId(sha1: string): string {
	const key = `orcade.editor.session.${sha1}`;
	try {
		const existing = sessionStorage.getItem(key);
		if (existing) return existing;
		const id = randomId('orcade-editor');
		sessionStorage.setItem(key, id);
		return id;
	} catch {
		return randomId('orcade-editor');
	}
}

function knownExtension(fileType: string | undefined): string | null {
	if (!systemFromExtension(fileType)) return null;
	return (
		(fileType ?? '')
			.toLowerCase()
			.replace(/^.*\./, '')
			.replace(/[^a-z0-9]/g, '') || null
	);
}

/**
 * Boot the editor tab as either the `.orcade` launcher or the raw ROM editor.
 */
export async function bootRomEditor(): Promise<void> {
	const chromeElements = queryPlayerChromeElements('Orcade editor');
	const addLibraryButton = must<HTMLButtonElement>('add-library', 'Orcade editor');
	addLibraryButton.replaceChildren(icon('plus', 14), el('span', { class: 'btn-label', text: 'Add to library' }));
	const appElement = must<HTMLDivElement>('app', 'Orcade editor');
	const expandButton = must<HTMLButtonElement>('expand', 'Orcade editor');
	const lifecycle = new PanelLifecycle();
	const reveal = mountStartup(appElement, lifecycle);
	let isLauncher = false;
	let surface: LibrarySurface | null = null;
	let maximize = false;
	let current: CurrentRom | null = null;
	let addingToLibrary = false;
	let documentTail: Promise<void> = Promise.resolve();
	let documentError: string | null = null;
	const coreAvailability = new Map<RomSystem, CoreAvailability>();
	const corePending = new Set<RomSystem>();
	let coreGeneration = 0;

	const scheduleStage = createStageScheduler(applyStage, lifecycle);

	const frame = createPlayerFrame({
		source: 'editor',
		elements: chromeElements,
		lifecycle,
		getActiveSystem: () => (surface ? surface.getActiveSystem() : (current?.inspection.header.system ?? null)),
		getActiveBatteryTarget: () => {
			if (surface) return surface.getActiveBatteryTarget();
			return current
				? {
						title: current.displayTitle,
						system: current.inspection.header.system,
						contentId: current.inspection.sha1,
						allowStoredFallback: false,
					}
				: null;
		},
		onPlay: () => {
			if (surface) surface.playActive();
			else if (!openCoresIfNeeded()) void startCurrent();
		},
		onRender: () => {
			if (surface) surface.renderPlayer();
			else render();
		},
		onScheduleStage: () => {
			if (surface) surface.scheduleStage();
			else scheduleStage();
		},
		onSettingsApplied: (next, keys) => surface?.handleSettingsApplied(next, keys),
		onStartFailed: (view, generation) => {
			if (surface) surface.handleStartFailed(view, generation);
			else chromeElements.canvasBox.replaceChildren();
		},
		onVisible: () => {
			if (surface) surface.handleVisible();
			else refreshCoreAvailability();
		},
		isEscapeBlocked: () => maximize,
	});

	function applyStage(): void {
		const width = chromeElements.stageElement.clientWidth;
		const height = chromeElements.stageElement.clientHeight;
		if (width < 40 || height < 40) return;
		if (!frame.settings.pixelPerfect) {
			applyCanvasBoxSize(chromeElements.canvasBox, null);
			return;
		}
		const screen = resolveStageScreen(current?.inspection.header.system ?? 'gba');
		applyCanvasBoxSize(
			chromeElements.canvasBox,
			computePixelPerfectBox(width, height, screen.screenWidth, screen.screenHeight)
		);
	}

	function renderCurrentSurface(): void {
		if (surface) surface.renderPlayer();
		else render();
	}

	function requestCoreAvailability(system: RomSystem, force = false): void {
		if (corePending.has(system)) return;
		if (!force && coreAvailability.has(system)) return;
		const generation = coreGeneration;
		corePending.add(system);
		void Promise.resolve()
			.then(() => checkCoreAvailability(system))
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
				if (generation === coreGeneration && !lifecycle.disposed) renderCurrentSurface();
			});
	}

	function currentCoreRequirement(): CoreRequirement | null {
		const system = current?.inspection.header.system;
		if (!system) return null;
		requestCoreAvailability(system);
		const status = coreAvailability.get(system);
		if (!status || status === 'installed') return null;
		return { name: coreInstallationForSystem(system).name, status };
	}

	function openCoresIfNeeded(): boolean {
		const system = current?.inspection.header.system;
		if (!system) return false;
		requestCoreAvailability(system);
		const status = coreAvailability.get(system);
		if (!status || status === 'installed') return false;
		if (!frame.lastView?.started) frame.clearView();
		openCoresDialogForSystem(system);
		return true;
	}

	function refreshCoreAvailability(): void {
		if (surface) return;
		coreGeneration += 1;
		corePending.clear();
		const system = current?.inspection.header.system;
		if (system) requestCoreAvailability(system, true);
		else if (!lifecycle.disposed) render();
	}

	function render(): void {
		addLibraryButton.hidden = !current || Boolean(current.record);
		addLibraryButton.disabled = frame.busy || addingToLibrary;
		frame.chrome.render({
			title: current?.displayTitle ?? null,
			hasCartridge: Boolean(current),
			busy: frame.busy,
			view: frame.lastView,
			emptyText: documentError ?? 'Waiting for the ROM file…',
			idleText: 'Press Play to start the game in this tab.',
			showIdleFailure: true,
			coreRequirement: currentCoreRequirement(),
		});
		frame.utilityWidget?.renderSaves(frame.lastView, true);
		scheduleStage();
	}

	async function startCurrent(existingGeneration?: number): Promise<void> {
		const active = current;
		if (!active) return;
		await frame.startSession(
			async () => ({
				sessionId: editorSessionId(active.inspection.sha1),
				bytes: active.rom instanceof ArrayBuffer ? active.rom.slice(0) : active.rom,
				rom: active.inspection.header,
				sha1: active.inspection.sha1,
				system: active.inspection.header.system,
				displayName: active.displayTitle,
				onStarted: async () => {
					if (!active.record) return;
					await recordPlayStarted(active.record.contentId);
					const refreshed = await findGameBySha1(active.inspection.sha1).catch(() => null);
					if (refreshed && current === active) {
						active.record = refreshed;
						active.displayTitle = displayName(refreshed);
						render();
					}
				},
			}),
			existingGeneration
		);
	}

	async function handleBytes(bytes: ArrayBuffer, fileType: string | undefined, file?: File): Promise<void> {
		if (lifecycle.disposed) return;
		const explicitExt = knownExtension(fileType);
		const probeName = file?.name ?? (explicitExt ? `cartridge.${explicitExt}` : 'cartridge');
		let inspection: CartridgeInspection;
		try {
			checkRomSize({ name: probeName, size: bytes.byteLength });
			const found = await inspectCartridge(bytes, probeName);
			if (!found) throw new Error('This file does not look like a recognised cartridge.');
			inspection = found;
		} catch (error) {
			documentError = messageOf(error);
			if (!isLauncher) {
				current = null;
				await frame.stopSession(false);
			}
			if (isLauncher) showToast(documentError, { tone: 'error' });
			render();
			return;
		}

		// Same bytes sent again (replay, read-only flip): keep the running session.
		if (current?.inspection.sha1 === inspection.sha1) return;

		const extension = explicitExt ?? systemDef(inspection.header.system).extensions[0];
		const record = await findGameBySha1(inspection.sha1).catch(() => null);
		const fileName = file?.name ?? `${sanitizeFileName(inspection.header.title, 'cartridge')}.${extension}`;
		const title = record ? displayName(record) : friendlyTitle(fileName, inspection.header);

		// The new cartridge validated; only now stop the old session (auto-saves).
		await frame.stopSession(false);
		if (lifecycle.disposed) return;
		const generation = frame.playbackGate.begin();
		current = { rom: file ?? bytes, inspection, record, displayTitle: title, fileName };
		documentError = null;
		frame.clearView();
		chromeElements.canvasBox.replaceChildren();
		render();
		await startCurrent(generation);
	}

	function queueBytes(bytes: ArrayBuffer, fileType: string | undefined): Promise<void> {
		documentTail = documentTail
			.then(() => handleBytes(bytes, fileType))
			.catch((error: unknown) => {
				documentError = messageOf(error);
				if (!lifecycle.disposed) render();
			});
		return documentTail;
	}

	async function loadDatIndex(): Promise<DatIndex> {
		try {
			return buildDatIndex(await listDatEntries());
		} catch {
			return emptyDatIndex();
		}
	}

	async function addCurrentToLibrary(): Promise<void> {
		if (!current || current.record || addingToLibrary) return;
		addingToLibrary = true;
		render();
		try {
			const active = current;
			const [index, source] = await Promise.all([loadDatIndex(), ensureImportsSource()]);
			const size = active.rom instanceof Blob ? active.rom.size : active.rom.byteLength;
			const now = Date.now();
			const results = await importCartridges([
				buildCartridgeImport({
					inspection: active.inspection,
					blob: active.rom,
					fileName: active.fileName,
					size,
					sourceId: source.id,
					datIndex: index,
					// Namespace synthetic location by content hash so hacks sharing a header title never collide.
					locationPolicy: 'editor-content',
					modifiedAt: now,
					lastSeenAt: now,
				}),
			]);
			const record = await findGameBySha1(active.inspection.sha1).catch(() => null);
			if (record && current === active) {
				current.record = record;
				current.displayTitle = displayName(record);
			}
			showToast(
				results[0] === 'added'
					? 'Added to the library. Saves carry over.'
					: 'Already in the library. Saves carry over.',
				{ tone: 'success' }
			);
		} catch (error) {
			showToast(messageOf(error), { tone: 'error' });
		} finally {
			addingToLibrary = false;
			render();
		}
	}

	async function boot(): Promise<void> {
		render();
		await frame.boot();
		if (lifecycle.disposed) return;
		render();
		lifecycle.listen(window, CORES_DIALOG_CLOSED_EVENT, refreshCoreAvailability);

		const flushSubscription = orca.on('editor.flush', async () => {
			await frame.waitForStartup();
			await frame.controller?.checkpointPlaytime();
			if (frame.controller && frame.lastView?.started) await frame.controller.save(AUTO_SLOT);
		});
		lifecycle.add(() => flushSubscription.dispose());

		const resizeObserver = new ResizeObserver(() => {
			if (surface) surface.scheduleStage();
			else scheduleStage();
		});
		resizeObserver.observe(chromeElements.stageElement);
		resizeObserver.observe(appElement);
		lifecycle.add(() => resizeObserver.disconnect());

		if (!orca.document) {
			documentError = 'The editor document API is unavailable in this frame.';
			lifecycle.listen(chromeElements.resumeButton, 'click', () => {
				if (frame.lastView?.started) void frame.controller?.toggleUser();
				else void startCurrent();
			});
			lifecycle.listen(addLibraryButton, 'click', () => {
				void addCurrentToLibrary();
			});
			render();
			reveal(true);
			return;
		}
		let fileType: string | undefined;
		try {
			const first = await orca.document.get();
			if (first.content.kind === 'bytes') fileType = first.fileType;
			else isLauncher = true;
		} catch {
			/* Header sniffing still classifies the cartridge without the suffix. */
		}
		if (lifecycle.disposed) return;
		if (isLauncher) {
			appElement.dataset.library = 'true';
			document.getElementById('library')?.removeAttribute('hidden');
			const mounted = mountLauncherSurface({
				lifecycle,
				frame,
				appElement,
				chromeElements,
				expandButton,
				onMaximizeChange: (value) => {
					maximize = value;
				},
			});
			surface = mounted.surface;
			await surface.boot();
			if (lifecycle.disposed) return;
			surface.applyStage();
			reveal();
			return;
		}

		lifecycle.listen(chromeElements.resumeButton, 'click', () => {
			if (frame.lastView?.started) void frame.controller?.toggleUser();
			else if (!openCoresIfNeeded()) void startCurrent();
		});
		lifecycle.listen(addLibraryButton, 'click', () => {
			void addCurrentToLibrary();
		});
		const docSession = await orca.document
			.session<ArrayBuffer>({
				decode: (content) => (content.kind === 'bytes' ? content.bytes : new ArrayBuffer(0)),
				encode: (bytes) => ({ kind: 'bytes', bytes }),
			})
			.catch(() => null);
		if (!docSession) {
			documentError = 'The editor document could not be opened.';
			render();
			reveal(true);
			return;
		}
		lifecycle.add(() => docSession.dispose());
		if (lifecycle.disposed) return;
		const replaced = docSession.onReplace((bytes) => {
			void queueBytes(bytes, fileType);
		});
		lifecycle.add(() => replaced.dispose());
		void queueBytes(docSession.value, fileType).then(() => reveal(Boolean(documentError || frame.lastView?.error)));
	}

	await boot().catch((error: unknown) => {
		if (lifecycle.disposed) return;
		showToast(`Orcade could not open this editor. ${messageOf(error)}`, { tone: 'error' });
		reveal(true);
	});
}
