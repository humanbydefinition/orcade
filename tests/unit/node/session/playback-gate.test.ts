import { describe, expect, it } from 'vitest';
import { PlaybackGate } from '../../../../src/session/playback-gate';

describe('PlaybackGate', () => {
	it('prevents a stopped startup from attaching a late player', async () => {
		const gate = new PlaybackGate();
		let release!: () => void;
		const pending = new Promise<void>((resolve) => {
			release = resolve;
		});
		const generation = gate.begin();
		let attached = false;
		const startup = (async () => {
			await pending;
			if (gate.isCurrent(generation)) attached = true;
		})();
		gate.cancel();
		release();
		await startup;
		expect(attached).toBe(false);
		const next = gate.begin();
		expect(gate.isCurrent(next)).toBe(true);
		expect(gate.isCurrent(generation)).toBe(false);
	});

	it('invalidates an earlier startup on a later switch', () => {
		const gate = new PlaybackGate();
		const first = gate.begin();
		const second = gate.begin();
		expect(gate.isCurrent(first)).toBe(false);
		expect(gate.isCurrent(second)).toBe(true);
	});
});
