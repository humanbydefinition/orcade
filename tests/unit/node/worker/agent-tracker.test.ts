import { describe, expect, it, vi } from 'vitest';
import type { OrcaWorkerApi } from 'orca/worker';
import { AgentTracker } from '../../../../src/worker/agent-tracker';

type RosterAgent = {
	terminalId?: string;
	title?: string;
	state: string;
	stateStartedAt: number;
};

function createTracker(
	options: {
		listAgents?: (
			params?: { workspaceId?: string },
			opts?: { signal?: AbortSignal }
		) => Promise<{ agents: RosterAgent[] }>;
		hasActiveSessions?: () => boolean;
	} = {}
) {
	const notifications: Array<{ title: string; body: string }> = [];
	let changes = 0;
	let currentGeneration = true;
	let activeSessions = false;

	const callMock = vi.fn(
		async (_method: string, params?: { workspaceId?: string }, callOpts?: { signal?: AbortSignal }) => {
			if (options.listAgents) return options.listAgents(params, callOpts);
			return { agents: [] };
		}
	);

	const api = {
		host: { call: callMock },
	} as unknown as OrcaWorkerApi;

	const tracker = new AgentTracker({
		api,
		isCurrentGeneration: () => currentGeneration,
		hasActiveSessions: options.hasActiveSessions ?? (() => activeSessions),
		notify: vi.fn((title: string, body: string) => {
			notifications.push({ title, body });
		}),
		onChange: vi.fn(() => {
			changes += 1;
		}),
	});

	return {
		tracker,
		callMock,
		notifications,
		get changes() {
			return changes;
		},
		setActiveSessions(value: boolean) {
			activeSessions = value;
		},
		setCurrentGeneration(value: boolean) {
			currentGeneration = value;
		},
	};
}

describe('AgentTracker', () => {
	it('tracks waiting agent priority, caps snapshots at 12, and notifies once per wait cycle', async () => {
		const env = createTracker();
		env.setActiveSessions(true);

		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'p1',
			terminalId: 't1',
			title: 'Claude',
			state: 'blocked',
			receivedAt: 100,
		});
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'p2',
			terminalId: 't2',
			title: 'Codex',
			state: 'waiting',
			receivedAt: 200,
		});

		expect(env.notifications).toEqual([{ title: 'Orcade paused', body: 'Claude needs you.' }]);
		expect(env.tracker.snapshot().needsPerson).toBe(true);
		expect(env.tracker.snapshot().waitingOn).toBe('Claude');

		// Clearing first waiting agent falls back to the second waiting agent without re-notifying.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'p1',
			terminalId: 't1',
			title: 'Claude',
			state: 'done',
			receivedAt: 300,
		});
		expect(env.tracker.snapshot().waitingOn).toBe('Codex');
		expect(env.notifications).toHaveLength(1);

		// Clearing all waiting agents resets the notification latch.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'p2',
			terminalId: 't2',
			title: 'Codex',
			state: 'done',
			receivedAt: 400,
		});
		expect(env.tracker.snapshot().needsPerson).toBe(false);
		expect(env.tracker.snapshot().waitingOn).toBeNull();

		// A new wait triggers a fresh notification.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'p3',
			terminalId: 't3',
			state: 'waiting',
			receivedAt: 500,
		});
		expect(env.notifications).toHaveLength(2);
		expect(env.notifications[1]).toEqual({ title: 'Orcade paused', body: 'Agent needs you.' });

		// Snapshot caps agents array at 12 even when more panes exist.
		for (let i = 0; i < 15; i += 1) {
			await env.tracker.handleEvent({
				workspaceId: 'w1',
				paneKey: `extra-${i}`,
				state: 'working',
				receivedAt: 600 + i,
			});
		}
		expect(env.tracker.snapshot().agents).toHaveLength(12);
	});

	it('deduplicates out-of-order events and replaces older terminal aliases across panes', async () => {
		const env = createTracker();

		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'pane-a',
			terminalId: 'term-1',
			title: 'Agent A',
			state: 'blocked',
			receivedAt: 1_000,
		});

		// Older event on the same pane is ignored.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'pane-a',
			terminalId: 'term-1',
			title: 'Agent A',
			state: 'done',
			receivedAt: 500,
		});
		expect(env.tracker.snapshot().needsPerson).toBe(true);

		// Older event for the same terminal under another pane is also ignored.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'pane-b',
			terminalId: 'term-1',
			title: 'Agent A',
			state: 'done',
			receivedAt: 900,
		});
		expect(env.tracker.snapshot().needsPerson).toBe(true);

		// Newer event under a different pane replaces the older alias cleanly.
		await env.tracker.handleEvent({
			workspaceId: 'w1',
			paneKey: 'pane-b',
			terminalId: 'term-1',
			title: 'Agent A',
			state: 'done',
			receivedAt: 2_000,
		});
		const snap = env.tracker.snapshot();
		expect(snap.agents.filter((agent) => agent.terminalId === 'term-1')).toHaveLength(1);
		expect(snap.needsPerson).toBe(false);
	});

	it('hydrates from global roster and resolves races without regressing newer local events', async () => {
		let release!: (value: { agents: RosterAgent[] }) => void;
		const env = createTracker({
			listAgents: () =>
				new Promise((resolve) => {
					release = resolve;
				}),
		});

		const hydrating = env.tracker.hydrate();
		await env.tracker.handleEvent({
			workspaceId: null,
			paneKey: 'pane-x',
			terminalId: 'term-x',
			title: 'X',
			state: 'done',
			receivedAt: 5_000,
		});

		release({
			agents: [
				{ title: 'No Terminal', state: 'waiting', stateStartedAt: 1_000 },
				{ terminalId: 'term-x', title: 'X', state: 'blocked', stateStartedAt: 1_000 },
				{ terminalId: 'term-y', title: 'Y', state: 'waiting', stateStartedAt: 1_000 },
			],
		});
		await hydrating;

		const snap = env.tracker.snapshot();
		expect(snap.agents.find((agent) => agent.terminalId === 'term-x')?.state).toBe('done');
		expect(snap.agents.find((agent) => agent.terminalId === 'term-y')?.state).toBe('waiting');
		expect(snap.waitingOn).toBe('Y');
	});

	it('reconciles observed workspaces in batches, prevents concurrent reconciles, and expires stale entries', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);

		const responses = new Map<string, RosterAgent[]>();
		let globalAgents: RosterAgent[] = [
			{ terminalId: 'snap-1', title: 'Snap', state: 'waiting', stateStartedAt: 1 },
		];
		const env = createTracker({
			listAgents: async (params) => ({
				agents: params?.workspaceId ? (responses.get(params.workspaceId) ?? []) : globalAgents,
			}),
		});

		await env.tracker.hydrate();
		expect(env.tracker.snapshot().needsPerson).toBe(true);

		// Register 5 workspaces to exercise batched reconciliation (> 4 per batch).
		for (let i = 1; i <= 5; i += 1) {
			await env.tracker.handleEvent({
				workspaceId: `w${i}`,
				workspaceListId: `ws-${i}`,
				paneKey: `p${i}`,
				terminalId: `t${i}`,
				title: `Agent ${i}`,
				state: 'waiting',
				receivedAt: 1_000_000,
			});
		}

		// Keep only ws-1's terminal alive in the roster; ws-2..ws-5 return empty lists.
		responses.set('ws-1', [{ terminalId: 't1', title: 'Agent 1', state: 'waiting', stateStartedAt: 999_999 }]);
		globalAgents = [];

		await env.tracker.reconcile();
		const afterReconcile = env.tracker.snapshot();
		expect(afterReconcile.agents.some((agent) => agent.terminalId === 't1')).toBe(true);
		expect(afterReconcile.agents.some((agent) => agent.terminalId === 't2')).toBe(false);
		// Unscoped snapshot entry is still within 10-minute expiry window.
		expect(afterReconcile.agents.some((agent) => agent.terminalId === 'snap-1')).toBe(true);

		// Advance 11 minutes: unscoped snap-1 expires, while ws-1 keeps t1 alive on reconcile.
		vi.advanceTimersByTime(11 * 60_000);
		await env.tracker.reconcile();
		const afterExpiry = env.tracker.snapshot();
		expect(afterExpiry.agents.some((agent) => agent.terminalId === 'snap-1')).toBe(false);
		expect(afterExpiry.agents.some((agent) => agent.terminalId === 't1')).toBe(true);

		// Advance 31 minutes with empty ws-1 roster so both entry and workspace scope expire.
		responses.set('ws-1', []);
		vi.advanceTimersByTime(31 * 60_000);
		await env.tracker.reconcile();
		expect(env.tracker.snapshot().agents).toEqual([]);
		expect(env.tracker.snapshot().needsPerson).toBe(false);
	});

	it('aborts hung roster calls on timeout and ignores stale-generation responses', async () => {
		vi.useFakeTimers();
		let aborted = false;
		const env = createTracker({
			listAgents: (_params, opts) =>
				new Promise((_resolve, reject) => {
					opts?.signal?.addEventListener('abort', () => {
						aborted = true;
						reject(new Error('aborted'));
					});
				}),
		});

		const hydrating = env.tracker.hydrate();
		await vi.advanceTimersByTimeAsync(8_000);
		await hydrating;
		expect(aborted).toBe(true);
		expect(env.tracker.snapshot().agents).toEqual([]);

		// Stale generation ignores late responses.
		let releaseLate!: (value: { agents: RosterAgent[] }) => void;
		const staleEnv = createTracker({
			listAgents: () =>
				new Promise((resolve) => {
					releaseLate = resolve;
				}),
		});
		const p = staleEnv.tracker.hydrate();
		staleEnv.setCurrentGeneration(false);
		releaseLate({ agents: [{ terminalId: 'old', title: 'Old', state: 'waiting', stateStartedAt: 1 }] });
		await p;
		expect(staleEnv.tracker.snapshot().agents).toEqual([]);
	});

	it('skips overlapping reconcile calls while one is already running', async () => {
		let release!: (value: { agents: RosterAgent[] }) => void;
		const env = createTracker({
			listAgents: () =>
				new Promise((resolve) => {
					release = resolve;
				}),
		});

		const first = env.tracker.reconcile();
		const second = env.tracker.reconcile();
		await second;
		expect(env.callMock).toHaveBeenCalledTimes(1);

		release({ agents: [] });
		await first;
	});
});
