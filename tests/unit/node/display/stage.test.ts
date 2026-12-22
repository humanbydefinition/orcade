import { describe, expect, it, vi } from 'vitest';
import {
	computePixelPerfectBox,
	computeStage,
	createStageScheduler,
	resolveStageScreen,
} from '../../../../src/display/stage';
import { PanelLifecycle } from '../../../../src/ui/lifecycle';

const gba = { aspect: 3 / 2, screenWidth: 240, screenHeight: 160 };

describe('stage layout and scheduling', () => {
	it('the stage grows with the panel width until the height cap', () => {
		const narrow = computeStage({
			width: 300,
			height: 800,
			chrome: 260,
			...gba,
		});
		const wide = computeStage({
			width: 640,
			height: 800,
			chrome: 260,
			...gba,
		});

		expect(narrow.height).toBe(200);
		// Proportional library reserve (151px here) caps the stage before the share.
		expect(wide.height).toBe(389);
		expect(wide.height).toBeGreaterThan(narrow.height);
	});

	it('the stage never exceeds the space left by the chrome', () => {
		const metrics = computeStage({
			width: 640,
			height: 300,
			chrome: 240,
			...gba,
		});
		expect(metrics.height).toBe(60);
	});

	it('maximising uses all remaining height', () => {
		const normal = computeStage({ width: 300, height: 800, chrome: 300, ...gba });
		const maximized = computeStage({
			width: 300,
			height: 800,
			chrome: 80,
			maximize: true,
			...gba,
		});
		expect(normal.height).toBe(200);
		expect(maximized.height).toBe(200);

		const tall = computeStage({
			width: 520,
			height: 800,
			chrome: 80,
			maximize: true,
			...gba,
		});
		expect(tall.height).toBe(347);
	});

	it('whole-pixel scaling only applies at 2x or more', () => {
		const small = computeStage({
			width: 420,
			height: 800,
			chrome: 200,
			pixelPerfect: true,
			...gba,
		});
		expect(small.boxWidth).toBeNull();
		expect(small.boxHeight).toBeNull();

		const large = computeStage({
			width: 640,
			height: 900,
			chrome: 260,
			pixelPerfect: true,
			...gba,
		});
		expect(large.scale).toBe(2);
		expect(large.boxWidth).toBe(480);
		expect(large.boxHeight).toBe(320);
		expect(large.height).toBe(320);
	});

	it('the stage shrinks to fit a very short window instead of overflowing it', () => {
		const metrics = computeStage({ width: 320, height: 180, chrome: 160, ...gba });
		expect(metrics.height).toBe(20);
	});

	it('short windows ease the stage share down and reserve library height', () => {
		// 500px tall, 186px chrome: share eased to ~37%, 96px reserved for the list.
		expect(computeStage({ width: 420, height: 500, chrome: 186, ...gba }).height).toBe(183);
		// 600px tall: share interpolated to 45%, still height-capped.
		expect(computeStage({ width: 640, height: 600, chrome: 186, ...gba }).height).toBe(270);
		// 420px tall: share at its 30% floor, library keeps its 96px reserve.
		expect(computeStage({ width: 420, height: 420, chrome: 186, ...gba }).height).toBe(138);
	});

	it('the stage and pixel-perfect box always fit inside the available space', () => {
		for (const height of [240, 300, 360, 420, 500, 600, 720, 900]) {
			for (const width of [260, 320, 420, 640]) {
				for (const chrome of [120, 186, 260]) {
					for (const pixelPerfect of [false, true]) {
						const metrics = computeStage({ width, height, chrome, ...gba, pixelPerfect });
						const available = Math.max(1, height - chrome);
						expect(
							metrics.height,
							`${width}x${height} chrome${chrome} pp${pixelPerfect}: ${metrics.height} > ${available}`
						).toBeLessThanOrEqual(available);
						expect(metrics.height).toBeGreaterThanOrEqual(1);
						if (metrics.boxHeight) {
							expect(metrics.boxHeight).toBeLessThanOrEqual(metrics.height);
							expect(metrics.boxWidth ?? 0).toBeLessThanOrEqual(width);
						}
					}
				}
			}
		}
	});

	it('computePixelPerfectBox returns integer multiples at 2x+ and null below 2x', () => {
		expect(computePixelPerfectBox(400, 300, 240, 160)).toBeNull();
		expect(computePixelPerfectBox(Number.NaN, 500, 240, 160)).toBeNull();
		expect(computePixelPerfectBox(500, 400, 240, 160)).toEqual({ width: 480, height: 320, scale: 2 });
		expect(computePixelPerfectBox(960, 720, 256, 224)).toEqual({ width: 768, height: 672, scale: 3 });
		expect(computePixelPerfectBox(640, 576, 160, 144)).toEqual({ width: 640, height: 576, scale: 4 });
	});

	it.each([
		['gb', 160, 144],
		['gbc', 160, 144],
		['gba', 240, 160],
		['snes', 256, 224],
		['nds', 256, 384],
		['nes', 256, 240],
	] as const)('uses the native screen geometry for %s', (system, screenWidth, screenHeight) => {
		expect(resolveStageScreen(system)).toEqual({ aspect: screenWidth / screenHeight, screenWidth, screenHeight });
	});

	it('createStageScheduler coalesces animation frames and cancels on dispose', () => {
		let nextId = 1;
		const pending = new Map<number, FrameRequestCallback>();
		const cancelled: number[] = [];
		vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
			const id = nextId++;
			pending.set(id, cb);
			return id;
		});
		vi.stubGlobal('cancelAnimationFrame', (id: number) => {
			cancelled.push(id);
			pending.delete(id);
		});

		const lifecycle = new PanelLifecycle();
		let calls = 0;
		const schedule = createStageScheduler(() => {
			calls += 1;
		}, lifecycle);

		schedule();
		schedule();
		expect(pending.size).toBe(1);

		const [firstId, firstCb] = [...pending.entries()][0];
		pending.delete(firstId);
		firstCb(16);
		expect(calls).toBe(1);

		schedule();
		expect(pending.size).toBe(1);
		const [secondId] = [...pending.keys()];
		lifecycle.dispose();
		expect(cancelled).toEqual([secondId]);
		expect(pending.size).toBe(0);

		schedule();
		expect(pending.size).toBe(0);
	});
});
