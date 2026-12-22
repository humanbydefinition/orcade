import { describe, expect, it } from 'vitest';
// @ts-expect-error The runtime timing module is plain JavaScript.
import { DS_FRAME_MS } from '../../../../../src/emulators/melonds/timing.js';

describe('melonDS timing', () => {
	it('uses a positive NTSC DS frame interval', () => {
		expect(DS_FRAME_MS).toBeCloseTo(1000 / 59.8261, 3);
	});
});
