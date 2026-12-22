import { describe, expect, it } from 'vitest';
import type { GameEngine } from '../../../../src/emulators/engine';
import { SessionController, type SessionHost, type SessionView } from '../../../../src/session/controller';
import { PlaytimeTracker } from '../../../../src/session/playtime';
import type { RomInfo } from '../../../../src/shared/rom';
import { createFakeSessionHost, FakeEngine } from '../../../harness/fake-engine';
import { retroArchState } from '../../../harness/retroarch-state';

const rom: RomInfo = {
	system: 'gba',
	title: 'POKEMON EMER',
	code: 'BPEE',
};

function makeController(
	engine: FakeEngine,
	host: SessionHost,
	overrides: Partial<{
		autoPause: boolean;
		autoResume: boolean;
		autoSave: boolean;
		autoLoad: boolean;
		playtime: PlaytimeTracker;
	}> = {}
): SessionController {
	return new SessionController({
		sessionId: 'session-1',
		rom,
		sha1: 'full-content-sha1',
		displayName: 'Pokémon Emerald',
		autoPause: true,
		autoResume: true,
		autoSave: true,
		autoLoad: true,
		host,
		engineFactory: async () => engine,
		...overrides,
	});
}

describe('SessionController', () => {
	it('starts once and loads the auto slot', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		const controller = makeController(engine, host);

		await controller.start();
		expect(record.begins).toBe(1);
		expect(engine.started).toBe(1);
		expect(engine.loaded).toEqual([9]);
	});

	it('tracks playtime across effective pause holds and ignores speed', async () => {
		let now = 0;
		const saved: number[] = [];
		const playtime = new PlaytimeTracker(
			async (value) => {
				saved.push(value);
			},
			() => {},
			{
				monotonic: () => now,
				wall: () => now,
			}
		);
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = new SessionController({
			sessionId: 'clock',
			rom,
			sha1: 'hash',
			displayName: 'Game',
			host,
			autoPause: true,
			autoResume: true,
			autoSave: false,
			autoLoad: false,
			engineFactory: async () => engine,
			playtime,
		});
		await controller.start();
		now += 1000;
		controller.setFastForward(4);
		await controller.pauseUser();
		now += 5000;
		await controller.handleAgent('blocked');
		await controller.resumeUser();
		now += 2000;
		await controller.hide();
		now += 7000;
		await controller.show();
		now += 3000;
		await controller.end();
		expect(saved.at(-1)).toBe(6000);
	});

	it('does not boot when the worker rejects the session', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost({ failBegin: true });
		const controller = makeController(engine, host);

		await controller.start();
		expect(engine.started).toBe(0);
	});

	it('does not boot the engine when another frame owns the ROM', async () => {
		const engine = new FakeEngine();
		let factoryCalls = 0;
		const views: SessionView[] = [];
		let begunWith: string | undefined;
		const controller = new SessionController({
			sessionId: 'editor-session',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Pokémon Emerald',
			autoPause: true,
			autoResume: false,
			autoSave: true,
			autoLoad: true,
			host: {
				begin: async (input) => {
					begunWith = input.romHash;
					return { status: 'conflict', title: 'Pokémon Emerald', source: 'panel' };
				},
				update: async () => {},
				end: async () => {},
				fail: async () => {},
			},
			engineFactory: async () => {
				factoryCalls += 1;
				return engine;
			},
			onChange: (view) => {
				views.push(view);
			},
		});

		expect(await controller.start()).toBe(false);
		expect(begunWith).toBe('full-content-sha1');
		expect(factoryCalls).toBe(0);
		expect(engine.started).toBe(0);
		expect(views.at(-1)?.reason).toBe('already-playing');
		expect(views.at(-1)?.conflict).toEqual({ title: 'Pokémon Emerald', source: 'panel' });
		expect(views.at(-1)?.error ?? '').toMatch(/already playing/);
	});

	it('destroys an engine that arrives after the session ends', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		let release!: (engine: GameEngine) => void;
		let factoryStarted!: () => void;
		const entered = new Promise<void>((resolve) => {
			factoryStarted = resolve;
		});
		const controller = new SessionController({
			sessionId: 'delayed',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: false,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: () => {
				factoryStarted();
				return new Promise((resolve) => {
					release = resolve;
				});
			},
		});
		const start = controller.start();
		await entered;
		const end = controller.end();
		release(engine);
		expect(await start).toBe(false);
		await end;
		expect(engine.destroyed).toBe(true);
		expect(engine.started).toBe(0);
		expect(record.ends).toBe(1);
	});

	it('reports startup failure when the first worker update fails', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		host.update = async () => {
			throw new Error('update failed');
		};
		const controller = makeController(engine, host);
		expect(await controller.start()).toBe(false);
		expect(engine.destroyed).toBe(true);
		expect(record.fails).toBe(1);
	});

	it('pauses for a blocked agent and resumes on done', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();

		await controller.handleAgent('blocked', 'Claude');
		expect(engine.pausedBy).toBe('agent');
		expect(engine.saved).toEqual([9]);
		expect(record.updates.at(-1)?.paused).toBe(true);
		expect(record.updates.at(-1)?.agentBlocked).toBe(true);

		await controller.handleAgent('done');
		expect(engine.pausedBy).toBeNull();
		expect(record.updates.at(-1)?.agentBlocked).toBe(false);
	});

	it('keeps the game paused after done when autoResume is off', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host, { autoResume: false });
		await controller.start();

		await controller.handleAgent('blocked');
		await controller.handleAgent('done');
		expect(engine.pausedBy).toBe('agent');
	});

	it('does not override a manual pause', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();

		await controller.pauseUser();
		expect(engine.pausedBy).toBe('user');
		await controller.handleAgent('blocked');
		expect(engine.pausedBy).toBe('user');
		await controller.handleAgent('done');
		expect(engine.pausedBy).toBe('user');
	});

	it('lets the user resume an agent pause', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();

		await controller.handleAgent('blocked');
		await controller.toggleUser();
		expect(engine.pausedBy).toBeNull();
	});

	it('re-pauses for a second blocker after override while ignoring the same wait', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host, { autoResume: false });
		await controller.start();

		await controller.handleAgent('blocked', 'agent-a');
		expect(engine.pausedBy).toBe('agent');
		await controller.toggleUser();
		expect(engine.pausedBy).toBeNull();

		// Repeated update for the already-overridden wait: stay playing.
		await controller.handleAgent('blocked', 'agent-a');
		expect(engine.pausedBy).toBeNull();

		// A different waiting agent is a new interruption.
		await controller.handleAgent('blocked', 'agent-a|agent-b');
		expect(engine.pausedBy).toBe('agent');

		await controller.handleAgent('done');
		expect(engine.pausedBy).toBe('agent'); // autoResume off: hold retained

		await controller.handleAgent('blocked', 'agent-b');
		expect(engine.pausedBy).toBe('agent');
		await controller.toggleUser();
		expect(engine.pausedBy).toBeNull();
		await controller.handleAgent('blocked', 'agent-b');
		expect(engine.pausedBy).toBeNull();
	});

	it('learns an agent identity without re-pausing for the same wait', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.handleAgent('blocked');
		await controller.resumeUser();
		await controller.handleAgent('waiting', 'first-agent');
		expect(engine.pausedBy).toBeNull();

		await controller.handleAgent('waiting', 'different-agent');
		expect(engine.pausedBy).toBe('agent');
	});

	it('forwards rebound controls to the running engine', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		controller.setControls({ keys: { a: ['KeyM'], up: ['ArrowUp', 'KeyW'] }, buttons: { a: 0 } });
		expect(engine.controls).toEqual({ keys: { a: ['KeyM'], up: ['ArrowUp', 'KeyW'] }, buttons: { a: 0 } });
		await controller.end();
	});

	it('pauses while hidden and resumes on show', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();

		await controller.hide();
		expect(engine.pausedBy).toBe('visibility');
		await controller.show();
		expect(engine.pausedBy).toBeNull();
	});

	it('ends the session, saves, and destroys the engine', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();

		await controller.end();
		expect(engine.saved).toEqual([9]);
		expect(record.ends).toBe(1);
		expect(engine.destroyed).toBe(true);
	});

	it('destroys the NES worker engine before releasing the host lease', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const order: string[] = [];
		const destroyEngine = engine.destroy.bind(engine);
		engine.destroy = async () => {
			order.push('destroy');
			await destroyEngine();
		};
		const endHost = host.end.bind(host);
		host.end = async (sessionId: string) => {
			order.push('host-end');
			await endHost(sessionId);
		};
		const controller = new SessionController({
			sessionId: 'nes-session',
			rom: { system: 'nes', title: 'NES ROM', code: null },
			sha1: 'nes-content-sha1',
			displayName: 'Synthetic',
			autoPause: true,
			autoResume: false,
			autoSave: true,
			autoLoad: false,
			host,
			engineFactory: async () => engine,
		});
		await controller.start();
		await controller.end();
		expect(order).toEqual(['destroy', 'host-end']);
		expect(engine.destroyed).toBe(true);
	});

	it('reports a boot failure', async () => {
		const engine = new FakeEngine();
		engine.start = async () => {
			throw new Error('worklet blocked');
		};
		const { host, record } = createFakeSessionHost();
		const controller = makeController(engine, host);

		await controller.start();
		expect(record.fails).toBe(1);
		expect(engine.destroyed).toBe(true);
	});

	it('applies agent state received during startup', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.handleAgent('blocked');
		expect(await controller.start()).toBe(true);
		expect(engine.pausedBy).toBe('agent');
		await controller.resumeUser();
		await controller.handleAgent('blocked');
		expect(engine.pausedBy).toBeNull();
		await controller.handleAgent('done');
		await controller.handleAgent('blocked');
		expect(engine.pausedBy).toBe('agent');
		await controller.end();
	});

	it('retains the agent pause when a hidden game becomes visible', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.hide();
		await controller.handleAgent('blocked');
		await controller.show();
		expect(engine.pausedBy).toBe('agent');
		await controller.handleAgent('done');
		expect(engine.pausedBy).toBeNull();
		await controller.end();
	});

	it('does not add an agent pause when the agent finishes while hidden', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.hide();
		await controller.handleAgent('blocked');
		await controller.handleAgent('done');
		await controller.show();
		expect(engine.pausedBy).toBeNull();
		await controller.end();
	});

	it('keeps visibility and agent holds independent when an agent finishes', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.handleAgent('blocked');
		await controller.hide();
		await controller.handleAgent('done');
		expect(engine.pausedBy).toBe('visibility');
		await controller.show();
		expect(engine.pausedBy).toBeNull();
		await controller.end();
	});

	it('does not resume a hidden game when the user overrides an agent', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.hide();
		await controller.handleAgent('blocked');
		await controller.resumeUser();
		expect(engine.pausedBy).toBe('visibility');
		await controller.handleAgent('blocked');
		await controller.show();
		expect(engine.pausedBy).toBeNull();
		await controller.end();
	});

	it('keeps an agent hold acquired while hidden when auto-resume is off', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host, { autoResume: false });
		await controller.start();
		await controller.hide();
		await controller.handleAgent('blocked');
		await controller.handleAgent('done');
		await controller.show();
		expect(engine.pausedBy).toBe('agent');
		await controller.end();
	});

	it('retains the current pause on restart and reports the waiting agent', async () => {
		const engine = new FakeEngine();
		engine.restart = async () => {
			engine.pausedBy = null;
		};
		const { host, record } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		await controller.handleAgent('blocked');
		await controller.restart();
		expect(engine.pausedBy).toBe('agent');
		expect(record.updates.at(-1)?.agentBlocked).toBe(true);
		await controller.end();
	});

	it('applies an agent interruption received during the initial host update', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		let release!: () => void;
		let entered!: () => void;
		const updating = new Promise<void>((resolve) => {
			entered = resolve;
		});
		const waiting = new Promise<void>((resolve) => {
			release = resolve;
		});
		const originalUpdate = host.update;
		host.update = async (input) => {
			await originalUpdate(input);
			if (record.updates.length === 1) {
				entered();
				await waiting;
			}
		};
		const controller = makeController(engine, host);
		const start = controller.start();
		await updating;
		await controller.handleAgent('blocked');
		release();
		expect(await start).toBe(true);
		expect(engine.pausedBy).toBe('agent');
		expect(record.updates.at(-1)?.agentBlocked).toBe(true);
		await controller.end();
	});

	it('waits for a pending manual save before destroying the engine on stop', async () => {
		const engine = new FakeEngine();
		let release!: () => void;
		let entered!: () => void;
		const saving = new Promise<void>((resolve) => {
			entered = resolve;
		});
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		engine.save = async (slot) => {
			engine.saved.push(slot);
			if (slot === 0) {
				entered();
				await pending;
			}
		};
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		const save = controller.save(0);
		await saving;
		const end = controller.end();
		expect(engine.destroyed).toBe(false);
		release();
		await Promise.all([save, end]);
		expect(engine.saved).toEqual([0, 9]);
		expect(engine.destroyed).toBe(true);
	});

	it('completes restart and saves in order before teardown', async () => {
		const engine = new FakeEngine();
		const events: string[] = [];
		let release!: () => void;
		let entered!: () => void;
		const restarting = new Promise<void>((resolve) => {
			entered = resolve;
		});
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		engine.restart = async () => {
			events.push('restart');
			entered();
			await pending;
			events.push('restarted');
		};
		engine.save = async (slot) => {
			events.push(`save ${slot}`);
		};
		engine.destroy = async () => {
			events.push('destroy');
		};
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		const restart = controller.restart();
		await restarting;
		const save = controller.save(0);
		const end = controller.end();
		release();
		await Promise.all([restart, save, end]);
		expect(events).toEqual(['restart', 'restarted', 'save 0', 'save 9', 'destroy']);
	});

	it('does not emit a new view on heartbeat', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		let views = 0;
		const controller = new SessionController({
			sessionId: 'heartbeat',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: () => {
				views += 1;
			},
		});
		await controller.start();
		const before = views;
		const updates = record.updates.length;
		await controller.heartbeat();
		expect(views).toBe(before);
		expect(record.updates).toHaveLength(updates + 1);
		await controller.end();
	});

	it('reports an unsuccessful manual load', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'load',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		await controller.load(0);
		expect(error).toBe('The saved state could not be loaded.');
		await controller.end();
	});

	it('surfaces a failed auto-save error without stopping the game', async () => {
		const engine = new FakeEngine();
		engine.save = async () => {
			throw new Error('OPFS quota exceeded');
		};
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'autosave-fails',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		await controller.hide();
		expect(error).toBe('OPFS quota exceeded');
		expect(engine.destroyed).toBe(false);
		await controller.end();
	});

	it('keeps the temporary-save warning after a successful in-memory save', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'memory-only',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			persistenceWarning: 'Saves are temporary.',
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		await controller.save(0);
		expect(error).toBe('Saves are temporary.');
		await controller.end();
	});

	it('serializes host updates when pause and resume happen quickly', async () => {
		const engine = new FakeEngine();
		const { host, record } = createFakeSessionHost();
		let release!: () => void;
		let entered!: () => void;
		const blocked = new Promise<void>((resolve) => {
			entered = resolve;
		});
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		const originalUpdate = host.update;
		host.update = async (input) => {
			await originalUpdate(input);
			if (input.paused) {
				entered();
				await pending;
			}
		};
		const controller = makeController(engine, host);
		await controller.start();
		const pause = controller.pauseUser();
		await blocked;
		const resume = controller.resumeUser();
		expect(record.updates.at(-1)?.paused).toBe(true);
		release();
		await Promise.all([pause, resume]);
		expect(record.updates.at(-1)?.paused).toBe(false);
		await controller.end();
	});

	it('exports a slot payload with a RetroArch-style file name', async () => {
		const engine = new FakeEngine();
		engine.exported.set(0, new Uint8Array([1, 2, 3]));
		engine.exported.set(9, new Uint8Array([4, 5]));
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		expect(await controller.exportState(0)).toEqual({
			bytes: new Uint8Array([1, 2, 3]),
			fileName: 'Pokémon Emerald.state',
		});
		expect((await controller.exportState(9))?.fileName).toBe('Pokémon Emerald.state.auto');
		expect(await controller.exportState(3)).toBeNull();
		await controller.end();
	});

	it('imports a RetroArch state file into the chosen slot', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		const payload = new Uint8Array([9, 8, 7, 6]);
		expect(await controller.importState(2, retroArchState(payload))).toBe(true);
		expect(engine.imported).toEqual([{ slot: 2, payload }]);
		await controller.end();
	});

	it('leaves the slot unchanged on a refused import and reports why', async () => {
		const engine = new FakeEngine();
		engine.importResult = false;
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'import-refused',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		expect(await controller.importState(1, new Uint8Array([1]))).toBe(false);
		expect(error ?? '').toMatch(/does not fit/);
		expect(engine.exported.has(1)).toBe(false);
		await controller.end();
	});

	it('deletes a manual save state behind pending saves and clears the error note', async () => {
		const engine = new FakeEngine();
		engine.exported.set(0, new Uint8Array([1, 2]));
		const events: string[] = [];
		let releaseSave!: () => void;
		let enteredSave!: () => void;
		const saving = new Promise<void>((resolve) => {
			enteredSave = resolve;
		});
		const saveGate = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});
		engine.save = async (slot) => {
			events.push(`save-start ${slot}`);
			if (events.length === 1) {
				enteredSave();
				await saveGate;
			}
			events.push(`save-end ${slot}`);
		};
		engine.remove = async (slot) => {
			events.push(`remove ${slot}`);
			engine.removed.push(slot);
			engine.exported.delete(slot);
		};
		const { host } = createFakeSessionHost();
		let error: string | undefined = 'previous error';
		const controller = new SessionController({
			sessionId: 'remove-slot',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: false,
			autoLoad: false,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		const save = controller.save(0);
		await saving;
		const remove = controller.removeState(0);
		expect(events).toEqual(['save-start 0']);
		releaseSave();
		await Promise.all([save, remove]);
		expect(events).toEqual(['save-start 0', 'save-end 0', 'remove 0']);
		expect(engine.removed).toEqual([0]);
		expect(engine.exported.has(0)).toBe(false);
		expect(error).toBeUndefined();
		await controller.end();
	});

	it('reports a failed manual save-state deletion', async () => {
		const engine = new FakeEngine();
		engine.remove = async () => {
			throw new Error('Storage denied.');
		};
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'remove-fails',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: false,
			autoLoad: false,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		await controller.removeState(1);
		expect(error).toBe('Storage denied.');
		await controller.end();
	});

	it('exports the current frame as a named PNG', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host);
		await controller.start();
		const out = await controller.screenshot();
		expect(out?.bytes).toEqual(new Uint8Array([137, 80, 78, 71]));
		expect(out?.fileName ?? '').toMatch(/^Pokémon Emerald — \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.png$/);
		engine.screen = null;
		expect(await controller.screenshot()).toBeNull();
		await controller.end();
	});

	it('applies game speed on start and live, clamped to 1/2/4', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		const controller = new SessionController({
			sessionId: 'speed',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			fastForward: 2,
			host,
			engineFactory: async () => engine,
		});
		await controller.start();
		expect(engine.speeds).toEqual([2]);
		controller.setFastForward(4);
		controller.setFastForward(3);
		controller.setFastForward(0);
		expect(engine.speeds).toEqual([2, 4, 2, 1]);
		controller.updateOptions({ fastForward: 4 });
		expect(engine.speeds).toEqual([2, 4, 2, 1, 4]);
		await controller.end();
	});

	it('refuses a newer Snes9x snapshot before it reaches the engine', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'snes-import',
			rom: { system: 'snes', title: 'TEST', code: null },
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		const v14 = new TextEncoder().encode('#!s9xsnp:0014\nrest');
		expect(await controller.importState(0, v14)).toBe(false);
		expect(error ?? '').toMatch(/newer Snes9x/);
		expect(engine.imported).toEqual([]);
		const v12 = new TextEncoder().encode('#!s9xsnp:0012\nrest');
		expect(await controller.importState(0, v12)).toBe(true);
		expect(engine.imported).toHaveLength(1);
		await controller.end();
	});

	it('exports and imports battery saves and rejects save-state files', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let error: string | undefined;
		const controller = new SessionController({
			sessionId: 'battery',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Pokémon Emerald',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				error = view.error;
			},
		});
		await controller.start();
		expect(await controller.exportBatterySave()).toBeNull();
		expect(error ?? '').toMatch(/No battery save yet/);

		// Refuses a save-state file dropped into battery import.
		expect(await controller.importBatterySave(retroArchState(new Uint8Array([1, 2])))).toBe(false);
		expect(error ?? '').toMatch(/save state/);

		// Imports valid SRAM, clears stale auto slot, and exports with .sav extension.
		engine.auto = { slot: 9, savedAt: 100, thumbnail: null, locked: false };
		const sram = new Uint8Array([1, 2, 3, 4]);
		expect(await controller.importBatterySave(sram)).toBe(true);
		expect(error).toBeUndefined();
		expect(engine.auto).toBeNull();
		expect(await controller.exportBatterySave()).toEqual({
			bytes: sram,
			fileName: 'Pokémon Emerald.sav',
		});
		await controller.end();
	});

	it('keeps startup display filter failure visible in the emitted view and clears on later success', async () => {
		const engine = new FakeEngine();
		engine.setDisplayFilter = async () => false;
		const { host } = createFakeSessionHost();
		let lastView: SessionView | null = null;
		const controller = new SessionController({
			sessionId: 'filter-fail',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: true,
			autoLoad: true,
			displayFilter: 'zfast-crt',
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				lastView = view;
			},
		});
		expect(await controller.start()).toBe(true);
		const settledView = lastView as SessionView | null;
		expect(settledView?.error ?? '').toMatch(/display filter/i);

		engine.setDisplayFilter = async () => true;
		expect(await controller.setDisplayFilter('off')).toBe(true);
		expect((lastView as SessionView | null)?.error).toBeUndefined();
		await controller.end();
	});

	it('serializes manual load behind pending saves and restarts', async () => {
		const engine = new FakeEngine();
		const events: string[] = [];
		let releaseSave!: () => void;
		let enteredSave!: () => void;
		const saving = new Promise<void>((resolve) => {
			enteredSave = resolve;
		});
		const saveGate = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});

		let releaseRestart!: () => void;
		let enteredRestart!: () => void;
		const restarting = new Promise<void>((resolve) => {
			enteredRestart = resolve;
		});
		const restartGate = new Promise<void>((resolve) => {
			releaseRestart = resolve;
		});

		engine.save = async (slot) => {
			events.push(`save-start ${slot}`);
			if (slot === 0) {
				enteredSave();
				await saveGate;
			}
			events.push(`save-end ${slot}`);
		};
		engine.restart = async () => {
			events.push('restart-start');
			enteredRestart();
			await restartGate;
			events.push('restart-end');
		};
		engine.load = (slot) => {
			events.push(`load ${slot}`);
			return true;
		};

		const { host } = createFakeSessionHost();
		const controller = makeController(engine, host, { autoLoad: false, autoSave: false });
		await controller.start();

		const save = controller.save(0);
		await saving;
		const loadAfterSave = controller.load(1);
		expect(events).toEqual(['save-start 0']);
		releaseSave();
		await Promise.all([save, loadAfterSave]);
		expect(events).toEqual(['save-start 0', 'save-end 0', 'load 1']);

		events.length = 0;
		const restart = controller.restart();
		await restarting;
		const loadAfterRestart = controller.load(2);
		expect(events).toEqual(['restart-start']);
		releaseRestart();
		await Promise.all([restart, loadAfterRestart]);
		expect(events).toEqual(['restart-start', 'restart-end', 'load 2']);
		await controller.end();
	});

	it('checkpoints playtime once instead of twice on end', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let checkpoints = 0;
		let running = true;
		const playtime = {
			setRunning(value: boolean) {
				running = value;
			},
			async checkpoint() {
				checkpoints += 1;
			},
		} as unknown as PlaytimeTracker;
		const controller = makeController(engine, host, { playtime, autoSave: false });
		await controller.start();
		checkpoints = 0;
		await controller.end();
		expect(running).toBe(false);
		expect(checkpoints).toBe(1);
	});

	it('aborts an in-flight begin signal on end without emitting an error', async () => {
		const engine = new FakeEngine();
		const { host } = createFakeSessionHost();
		let aborted = false;
		let entered!: () => void;
		const started = new Promise<void>((resolve) => {
			entered = resolve;
		});
		host.begin = (_input, signal) =>
			new Promise((_resolve, reject) => {
				entered();
				signal?.addEventListener(
					'abort',
					() => {
						aborted = true;
						const error = new Error('Aborted');
						error.name = 'AbortError';
						reject(error);
					},
					{ once: true }
				);
			});
		const views: Array<{ error?: string }> = [];
		const controller = new SessionController({
			sessionId: 'abort-begin',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: false,
			autoLoad: false,
			host,
			engineFactory: async () => engine,
			onChange: (view) => {
				views.push(view);
			},
		});
		const start = controller.start();
		await started;
		await controller.end();
		expect(await start).toBe(false);
		expect(aborted).toBe(true);
		expect(views.some((view) => Boolean(view.error))).toBe(false);
	});

	it('captures a filtered screenshot with raw fallback and falls back to the raw canvas', async () => {
		const engine = new FakeEngine();
		const filteredBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
		const rawBlob = new Blob([new Uint8Array([4, 5])], { type: 'image/png' });
		engine.screenshot = async () => rawBlob;
		let filteredCalls = 0;
		let filteredResult: Blob | null = filteredBlob;
		engine.captureFiltered = async () => {
			filteredCalls += 1;
			return filteredResult;
		};
		const { host } = createFakeSessionHost();
		const controller = new SessionController({
			sessionId: 'screenshots',
			rom,
			sha1: 'full-content-sha1',
			displayName: 'Test',
			autoPause: true,
			autoResume: true,
			autoSave: false,
			autoLoad: false,
			displayFilter: 'lcd3x',
			host,
			engineFactory: async () => engine,
		});
		await controller.start();
		expect(new Uint8Array((await controller.screenshot())!.bytes)).toEqual(new Uint8Array([1, 2, 3]));
		expect(filteredCalls).toBe(1);
		filteredResult = null;
		expect(new Uint8Array((await controller.screenshot())!.bytes)).toEqual(new Uint8Array([4, 5]));
		expect(filteredCalls).toBe(2);
		await controller.setDisplayFilter('off');
		expect(new Uint8Array((await controller.screenshot())!.bytes)).toEqual(new Uint8Array([4, 5]));
		expect(filteredCalls).toBe(2);
		await controller.end();
	});
});
