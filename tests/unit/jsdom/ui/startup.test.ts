// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';
import { mountStartup } from '../../../../src/ui/startup';

describe('startup shell', () => {
	let lifecycle: PanelLifecycle;

	beforeEach(() => {
		vi.useFakeTimers();
		lifecycle = new PanelLifecycle();
		document.body.innerHTML = `
			<div id="app" data-startup="pending">
				<p class="startup-status" role="status"></p>
				<section data-startup-lock inert aria-busy="true" aria-hidden="true"></section>
				<section id="unrelated" inert></section>
			</div>
		`;
	});

	afterEach(() => {
		lifecycle.dispose();
		vi.useRealTimers();
	});

	it('unlocks its controls as soon as the content is ready', () => {
		const app = document.getElementById('app')!;
		const status = app.querySelector('.startup-status')!;
		const locked = app.querySelector('[data-startup-lock]')!;
		const reveal = mountStartup(app, lifecycle);

		reveal();
		expect(app.dataset.startup).toBe('ready');
		expect(locked.hasAttribute('inert')).toBe(false);
		expect(locked.hasAttribute('aria-busy')).toBe(false);
		expect(locked.hasAttribute('aria-hidden')).toBe(false);
		expect(app.querySelector('#unrelated')?.hasAttribute('inert')).toBe(true);
		vi.runAllTimers();
		expect(status.textContent).toBe('');
	});

	it('announces a longer wait and its completion once', () => {
		const app = document.getElementById('app')!;
		const status = app.querySelector('.startup-status')!;
		const reveal = mountStartup(app, lifecycle);

		vi.advanceTimersByTime(600);
		expect(status.textContent).toBe('Opening Orcade…');
		reveal();
		reveal(true);
		expect(status.textContent).toBe('Orcade is ready.');
	});

	it('unlocks the frame after a failure without announcing success', () => {
		const app = document.getElementById('app')!;
		const status = app.querySelector('.startup-status')!;
		const reveal = mountStartup(app, lifecycle);

		vi.advanceTimersByTime(600);
		reveal(true);
		expect(app.dataset.startup).toBe('ready');
		expect(status.textContent).toBe('');
	});

	it('does not announce or reveal a disposed frame', () => {
		const app = document.getElementById('app')!;
		const reveal = mountStartup(app, lifecycle);

		lifecycle.dispose();
		vi.runAllTimers();
		reveal();
		expect(app.dataset.startup).toBe('pending');
		expect(app.querySelector('.startup-status')?.textContent).toBe('');
	});
});
