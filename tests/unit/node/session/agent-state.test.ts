import { describe, expect, it } from 'vitest';
import type { OrcadeState } from '../../../../src/shared/protocol';
import { blockerKeyOf, isNewerState, stateNeedsPerson } from '../../../../src/session/agent-state';

function state(patch: Partial<OrcadeState> = {}): OrcadeState {
	return {
		epoch: 'e1',
		revision: 1,
		activeSession: null,
		agents: [],
		needsPerson: false,
		waitingOn: null,
		...patch,
	};
}

describe('agent-state', () => {
	it('joins waiting and blocked agents and falls back to waitingOn in blockerKeyOf', () => {
		expect(blockerKeyOf(state())).toBeNull();
		expect(blockerKeyOf(state({ waitingOn: 'Build agent' }))).toBe('title:Build agent');
		expect(
			blockerKeyOf(
				state({
					agents: [
						{ terminalId: 't1', title: 'One', state: 'working' },
						{ terminalId: 't2', title: 'Two', state: 'blocked' },
						{ terminalId: null, title: 'Three', state: 'waiting' },
					],
				})
			)
		).toBe('t2|title:Three');
	});

	it('prefers the explicit boolean and falls back to agent list in stateNeedsPerson', () => {
		expect(stateNeedsPerson(state({ needsPerson: true }))).toBe(true);
		expect(
			stateNeedsPerson(
				state({ needsPerson: false, agents: [{ terminalId: 't1', title: 'A', state: 'blocked' }] })
			)
		).toBe(false);
		const inferred = {
			...state({ agents: [{ terminalId: 't1', title: 'A', state: 'waiting' }] }),
			needsPerson: undefined as unknown as boolean,
		};
		expect(stateNeedsPerson(inferred)).toBe(true);
	});

	it('orders revisions within one epoch and accepts epoch changes in isNewerState', () => {
		const current = state({ epoch: 'e1', revision: 5 });
		expect(isNewerState(null, current)).toBe(true);
		expect(isNewerState(current, state({ epoch: 'e1', revision: 5 }))).toBe(false);
		expect(isNewerState(current, state({ epoch: 'e1', revision: 4 }))).toBe(false);
		expect(isNewerState(current, state({ epoch: 'e1', revision: 6 }))).toBe(true);
		expect(isNewerState(current, state({ epoch: 'e2', revision: 1 }))).toBe(true);
		expect(isNewerState(current, state({ revision: Number.NaN }))).toBe(false);
	});
});
