// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../setup/jsdom';
import { openConfirm, openDialog, openPrompt } from '../../../../src/ui/dialog';

function trackKeydownListeners(): () => number {
	const originalAdd = document.addEventListener.bind(document);
	const originalRemove = document.removeEventListener.bind(document);
	let keydownListeners = 0;

	vi.spyOn(document, 'addEventListener').mockImplementation(((
		type: string,
		listener: EventListenerOrEventListenerObject,
		options?: boolean | AddEventListenerOptions
	) => {
		if (type === 'keydown') keydownListeners += 1;
		originalAdd(type, listener, options);
	}) as typeof document.addEventListener);

	vi.spyOn(document, 'removeEventListener').mockImplementation(((
		type: string,
		listener: EventListenerOrEventListenerObject,
		options?: boolean | EventListenerOptions
	) => {
		if (type === 'keydown') keydownListeners -= 1;
		originalRemove(type, listener, options);
	}) as typeof document.removeEventListener);

	return () => keydownListeners;
}

describe('dialog', () => {
	let keydownListeners: () => number;

	beforeEach(() => {
		document.body.innerHTML = '<div id="dialog-root"></div>';
		keydownListeners = trackKeydownListeners();
	});

	it('renders an optional title badge beside the dialog heading', () => {
		const badge = document.createElement('span');
		badge.className = 'dialog-status-badge';
		badge.textContent = 'Installed';
		const dialog = openDialog({ title: 'Core', titleBadge: badge });
		const heading = document.querySelector<HTMLElement>('.dialog-header .dialog-title')!;
		const wrapper = heading.querySelector<HTMLElement>('.dialog-title-badge')!;
		expect(heading.textContent).toContain('Core');
		expect(wrapper.contains(badge)).toBe(true);
		expect(document.getElementById(heading.id)?.textContent).toContain('Installed');
		dialog.close();
	});

	it('settles a detached dialog and releases its listener on close', () => {
		let closes = 0;
		const dialog = openDialog({
			title: 'Working',
			onClose: () => {
				closes += 1;
			},
		});

		expect(keydownListeners()).toBe(1);
		document.getElementById('dialog-root')!.replaceChildren();
		expect(document.querySelectorAll('.dialog-overlay')).toHaveLength(0);

		dialog.close();
		dialog.close();
		expect(closes).toBe(1);
		expect(keydownListeners()).toBe(0);
	});

	it('keeps a blank rename prompt open with an error, then resolves the entered name', async () => {
		let settled = false;
		const result = openPrompt({ title: 'Rename', label: 'Display name', value: '' });
		void result.then(() => {
			settled = true;
		});

		const confirm = document.querySelector<HTMLButtonElement>('.dialog .btn-primary')!;
		confirm.click();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(settled).toBe(false);
		expect(document.querySelectorAll('.dialog-overlay')).toHaveLength(1);
		expect(document.querySelector('.dialog-error')?.textContent).toBe('Enter a name first.');

		const input = document.querySelector<HTMLInputElement>('.dialog-body input')!;
		input.value = '  New name  ';
		confirm.click();

		await expect(result).resolves.toBe('New name');
		expect(document.querySelectorAll('.dialog-overlay')).toHaveLength(0);
		expect(keydownListeners()).toBe(0);
	});

	it('uses a custom cancel label on a confirmation and resolves false from it', async () => {
		const result = openConfirm({ title: 'Sure?', confirmLabel: 'Yes', cancelLabel: 'Stop rescan' });
		const buttons = document.querySelectorAll<HTMLButtonElement>('.dialog-footer button');

		expect(buttons[0].textContent).toContain('Stop rescan');
		buttons[0].click();

		await expect(result).resolves.toBe(false);
		expect(keydownListeners()).toBe(0);
	});

	it('resolves a cancelled prompt as null and releases its listener', async () => {
		const result = openPrompt({ title: 'Rename', label: 'Display name', value: 'Old' });
		const buttons = document.querySelectorAll<HTMLButtonElement>('.dialog-footer button');
		buttons[0].click();

		await expect(result).resolves.toBeNull();
		expect(keydownListeners()).toBe(0);
	});
});
