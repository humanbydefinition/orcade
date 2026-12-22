// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { openMenu } from '../../../../src/ui/menu';

describe('openMenu', () => {
	it('disposes the previous menu and its listeners when replaced', () => {
		document.body.innerHTML = '<button id="anchor">Menu</button>';

		const originalAdd = document.addEventListener.bind(document);
		const originalRemove = document.removeEventListener.bind(document);
		let pointerListeners = 0;

		vi.spyOn(document, 'addEventListener').mockImplementation(((
			type: string,
			listener: EventListenerOrEventListenerObject,
			options?: boolean | AddEventListenerOptions
		) => {
			if (type === 'pointerdown') pointerListeners += 1;
			originalAdd(type, listener, options);
		}) as typeof document.addEventListener);

		vi.spyOn(document, 'removeEventListener').mockImplementation(((
			type: string,
			listener: EventListenerOrEventListenerObject,
			options?: boolean | EventListenerOptions
		) => {
			if (type === 'pointerdown') pointerListeners -= 1;
			originalRemove(type, listener, options);
		}) as typeof document.removeEventListener);

		const anchor = document.getElementById('anchor') as HTMLButtonElement;
		const first = openMenu(anchor, [{ label: 'First', onSelect() {} }]);
		expect(pointerListeners).toBe(1);

		const second = openMenu(anchor, [{ label: 'Second', onSelect() {} }]);
		expect(document.querySelectorAll('.menu')).toHaveLength(1);
		expect(pointerListeners).toBe(1);

		first.close();
		expect(pointerListeners).toBe(1);

		second.close();
		second.close();
		expect(pointerListeners).toBe(0);
		expect(document.querySelectorAll('.menu')).toHaveLength(0);
	});
});
