// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import '../../../setup/jsdom';
import type { BeginInput } from '../../../../src/session/controller';
import { makeWorkerHost, TAKEOVER_POLL_ATTEMPTS } from '../../../../src/orca/frame/session-host';

const input: BeginInput = {
	sessionId: 'session-1',
	romHash: 'rom-hash',
	title: 'Test Game',
	system: 'gba',
};

function state(extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		epoch: 'epoch-1',
		revision: 1,
		activeSession: null,
		agents: [],
		needsPerson: false,
		waitingOn: null,
		...extra,
	};
}

const begun = () => state({ sessionStatus: 'begun', conflictWith: null });
const conflict = () =>
	state({
		sessionStatus: 'conflict',
		conflictWith: { sessionId: 'other', title: 'Test Game', source: 'editor', startedAt: 1 },
	});

describe('session host', () => {
	it('begins immediately when the ROM lease is free', async () => {
		const calls: string[] = [];
		let confirms = 0;
		const host = makeWorkerHost({
			source: 'panel',
			confirmTakeover: async () => {
				confirms += 1;
				return true;
			},
			request: async (name) => {
				calls.push(name);
				return begun();
			},
		});

		expect(await host.begin(input)).toEqual({ status: 'begun' });
		expect(calls).toEqual(['orcade.session.begin']);
		expect(confirms).toBe(0);
	});

	it('never asks the worker to stop the other session when takeover is declined', async () => {
		const calls: string[] = [];
		const host = makeWorkerHost({
			source: 'editor',
			confirmTakeover: async () => false,
			request: async (name) => {
				calls.push(name);
				return conflict();
			},
		});

		expect(await host.begin(input)).toEqual({
			status: 'conflict',
			title: 'Test Game',
			source: 'editor',
		});
		expect(calls).toEqual(['orcade.session.begin']);
	});

	it('stops the other session and retries the lease on confirmed takeover', async () => {
		const calls: string[] = [];
		let begins = 0;
		let confirms = 0;
		const host = makeWorkerHost({
			source: 'editor',
			confirmTakeover: async (held) => {
				confirms += 1;
				expect(held.source).toBe('editor');
				return true;
			},
			request: async (name) => {
				calls.push(name);
				if (name === 'orcade.session.begin') {
					begins += 1;
					return begins === 1 ? conflict() : begun();
				}
				return state();
			},
		});

		expect(await host.begin(input)).toEqual({ status: 'begun' });
		expect(confirms).toBe(1);
		expect(calls).toEqual(['orcade.session.begin', 'orcade.session.takeover', 'orcade.session.begin']);
	});

	it('re-registers an unknown session after a worker restart', async () => {
		const calls: string[] = [];
		let updates = 0;
		const host = makeWorkerHost({
			source: 'panel',
			request: async (name) => {
				calls.push(name);
				if (name === 'orcade.session.update') {
					updates += 1;
					return state({ sessionKnown: updates > 1 });
				}
				return begun();
			},
		});

		await host.begin(input);
		calls.length = 0;
		await host.update({ sessionId: input.sessionId, paused: true });
		expect(calls).toEqual(['orcade.session.update', 'orcade.session.begin', 'orcade.session.update']);
	});

	it('revokes this frame on re-registration conflict instead of duplicating play', async () => {
		const calls: string[] = [];
		let begins = 0;
		let revoked = 0;
		const host = makeWorkerHost({
			source: 'panel',
			onRevoked: () => {
				revoked += 1;
			},
			request: async (name) => {
				calls.push(name);
				if (name === 'orcade.session.begin') {
					begins += 1;
					return begins === 1 ? begun() : conflict();
				}
				if (name === 'orcade.session.update') return state({ sessionKnown: false });
				return state();
			},
		});

		await host.begin(input);
		calls.length = 0;
		await host.update({ sessionId: input.sessionId });
		expect(calls).toEqual(['orcade.session.update', 'orcade.session.begin']);
		expect(revoked).toBe(1);
	});

	it('caps takeover polling at TAKEOVER_POLL_ATTEMPTS and returns conflict', async () => {
		let begins = 0;
		const host = makeWorkerHost({
			source: 'panel',
			pollIntervalMs: 1,
			confirmTakeover: async () => true,
			request: async (name) => {
				if (name === 'orcade.session.begin') {
					begins += 1;
					return conflict();
				}
				return state();
			},
		});

		expect(await host.begin(input)).toEqual({
			status: 'conflict',
			title: 'Test Game',
			source: 'editor',
		});
		expect(TAKEOVER_POLL_ATTEMPTS).toBe(20);
		expect(begins).toBe(1 + TAKEOVER_POLL_ATTEMPTS);
	});

	it('cancels takeover polling immediately and prevents pre-aborted begins via AbortSignal', async () => {
		const preAborted = new AbortController();
		preAborted.abort();
		const preCalls: string[] = [];
		const preHost = makeWorkerHost({
			source: 'panel',
			signal: preAborted.signal,
			request: async (name) => {
				preCalls.push(name);
				return begun();
			},
		});
		await expect(preHost.begin(input)).rejects.toMatchObject({ name: 'AbortError' });
		expect(preCalls).toEqual([]);

		const pollAbort = new AbortController();
		let begins = 0;
		const pollHost = makeWorkerHost({
			source: 'panel',
			pollIntervalMs: 5_000,
			confirmTakeover: async () => true,
			request: async (name) => {
				if (name === 'orcade.session.begin') {
					begins += 1;
					return conflict();
				}
				if (name === 'orcade.session.takeover') {
					queueMicrotask(() => pollAbort.abort());
				}
				return state();
			},
		});
		await expect(pollHost.begin(input, pollAbort.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(begins).toBe(1);
	});

	it('releases the worker lease when aborted while beginOnce succeeds', async () => {
		const abort = new AbortController();
		const calls: string[] = [];
		const host = makeWorkerHost({
			source: 'panel',
			request: async (name) => {
				calls.push(name);
				if (name === 'orcade.session.begin') {
					abort.abort();
					return begun();
				}
				return state();
			},
		});
		await expect(host.begin(input, abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(calls).toEqual(['orcade.session.begin', 'orcade.session.end']);
	});

	it('clears a failed session with only its session id', async () => {
		const requests: Array<{ name: string; input: unknown }> = [];
		const host = makeWorkerHost({
			source: 'panel',
			request: async (name, input) => {
				requests.push({ name, input });
				return state();
			},
		});

		await host.fail('session-1');

		expect(requests).toEqual([{ name: 'orcade.session.fail', input: { sessionId: 'session-1' } }]);
	});
});
