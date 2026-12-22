// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { onPlaytimeChange, trackPlaytime, type PlaytimeUpdate } from '../../../../src/player/frame/playtime-sync';

describe('playtime sync', () => {
	it('uses injected checkpoint and clock adapters and broadcasts persisted totals', async () => {
		let now = 1000;
		const checkpoints: Array<{ sha1: string; sessionId: string; elapsedMs: number }> = [];
		const updates: PlaytimeUpdate[] = [];
		const errors: boolean[] = [];
		const unsubscribe = onPlaytimeChange((update) => updates.push(update));
		const tracker = trackPlaytime('ABCDEF', {
			checkpoint: async (sha1, sessionId, elapsedMs) => {
				checkpoints.push({ sha1, sessionId, elapsedMs });
				return elapsedMs * 2;
			},
			clock: { monotonic: () => now, wall: () => now },
			onError: (failed) => errors.push(failed),
		});
		try {
			tracker.setRunning(true);
			now += 1500;
			await tracker.checkpoint();
			now += 500;
			await tracker.checkpoint();
			expect(checkpoints).toHaveLength(2);
			expect(checkpoints[0]).toMatchObject({ sha1: 'abcdef', elapsedMs: 1500 });
			expect(checkpoints[1]).toMatchObject({ sha1: 'abcdef', elapsedMs: 2000 });
			expect(checkpoints[0].sessionId).toBe(checkpoints[1].sessionId);
			expect(updates).toEqual([
				{ sha1: 'abcdef', playtimeMs: 3000 },
				{ sha1: 'abcdef', playtimeMs: 4000 },
			]);
			expect(errors).toEqual([]);
		} finally {
			unsubscribe();
		}
	});

	it('reports failure and recovery through the callback', async () => {
		let now = 0;
		let fail = true;
		const errors: boolean[] = [];
		const tracker = trackPlaytime('a'.repeat(40), {
			checkpoint: async (_sha1, _id, elapsedMs) => {
				if (fail) throw new Error('quota full');
				return elapsedMs;
			},
			clock: { monotonic: () => now, wall: () => now },
			onError: (failed) => errors.push(failed),
		});
		tracker.setRunning(true);
		now += 1000;
		await tracker.checkpoint();
		fail = false;
		now += 1000;
		await tracker.checkpoint();
		expect(errors).toEqual([true, false]);
	});

	it('notifies fallback listeners with local and sibling-frame updates', async () => {
		const listener = vi.fn();
		const unsubscribe = onPlaytimeChange(listener);
		const tracker = trackPlaytime('b'.repeat(40), {
			checkpoint: async (_sha1, _id, elapsedMs) => elapsedMs,
			clock: { monotonic: () => 0, wall: () => 0 },
		});
		// Drive a publish through the local event path as a sibling frame would.
		window.dispatchEvent(
			new CustomEvent<PlaytimeUpdate>('orcade-playtime-changed', {
				detail: { sha1: 'c'.repeat(40), playtimeMs: 1234 },
			})
		);
		expect(listener).toHaveBeenCalledWith({ sha1: 'c'.repeat(40), playtimeMs: 1234 });
		expect(tracker).toBeInstanceOf(Object);
		unsubscribe();
		listener.mockClear();
		window.dispatchEvent(
			new CustomEvent<PlaytimeUpdate>('orcade-playtime-changed', {
				detail: { sha1: 'c'.repeat(40), playtimeMs: 2345 },
			})
		);
		expect(listener).not.toHaveBeenCalled();
	});
});
