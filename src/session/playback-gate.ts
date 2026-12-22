/** Monotonic generation token that ensures only the latest startup can attach a player. */
export class PlaybackGate {
	private generation = 0;

	/**
	 * Advance the generation counter to begin a new startup attempt.
	 *
	 * @returns Generation token for the new startup attempt.
	 */
	begin(): number {
		return ++this.generation;
	}

	/** Invalidate any in-flight startup attempt by advancing the generation counter. */
	cancel(): void {
		this.generation += 1;
	}

	/**
	 * Check whether a startup generation token is still the active one.
	 *
	 * @param generation - Token returned by {@link begin}.
	 * @returns `true` if no newer startup or cancellation has occurred.
	 */
	isCurrent(generation: number): boolean {
		return generation === this.generation;
	}
}
