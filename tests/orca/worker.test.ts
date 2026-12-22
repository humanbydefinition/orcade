// Runs src/worker/index.ts's activate(orca) over a mock host.
import { describe, expect, it } from 'vitest';
import { mockHost, mountWorker } from 'orca/testing';
import * as main from '../../src/worker/index';

const RESULTS = {
	'notifications.show': { delivered: true },
	'statusBar.update': { ok: true },
};

describe('worker', () => {
	it('registers a sidebar session and reports agent state', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});

		const initial = await worker.request('orcade.state');
		expect(initial.activeSession).toBeNull();

		const begun = await worker.request('orcade.session.begin', {
			sessionId: 'session-1',
			romHash: '1f1c08fb',
			title: 'Test ROM',
			system: 'gba',
		});
		expect(begun.activeSession?.sessionId).toBe('session-1');
		expect(begun.activeSession?.paused).toBe(false);

		const repeated = await worker.request('orcade.session.begin', {
			sessionId: 'session-1',
			romHash: '1f1c08fb',
			title: 'Test ROM',
			system: 'gba',
		});
		expect(repeated.activeSession?.sessionId).toBe('session-1');

		await worker.request('orcade.session.update', {
			sessionId: 'session-1',
			paused: true,
			agentBlocked: true,
		});
		const updated = await worker.request('orcade.state');
		expect(updated.activeSession?.paused).toBe(true);
		expect(updated.activeSession?.agentBlocked).toBe(true);
		const missing = await worker.request('orcade.session.update', {
			sessionId: 'missing',
			paused: false,
		});
		expect(missing.sessionKnown).toBe(false);

		await worker.request('orcade.control', { sessionId: 'session-1', action: 'toggle' });
		const commands = await worker.request('orcade.commands.pending', { sessionId: 'session-1' });
		expect(commands[0]?.action).toBe('toggle');

		await worker.emit('agent.status.changed', {
			workspaceId: null,
			paneKey: 'pane-1',
			terminalId: 'term-1',
			title: 'Claude',
			state: 'blocked',
			receivedAt: 1000,
			mainAgent: { state: 'blocked', stateStartedAt: 1000 },
		});
		const blocked = await worker.request('orcade.state');
		expect(blocked.needsPerson).toBe(true);
		expect(blocked.waitingOn).toBe('Claude');
		expect(blocked.activeSession?.agentBlocked).toBe(true);

		await worker.emit('agent.status.changed', {
			workspaceId: null,
			paneKey: 'pane-1',
			terminalId: 'term-1',
			title: 'Claude',
			state: 'done',
			receivedAt: 2000,
			mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 2000 },
		});
		const done = await worker.request('orcade.state');
		expect(done.needsPerson).toBe(false);
		expect(done.activeSession?.agentBlocked).toBe(true);
		const acknowledged = await worker.request('orcade.session.update', {
			sessionId: 'session-1',
			agentBlocked: false,
		});
		expect(acknowledged.activeSession?.agentBlocked).toBe(false);

		await worker.request('orcade.session.end', { sessionId: 'session-1' });
		const ended = await worker.request('orcade.state');
		expect(ended.activeSession).toBeNull();

		expect(worker.refusals).toEqual([]);
		await worker.deactivate();
	});

	it('clears a failed session without an OS notification', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});

		await worker.request('orcade.session.begin', {
			sessionId: 'session-fail',
			romHash: 'abcd1234',
			title: 'Broken ROM',
			system: 'gba',
		});
		const failed = await worker.request('orcade.session.fail', {
			sessionId: 'session-fail',
		});
		expect(failed.activeSession).toBeNull();
		expect(host.callsOf('notifications.show')).toEqual([]);

		await worker.deactivate();
	});

	it('leases one live session per ROM across the panel and editor surfaces', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});

		const panel = await worker.request('orcade.session.begin', {
			sessionId: 'session-panel',
			romHash: 'same-rom',
			title: 'Shared ROM',
			system: 'gba',
			source: 'panel',
		});
		expect(panel.sessionStatus).toBe('begun');
		expect(panel.activeSession?.source).toBe('panel');

		const conflict = await worker.request('orcade.session.begin', {
			sessionId: 'session-editor',
			romHash: 'same-rom',
			title: 'Shared ROM',
			system: 'gba',
			source: 'editor',
		});
		expect(conflict.sessionStatus).toBe('conflict');
		expect(conflict.conflictWith?.sessionId).toBe('session-panel');
		expect(conflict.conflictWith?.source).toBe('panel');
		expect(conflict.activeSession?.sessionId).toBe('session-panel');

		// A different cartridge holds a different lease and may run concurrently.
		const other = await worker.request('orcade.session.begin', {
			sessionId: 'session-other',
			romHash: 'other-rom',
			title: 'Other ROM',
			system: 'snes',
			source: 'editor',
		});
		expect(other.sessionStatus).toBe('begun');

		await worker.request('orcade.session.takeover', { romHash: 'same-rom' });
		const commands = await worker.request('orcade.commands.pending', { sessionId: 'session-panel' });
		expect(commands.map((command) => command.action)).toEqual(['quit']);

		await worker.request('orcade.session.end', { sessionId: 'session-panel' });
		const editor = await worker.request('orcade.session.begin', {
			sessionId: 'session-editor',
			romHash: 'same-rom',
			title: 'Shared ROM',
			system: 'gba',
			source: 'editor',
		});
		expect(editor.sessionStatus).toBe('begun');
		expect(editor.conflictWith).toBeNull();

		await worker.request('orcade.session.end', { sessionId: 'session-editor' });
		await worker.request('orcade.session.end', { sessionId: 'session-other' });
		expect(worker.refusals).toEqual([]);
		await worker.deactivate();
	});

	it('takeover force-expires a session whose frame never answers quit', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});
		const begun = await worker.request('orcade.session.begin', {
			sessionId: 'session-dead',
			romHash: 'dead-rom',
			title: 'Dead Frame ROM',
			system: 'gba',
			source: 'editor',
		});
		expect(begun.sessionStatus).toBe('begun');

		const realSetTimeout = globalThis.setTimeout;
		let fire: (() => Promise<void>) | undefined;
		let delay = 0;
		globalThis.setTimeout = ((callback: () => Promise<void>, ms?: number) => {
			delay = ms ?? 0;
			fire = callback;
			return 0;
		}) as unknown as typeof setTimeout;
		try {
			await worker.request('orcade.session.takeover', { romHash: 'dead-rom' });
		} finally {
			globalThis.setTimeout = realSetTimeout;
		}
		expect(delay).toBe(main.TAKEOVER_FORCE_EXPIRE_MS);
		const commands = await worker.request('orcade.commands.pending', { sessionId: 'session-dead' });
		expect(commands.map((command) => command.action)).toEqual(['quit']);

		// Still leased before the grace period elapses.
		const conflict = await worker.request('orcade.session.begin', {
			sessionId: 'session-new',
			romHash: 'dead-rom',
			title: 'Dead Frame ROM',
			system: 'gba',
			source: 'panel',
		});
		expect(conflict.sessionStatus).toBe('conflict');

		await fire?.();
		const taken = await worker.request('orcade.session.begin', {
			sessionId: 'session-new',
			romHash: 'dead-rom',
			title: 'Dead Frame ROM',
			system: 'gba',
			source: 'panel',
		});
		expect(taken.sessionStatus).toBe('begun');
		expect(taken.activeSession?.sessionId).toBe('session-new');
		expect(await worker.request('orcade.commands.pending', { sessionId: 'session-dead' })).toEqual([]);

		await worker.request('orcade.session.end', { sessionId: 'session-new' });
		expect(worker.refusals).toEqual([]);
		await worker.deactivate();
	});

	it('a recreated same-surface frame reclaims its own stale lease silently', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});
		const first = await worker.request('orcade.session.begin', {
			sessionId: 'session-old-frame',
			romHash: 'reclaim-rom',
			title: 'Reclaim ROM',
			system: 'gba',
			source: 'editor',
		});
		expect(first.sessionStatus).toBe('begun');
		const startedAt = first.activeSession!.startedAt;

		const fresh = await worker.request('orcade.session.begin', {
			sessionId: 'session-new-frame',
			romHash: 'reclaim-rom',
			title: 'Reclaim ROM',
			system: 'gba',
			source: 'editor',
		});
		expect(fresh.sessionStatus).toBe('conflict');

		const originalNow = Date.now;
		Date.now = () => startedAt + main.SESSION_RECLAIM_MS + 1000;
		try {
			const reclaimed = await worker.request('orcade.session.begin', {
				sessionId: 'session-new-frame',
				romHash: 'reclaim-rom',
				title: 'Reclaim ROM',
				system: 'gba',
				source: 'editor',
			});
			expect(reclaimed.sessionStatus).toBe('begun');
			expect(reclaimed.conflictWith).toBeNull();
			expect(reclaimed.activeSession?.sessionId).toBe('session-new-frame');
		} finally {
			Date.now = originalNow;
		}
		expect(await worker.request('orcade.commands.pending', { sessionId: 'session-old-frame' })).toEqual([]);

		await worker.request('orcade.session.end', { sessionId: 'session-new-frame' });
		expect(worker.refusals).toEqual([]);
		await worker.deactivate();
	});

	it('findSessionConflict ignores the owning session and stale registrations', () => {
		const now = 10 * 60 * 1000;
		const fresh = {
			sessionId: 'fresh',
			romHash: 'rom',
			title: 'Rom',
			system: 'gba' as const,
			source: 'panel' as const,
			startedAt: 1,
			paused: false,
			agentBlocked: false,
			lastHeartbeatAt: now - 1000,
		};
		const stale = { ...fresh, sessionId: 'stale', lastHeartbeatAt: now - 6 * 60 * 1000 };
		expect(main.findSessionConflict([fresh], 'rom', 'fresh', now)).toBeNull();
		expect(main.findSessionConflict([stale], 'rom', 'other', now)).toBeNull();
		expect(main.findSessionConflict([fresh], 'other-rom', 'other', now)).toBeNull();
		expect(main.findSessionConflict([fresh], 'rom', 'other', now)?.sessionId).toBe('fresh');
	});

	it('isReclaimableConflict reclaims only same-owner silent or same-source stale sessions', () => {
		const now = 10 * 60 * 1000;
		const base = {
			sessionId: 's1',
			romHash: 'rom',
			title: 'Rom',
			system: 'gba' as const,
			startedAt: 1,
			paused: false,
			agentBlocked: false,
		};
		const owned = { ...base, source: 'editor' as const, ownerId: 'tab-1', lastHeartbeatAt: now - 11_000 };
		expect(main.isReclaimableConflict(owned, 'editor', 'tab-1', now)).toBe(true);
		expect(main.isReclaimableConflict(owned, 'editor', 'tab-2', now)).toBe(false);
		expect(main.isReclaimableConflict({ ...owned, lastHeartbeatAt: now - 1000 }, 'editor', 'tab-1', now)).toBe(
			false
		);
		expect(main.isReclaimableConflict({ ...owned, lastHeartbeatAt: now - 2500 }, 'editor', 'tab-1', now)).toBe(
			true
		);
		const staleSameSource = {
			...base,
			source: 'editor' as const,
			lastHeartbeatAt: now - main.SESSION_RECLAIM_MS - 1,
		};
		expect(main.isReclaimableConflict(staleSameSource, 'editor', undefined, now)).toBe(true);
		expect(main.isReclaimableConflict(staleSameSource, 'panel', undefined, now)).toBe(false);
	});

	it('toggles an active session and notifies when idle', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, {
			host,
			events: ['agent.status.changed'],
			commands: ['orcade.toggle'],
		});

		await worker.command('orcade.toggle');

		await worker.request('orcade.session.begin', {
			sessionId: 'session-2',
			romHash: 'deadbeef',
			title: 'Another ROM',
			system: 'gbc',
		});
		await worker.command('orcade.toggle');
		await worker.command('orcade.toggle');
		const commands = await worker.request('orcade.commands.pending', { sessionId: 'session-2' });
		expect(commands).toHaveLength(2);
		expect(commands[0].action).toBe('toggle');
		expect(commands[0].id).not.toBe(commands[1].id);
		await worker.request('orcade.commands.ack', { sessionId: 'session-2', id: commands[0].id });
		expect(await worker.request('orcade.commands.pending', { sessionId: 'session-2' })).toHaveLength(1);

		await worker.deactivate();
	});

	it('keeps waiting while another agent still needs attention', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
		const event = (
			paneKey: string,
			state: 'blocked' | 'waiting' | 'done',
			receivedAt: number,
			terminalId?: string
		) => ({
			workspaceId: 'workspace',
			paneKey,
			state,
			receivedAt,
			terminalId,
		});
		await worker.emit('agent.status.changed', event('a', 'blocked', 1));
		await worker.emit('agent.status.changed', event('b', 'waiting', 2));
		await worker.emit('agent.status.changed', event('a', 'done', 3, 'terminal-a'));
		expect((await worker.request('orcade.state')).needsPerson).toBe(true);
		await worker.emit('agent.status.changed', event('b', 'done', 4));
		expect((await worker.request('orcade.state')).needsPerson).toBe(false);
		await worker.emit('agent.status.changed', event('a', 'blocked', 1));
		expect((await worker.request('orcade.state')).needsPerson).toBe(false);
		await worker.deactivate();
	});

	it('loads agents already waiting when the worker starts', async () => {
		const host = mockHost({
			results: {
				...RESULTS,
				'agents.list': {
					agents: [
						{
							terminalId: 'term-existing',
							title: 'Agent',
							agent: 'codex',
							state: 'waiting',
							stateStartedAt: 1,
						},
					],
				},
			},
		});
		const worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
		expect((await worker.request('orcade.state')).needsPerson).toBe(true);
		await worker.emit('agent.status.changed', {
			workspaceId: null,
			paneKey: 'pane',
			terminalId: 'term-existing',
			state: 'done',
			receivedAt: 2,
		});
		expect((await worker.request('orcade.state')).needsPerson).toBe(false);
		await worker.deactivate();
	});

	it('does not replace a newer snapshot with an older aliased event', async () => {
		const host = mockHost({
			results: {
				...RESULTS,
				'agents.list': {
					agents: [
						{ terminalId: 'term', title: 'Agent', agent: 'codex', state: 'waiting', stateStartedAt: 200 },
					],
				},
			},
		});
		const worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
		await worker.emit('agent.status.changed', {
			workspaceId: null,
			paneKey: 'pane',
			terminalId: 'term',
			state: 'done',
			receivedAt: 100,
		});
		expect((await worker.request('orcade.state')).needsPerson).toBe(true);
		await worker.emit('agent.status.changed', {
			workspaceId: null,
			paneKey: 'pane',
			terminalId: 'term',
			state: 'done',
			receivedAt: 300,
		});
		expect((await worker.request('orcade.state')).needsPerson).toBe(false);
		await worker.deactivate();
	});

	it('recovers queued commands after worker restart', async () => {
		const host = mockHost({ results: RESULTS });
		const options = { host, events: ['agent.status.changed'] as const, commands: ['orcade.toggle'] as const };
		const first = await mountWorker(main, {
			...options,
			events: [...options.events],
			commands: [...options.commands],
		});
		await first.request('orcade.session.begin', {
			sessionId: 'restart-test',
			romHash: '12345678',
			title: 'Test',
			system: 'gba',
		});
		await first.command('orcade.toggle');
		const before = await first.request('orcade.commands.pending', { sessionId: 'restart-test' });
		await first.deactivate();

		const second = await mountWorker(main, {
			...options,
			events: [...options.events],
			commands: [...options.commands],
		});
		const after = await second.request('orcade.commands.pending', { sessionId: 'restart-test' });
		expect(after).toEqual(before);
		await second.request('orcade.commands.ack', { sessionId: 'restart-test', id: after[0].id });
		await second.deactivate();
		const third = await mountWorker(main, {
			...options,
			events: [...options.events],
			commands: [...options.commands],
		});
		expect(await third.request('orcade.commands.pending', { sessionId: 'restart-test' })).toHaveLength(0);
		await third.deactivate();
	});

	it('reconciles known workspaces without removing other workspaces', async () => {
		const originalInterval = globalThis.setInterval;
		let tick: (() => void) | undefined;
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return 0;
		}) as typeof setInterval;
		const host = mockHost({ results: { ...RESULTS, 'agents.list': { agents: [] } } });
		let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
		try {
			worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
			await worker.emit('agent.status.changed', {
				workspaceId: 'one',
				workspaceListId: 'workspace-one',
				paneKey: 'a',
				terminalId: 'term-a',
				state: 'blocked',
				receivedAt: 1,
			});
			await worker.emit('agent.status.changed', {
				workspaceId: 'two',
				paneKey: 'b',
				terminalId: 'term-b',
				state: 'waiting',
				receivedAt: 2,
			});
			tick?.();
			for (let i = 0; i < 10; i += 1) await Promise.resolve();
			const state = await worker.request('orcade.state');
			expect(state.needsPerson).toBe(true);
			expect(state.agents.some((agent) => agent.terminalId === 'term-a')).toBe(false);
			expect(state.agents.some((agent) => agent.terminalId === 'term-b')).toBe(true);
		} finally {
			await worker?.deactivate();
			globalThis.setInterval = originalInterval;
		}
	});

	it('a newer event replaces aliases of the same terminal under other panes', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
		try {
			await worker.emit('agent.status.changed', {
				workspaceId: 'one',
				paneKey: 'pane-a',
				terminalId: 'term',
				title: 'Agent',
				state: 'blocked',
				receivedAt: 1000,
			});
			await worker.emit('agent.status.changed', {
				workspaceId: 'one',
				paneKey: 'pane-b',
				terminalId: 'term',
				title: 'Agent',
				state: 'done',
				receivedAt: 2000,
			});
			const state = await worker.request('orcade.state');
			expect(state.agents.filter((agent) => agent.terminalId === 'term')).toHaveLength(1);
			expect(state.needsPerson).toBe(false);
		} finally {
			await worker.deactivate();
		}
	});

	it('a roster snapshot merges per agent when an event arrives during the list call', async () => {
		const originalInterval = globalThis.setInterval;
		let tick: (() => void) | undefined;
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return 0;
		}) as typeof setInterval;
		const host = mockHost({ results: { ...RESULTS, 'agents.list': { agents: [] } } });
		let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
		try {
			worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
			let release!: (value: unknown) => void;
			const pending = new Promise((resolve) => {
				release = resolve;
			});
			host.respond('agents.list', () => pending);
			tick?.();
			for (let i = 0; i < 10; i += 1) await Promise.resolve();
			// The mock's emit waits for pending host calls, so dispatch without
			// awaiting it; the handler applies the event synchronously.
			void worker.emit('agent.status.changed', {
				workspaceId: null,
				paneKey: 'pane-x',
				terminalId: 'term-x',
				title: 'X',
				state: 'done',
				receivedAt: 5000,
			});
			release({
				agents: [
					{ terminalId: 'term-x', title: 'X', agent: 'codex', state: 'blocked', stateStartedAt: 1000 },
					{ terminalId: 'term-y', title: 'Y', agent: 'codex', state: 'waiting', stateStartedAt: 1000 },
				],
			});
			for (let i = 0; i < 20; i += 1) await Promise.resolve();
			const state = await worker.request('orcade.state');
			expect(state.agents.find((agent) => agent.terminalId === 'term-x')?.state).toBe('done');
			expect(state.agents.find((agent) => agent.terminalId === 'term-y')?.state).toBe('waiting');
			expect(state.waitingOn).toBe('Y');
		} finally {
			await worker?.deactivate();
			globalThis.setInterval = originalInterval;
		}
	});

	it('expires an unconfirmed focused snapshot without clearing it early', async () => {
		const originalInterval = globalThis.setInterval;
		const originalNow = Date.now;
		let now = 1_000_000;
		let tick: (() => void) | undefined;
		Date.now = () => now;
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return 0;
		}) as typeof setInterval;
		const host = mockHost({
			results: {
				...RESULTS,
				'agents.list': {
					agents: [
						{
							terminalId: 'snapshot-agent',
							title: 'Agent',
							agent: 'codex',
							state: 'waiting',
							stateStartedAt: 1,
						},
					],
				},
			},
		});
		let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
		try {
			worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
			expect((await worker.request('orcade.state')).needsPerson).toBe(true);
			host.respond('agents.list', { agents: [] });
			now += 9 * 60_000;
			tick?.();
			for (let i = 0; i < 20; i += 1) await Promise.resolve();
			expect((await worker.request('orcade.state')).needsPerson).toBe(true);
			now += 2 * 60_000;
			tick?.();
			for (let i = 0; i < 20; i += 1) await Promise.resolve();
			expect((await worker.request('orcade.state')).needsPerson).toBe(false);
		} finally {
			await worker?.deactivate();
			Date.now = originalNow;
			globalThis.setInterval = originalInterval;
		}
	});

	it('keeps a waiting agent while a named workspace confirms it', async () => {
		const originalInterval = globalThis.setInterval;
		const originalNow = Date.now;
		let now = 1_000_000;
		let tick: (() => void) | undefined;
		Date.now = () => now;
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return 0;
		}) as typeof setInterval;
		const host = mockHost({ results: { ...RESULTS, 'agents.list': { agents: [] } } });
		let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
		try {
			worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
			await worker.emit('agent.status.changed', {
				workspaceId: 'one',
				workspaceListId: 'workspace-one',
				paneKey: 'pane',
				terminalId: 'term',
				state: 'waiting',
				receivedAt: now,
			});
			host.respond('agents.list', (params: { workspaceId?: string }) => ({
				agents: params?.workspaceId
					? [
							{
								terminalId: 'term',
								title: 'Agent',
								agent: 'codex',
								state: 'waiting',
								stateStartedAt: now - 1,
							},
						]
					: [],
			}));
			for (let count = 0; count < 3; count += 1) {
				now += 9 * 60_000;
				tick?.();
				for (let i = 0; i < 30; i += 1) await Promise.resolve();
			}
			expect((await worker.request('orcade.state')).needsPerson).toBe(true);
		} finally {
			await worker?.deactivate();
			Date.now = originalNow;
			globalThis.setInterval = originalInterval;
		}
	});

	it('ignores a roster response from an earlier worker activation', async () => {
		const originalInterval = globalThis.setInterval;
		let tick: (() => void) | undefined;
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return 0;
		}) as typeof setInterval;
		const host = mockHost({ results: { ...RESULTS, 'agents.list': { agents: [] } } });
		let first: Awaited<ReturnType<typeof mountWorker>> | undefined;
		let second: Awaited<ReturnType<typeof mountWorker>> | undefined;
		try {
			first = await mountWorker(main, { host, events: ['agent.status.changed'] });
			let release!: (value: unknown) => void;
			const pending = new Promise((resolve) => {
				release = resolve;
			});
			host.respond('agents.list', () => pending);
			tick?.();
			for (let i = 0; i < 10; i += 1) await Promise.resolve();
			await main.deactivate();
			const newHost = mockHost({ results: { ...RESULTS, 'agents.list': { agents: [] } } });
			second = await mountWorker(main, { host: newHost, events: ['agent.status.changed'] });
			release({
				agents: [{ terminalId: 'old', title: 'Old', agent: 'codex', state: 'waiting', stateStartedAt: 1 }],
			});
			for (let i = 0; i < 20; i += 1) await Promise.resolve();
			expect((await second.request('orcade.state')).needsPerson).toBe(false);
			await first.deactivate();
			first = undefined;
		} finally {
			await first?.deactivate();
			await second?.deactivate();
			globalThis.setInterval = originalInterval;
		}
	});

	it('screenshot save rejects traversal names and invalid data before touching disk', async () => {
		const host = mockHost({ results: RESULTS });
		const worker = await mountWorker(main, { host, events: ['agent.status.changed'] });
		const traversal = await worker.request('orcade.screenshot.save', {
			fileName: '../../evil.png',
			data: btoa('x'),
		});
		expect(traversal.savedPath).toBeNull();
		expect(traversal.error ?? '').toMatch(/Invalid screenshot file name/);
		const empty = await worker.request('orcade.screenshot.save', {
			fileName: '///',
			data: btoa('x'),
		});
		expect(empty.savedPath).toBeNull();
		const badData = await worker.request('orcade.screenshot.save', {
			fileName: 'shot.png',
			data: 'not base64!!!',
		});
		expect(badData.savedPath).toBeNull();
		const wrongExt = await worker.request('orcade.screenshot.save', {
			fileName: 'shot.txt',
			data: btoa('x'),
		});
		expect(wrongExt.savedPath).toBeNull();
		expect(wrongExt.error ?? '').toMatch(/Invalid screenshot file name/);
		const relativeFolder = await worker.request('orcade.screenshot.save', {
			fileName: 'shot.png',
			data: btoa('x'),
			folder: 'relative/shots',
		});
		expect(relativeFolder.savedPath).toBeNull();
		expect(relativeFolder.error ?? '').toMatch(/absolute path/);
		// A 6 MiB valid base64 payload passes validation and decoding without overflowing the stack.
		const largeValid = await worker.request('orcade.screenshot.save', {
			fileName: 'large.png',
			data: 'A'.repeat(8_000_000),
			folder: 'relative/shots',
		});
		expect(largeValid.savedPath).toBeNull();
		expect(largeValid.error ?? '').toMatch(/absolute path/);
		await worker.deactivate();
	});
});
