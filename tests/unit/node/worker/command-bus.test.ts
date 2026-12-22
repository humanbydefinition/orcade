import { describe, expect, it, vi } from 'vitest';
import type { OrcaWorkerApi } from 'orca/worker';
import type { OrcadeCommand } from '../../../../src/shared/protocol';
import { CommandBus } from '../../../../src/worker/command-bus';

function createBus(
	options: {
		initial?: unknown;
		activeSessions?: string[];
		failGet?: boolean;
		failSet?: boolean;
		failPost?: boolean;
		onSet?: (value: unknown) => Promise<void>;
	} = {}
) {
	const active = new Set(options.activeSessions ?? ['s1']);
	const storage = new Map<string, unknown>();
	if (options.initial !== undefined) storage.set('pendingCommands', options.initial);
	const posted: Array<{ event: string; payload: unknown }> = [];
	const logs: string[] = [];

	const api = {
		storage: {
			get: vi.fn(async (key: string) => {
				if (options.failGet) throw new Error('read error');
				return storage.get(key);
			}),
			set: vi.fn(async (key: string, value: unknown) => {
				if (options.onSet) await options.onSet(value);
				if (options.failSet) throw new Error('write error');
				storage.set(key, value);
			}),
		},
		panels: {
			post: vi.fn((event: string, payload: unknown) => {
				if (options.failPost) throw new Error('no panel');
				posted.push({ event, payload });
			}),
		},
		log: vi.fn((message: string) => {
			logs.push(message);
		}),
	} as unknown as OrcaWorkerApi;

	const bus = new CommandBus(api, 'epoch-1', (sessionId) => active.has(sessionId));
	return { bus, api, active, storage, posted, logs };
}

describe('CommandBus', () => {
	it('loads valid persisted commands for active sessions and enforces the per-session cap', async () => {
		const manyValid: OrcadeCommand[] = Array.from({ length: 105 }, (_, i) => ({
			id: `e:${i}`,
			sessionId: 's1',
			action: 'toggle',
		}));
		const { bus } = createBus({
			activeSessions: ['s1'],
			initial: [
				null,
				[],
				{ id: 123, sessionId: 's1', action: 'toggle' },
				{ id: 'bad-action', sessionId: 's1', action: 'explode' },
				{ id: 'inactive', sessionId: 's-dead', action: 'pause' },
				...manyValid,
			],
		});

		await bus.load();
		const pending = await bus.pending('s1');
		expect(pending).toHaveLength(100);
		expect(pending[0]?.id).toBe('e:0');
		expect(await bus.pending('s-dead')).toEqual([]);
	});

	it('tolerates non-array storage and storage read errors during load', async () => {
		const nonArray = createBus({ initial: 'corrupted' });
		await nonArray.bus.load();
		expect(await nonArray.bus.pending('s1')).toEqual([]);

		const failing = createBus({ failGet: true });
		await failing.bus.load();
		expect(await failing.bus.pending('s1')).toEqual([]);
	});

	it('enqueues, notifies panels, acknowledges head commands, and clears sessions', async () => {
		const { bus, posted, storage } = createBus({ activeSessions: ['s1', 's2'] });

		await bus.enqueue('s1', 'pause');
		await bus.enqueue('s1', 'resume');
		await bus.enqueue('s2', 'quit');

		const s1Pending = await bus.pending('s1');
		expect(s1Pending.map((cmd) => cmd.action)).toEqual(['pause', 'resume']);
		expect(s1Pending[0]?.id).toBe('epoch-1:1');
		expect(s1Pending[1]?.id).toBe('epoch-1:2');
		expect(posted).toEqual([
			{ event: 'orcade.commands.changed', payload: { sessionId: 's1' } },
			{ event: 'orcade.commands.changed', payload: { sessionId: 's1' } },
			{ event: 'orcade.commands.changed', payload: { sessionId: 's2' } },
		]);

		// Wrong ID does not ack head command.
		await bus.ack('s1', 'epoch-1:2');
		expect(await bus.pending('s1')).toHaveLength(2);

		// Matching head ID removes only the head command.
		await bus.ack('s1', 'epoch-1:1');
		expect((await bus.pending('s1')).map((cmd) => cmd.id)).toEqual(['epoch-1:2']);

		// Acking the last command removes the session entry cleanly.
		await bus.ack('s1', 'epoch-1:2');
		expect(await bus.pending('s1')).toEqual([]);

		// Clear session discards remaining queued commands and updates storage.
		await bus.clearSession('s2');
		expect(await bus.pending('s2')).toEqual([]);
		expect(storage.get('pendingCommands')).toEqual([]);
	});

	it('rejects inactive sessions and queues over the 100-command limit', async () => {
		const { bus } = createBus({ activeSessions: ['s1'] });

		await expect(bus.enqueue('unknown', 'toggle')).rejects.toThrow(/no longer active/);

		for (let i = 0; i < 100; i += 1) {
			await bus.enqueue('s1', 'toggle');
		}
		await expect(bus.enqueue('s1', 'toggle')).rejects.toThrow(/too many pending commands/);
	});

	it('ignores closed panel post errors and rolls back in-memory state when storage persist fails', async () => {
		const closedPanel = createBus({ activeSessions: ['s1'], failPost: true });
		await closedPanel.bus.enqueue('s1', 'save');
		expect(await closedPanel.bus.pending('s1')).toHaveLength(1);

		const failingWrite = createBus({ activeSessions: ['s1'], failSet: true });
		await expect(failingWrite.bus.enqueue('s1', 'save')).rejects.toThrow(/write error/);
		await failingWrite.bus.flush();
		expect(await failingWrite.bus.pending('s1')).toEqual([]);
		expect(failingWrite.logs.some((line) => line.includes('command queue persist failed'))).toBe(true);

		// clearSession swallows persistence errors cleanly.
		await expect(failingWrite.bus.clearSession('s1')).resolves.toBeUndefined();
	});

	it('serializes overlapping writes and waits on flush and pending', async () => {
		let releaseFirst!: () => void;
		let enteredFirst!: () => void;
		let firstEntered = new Promise<void>((resolve) => {
			enteredFirst = resolve;
		});
		let writeCalls = 0;
		const { bus, active } = createBus({
			activeSessions: ['s1'],
			onSet: async () => {
				writeCalls += 1;
				if (writeCalls === 1) {
					enteredFirst();
					await new Promise<void>((resolve) => {
						releaseFirst = resolve;
					});
				}
			},
		});

		const first = bus.enqueue('s1', 'pause');
		const second = bus.enqueue('s1', 'resume');
		let pendingResolved = false;
		const pendingPromise = bus.pending('s1').then((cmds) => {
			pendingResolved = true;
			return cmds;
		});

		await firstEntered;
		expect(pendingResolved).toBe(false);

		releaseFirst();
		await Promise.all([first, second]);
		const cmds = await pendingPromise;
		expect(cmds.map((cmd) => cmd.action)).toEqual(['pause', 'resume']);

		// If session ends while an enqueue waits behind a previous write, the queued enqueue rejects.
		writeCalls = 0;
		firstEntered = new Promise<void>((resolve) => {
			enteredFirst = resolve;
		});
		const blocking = bus.enqueue('s1', 'save');
		const trailing = bus.enqueue('s1', 'load');
		const trailingAssertion = expect(trailing).rejects.toThrow(/no longer active/);
		await firstEntered;
		active.delete('s1');
		releaseFirst();
		await blocking;
		await trailingAssertion;
		await bus.flush();
	});
});
