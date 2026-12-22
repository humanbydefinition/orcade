import { describe, expect, it } from 'vitest';
import {
	applyHiddenHold,
	applyUserPause,
	clearHiddenHold,
	clearUserHolds,
	desiredPauseOwner,
	toggleUserHold,
	transitionAgentWait,
	type PauseHoldState,
} from '../../../../src/session/pause-policy';

const base: PauseHoldState = { userHold: false, agentHold: false, hidden: false };

describe('pause policy', () => {
	it('resolves the effective owner with user, agent, then visibility priority', () => {
		expect(desiredPauseOwner(base)).toBeNull();
		expect(desiredPauseOwner({ ...base, hidden: true })).toBe('visibility');
		expect(desiredPauseOwner({ ...base, hidden: true, agentHold: true })).toBe('agent');
		expect(desiredPauseOwner({ ...base, hidden: true, agentHold: true, userHold: true })).toBe('user');
	});

	it('toggles user pause without pausing a hidden frame and clears user/agent holds', () => {
		expect(toggleUserHold(base)).toEqual({ ...base, userHold: true });
		expect(toggleUserHold({ ...base, hidden: true })).toEqual({ ...base, hidden: true });
		expect(toggleUserHold({ ...base, userHold: true, agentHold: true })).toEqual(base);
		expect(toggleUserHold({ ...base, agentHold: true })).toEqual(base);
		expect(applyUserPause(base)).toEqual({ ...base, userHold: true });
		expect(clearUserHolds({ ...base, userHold: true, agentHold: true, hidden: true })).toEqual({
			...base,
			hidden: true,
		});
		expect(clearHiddenHold(applyHiddenHold(base))).toEqual(base);
	});

	it('arms and releases agent waits without re-arming a dismissed wait', () => {
		const armed = transitionAgentWait({
			agentBlocked: false,
			blockerKey: null,
			holds: base,
			state: 'blocked',
			key: 'Claude',
			autoPause: true,
			autoResume: false,
		});
		expect(armed).toMatchObject({
			changed: true,
			agentBlocked: true,
			blockerKey: 'Claude',
			newHold: true,
			holds: { ...base, agentHold: true },
		});
		const repeated = transitionAgentWait({
			agentBlocked: true,
			blockerKey: 'Claude',
			holds: base,
			state: 'waiting',
			key: 'Claude',
			autoPause: true,
			autoResume: false,
		});
		expect(repeated).toMatchObject({ changed: false, newHold: false, blockerKey: 'Claude' });
		const cleared = transitionAgentWait({
			agentBlocked: true,
			blockerKey: 'Claude',
			holds: { ...base, agentHold: true },
			state: 'done',
			autoPause: true,
			autoResume: true,
		});
		expect(cleared).toMatchObject({ changed: true, agentBlocked: false, holds: base });
		const stillHeld = transitionAgentWait({
			agentBlocked: true,
			blockerKey: 'Claude',
			holds: { ...base, agentHold: true },
			state: 'done',
			autoPause: true,
			autoResume: false,
		});
		expect(stillHeld.holds.agentHold).toBe(true);
		const userHold = transitionAgentWait({
			agentBlocked: false,
			blockerKey: null,
			holds: { ...base, userHold: true },
			state: 'blocked',
			key: 'Claude',
			autoPause: true,
			autoResume: true,
		});
		expect(userHold.newHold).toBe(false);
		expect(userHold.holds).toEqual({ ...base, userHold: true });
		expect(
			transitionAgentWait({
				agentBlocked: false,
				blockerKey: null,
				holds: base,
				state: 'working',
				autoPause: true,
				autoResume: true,
			}).changed
		).toBe(false);
	});
});
