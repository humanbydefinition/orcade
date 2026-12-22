/** Clock abstraction providing monotonic, wall-clock, and optional visible-duration measurements. */
export type PlaytimeClock = { monotonic(): number; wall(): number; visibleMs?(start: number, end: number): number };

/** Use the browser's visibility timeline when it is available. */
function visibleMs(start: number, end: number): number {
	try {
		const entries = performance.getEntriesByType('visibility-state');
		if (!entries.length) return end - start;
		// Scan backward to the entry active at `start` so long sessions stay O(1).
		let index = entries.length - 1;
		while (index > 0 && entries[index].startTime > start) index -= 1;
		let total = 0;
		for (; index < entries.length; index += 1) {
			const entry = entries[index];
			if (entry.startTime >= end) break;
			if (entry.name !== 'visible') continue;
			const from = Math.max(start, entry.startTime);
			const to = Math.min(end, entries[index + 1]?.startTime ?? end);
			total += Math.max(0, to - from);
		}
		return total;
	} catch {
		return end - start;
	}
}

const browserClock: PlaytimeClock = {
	monotonic: () => performance.now(),
	wall: () => Date.now(),
	visibleMs,
};

/** Cumulative session accounting; persisted checkpoints are safe to retry. */
export class PlaytimeTracker {
	private running = false;
	private elapsed = 0;
	private lastMono = 0;
	private lastWall = 0;
	private tail: Promise<void> = Promise.resolve();
	private lastSaved = 0;
	private failed = false;

	constructor(
		private readonly save: (elapsedMs: number) => Promise<void>,
		private readonly onError: (failed: boolean) => void = () => {},
		private readonly clock: PlaytimeClock = browserClock
	) {}

	private sample(): void {
		const mono = this.clock.monotonic();
		const wall = this.clock.wall();
		if (this.running) {
			const elapsed = mono - this.lastMono;
			const wallElapsed = wall - this.lastWall;
			// Discard uncertain intervals after suspension, throttling or a clock change.
			if (elapsed >= 0 && elapsed <= 45_000 && wallElapsed >= 0 && Math.abs(wallElapsed - elapsed) <= 5_000) {
				const visible = this.clock.visibleMs?.(this.lastMono, mono) ?? elapsed;
				this.elapsed += Math.min(elapsed, Math.max(0, visible));
			}
		}
		this.lastMono = mono;
		this.lastWall = wall;
	}

	/**
	 * Sample elapsed time up to now and toggle whether playtime is actively accruing.
	 *
	 * @param running - `true` while the game is actively running; `false` when paused or stopped.
	 */
	setRunning(running: boolean): void {
		this.sample();
		this.running = running;
	}

	/**
	 * Sample elapsed time and persist any newly accrued milliseconds in serialized order.
	 *
	 * @returns Promise that settles after the queued checkpoint write completes.
	 */
	checkpoint(): Promise<void> {
		this.sample();
		const value = Math.floor(this.elapsed);
		if (value <= this.lastSaved) return this.tail;
		const write = this.tail.then(async () => {
			if (value <= this.lastSaved) return;
			try {
				await this.save(value);
				this.lastSaved = value;
				if (this.failed) {
					this.failed = false;
					this.onError(false);
				}
			} catch {
				if (!this.failed) {
					this.failed = true;
					this.onError(true);
				}
			}
		});
		this.tail = write;
		return write;
	}
}
