import { describe, expect, it } from 'vitest';
import { createCommandPoller, type CommandSession } from '../../../../src/session/command-poller';
import type { OrcadeState } from '../../../../src/shared/protocol';

function makeSession(sessionId: string): { session: CommandSession; log: string[] } {
	const log: string[] = [];
	const session: CommandSession = {
		sessionId,
		pauseUser: async () => {
			log.push(`${sessionId}:pause`);
		},
		resumeUser: async () => {
			log.push(`${sessionId}:resume`);
		},
		toggleUser: async () => {
			log.push(`${sessionId}:toggle`);
		},
		save: async (slot) => {
			log.push(`${sessionId}:save:${slot}`);
		},
		load: async (slot) => {
			log.push(`${sessionId}:load:${slot}`);
		},
		handleAgent: async (state, key) => {
			log.push(`${sessionId}:agent:${state}:${key ?? ''}`);
		},
	};
	return { session, log };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('command-poller', () => {
	it('drains valid commands, ignores invalid ones, and acks each command', async () => {
		const { session, log } = makeSession('s1');
		const acked: Array<{ sessionId: string; id: string }> = [];
		let quitCalls = 0;
		const queue = [
			{ id: '', sessionId: 's1', action: 'pause' },
			{ id: 'bad-action', sessionId: 's1', action: 'explode' },
			{ id: 'wrong-session', sessionId: 'other', action: 'pause' },
			{ id: 'c1', sessionId: 's1', action: 'pause' },
			{ id: 'c2', sessionId: 's1', action: 'resume' },
			{ id: 'c3', sessionId: 's1', action: 'toggle' },
			{ id: 'c4', sessionId: 's1', action: 'save' },
			{ id: 'c5', sessionId: 's1', action: 'load' },
			{ id: 'c6', sessionId: 's1', action: 'quit' },
		];

		const poller = createCommandPoller({
			getSession: () => session,
			isStarted: () => true,
			onQuit: async () => {
				quitCalls += 1;
				log.push('quit');
			},
			transport: {
				pending: async () => queue.splice(0),
				ack: async (sessionId, id) => {
					acked.push({ sessionId, id });
				},
			},
		});

		poller.handleControl();
		await flush();

		expect(log).toEqual(['s1:pause', 's1:resume', 's1:toggle', 's1:save:0', 's1:load:0', 'quit']);
		expect(quitCalls).toBe(1);
		expect(acked.map((entry) => entry.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
	});

	it('prevents double execution on ack retry and resets across sessions', async () => {
		const first = makeSession('s1');
		const second = makeSession('s2');
		let active: CommandSession | null = first.session;
		let failNextAck = true;
		const acked: string[] = [];

		const poller = createCommandPoller({
			getSession: () => active,
			isStarted: () => true,
			onQuit: async () => {},
			transport: {
				pending: async (sessionId) => [{ id: 'cmd-1', sessionId, action: 'toggle' }],
				ack: async (sessionId, id) => {
					if (failNextAck) {
						failNextAck = false;
						throw new Error('ack failed');
					}
					acked.push(`${sessionId}:${id}`);
				},
			},
		});

		// First drain executes toggle, then ack fails so 'cmd-1' stays recorded for s1.
		poller.handleControl();
		await flush();
		expect(first.log).toEqual(['s1:toggle']);
		expect(acked).toEqual([]);

		// Retry for the same session skips re-executing toggle and completes ack.
		poller.handleControl();
		await flush();
		expect(first.log).toEqual(['s1:toggle']);
		expect(acked).toEqual(['s1:cmd-1']);

		// Switching sessions resets appliedCommands even if an ack failed in the old session.
		failNextAck = true;
		poller.handleControl();
		await flush();
		expect(first.log).toHaveLength(2);

		active = second.session;
		poller.handleControl();
		await flush();
		expect(second.log).toEqual(['s2:toggle']);
		expect(acked).toEqual(['s1:cmd-1', 's2:cmd-1']);
	});

	it('coalesces concurrent handleControl triggers and skips when not started', async () => {
		const { session, log } = makeSession('s1');
		let started = false;
		let pendingCalls = 0;
		let releasePending: (() => void) | null = null;

		const poller = createCommandPoller({
			getSession: () => session,
			isStarted: () => started,
			onQuit: async () => {},
			transport: {
				pending: async () => {
					pendingCalls += 1;
					if (pendingCalls === 1) {
						await new Promise<void>((resolve) => {
							releasePending = resolve;
						});
						return [{ id: 'a', sessionId: 's1', action: 'pause' }];
					}
					return [{ id: 'b', sessionId: 's1', action: 'resume' }];
				},
				ack: async () => {},
			},
		});

		poller.handleControl();
		expect(pendingCalls).toBe(0);

		started = true;
		poller.handleControl();
		poller.handleControl(); // triggers a refresh pass once the first finishes
		expect(pendingCalls).toBe(1);
		releasePending!();
		await flush();
		await flush();
		expect(pendingCalls).toBe(2);
		expect(log).toEqual(['s1:pause', 's1:resume']);
	});

	it('tracks monotonic snapshots and notifies active session in acceptAgentState', () => {
		const { session, log } = makeSession('s1');
		let active: CommandSession | null = null;
		const poller = createCommandPoller({
			getSession: () => active,
			isStarted: () => Boolean(active),
			onQuit: async () => {},
		});

		const s1: OrcadeState = {
			epoch: 'e1',
			revision: 2,
			activeSession: null,
			agents: [{ terminalId: 't1', title: 'Agent', state: 'blocked' }],
			needsPerson: true,
			waitingOn: 'Agent',
		};
		const stale: OrcadeState = {
			epoch: 'e1',
			revision: 1,
			activeSession: null,
			agents: [],
			needsPerson: false,
			waitingOn: null,
		};
		const done: OrcadeState = {
			epoch: 'e1',
			revision: 3,
			activeSession: null,
			agents: [],
			needsPerson: false,
			waitingOn: null,
		};

		poller.acceptAgentState(s1);
		poller.acceptAgentState(stale);
		expect(poller.getAgentSnapshot()?.revision).toBe(2);

		active = session;
		poller.acceptAgentState(stale);
		expect(log).toEqual([]);

		poller.acceptAgentState(done);
		expect(log).toEqual(['s1:agent:done:']);
	});
});
