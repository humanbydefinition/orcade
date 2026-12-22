import { describe, expect, it } from 'vitest';
import { PlaytimeTracker } from '../../../../src/session/playtime';

describe('PlaytimeTracker', () => {
	it('counts only active time and rejects sleep, clock jumps and long gaps', async () => {
		let mono = 0;
		let wall = 10_000;
		const saved: number[] = [];
		const tracker = new PlaytimeTracker(
			async (value) => {
				saved.push(value);
			},
			() => {},
			{
				monotonic: () => mono,
				wall: () => wall,
			}
		);
		const advance = (ms: number) => {
			mono += ms;
			wall += ms;
		};
		tracker.setRunning(true);
		advance(10_000);
		tracker.setRunning(false);
		advance(20_000);
		tracker.setRunning(true);
		advance(5_000);
		await tracker.checkpoint();
		wall += 100_000;
		advance(1_000);
		await tracker.checkpoint();
		advance(60_000);
		await tracker.checkpoint();
		advance(2_000);
		tracker.setRunning(false);
		await tracker.checkpoint();
		expect(saved).toEqual([15_000, 17_000]);
	});

	it('retries a failed checkpoint using the cumulative value', async () => {
		let now = 0;
		let attempts = 0;
		const statuses: boolean[] = [];
		const saved: number[] = [];
		const tracker = new PlaytimeTracker(
			async (value) => {
				if (++attempts === 1) throw new Error('offline');
				saved.push(value);
			},
			(failed) => statuses.push(failed),
			{ monotonic: () => now, wall: () => now }
		);
		tracker.setRunning(true);
		now = 1000;
		await tracker.checkpoint();
		now = 2000;
		await tracker.checkpoint();
		expect(saved).toEqual([2000]);
		expect(statuses).toEqual([true, false]);
	});

	it('returns the existing tail on no-op checkpoints without extra writes', async () => {
		const now = 0;
		let calls = 0;
		const tracker = new PlaytimeTracker(
			async () => {
				calls += 1;
			},
			() => {},
			{
				monotonic: () => now,
				wall: () => now,
			}
		);
		const first = tracker.checkpoint();
		const second = tracker.checkpoint();
		expect(first).toBe(second);
		await first;
		expect(calls).toBe(0);
	});
});
