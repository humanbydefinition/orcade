import { describe, expect, it } from 'vitest';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';

describe('PanelLifecycle', () => {
	it('removes listeners and releases all resources once on disposal', () => {
		const lifecycle = new PanelLifecycle();
		const target = new EventTarget();
		const calls: string[] = [];

		target.addEventListener('change', () => calls.push('event'), { signal: lifecycle.signal });
		lifecycle.add(() => calls.push('first'));
		lifecycle.add(() => {
			calls.push('second');
			throw new Error('injected');
		});

		target.dispatchEvent(new Event('change'));
		lifecycle.dispose();
		lifecycle.dispose();
		target.dispatchEvent(new Event('change'));
		lifecycle.add(() => calls.push('late'));

		expect(calls).toEqual(['event', 'second', 'first', 'late']);
		expect(lifecycle.disposed).toBe(true);
	});
});
