// Pure stage geometry. The panel measures its chrome and passes the numbers here;
// the emulator SDK then fits its canvas inside the box.
import { systemDef, type RomSystem } from '../shared/systems';
import type { PanelLifecycle } from '../ui/lifecycle';

/** Viewport measurements and display options used to compute stage layout metrics. */
export type StageInput = {
	width: number;
	height: number;
	/** Height of the fixed rows above and below the stage. */
	chrome: number;
	aspect: number;
	screenWidth: number;
	screenHeight: number;
	gap?: number;
	pixelPerfect?: boolean;
	maximize?: boolean;
};

/** Computed stage height, optional integer-scaled canvas box dimensions, and effective scale factor. */
export type StageMetrics = {
	height: number;
	boxWidth: number | null;
	boxHeight: number | null;
	scale: number;
};

/** Whole-pixel canvas dimensions and integer scale factor that fit within a stage area. */
export type PixelPerfectBox = {
	width: number;
	height: number;
	scale: number;
};

/** Logical aspect ratio and base native screen dimensions for an emulated system. */
export type StageScreen = {
	aspect: number;
	screenWidth: number;
	screenHeight: number;
};

const MIN_HEIGHT = 96;
const MAX_HEIGHT = 620;

/**
 * Stage share of the window height: 55% on tall windows, easing linearly
 * to 30% on short ones. Continuous, so resizing never jumps.
 */
function shareForHeight(height: number): number {
	if (height >= 720) return 0.55;
	if (height <= 420) return 0.3;
	return 0.3 + ((height - 420) / 300) * 0.25;
}

/** Height kept for the library list when the window allows it (proportional, clamped). */
function libraryReserve(available: number): number {
	return Math.min(available, Math.min(160, Math.max(96, available * 0.28)));
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/**
 * Compute the largest whole-pixel box (at least 2x) that fits within `width × height`.
 * Below 2x, whole-pixel scaling makes the game tiny; returns null so callers
 * keep a continuous aspect fit instead.
 *
 * @param width - Available stage width in CSS pixels.
 * @param height - Available stage height in CSS pixels.
 * @param screenWidth - Native screen width in pixels.
 * @param screenHeight - Native screen height in pixels.
 * @returns Integer-scaled dimensions and scale factor, or null when a 2x box does not fit.
 */
export function computePixelPerfectBox(
	width: number,
	height: number,
	screenWidth: number,
	screenHeight: number
): PixelPerfectBox | null {
	const safeScreenWidth = Math.max(1, screenWidth);
	const safeScreenHeight = Math.max(1, screenHeight);
	const scale = Math.floor(Math.min(width / safeScreenWidth, height / safeScreenHeight));
	if (!Number.isFinite(scale) || scale < 2) return null;
	return {
		width: safeScreenWidth * scale,
		height: safeScreenHeight * scale,
		scale,
	};
}

/**
 * Resolve the native screen geometry for a system.
 *
 * @param system - Target emulated ROM system.
 * @returns Logical aspect ratio and base screen width and height.
 */
export function resolveStageScreen(system: RomSystem): StageScreen {
	const definition = systemDef(system);
	return {
		aspect: definition.aspect,
		screenWidth: definition.screenWidth,
		screenHeight: definition.screenHeight,
	};
}

/**
 * Apply an explicit pixel-perfect box size to the canvas wrapper, or clear inline sizing for fluid fit.
 *
 * @param canvasBox - Wrapper element containing the emulator canvas.
 * @param box - Target width and height in CSS pixels, or null to restore fluid sizing.
 */
export function applyCanvasBoxSize(canvasBox: HTMLElement, box: { width: number; height: number } | null): void {
	if (box) {
		canvasBox.style.width = `${box.width}px`;
		canvasBox.style.height = `${box.height}px`;
	} else {
		canvasBox.style.width = '';
		canvasBox.style.height = '';
	}
}

/**
 * Coalesce stage layout work into a single animation frame, cancelling any pending frame on disposal.
 *
 * @param apply - Layout callback to invoke on the next animation frame.
 * @param lifecycle - Panel lifecycle used to cancel pending frames on cleanup.
 * @returns Scheduler function that queues a single layout pass.
 */
export function createStageScheduler(apply: () => void, lifecycle: PanelLifecycle): () => void {
	let frame = 0;
	lifecycle.add(() => {
		if (frame) {
			cancelAnimationFrame(frame);
			frame = 0;
		}
	});
	return () => {
		if (frame || lifecycle.disposed) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (!lifecycle.disposed) apply();
		});
	};
}

/**
 * Compute stage height and optional pixel-perfect canvas dimensions for the current panel geometry.
 *
 * @param input - Container dimensions, chrome overhead, screen metadata, and scaling flags.
 * @returns Calculated stage height, optional integer box size, and scale multiplier.
 */
export function computeStage(input: StageInput): StageMetrics {
	const width = Math.max(1, input.width);
	const height = Math.max(1, input.height);
	const gap = Math.max(0, input.gap ?? 0);
	const available = Math.max(1, height - Math.max(0, input.chrome) - gap);
	// The stage never exceeds its available space (after the library reserve),
	// so the canvas always fits fully inside the stage at any window height.
	const stageAvailable = input.maximize
		? available
		: Math.max(Math.min(MIN_HEIGHT, available), available - libraryReserve(available));
	const share = input.maximize ? 1 : shareForHeight(height);
	const cap = Math.min(stageAvailable, Math.max(140, height * share));
	const byWidth = width / Math.max(0.4, input.aspect);
	const base = clamp(Math.round(Math.min(byWidth, cap)), Math.min(MIN_HEIGHT, stageAvailable), MAX_HEIGHT);
	const screenWidth = Math.max(1, input.screenWidth);
	const screenHeight = Math.max(1, input.screenHeight);
	const fractional: StageMetrics = {
		height: base,
		boxWidth: null,
		boxHeight: null,
		scale: base / screenHeight,
	};

	if (!input.pixelPerfect) return fractional;

	const box = computePixelPerfectBox(width, base, screenWidth, screenHeight);
	if (!box) return fractional;
	return { height: box.height, boxWidth: box.width, boxHeight: box.height, scale: box.scale };
}
