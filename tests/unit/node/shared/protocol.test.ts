import { describe, expect, it } from 'vitest';
import { isOrcadeControlAction, ORCADE_CONTROL_ACTIONS } from '../../../../src/shared/protocol';

describe('worker protocol', () => {
	it('derives control action guards from one literal list', () => {
		expect(ORCADE_CONTROL_ACTIONS).toEqual(['pause', 'resume', 'toggle', 'save', 'load', 'quit']);
		for (const action of ORCADE_CONTROL_ACTIONS) expect(isOrcadeControlAction(action)).toBe(true);
		for (const value of ['', 'explode', null, undefined, 4, {}]) {
			expect(isOrcadeControlAction(value)).toBe(false);
		}
	});
});
