// @vitest-environment jsdom
// @ts-expect-error Node builtins are available when tests run in Node.
import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { LIBRARY_SURFACE_BODY, makeGameRecord } from '../../../harness/dom-fixtures';
import { createFakeOpfs } from '../../../harness/fake-opfs';
import { createFakeWorker } from '../../../harness/fake-worker';
import { emptyDatIndex } from '../../../../src/library/dat/match-index';
import type { GameRecord } from '../../../../src/library/catalog/types';
import { createLibrarySurface, type LibrarySurfaceDeps } from '../../../../src/surfaces/library-player';
import { queryPlayerChromeElements, type PlayerChromeRenderState } from '../../../../src/player/ui/chrome';
import { CORES_DIALOG_CLOSED_EVENT } from '../../../../src/player/ui/dock/core-dialog';
import type { PlayerFrame, SessionStartPayload } from '../../../../src/player/frame/frame';
import type { SessionView } from '../../../../src/session/controller';
import { DEFAULT_SETTINGS } from '../../../../src/settings/settings';
import { sha1Hex } from '../../../../src/shared/hash';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';

const melondsCore = vi.hoisted(() => ({
	readMelonDsCore: vi.fn(),
	getMelonDsCoreStatus: vi.fn().mockResolvedValue('installed'),
	importMelonDsCore: vi.fn(),
	removeMelonDsCore: vi.fn(),
}));
vi.mock('../../../../src/emulators/melonds/core-store', () => melondsCore);

const FAKE_COMPUTED_STYLE = {
	display: 'block',
	rowGap: '8px',
	gap: '8px',
	paddingLeft: '0px',
	paddingRight: '0px',
	paddingTop: '0px',
	paddingBottom: '0px',
};

type FakeFrame = {
	frame: PlayerFrame;
	calls: string[];
	payload: () => SessionStartPayload | null;
	generation: () => number;
	renderStates: PlayerChromeRenderState[];
};

function makeFakeFrame(): FakeFrame {
	const calls: string[] = [];
	const renderStates: PlayerChromeRenderState[] = [];
	let captured: SessionStartPayload | null = null;
	let currentGeneration = 0;
	const fake = {
		controller: null,
		lastView: null as SessionView | null,
		busy: false,
		settings: { ...DEFAULT_SETTINGS },
		chrome: {
			render: (state: PlayerChromeRenderState) => {
				renderStates.push(state);
			},
		},
		utilityWidget: { renderSaves: () => {} },
		playbackGate: {
			begin: () => {
				currentGeneration += 1;
				return currentGeneration;
			},
			isCurrent: (generation: number) => generation === currentGeneration,
		},
		startSession: async (load: () => Promise<SessionStartPayload>) => {
			calls.push('startSession');
			captured = await load();
		},
		stopSession: async () => {
			calls.push('stopSession');
		},
		isSessionActiveFor: () => false,
	};
	return {
		frame: fake as unknown as PlayerFrame,
		calls,
		payload: () => captured,
		generation: () => currentGeneration,
		renderStates,
	};
}

function makeSurface(
	lifecycle: PanelLifecycle,
	games: GameRecord[],
	depsOverrides: LibrarySurfaceDeps = {},
	onVisibleRefresh: 'playtime' | 'full' = 'playtime'
) {
	const fake = makeFakeFrame();
	const prefWrites: Array<[string, unknown]> = [];
	const surface = createLibrarySurface({
		lifecycle,
		elements: {
			app: document.getElementById('app') as HTMLElement,
			chrome: queryPlayerChromeElements('Test'),
			tabsElement: document.getElementById('system-tabs') as HTMLDivElement,
			searchWrap: document.getElementById('search-wrap') as HTMLDivElement,
			toolbarActions: document.getElementById('toolbar-actions') as HTMLDivElement,
			listElement: document.getElementById('list') as HTMLDivElement,
			fileInput: document.getElementById('file') as HTMLInputElement,
			folderInput: document.getElementById('folder') as HTMLInputElement,
			datInput: document.getElementById('dat') as HTMLInputElement,
			nowPlaying: document.querySelector<HTMLElement>('.now-playing'),
			libraryElement: document.getElementById('library') as HTMLElement,
			libraryToolbar: document.querySelector<HTMLElement>('.library-toolbar'),
		},
		texts: {
			emptyText: 'Add a Game Boy, SNES or Nintendo DS ROM, or a folder of them.',
			emptyButtonLabel: 'Add ROM',
			idleText: 'Press Play. The game runs in this sidebar panel.',
		},
		onVisibleRefresh,
		deps: {
			getCoreAvailability: async () => 'installed',
			openCores: () => {},
			getBlob: async () => new ArrayBuffer(4),
			verifyCartridge: async (_bytes, expected) => expected,
			inspectCartridge: async (_bytes, _name, opts) => ({
				header: { system: 'gba', title: 'Game', code: 'TEST' } as SessionStartPayload['rom'],
				sha1: opts?.sha1 ?? 'x',
				crc32: '00000000',
				canonicalSha1: null,
				canonicalCrc32: null,
				canonicalSize: null,
				headerBytes: 0,
			}),
			listGames: async () => games,
			listSources: async () => [],
			updateContent: async (id, update) => {
				const game = games.find((g) => g.contentId === id);
				if (!game) return null;
				update(game);
				return game;
			},
			getPref: async (_key, fallback) => fallback,
			setPref: async (key, value) => {
				prefWrites.push([key, value]);
			},
			loadInitialLibraryData: async () => ({
				sources: [],
				games,
				datIndex: emptyDatIndex(),
				filter: 'all',
				sort: 'name',
			}),
			...depsOverrides,
		},
	});
	surface.attachFrame(fake.frame);
	surface.state.games = games;
	return { fake, surface, prefWrites };
}

describe('createLibrarySurface', () => {
	beforeEach(() => {
		document.body.innerHTML = LIBRARY_SURFACE_BODY;
		vi.stubGlobal('getComputedStyle', () => FAKE_COMPUTED_STYLE);
		vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		});
		vi.stubGlobal('cancelAnimationFrame', () => {});
		melondsCore.readMelonDsCore.mockReset();
		melondsCore.readMelonDsCore.mockResolvedValue(new ArrayBuffer(8));
	});

	it.each([
		{ name: 'imports a matching save', capacity: 4, locked: false, outcome: 'Battery save imported.' },
		{ name: 'rejects a wrong size', capacity: 8, locked: false, outcome: 'The save size does not match' },
		{ name: 'rejects a cartridge without SRAM', capacity: 0, locked: false, outcome: 'no supported battery save' },
		{ name: 'respects an existing save lock', capacity: 4, locked: true, outcome: 'still in use in another view' },
		{
			name: 'rejects a different ROM',
			wrongRom: true,
			capacity: 4,
			locked: false,
			outcome: 'needs the original ROM',
		},
		{
			name: 'leaves saves untouched when the local core is missing',
			missingCore: true,
			capacity: 4,
			locked: false,
			outcome: 'Settings → melonDS core',
		},
	])(
		'$name from the Nintendo DS library menu without starting a session',
		async ({ capacity, locked, outcome, wrongRom, missingCore }) => {
			const lifecycle = new PanelLifecycle();
			try {
				vi.stubGlobal('crypto', webcrypto);
				if (missingCore) {
					melondsCore.readMelonDsCore.mockRejectedValueOnce(
						new Error(
							'The melonDS core is required to play Nintendo DS games. Open Settings → melonDS core to import it.'
						)
					);
				}
				const rom = Uint8Array.of(1, 2, 3).buffer;
				const contentId = await sha1Hex(rom);
				const record = makeGameRecord(contentId, 'Test DS', { system: 'nds', fileName: 'game.nds' });
				const opfs = createFakeOpfs();
				const priorBattery = Uint8Array.of(42);
				const autoSave = Uint8Array.of(13);
				const imported = Uint8Array.of(4, 5, 6, 7);
				const manualSave = Uint8Array.of(88);
				const dir = opfs.seedDir(`melonds/nds.${contentId}`, {
					'sram.bin': priorBattery,
					'slot_9.state': autoSave,
					'slot_9.png': autoSave,
					'slot_0.state': manualSave,
				});
				const lockRequests: string[] = [];
				vi.stubGlobal('navigator', {
					storage: opfs.storage,
					locks: {
						request: async (name: string, _options: LockOptions, callback: LockGrantedCallback<void>) => {
							lockRequests.push(name);
							await callback(locked ? null : { name, mode: 'exclusive' });
						},
					},
				});
				const worker = createFakeWorker((message) => (message.type === 'boot' ? capacity : undefined));
				vi.stubGlobal(
					'Worker',
					class {
						constructor() {
							return worker;
						}
					}
				);
				const getBlob = vi.fn(async () => (wrongRom ? Uint8Array.of(9).buffer : rom));
				const { fake, surface } = makeSurface(lifecycle, [record], { getBlob });
				await surface.boot();
				document.querySelector<HTMLButtonElement>('.row-menu')!.click();
				const action = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
					item.textContent?.includes('Import battery save')
				);
				expect(action).toBeDefined();
				action!.click();
				const input = document.querySelector<HTMLInputElement>('input[accept=".sav,.srm"]')!;
				Object.defineProperty(input, 'files', { value: [{ arrayBuffer: async () => imported.buffer }] });
				input.dispatchEvent(new Event('change'));
				await vi.waitFor(() => {
					const button = document.querySelector<HTMLButtonElement>('.dialog-footer .btn-primary');
					expect(button?.textContent).toBe('Import');
				});
				expect(getBlob).not.toHaveBeenCalled();
				document.querySelector<HTMLButtonElement>('.dialog-footer .btn-primary')!.click();
				await vi.waitFor(() => expect(document.getElementById('toast-root')?.textContent).toContain(outcome));

				expect(getBlob).toHaveBeenCalledExactlyOnceWith(contentId);
				expect(worker.messages).toEqual(
					wrongRom || missingCore ? [] : [expect.objectContaining({ type: 'boot', battery: null })]
				);
				if (!wrongRom && !missingCore) {
					expect(worker.messages[0].core).toBeInstanceOf(ArrayBuffer);
					expect(worker.transfers[0]).toContain(worker.messages[0].core);
				}
				expect(worker.terminated).toBe(wrongRom || missingCore ? 0 : 1);
				expect(fake.calls).toEqual([]);
				const compatible = !wrongRom && !missingCore && capacity === imported.length;
				expect(lockRequests).toEqual(compatible ? [`orcade.save.nds.${contentId}`] : []);
				const succeeded = compatible && !locked;
				expect(dir.files.get('sram.bin')?.bytes).toEqual(succeeded ? imported : priorBattery);
				expect(dir.files.get('slot_9.state')?.bytes).toEqual(succeeded ? undefined : autoSave);
				expect(dir.files.get('slot_9.png')?.bytes).toEqual(succeeded ? undefined : autoSave);
				expect(dir.files.get('slot_0.state')?.bytes).toEqual(manualSave);
			} finally {
				lifecycle.dispose();
			}
		}
	);

	it('stops the old session before start and persists the last id pref when switching games', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const alpha = makeGameRecord('aaa', 'Alpha');
			const beta = makeGameRecord('bbb', 'Beta');
			const { fake, surface, prefWrites } = makeSurface(lifecycle, [alpha, beta]);
			surface.state.activeId = 'aaa';
			surface.buildToolbar();
			surface.state.activeId = 'aaa';

			await surface.playRecord(beta);

			expect(fake.calls).toEqual(['stopSession', 'startSession']);
			expect(surface.state.activeId).toBe('bbb');
			expect(prefWrites).toEqual([['lastId', 'bbb']]);
			expect(fake.payload()?.displayName).toBe('Beta');
			expect(fake.payload()?.sha1).toBe('bbb');
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows Open Cores for a selected game whose system core is missing and refreshes after the dialog closes', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const record = makeGameRecord('snes-1', 'Chrono', { system: 'snes', fileName: 'chrono.sfc' });
			const openCores = vi.fn();
			let availability: 'missing' | 'installed' = 'missing';
			const { fake, surface } = makeSurface(lifecycle, [record], {
				getCoreAvailability: async () => availability,
				openCores,
			});
			await surface.boot();
			await vi.waitFor(() =>
				expect(fake.renderStates.at(-1)?.coreRequirement).toEqual({ name: 'Snes9x', status: 'missing' })
			);
			const resume = document.getElementById('resume') as HTMLButtonElement;
			resume.click();
			expect(openCores).toHaveBeenCalledWith('snes');
			expect(fake.calls).toEqual([]);

			surface.playActive();
			expect(openCores).toHaveBeenCalledTimes(2);
			expect(fake.calls).toEqual([]);

			availability = 'installed';
			window.dispatchEvent(new Event(CORES_DIALOG_CLOSED_EVENT));
			await vi.waitFor(() => expect(fake.renderStates.at(-1)?.coreRequirement).toBeNull());
			resume.click();
			await vi.waitFor(() => expect(fake.calls).toContain('startSession'));
			expect(openCores).toHaveBeenCalledTimes(2);
		} finally {
			lifecycle.dispose();
		}
	});

	it('opens the cores overview from the library menu with the installed count', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const openCores = vi.fn();
			const { surface } = makeSurface(lifecycle, [], {
				getCoreSummary: async () => ({ installed: 2, total: 3, unavailable: 0 }),
				openCores,
			});
			await surface.boot();

			document.querySelector<HTMLButtonElement>('[aria-label="More library actions"]')!.click();
			await vi.waitFor(() => expect(document.querySelector('.menu')).not.toBeNull());
			const items = [...document.querySelectorAll<HTMLElement>('.menu .menu-item')];
			expect(items[1]?.querySelector('.menu-label')?.textContent).toBe('Cores…');
			await vi.waitFor(() => expect(items[1]?.querySelector('.menu-hint')?.textContent).toBe('2 of 3 installed'));
			items[1]!.click();
			expect(openCores).toHaveBeenCalledOnce();
			expect(openCores.mock.calls[0]).toEqual([]);
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows the rescan toast and does not start for a missing record', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const missing = makeGameRecord('aaa', 'Alpha', { missing: true });
			const { fake, surface } = makeSurface(lifecycle, [missing]);
			surface.state.activeId = 'aaa';
			surface.buildToolbar();

			await surface.playRecord(missing);

			expect(fake.calls).toEqual([]);
			const toastText = document.getElementById('toast-root')?.textContent ?? '';
			expect(toastText).toMatch(/no longer in the folder/);
			expect(toastText).toMatch(/Rescan/);
		} finally {
			lifecycle.dispose();
		}
	});

	it('increments play count and lastPlayedAt in onStarted, then refreshes state', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const alpha = makeGameRecord('aaa', 'Alpha');
			const { fake, surface } = makeSurface(lifecycle, [alpha]);
			surface.state.activeId = 'aaa';
			surface.buildToolbar();

			await surface.playRecord(alpha);
			expect(fake.payload()?.onStarted).toBeDefined();
			await fake.payload()!.onStarted!();

			expect(alpha.playCount).toBe(1);
			expect(alpha.lastPlayedAt).toBeGreaterThan(0);
		} finally {
			lifecycle.dispose();
		}
	});

	it('names the conflicting source in the start-failed takeover message', () => {
		const lifecycle = new PanelLifecycle();
		try {
			const { fake, surface } = makeSurface(lifecycle, [makeGameRecord('aaa', 'Alpha')]);
			surface.buildToolbar();
			const view = {
				started: false,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [],
				autoSlot: null,
				reason: 'already-playing',
				conflict: { title: 'Alpha', source: 'editor' },
			} as SessionView;

			surface.handleStartFailed(view, fake.generation());

			expect(document.getElementById('toast-root')?.textContent ?? '').toMatch(
				/“Alpha” is already playing in an editor tab/
			);
		} finally {
			lifecycle.dispose();
		}
	});

	it('shows the missing-core error as a toast when startup fails', () => {
		const lifecycle = new PanelLifecycle();
		try {
			const { fake, surface } = makeSurface(lifecycle, [makeGameRecord('aaa', 'Alpha')]);
			surface.buildToolbar();
			const view = {
				started: false,
				paused: false,
				pausedBy: null,
				agentBlocked: false,
				slots: [],
				autoSlot: null,
				error: 'The mGBA core is required to play this game. Open Settings → Emulator cores to import it, then press Play.',
			} as SessionView;

			surface.handleStartFailed(view, fake.generation());

			expect(document.getElementById('toast-root')?.textContent ?? '').toContain(
				'The mGBA core is required to play this game.'
			);
		} finally {
			lifecycle.dispose();
		}
	});

	it('selects the saved last-id pref game on boot', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			const { surface } = makeSurface(
				lifecycle,
				[makeGameRecord('aaa', 'Alpha'), makeGameRecord('bbb', 'Beta')],
				{
					getPref: async <T>(key: string, fallback: T): Promise<T> =>
						key === 'lastId' ? ('bbb' as T) : fallback,
				}
			);

			await surface.boot();

			expect(surface.state.activeId).toBe('bbb');
			expect(surface.activeRecord()?.contentId).toBe('bbb');
		} finally {
			lifecycle.dispose();
		}
	});

	it('reloads games and sources on full visibility refresh', async () => {
		const lifecycle = new PanelLifecycle();
		try {
			let listCalls = 0;
			const { surface } = makeSurface(
				lifecycle,
				[makeGameRecord('aaa', 'Alpha')],
				{
					listGames: async () => {
						listCalls += 1;
						return [makeGameRecord('aaa', 'Alpha')];
					},
				},
				'full'
			);
			surface.buildToolbar();
			surface.state.activeId = 'aaa';

			surface.handleVisible();
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(listCalls).toBe(1);
		} finally {
			lifecycle.dispose();
		}
	});
});
