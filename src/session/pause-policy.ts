// Pure pause-hold transitions for user, agent, and visibility holds.

/** Pause hold flags owned by one play session. */
export type PauseHoldState = {
	userHold: boolean;
	agentHold: boolean;
	hidden: boolean;
};

/** Effective owner token passed to the emulator engine, or null while running. */
export type PauseOwner = 'user' | 'agent' | 'visibility' | null;

/**
 * Resolve which hold owns the engine pause from the current hold flags.
 *
 * @param state Current user, agent, and visibility holds.
 * @returns Effective pause owner token, or null when the session should run.
 */
export function desiredPauseOwner(state: PauseHoldState): PauseOwner {
	return state.userHold ? 'user' : state.agentHold ? 'agent' : state.hidden ? 'visibility' : null;
}

/**
 * Toggle the user pause hold as the toggle control does: pause if running,
 * clear user and agent holds if paused.
 *
 * @param state Current pause holds.
 * @returns Updated pause holds.
 */
export function toggleUserHold(state: PauseHoldState): PauseHoldState {
	if (state.userHold || state.agentHold) return { ...state, userHold: false, agentHold: false };
	return state.hidden ? { ...state } : { ...state, userHold: true };
}

/**
 * Place an explicit user pause hold.
 *
 * @param state Current pause holds.
 * @returns Updated pause holds.
 */
export function applyUserPause(state: PauseHoldState): PauseHoldState {
	return { ...state, userHold: true };
}

/**
 * Clear user and agent holds.
 *
 * @param state Current pause holds.
 * @returns Updated pause holds.
 */
export function clearUserHolds(state: PauseHoldState): PauseHoldState {
	return { ...state, userHold: false, agentHold: false };
}

/**
 * Mark the frame hidden and apply the visibility hold.
 *
 * @param state Current pause holds.
 * @returns Updated pause holds.
 */
export function applyHiddenHold(state: PauseHoldState): PauseHoldState {
	return { ...state, hidden: true };
}

/**
 * Clear the visibility hold.
 *
 * @param state Current pause holds.
 * @returns Updated pause holds.
 */
export function clearHiddenHold(state: PauseHoldState): PauseHoldState {
	return { ...state, hidden: false };
}

/**
 * Evaluate an agent status transition and return the updated hold state.
 * Repeated updates for the same waiting key do not re-arm an agent hold after
 * the user dismissed it.
 *
 * @param args Current agent wait identity, incoming state, and auto-pause settings.
 * @returns Updated holds, agent wait fields, and whether a new hold was armed.
 */
export function transitionAgentWait(args: {
	agentBlocked: boolean;
	blockerKey: string | null;
	holds: PauseHoldState;
	state: string;
	key?: string;
	autoPause: boolean;
	autoResume: boolean;
}): {
	changed: boolean;
	agentBlocked: boolean;
	blockerKey: string | null;
	holds: PauseHoldState;
	newHold: boolean;
} {
	const { holds } = args;
	if (args.state === 'blocked' || args.state === 'waiting') {
		const key = args.key ?? null;
		const sameWait = args.agentBlocked && (key === null || args.blockerKey === null || key === args.blockerKey);
		if (sameWait) {
			return {
				changed: false,
				agentBlocked: true,
				blockerKey: args.blockerKey ?? key,
				holds,
				newHold: false,
			};
		}
		const newHold = args.autoPause && !holds.userHold && !holds.agentHold;
		return {
			changed: true,
			agentBlocked: true,
			blockerKey: key,
			holds: newHold ? { ...holds, agentHold: true } : holds,
			newHold,
		};
	}
	if (args.state === 'done' || args.state === 'working') {
		if (!args.agentBlocked) {
			return { changed: false, agentBlocked: false, blockerKey: args.blockerKey, holds, newHold: false };
		}
		return {
			changed: true,
			agentBlocked: false,
			blockerKey: null,
			holds: args.autoResume ? { ...holds, agentHold: false } : holds,
			newHold: false,
		};
	}
	return { changed: false, agentBlocked: args.agentBlocked, blockerKey: args.blockerKey, holds, newHold: false };
}
