import { afterEach, beforeEach, vi } from 'vitest';

const requestFrame = globalThis.requestAnimationFrame;
const cancelFrame = globalThis.cancelAnimationFrame;
const pendingFrames = new Set<number>();

beforeEach(() => {
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
		const id = requestFrame((time) => {
			pendingFrames.delete(id);
			callback(time);
		});
		pendingFrames.add(id);
		return id;
	});
	vi.stubGlobal('cancelAnimationFrame', (id: number) => {
		pendingFrames.delete(id);
		cancelFrame(id);
	});
});

afterEach(() => {
	for (const button of document.querySelectorAll<HTMLButtonElement>('#toast-root button')) {
		button.click();
	}
	for (const id of pendingFrames) cancelFrame(id);
	pendingFrames.clear();
	document.body.replaceChildren();
	document.head.replaceChildren();
	document.documentElement.removeAttribute('style');
	document.documentElement.removeAttribute('data-theme');
	localStorage.clear();
	sessionStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});
