import { describe, expect, it, vi } from 'vitest';
import type { OrcaWorkerApi } from 'orca/worker';
import type { ActiveSession, OrcadeControlAction } from '../../../../src/shared/protocol';
import {
	findSessionConflict,
	isReclaimableConflict,
	SESSION_OWNER_RECLAIM_MS,
	SESSION_RECLAIM_MS,
	SessionRegistry,
	TAKEOVER_FORCE_EXPIRE_MS,
} from '../../../../src/worker/session-registry';

function createMockApi(initialSessions?: unknown, options: { failSet?: boolean; failGet?: boolean } = {}) {
	const storageData = new Map<string, unknown>();
	if (initialSessions !== undefined) storageData.set('activeSessions', initialSessions);
	const logs: string[] = [];
	let setCount = 0;

	const api = {
		storage: {
			get: vi.fn(async (key: string) => {
				if (options.failGet) throw new Error('storage read failed');
				return storageData.get(key);
			}),
			set: vi.fn(async (key: string, value: unknown) => {
				setCount += 1;
				if (options.failSet) throw new Error('storage write failed');
				storageData.set(key, value);
			}),
		},
		log: vi.fn((message: string) => {
			logs.push(message);
		}),
	} as unknown as OrcaWorkerApi;

	return {
		api,
		storageData,
		logs,
		get setCount() {
			return setCount;
		},
	};
}

function createRegistry(
	overrides: {
		initialSessions?: unknown;
		failSet?: boolean;
		failGet?: boolean;
		isCurrentGeneration?: () => boolean;
		clearCommands?: (sessionId: string) => Promise<void>;
		enqueueCommand?: (sessionId: string, action: OrcadeControlAction) => Promise<void>;
	} = {}
) {
	const mock = createMockApi(overrides.initialSessions, {
		failSet: overrides.failSet,
		failGet: overrides.failGet,
	});
	const cleared: string[] = [];
	const enqueued: Array<{ sessionId: string; action: OrcadeControlAction }> = [];
	let changes = 0;
	let currentGen = true;

	const registry = new SessionRegistry({
		api: mock.api,
		clearCommands: vi.fn(async (sessionId: string) => {
			cleared.push(sessionId);
			await overrides.clearCommands?.(sessionId);
		}),
		enqueueCommand:
			overrides.enqueueCommand ??
			vi.fn(async (sessionId: string, action: OrcadeControlAction) => {
				enqueued.push({ sessionId, action });
			}),
		onChange: vi.fn(() => {
			changes += 1;
		}),
		isCurrentGeneration: overrides.isCurrentGeneration ?? (() => currentGen),
	});

	return {
		registry,
		mock,
		cleared,
		enqueued,
		get changes() {
			return changes;
		},
		setCurrentGeneration(value: boolean) {
			currentGen = value;
		},
	};
}

describe('findSessionConflict', () => {
	it('ignores the owning session, different ROM hashes, and stale leases', () => {
		const now = 10 * 60 * 1000;
		const fresh: ActiveSession = {
			sessionId: 'fresh',
			romHash: 'rom-a',
			title: 'Rom A',
			system: 'gba',
			source: 'panel',
			startedAt: 1,
			paused: false,
			agentBlocked: false,
			lastHeartbeatAt: now - 1_000,
		};
		const stale: ActiveSession = {
			...fresh,
			sessionId: 'stale',
			lastHeartbeatAt: now - 5 * 60 * 1000,
		};

		expect(findSessionConflict([fresh], 'rom-a', 'fresh', now)).toBeNull();
		expect(findSessionConflict([stale], 'rom-a', 'other', now)).toBeNull();
		expect(findSessionConflict([fresh], 'rom-b', 'other', now)).toBeNull();
		expect(findSessionConflict([fresh], 'rom-a', 'other', now)?.sessionId).toBe('fresh');
	});
});

describe('isReclaimableConflict', () => {
	it('reclaims same-owner silent leases and same-source stale leases only', () => {
		const now = 10 * 60 * 1000;
		const base: Omit<ActiveSession, 'source' | 'lastHeartbeatAt'> = {
			sessionId: 's1',
			romHash: 'rom-a',
			title: 'Rom A',
			system: 'gba',
			startedAt: 1,
			paused: false,
			agentBlocked: false,
		};

		const owned: ActiveSession = {
			...base,
			source: 'editor',
			ownerId: 'tab-1',
			lastHeartbeatAt: now - SESSION_OWNER_RECLAIM_MS - 1,
		};
		expect(isReclaimableConflict(owned, 'editor', 'tab-1', now)).toBe(true);
		expect(isReclaimableConflict(owned, 'editor', 'tab-2', now)).toBe(false);
		expect(
			isReclaimableConflict({ ...owned, lastHeartbeatAt: now - SESSION_OWNER_RECLAIM_MS }, 'editor', 'tab-1', now)
		).toBe(false);

		const staleSameSource: ActiveSession = {
			...base,
			source: 'editor',
			lastHeartbeatAt: now - SESSION_RECLAIM_MS - 1,
		};
		expect(isReclaimableConflict(staleSameSource, 'editor', undefined, now)).toBe(true);
		expect(isReclaimableConflict(staleSameSource, 'panel', undefined, now)).toBe(false);
		expect(
			isReclaimableConflict(
				{ ...staleSameSource, lastHeartbeatAt: now - SESSION_RECLAIM_MS },
				'editor',
				undefined,
				now
			)
		).toBe(false);
	});
});

describe('SessionRegistry', () => {
	it('registers, renews, updates, ends, and fails sessions with persistence', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(100_000);
		const env = createRegistry();

		expect(env.registry.size).toBe(0);
		expect(env.registry.latest()).toBeNull();

		const begun = await env.registry.begin(
			{ sessionId: 's1', romHash: 'rom-1', title: 'Alpha', system: 'gba' },
			'panel-1'
		);
		expect(begun).toEqual({ sessionStatus: 'begun', conflictWith: null });
		expect(env.registry.has('s1')).toBe(true);
		expect(env.registry.size).toBe(1);
		expect(env.registry.latest()?.source).toBe('panel');
		expect(env.registry.latest()?.ownerId).toBe('panel-1');
		expect(env.changes).toBe(1);

		vi.advanceTimersByTime(5_000);
		const renewed = await env.registry.begin(
			{ sessionId: 's1', romHash: 'rom-1', title: 'Alpha', system: 'gba' },
			'panel-2'
		);
		expect(renewed).toEqual({ sessionStatus: 'begun', conflictWith: null });
		expect(env.registry.latest()?.ownerId).toBe('panel-2');
		expect(env.registry.latest()?.lastHeartbeatAt).toBe(105_000);

		const updated = await env.registry.update({ sessionId: 's1', paused: true, agentBlocked: true });
		expect(updated).toEqual({ sessionKnown: true });
		expect(env.registry.latest()?.paused).toBe(true);
		expect(env.registry.latest()?.agentBlocked).toBe(true);

		const unknown = await env.registry.update({ sessionId: 'missing', paused: false });
		expect(unknown).toEqual({ sessionKnown: false });

		await env.registry.end('s1');
		expect(env.registry.size).toBe(0);
		expect(env.cleared).toEqual(['s1']);

		await env.registry.begin({
			sessionId: 's2',
			romHash: 'rom-2',
			title: 'Beta',
			system: 'snes',
			source: 'editor',
		});
		await env.registry.fail('s2');
		expect(env.registry.size).toBe(0);
		expect(env.cleared).toEqual(['s1', 's2']);
	});

	it('detects conflicts, allows concurrent different ROMs, and silently reclaims stale leases', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(200_000);
		const env = createRegistry();

		await env.registry.begin(
			{ sessionId: 'panel-1', romHash: 'same', title: 'Game', system: 'gba', source: 'panel' },
			'owner-a'
		);

		const conflict = await env.registry.begin(
			{ sessionId: 'editor-1', romHash: 'same', title: 'Game', system: 'gba', source: 'editor' },
			'owner-b'
		);
		expect(conflict.sessionStatus).toBe('conflict');
		expect(conflict.conflictWith?.sessionId).toBe('panel-1');
		expect(conflict.conflictWith?.source).toBe('panel');

		vi.advanceTimersByTime(1_000);
		const other = await env.registry.begin({
			sessionId: 'editor-other',
			romHash: 'other',
			title: 'Other',
			system: 'nds',
			source: 'editor',
		});
		expect(other.sessionStatus).toBe('begun');
		expect(env.registry.latest()?.sessionId).toBe('editor-other');

		// Same owner silent beyond SESSION_OWNER_RECLAIM_MS reclaims silently.
		vi.advanceTimersByTime(SESSION_OWNER_RECLAIM_MS + 100);
		const reclaimed = await env.registry.begin(
			{ sessionId: 'panel-2', romHash: 'same', title: 'Game', system: 'gba', source: 'panel' },
			'owner-a'
		);
		expect(reclaimed).toEqual({ sessionStatus: 'begun', conflictWith: null });
		expect(env.registry.has('panel-1')).toBe(false);
		expect(env.registry.has('panel-2')).toBe(true);
		expect(env.cleared).toContain('panel-1');

		// A completely stale lease (> 5 min) from another source does not block a new begin.
		vi.advanceTimersByTime(6 * 60 * 1000);
		const replacedStale = await env.registry.begin({
			sessionId: 'editor-2',
			romHash: 'same',
			title: 'Game',
			system: 'gba',
			source: 'editor',
		});
		expect(replacedStale).toEqual({ sessionStatus: 'begun', conflictWith: null });
		expect(env.registry.has('panel-2')).toBe(false);
		expect(env.registry.has('editor-2')).toBe(true);
	});

	it('holds the replacement lease while the previous lease commands are being cleared', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(200_000);
		let finishCleanup!: () => void;
		const cleanup = new Promise<void>((resolve) => {
			finishCleanup = resolve;
		});
		const { registry, cleared, mock } = createRegistry({ clearCommands: () => cleanup });
		const game = { romHash: 'same', title: 'Game', system: 'gba', source: 'editor' } as const;
		await registry.begin({ ...game, sessionId: 'original' }, 'tab-1');
		vi.advanceTimersByTime(SESSION_OWNER_RECLAIM_MS + 1);

		const reclaim = registry.begin({ ...game, sessionId: 'replacement' }, 'tab-1');
		expect(cleared).toEqual(['original']);
		const competing = registry.begin({ ...game, sessionId: 'competing' }, 'tab-2');
		finishCleanup();

		expect(await reclaim).toEqual({ sessionStatus: 'begun', conflictWith: null });
		expect(await competing).toMatchObject({
			sessionStatus: 'conflict',
			conflictWith: { sessionId: 'replacement' },
		});
		expect(registry.size).toBe(1);
		expect(mock.storageData.get('activeSessions')).toEqual([expect.objectContaining({ sessionId: 'replacement' })]);
	});

	it('takeover sends quit and force-expires only when generation and session remain current', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(300_000);
		const env = createRegistry();

		// No-op when ROM has no active session.
		await env.registry.takeover('missing-rom');
		expect(env.enqueued).toEqual([]);

		await env.registry.begin({ sessionId: 's1', romHash: 'rom-x', title: 'Game', system: 'gba', source: 'editor' });
		await env.registry.takeover('rom-x');
		expect(env.enqueued).toEqual([{ sessionId: 's1', action: 'quit' }]);
		expect(env.registry.has('s1')).toBe(true);

		await vi.advanceTimersByTimeAsync(TAKEOVER_FORCE_EXPIRE_MS);
		expect(env.registry.has('s1')).toBe(false);
		expect(env.cleared).toEqual(['s1']);

		// Takeover still schedules force-expiry even if enqueueCommand fails, and skips expiry if generation changed.
		const failingEnv = createRegistry({
			enqueueCommand: async () => {
				throw new Error('command queue full');
			},
		});
		await failingEnv.registry.begin({ sessionId: 's2', romHash: 'rom-y', title: 'Game', system: 'gba' });
		await failingEnv.registry.takeover('rom-y');
		failingEnv.setCurrentGeneration(false);
		await vi.advanceTimersByTimeAsync(TAKEOVER_FORCE_EXPIRE_MS);
		expect(failingEnv.registry.has('s2')).toBe(true);
	});

	it('prunes expired sessions and hydrates valid records on load', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);

		const env = createRegistry({
			initialSessions: [
				null,
				{ noId: true },
				{
					sessionId: 'stale-1',
					romHash: 'r1',
					title: 'Old',
					system: 'gb',
					source: 'unknown',
					startedAt: 1,
					paused: 1,
					agentBlocked: 0,
					lastHeartbeatAt: 1_000_000 - 6 * 60 * 1000,
				},
				{
					sessionId: 'fresh-1',
					romHash: 'r2',
					title: 'Fresh',
					system: 'gba',
					source: 'editor',
					startedAt: 2,
					paused: false,
					agentBlocked: true,
				},
			],
		});

		await env.registry.load();
		expect(env.registry.size).toBe(2);
		expect(env.registry.latest()?.sessionId).toBe('fresh-1');
		expect(env.registry.latest()?.source).toBe('editor');

		env.registry.prune();
		expect(env.registry.has('stale-1')).toBe(false);
		expect(env.registry.has('fresh-1')).toBe(true);
		expect(env.cleared).toEqual(['stale-1']);

		const changesBeforeSecondPrune = env.changes;
		env.registry.prune();
		expect(env.changes).toBe(changesBeforeSecondPrune);
	});

	it('handles storage read/write failures cleanly and flushes serialized writes', async () => {
		const brokenGet = createRegistry({ failGet: true });
		await brokenGet.registry.load();
		expect(brokenGet.registry.size).toBe(0);

		const brokenSet = createRegistry({ failSet: true });
		await brokenSet.registry.begin({ sessionId: 's1', romHash: 'r1', title: 'T', system: 'gba' });
		await brokenSet.registry.flush();
		expect(brokenSet.registry.has('s1')).toBe(true);
		expect(brokenSet.mock.logs.some((line) => line.includes('session ledger persist failed'))).toBe(true);
	});
});
