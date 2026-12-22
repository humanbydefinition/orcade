import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrcaWorkerApi } from 'orca/worker';
import * as worker from '../../../../src/worker/index';

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void };

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function createApi(storage: Record<string, unknown> = {}) {
	const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
	const disposers: string[] = [];
	const posted: string[] = [];
	const storageGet = vi.fn(async (key: string) => storage[key]);
	const api = {
		storage: {
			get: storageGet,
			set: vi.fn(async (key: string, value: unknown) => {
				storage[key] = value;
			}),
		},
		host: {
			call: vi.fn(async () => ({})),
		},
		log: vi.fn(),
		panels: {
			handle: vi.fn((name: string, handler: (input: unknown, context: unknown) => unknown) => {
				handlers.set(name, handler);
				return {
					dispose: () => {
						disposers.push(name);
						handlers.delete(name);
					},
				};
			}),
			post: vi.fn((event: string) => {
				posted.push(event);
			}),
		},
		commands: {
			register: vi.fn(() => ({
				dispose: () => {
					disposers.push('command');
				},
			})),
		},
		events: {
			on: vi.fn(() => ({
				dispose: () => {
					disposers.push('event');
				},
			})),
		},
	} as unknown as OrcaWorkerApi;
	return {
		api,
		handlers,
		disposers,
		posted,
		storageGet,
		storage,
	};
}

afterEach(async () => {
	await worker.deactivate();
	vi.restoreAllMocks();
});

describe('worker activation lifecycle', () => {
	it('gates requests on hydration so restored leases and commands are visible', async () => {
		const savedSession = {
			sessionId: 'saved',
			romHash: 'rom',
			title: 'Saved Game',
			system: 'gba',
			source: 'editor',
			startedAt: 10,
			paused: false,
			agentBlocked: false,
			lastHeartbeatAt: Date.now(),
		};
		const savedCommands = [{ id: 'e:1', sessionId: 'saved', action: 'toggle' }];
		const env = createApi({ activeSessions: [savedSession], pendingCommands: savedCommands });
		const leases = deferred<unknown>();
		const commands = deferred<unknown>();
		env.storageGet.mockImplementation((key: string) =>
			key === 'activeSessions'
				? leases.promise
				: key === 'pendingCommands'
					? commands.promise
					: Promise.resolve(undefined)
		);

		const activating = worker.activate(env.api);
		await vi.waitFor(() => expect(env.storageGet).toHaveBeenCalledWith('activeSessions'));
		const stateHandler = env.handlers.get('orcade.state')!;
		const pendingHandler = env.handlers.get('orcade.commands.pending')!;
		const stateRequest = stateHandler({}, { panel: { id: 'panel-1', surface: 'editor' } });
		const pendingRequest = pendingHandler({ sessionId: 'saved' }, { panel: { id: 'panel-1' } });
		let stateSettled = false;
		void Promise.resolve(stateRequest).then(() => {
			stateSettled = true;
		});
		await Promise.resolve();
		expect(stateSettled).toBe(false);

		leases.resolve([savedSession]);
		await vi.waitFor(() => expect(env.storageGet).toHaveBeenCalledWith('pendingCommands'));
		expect(stateSettled).toBe(false);
		commands.resolve(savedCommands);

		expect(await stateRequest).toMatchObject({ activeSession: { sessionId: 'saved' } });
		expect(await pendingRequest).toEqual(savedCommands);
		await activating;
	});

	it('owns disposal and maintenance resources when deactivated during hydration', async () => {
		const env = createApi();
		const leases = deferred<unknown>();
		env.storageGet.mockReturnValue(leases.promise);
		const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

		const activating = worker.activate(env.api);
		await vi.waitFor(() => expect(env.storageGet).toHaveBeenCalledWith('activeSessions'));
		expect(env.handlers.has('orcade.session.begin')).toBe(true);

		await worker.deactivate();
		expect(env.handlers.size).toBe(0);
		expect(env.disposers).toEqual(
			expect.arrayContaining([
				'orcade.state',
				'orcade.session.begin',
				'orcade.control',
				'orcade.screenshot.save',
				'command',
				'event',
			])
		);

		leases.resolve([]);
		await activating;
		expect(setIntervalSpy).not.toHaveBeenCalled();
		expect(env.posted).toEqual([]);
		expect(env.api.host.call).not.toHaveBeenCalled();
	});

	it('rejects a request that was waiting when its activation stopped', async () => {
		const env = createApi();
		const leases = deferred<unknown>();
		env.storageGet.mockReturnValue(leases.promise);
		const activating = worker.activate(env.api);
		await vi.waitFor(() => expect(env.storageGet).toHaveBeenCalled());
		const request = env.handlers.get('orcade.state')!({}, { panel: { id: 'panel-1' } });
		await worker.deactivate();
		await expect(request).rejects.toThrow(/not ready/);
		leases.resolve([]);
		await activating;
	});

	it.each(['deactivate', 'replace'] as const)('handles %s while a replacement waits for a flush', async (action) => {
		const previous = createApi();
		const superseded = createApi();
		const replacement = createApi();
		await worker.activate(previous.api);
		const write = deferred<void>();
		vi.mocked(previous.api.storage.set).mockReturnValueOnce(write.promise);
		const begin = previous.handlers.get('orcade.session.begin')!(
			{ sessionId: 'live', romHash: 'rom', title: 'Game', system: 'gba' },
			{ panel: { id: 'tab' } }
		);
		await vi.waitFor(() =>
			expect(previous.api.storage.set).toHaveBeenCalledWith('activeSessions', expect.anything())
		);

		const activating = worker.activate(superseded.api);
		const next = action === 'deactivate' ? worker.deactivate() : worker.activate(replacement.api);
		const startedBeforeFlush = replacement.storageGet.mock.calls.length;
		write.resolve();
		await Promise.all([activating, next, begin]);

		expect(startedBeforeFlush).toBe(0);
		expect(superseded.handlers.size).toBe(0);
		expect(superseded.storageGet).not.toHaveBeenCalled();
		expect(superseded.posted).toEqual([]);
		expect(replacement.handlers.has('orcade.state')).toBe(action === 'replace');
	});

	it('clears only the timer owned by the previous activation', async () => {
		const timers: number[] = [];
		const cleared: number[] = [];
		let next = 0;
		vi.spyOn(globalThis, 'setInterval').mockImplementation(() => {
			const id = ++next;
			timers.push(id);
			return id as unknown as ReturnType<typeof setInterval>;
		});
		vi.spyOn(globalThis, 'clearInterval').mockImplementation((id) => {
			cleared.push(Number(id));
		});

		await worker.activate(createApi().api);
		expect(timers).toEqual([1]);
		await worker.deactivate();
		expect(cleared).toEqual([1]);

		await worker.activate(createApi().api);
		expect(timers).toEqual([1, 2]);
		expect(cleared).toEqual([1]);
		await worker.deactivate();
		expect(cleared).toEqual([1, 2]);
	});
});
