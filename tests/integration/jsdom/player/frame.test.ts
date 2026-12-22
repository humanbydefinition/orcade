// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { SessionController, SessionView } from '../../../../src/session/controller';
import { cloneLayout, DEFAULT_LAYOUT } from '../../../../src/input/keyboard-layout';
import { emptyPadStore } from '../../../../src/input/gamepad-layout';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';
import { queryPlayerChromeElements } from '../../../../src/player/ui/chrome';
import { confirmAndImportBatterySave } from '../../../../src/player/ui/battery-import';
import { createPlayerFrame } from '../../../../src/player/frame/frame';
import { DEFAULT_SETTINGS } from '../../../../src/settings/settings';
import type { OrcadeState } from '../../../../src/shared/protocol';
import { PLAYER_FRAME_BODY } from '../../../harness/dom-fixtures';
import '../../../setup/jsdom';

vi.mock('../../../../src/emulators/factory', () => ({
	createEngine: () => {
		throw new Error('Player frame tests must supply their own session controller.');
	},
}));

function installFrameEnv() {
	document.body.innerHTML = PLAYER_FRAME_BODY;
	vi.stubGlobal(
		'matchMedia',
		vi.fn(() => ({ matches: false }) as MediaQueryList)
	);
	let hidden = false;
	vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
		cb(0);
		return 1;
	});
	vi.stubGlobal('cancelAnimationFrame', () => {});

	const listeners = new Map<string, Set<(payload: unknown) => void>>();
	const requests: string[] = [];
	const initialState: OrcadeState = {
		epoch: 'e1',
		revision: 1,
		activeSession: null,
		agents: [{ terminalId: 't1', title: 'Helper', state: 'blocked' }],
		needsPerson: true,
		waitingOn: 'Helper',
	};
	const addSub = (key: string, fn: (payload: unknown) => void) => {
		const set = listeners.get(key) ?? new Set();
		set.add(fn);
		listeners.set(key, set);
		return { dispose: () => set.delete(fn) };
	};
	vi.stubGlobal('orca', {
		plugin: {
			on: (event: string, fn: (payload: unknown) => void) => addSub(event, fn),
			request: async (name: string) => {
				requests.push(name);
				if (name === 'orcade.state') return initialState;
				return [];
			},
		},
		settings: {
			onDidChange: (fn: () => void) => addSub('settings', fn),
			get: async () => ({}),
			set: async () => {},
		},
		on: (event: string, fn: (payload: unknown) => void) => addSub(event, fn),
	});

	return {
		requests,
		emit: (event: string, payload?: unknown) => {
			for (const fn of listeners.get(event) ?? []) fn(payload);
		},
		setHidden: (value: boolean) => {
			hidden = value;
			document.dispatchEvent(new Event('visibilitychange'));
		},
	};
}

describe('player frame', () => {
	it('boot fetches initial orcade.state, syncs theme, caches boundaryCodes, and drains commands on visibilitychange', async () => {
		const env = installFrameEnv();
		const lifecycle = new PanelLifecycle();
		try {
			let layout = cloneLayout(DEFAULT_LAYOUT);
			let pendingPolls = 0;
			let heartbeats = 0;
			let playtimeChecks = 0;
			let endCalls = 0;
			const agentEvents: string[] = [];
			let blockEnd: Promise<void> | null = null;

			const frame = createPlayerFrame({
				source: 'panel',
				elements: queryPlayerChromeElements('Test'),
				lifecycle,
				getActiveSystem: () => 'gba',
				getActiveBatteryTarget: () => null,
				onPlay: () => {},
				onRender: () => {},
				onScheduleStage: () => {},
				deps: {
					readSettings: async () => ({ ...DEFAULT_SETTINGS }),
					writeSetting: async () => {},
					loadLayouts: async () => ({ keyboardLayout: layout, padLayoutStore: emptyPadStore() }),
					savePref: async () => {},
					prepareSaveLocation: async () => ({ persist: true, namespace: 'gba-abc' }),
					createHost: () => ({
						begin: async () => ({ status: 'begun' }),
						update: async () => {},
						end: async () => {},
						fail: async () => {},
					}),
					createSession: (opts) => {
						const view: SessionView = {
							started: true,
							paused: false,
							pausedBy: null,
							agentBlocked: false,
							slots: [],
							autoSlot: null,
						};
						return {
							sessionId: opts.sessionId,
							start: async () => {
								opts.onChange?.(view);
								return true;
							},
							end: async () => {
								endCalls += 1;
								if (blockEnd) await blockEnd;
							},
							heartbeat: async () => {
								heartbeats += 1;
							},
							checkpointPlaytime: async () => {
								playtimeChecks += 1;
							},
							hide: async () => {},
							show: async () => {},
							setControls: () => {},
							handleAgent: async (s: string, key?: string) => {
								agentEvents.push(`${s}:${key ?? ''}`);
							},
						} as unknown as SessionController;
					},
					commandTransport: {
						pending: async () => {
							pendingPolls += 1;
							return [];
						},
						ack: async () => {},
					},
					heartbeatMs: 20,
					playtimeMs: 15,
				},
			});

			const bar = document.querySelector<HTMLElement>('.utility-bar')!;
			const settingsButton = bar.querySelector('[aria-label="Settings"]');
			expect(settingsButton).not.toBeNull();
			expect(bar.hasAttribute('inert')).toBe(true);
			await frame.boot();
			expect(document.querySelector('.utility-bar [aria-label="Settings"]')).toBe(settingsButton);
			expect(bar.hasAttribute('inert')).toBe(false);
			await new Promise((r) => setTimeout(r, 40));

			// Initial orcade.state was fetched on boot.
			expect(env.requests).toContain('orcade.state');
			// Timers stay inactive while no session is running.
			expect(heartbeats).toBe(0);
			expect(playtimeChecks).toBe(0);

			// Theme subscription updates colorScheme.
			env.emit('theme', { colorScheme: 'light' });
			expect(document.documentElement.style.colorScheme).toBe('light');

			// Cached boundaryCodes matches default layout.
			expect(frame.hasBoundaryCode('KeyZ')).toBe(true);
			expect(frame.hasBoundaryCode('KeyM')).toBe(false);

			// Start a session: initial agent snapshot is forwarded and timers start running.
			await frame.startSession(async () => ({
				sessionId: 'sess-1',
				bytes: new ArrayBuffer(16),
				rom: { system: 'gba', title: 'Test', code: 'TEST' },
				sha1: 'abc',
				system: 'gba',
				displayName: 'Test',
			}));
			expect(agentEvents[0]).toBe('blocked:t1');
			expect(pendingPolls).toBeGreaterThanOrEqual(1);

			await new Promise((r) => setTimeout(r, 45));
			expect(heartbeats).toBeGreaterThanOrEqual(1);
			expect(playtimeChecks).toBeGreaterThanOrEqual(1);

			// Changing layout and returning to visible reloads cached boundaryCodes and drains commands.
			layout = { ...cloneLayout(DEFAULT_LAYOUT), a: { primary: 'KeyM', secondary: null } };
			const pollsBeforeShow = pendingPolls;
			env.setHidden(true);
			env.setHidden(false);
			await new Promise((r) => setTimeout(r, 15));
			expect(pendingPolls).toBeGreaterThan(pollsBeforeShow);
			expect(frame.hasBoundaryCode('KeyM')).toBe(true);

			// Concurrent stopSession calls coalesce into one end() call and stop timers.
			let resolveEnd!: () => void;
			blockEnd = new Promise<void>((resolve) => {
				resolveEnd = resolve;
			});
			const p1 = frame.stopSession();
			const p2 = frame.stopSession();
			resolveEnd();
			await Promise.all([p1, p2]);
			expect(endCalls).toBe(1);

			const hbAfterStop = heartbeats;
			const ptAfterStop = playtimeChecks;
			await new Promise((r) => setTimeout(r, 40));
			expect(heartbeats).toBe(hbAfterStop);
			expect(playtimeChecks).toBe(ptAfterStop);
		} finally {
			lifecycle.dispose();
		}
	});

	it('startSession catches load errors cleanly and clears busy state', async () => {
		installFrameEnv();
		const lifecycle = new PanelLifecycle();
		try {
			const frame = createPlayerFrame({
				source: 'editor',
				elements: queryPlayerChromeElements('Test'),
				lifecycle,
				getActiveSystem: () => 'gba',
				getActiveBatteryTarget: () => null,
				onPlay: () => {},
				onRender: () => {},
				onScheduleStage: () => {},
				deps: {
					readSettings: async () => ({ ...DEFAULT_SETTINGS }),
					loadLayouts: async () => ({
						keyboardLayout: cloneLayout(DEFAULT_LAYOUT),
						padLayoutStore: emptyPadStore(),
					}),
				},
			});
			await frame.boot();
			await frame.startSession(async () => {
				throw new Error('corrupt rom');
			});
			expect(frame.busy).toBe(false);
			expect(frame.lastView?.error).toBe('corrupt rom');
			expect(frame.lastView?.started).toBe(false);
		} finally {
			lifecycle.dispose();
		}
	});

	it('confirmAndImportBatterySave re-checks active session after confirm dialog resolves', async () => {
		installFrameEnv();
		let active = true;
		let activeImports = 0;
		const rawSave = new Uint8Array(128).fill(0x42).buffer;

		const pending = confirmAndImportBatterySave({
			data: rawSave,
			title: 'Zelda',
			system: 'gba',
			contentId: 'deadbeef',
			allowStoredFallback: false,
			isActiveSession: () => active,
			importActive: async () => {
				activeImports += 1;
				return true;
			},
		});

		const confirmBtn = await vi.waitFor(() => {
			const button = document.querySelector<HTMLButtonElement>('.dialog-footer .btn-primary');
			expect(button).not.toBeNull();
			return button!;
		});
		// Session stops / switches while the confirmation dialog is open.
		active = false;
		confirmBtn.click();
		const imported = await pending;
		expect(imported).toBe(false);
		expect(activeImports).toBe(0);
	});

	it('creates a fresh controller on retry and tears down an aborted startup', async () => {
		installFrameEnv();
		const lifecycle = new PanelLifecycle();
		try {
			let creations = 0;
			let ends = 0;
			const starts: number[] = [];
			const pending: { resolve: ((started: boolean) => void) | null } = { resolve: null };
			const frame = createPlayerFrame({
				source: 'panel',
				elements: queryPlayerChromeElements('Test'),
				lifecycle,
				getActiveSystem: () => 'gba',
				getActiveBatteryTarget: () => null,
				onPlay: () => {},
				onRender: () => {},
				onScheduleStage: () => {},
				deps: {
					readSettings: async () => ({ ...DEFAULT_SETTINGS }),
					loadLayouts: async () => ({
						keyboardLayout: cloneLayout(DEFAULT_LAYOUT),
						padLayoutStore: emptyPadStore(),
					}),
					savePref: async () => {},
					prepareSaveLocation: async () => ({ persist: true, namespace: 'gba-abc' }),
					createHost: () => ({
						begin: async () => ({ status: 'begun' }),
						update: async () => {},
						end: async () => {},
						fail: async () => {},
					}),
					createSession: (opts) => {
						creations += 1;
						const id = creations;
						let ended = false;
						return {
							sessionId: opts.sessionId,
							start: async () => {
								starts.push(id);
								if (id === 1) return false;
								if (id === 3) {
									return new Promise<boolean>((resolve) => {
										pending.resolve = resolve;
									});
								}
								opts.onChange?.({
									started: true,
									paused: false,
									pausedBy: null,
									agentBlocked: false,
									slots: [],
									autoSlot: null,
								});
								return true;
							},
							end: async () => {
								if (ended) return;
								ended = true;
								ends += 1;
							},
							heartbeat: async () => {},
							checkpointPlaytime: async () => {},
							hide: async () => {},
							show: async () => {},
							setControls: () => {},
							handleAgent: async () => {},
						} as unknown as SessionController;
					},
					commandTransport: { pending: async () => [], ack: async () => {} },
				},
			});
			await frame.boot();
			const load = async () => ({
				sessionId: 'retry',
				bytes: new ArrayBuffer(4),
				rom: { system: 'gba' as const, title: 'Test', code: 'TEST' },
				sha1: 'abc',
				system: 'gba' as const,
				displayName: 'Test',
			});
			await frame.startSession(load);
			expect(starts).toEqual([1]);
			expect(ends).toBe(1);
			expect(frame.controller).toBeNull();
			expect(frame.busy).toBe(false);

			await frame.startSession(load);
			expect(starts).toEqual([1, 2]);
			expect(frame.controller?.sessionId).toBe('retry');
			await frame.stopSession();
			expect(ends).toBe(2);

			// Abort while a third controller's startup is in flight.
			const starting = frame.startSession(load);
			await vi.waitFor(() => expect(starts).toEqual([1, 2, 3]));
			const stopping = frame.stopSession();
			pending.resolve?.(true);
			await Promise.all([starting, stopping]);
			expect(ends).toBe(3);
			expect(frame.controller).toBeNull();
		} finally {
			lifecycle.dispose();
		}
	});
});
