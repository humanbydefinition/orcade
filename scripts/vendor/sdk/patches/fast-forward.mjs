const FF_METHOD = `        persistSram,
        setFastForward: (multiplier) => {
            fastForward = Math.max(1, Math.min(8, Math.floor(multiplier) || 1));
        },
        setControls,`;

/**
 * Fast-forward: run the core at 1x/2x/4x. The tick switches to
 * wall-clock pacing and runs that many frames per tick; audio is
 * drained/discarded for all but the last frame of a burst, so the
 * worklet buffer stays at realtime rate. Both cores share the tick
 * shape; only the per-frame audio step differs.
 */
export function fastForwardPatches(engine) {
	const file = `${engine}.core.js`;
	const runPatch =
		engine === 'mgba'
			? {
					description: 'fast-forward frame loop (discard intermediate audio)',
					file,
					find: `    const runFrames = (count) => {
        for (let i = 0; i < count; i++) {
            mod._mgbawasm_run_frame();
            drainAudio();
        }
    };`,
					replace: `    let fastForward = 1;
    const drainAudioDiscard = () => {
        for (;;) {
            const frames = mod._mgbawasm_read_audio(audioPtr, AUDIO_SCRATCH_FRAMES);
            if (frames <= 0)
                return;
            if (frames < AUDIO_SCRATCH_FRAMES)
                return;
        }
    };
    const runFrames = (count) => {
        for (let i = 0; i < count; i++) {
            mod._mgbawasm_run_frame();
            if (fastForward > 1 && i < count - 1)
                drainAudioDiscard();
            else
                drainAudio();
        }
    };`,
				}
			: {
					description: 'fast-forward frame loop (last frame audio only)',
					file,
					find: `    const runFrames = (count) => {
        for (let i = 0; i < count; i++) {
            // Only the last frame of a catch-up burst reaches the canvas.
            mod._s9xwasm_skip_render(i < count - 1 ? 1 : 0);
            const samps = mod._s9xwasm_exec();
            if (samps > 0) {`,
					replace: `    let fastForward = 1;
    const runFrames = (count) => {
        for (let i = 0; i < count; i++) {
            // Only the last frame of a catch-up burst reaches the canvas.
            mod._s9xwasm_skip_render(i < count - 1 ? 1 : 0);
            const samps = mod._s9xwasm_exec();
            if (samps > 0 && (fastForward === 1 || i === count - 1)) {`,
				};
	return [
		runPatch,
		{
			description: 'fast-forward uses wall-clock pacing',
			file,
			find: `        if (audioCtx.state === 'running' && audioClockAdvancing(now)) {`,
			replace: `        if (audioCtx.state === 'running' && audioClockAdvancing(now) && fastForward === 1) {`,
		},
		{
			description: 'fast-forward scales the wall-clock due count',
			file,
			find: `            const due = Math.floor(((now - wallClockStart) / 1000) * framerate);`,
			replace: `            const due = Math.floor(((now - wallClockStart) / 1000) * framerate * fastForward);`,
		},
		{
			description: 'fast-forward scales the per-tick frame cap',
			file,
			find: `        frames = Math.max(0, Math.min(MAX_FRAMES_PER_TICK, frames));`,
			replace: `        frames = Math.max(0, Math.min(MAX_FRAMES_PER_TICK * fastForward, frames));`,
		},
		{
			description: 'expose setFastForward on the core object',
			file,
			find: `        persistSram,
        setControls,`,
			replace: FF_METHOD,
		},
	];
}

/** Delegate setFastForward from the play object to the core. */
export function fastForwardSdkPatch(file) {
	const anchor = `    setControls(controls) {
        this.#controls = controls;
        this.#core?.setControls(controls);
    }`;
	return {
		description: 'add play-level setFastForward',
		file,
		find: anchor,
		replace:
			`    setFastForward(multiplier) {
        this.#core?.setFastForward?.(multiplier);
    }
` + anchor,
	};
}
