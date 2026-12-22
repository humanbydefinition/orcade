// @vitest-environment jsdom
// @ts-expect-error Node builtins are available when tests run in Node.
import { readFile } from 'node:fs/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DisplayFilterRenderer } from '../../../../src/display/display-filter';
import { FILTER_PRESETS, loadPresetPasses, resolveFilterPreset } from '../../../../src/display/presets';
import { filterSettingKeyForSystem } from '../../../../src/settings/filter-keys';
import { createFakeWebGL2 } from '../../../harness/fake-webgl2';
import '../../../setup/jsdom';

beforeEach(() => {
	vi.stubGlobal('fetch', async (url: URL) => {
		expect(url.pathname).toMatch(/\/src\/display\/shaders\/[\w-]+\.(?:vert|frag)$/);
		const shaderPath = `../../../../src/display/shaders/${url.pathname.split('/').at(-1)}`;
		return new Response(await readFile(new URL(shaderPath, import.meta.url), 'utf8'));
	});
});

function createSourceCanvas(): HTMLCanvasElement {
	const box = document.createElement('div');
	box.id = 'box';
	const canvas = document.createElement('canvas');
	canvas.width = 4;
	canvas.height = 4;
	box.appendChild(canvas);
	document.body.appendChild(box);
	return canvas;
}

describe('display filter renderer and presets', () => {
	it('filter setting keys and preset resolution', () => {
		expect(filterSettingKeyForSystem('gba')).toBe('filterGba');
		expect(filterSettingKeyForSystem('gb')).toBe('filterGb');
		expect(filterSettingKeyForSystem('gbc')).toBe('filterGbc');
		expect(filterSettingKeyForSystem('snes')).toBe('filterSnes');
		expect(filterSettingKeyForSystem('nes')).toBe('filterNes');
		// CRT presets cover NES; handheld LCD presets do not claim it.
		expect(FILTER_PRESETS.find((preset) => preset.id === 'zfast-crt')?.systems).toContain('nes');
		expect(FILTER_PRESETS.find((preset) => preset.id === 'crt-easymode')?.systems).toContain('nes');
		expect(FILTER_PRESETS.find((preset) => preset.id === 'lcd3x')?.systems).not.toContain('nes');
		expect(resolveFilterPreset('off')).toBeNull();
		expect(resolveFilterPreset('nope')).toBeNull();
		expect(resolveFilterPreset(undefined)).toBeNull();
		expect(resolveFilterPreset('lcd3x')?.id).toBe('lcd3x');
		expect(resolveFilterPreset('ags001')?.passes).toHaveLength(2);
	});

	it('preset catalog and standalone GLSL ES 3.00 shader files are well formed', async () => {
		const ids = FILTER_PRESETS.map((preset) => preset.id);
		expect(ids).toEqual([...new Set(ids)]);
		for (const preset of FILTER_PRESETS) {
			expect(preset.author.length, preset.id).toBeGreaterThan(0);
			expect(preset.authorShort.length, preset.id).toBeGreaterThan(0);
			expect(preset.license.length, preset.id).toBeGreaterThan(0);
			expect(preset.details.length, preset.id).toBeGreaterThan(0);
			expect(preset.sourceUrl.startsWith('https://'), preset.id).toBe(true);
			if (preset.authorUrl) expect(preset.authorUrl.startsWith('https://'), preset.id).toBe(true);
			expect(preset.passes.length, preset.id).toBeGreaterThanOrEqual(1);
			const loadedPasses = await loadPresetPasses(preset);
			for (const pass of loadedPasses) {
				expect(pass.vertexUrl.pathname.endsWith('.vert'), preset.id).toBe(true);
				expect(pass.fragmentUrl.pathname.endsWith('.frag'), preset.id).toBe(true);
				expect(pass.vertex.startsWith('#version 300 es\n'), preset.id).toBe(true);
				expect(pass.fragment.startsWith('#version 300 es\n'), preset.id).toBe(true);
				expect(pass.vertex.includes('#pragma stage'), preset.id).toBe(false);
				expect(pass.fragment.includes('#pragma stage'), preset.id).toBe(false);
				expect(pass.vertex.includes('push_constant'), preset.id).toBe(false);
				expect(pass.fragment.includes('push_constant'), preset.id).toBe(false);
				for (const value of Object.values(pass.parameters)) {
					expect(Number.isFinite(value), preset.id).toBe(true);
				}
			}
		}
	});

	it('renderer compiles a preset, waits for PNG encoding, and clears cleanly', async () => {
		const canvas = createSourceCanvas();
		const { gl, calls } = createFakeWebGL2();
		const renderer = new DisplayFilterRenderer(canvas, { createContext: () => gl });
		expect(renderer.supported).toBe(true);
		const preset = resolveFilterPreset('lcd3x')!;
		expect(await renderer.setPreset(preset)).toBe(true);
		expect(renderer.activePreset?.id).toBe('lcd3x');

		const overlay = canvas.parentElement?.querySelector('.display-filter-canvas') as HTMLCanvasElement;
		expect(overlay).toBeTruthy();
		// The source is still the input target and remains focusable under the overlay.
		expect(canvas.style.opacity).toBe('0');
		expect(canvas.style.visibility).not.toBe('hidden');
		expect(canvas.style.display).not.toBe('none');
		const png = new Blob(['png'], { type: 'image/png' });
		let finishEncoding!: BlobCallback;
		overlay.toBlob = (callback) => {
			finishEncoding = callback;
		};
		const capture = renderer.capture();
		await Promise.resolve();
		finishEncoding(png);
		const blob = await capture;
		expect(await blob?.text()).toBe('png');
		expect(calls, 'source canvas upload').toContain('texImage2D');
		expect(calls, 'pass draw').toContain('drawArrays');
		expect(calls, 'program use').toContain('useProgram');

		expect(await renderer.setPreset(null)).toBe(true);
		expect(canvas.style.opacity).toBe('');
		expect(renderer.activePreset).toBeNull();
		expect(await renderer.capture()).toBeNull();
		renderer.dispose();
	});

	it('renderer reports unsupported WebGL, load failure, and compile failure', async () => {
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		const canvas = createSourceCanvas();
		const missing = new DisplayFilterRenderer(canvas, { createContext: () => null });
		expect(missing.supported).toBe(false);
		expect(await missing.setPreset(resolveFilterPreset('lcd3x'))).toBe(false);
		missing.dispose();

		const loadErrors: string[] = [];
		const { gl: loadGl } = createFakeWebGL2(true);
		const unloadable = new DisplayFilterRenderer(canvas, {
			createContext: () => loadGl,
			loadShader: async () => {
				throw new Error('network error');
			},
			onError: (detail) => loadErrors.push(detail),
		});
		expect(await unloadable.setPreset(resolveFilterPreset('lcd3x'))).toBe(false);
		expect(unloadable.activePreset).toBeNull();
		expect(loadErrors).toHaveLength(1);
		expect(loadErrors[0]).toMatch(/could not be loaded/);
		unloadable.dispose();

		const errors: string[] = [];
		const { gl } = createFakeWebGL2(false);
		const broken = new DisplayFilterRenderer(canvas, {
			createContext: () => gl,
			onError: (detail) => errors.push(detail),
		});
		expect(broken.supported).toBe(true);
		expect(await broken.setPreset(resolveFilterPreset('lcd3x'))).toBe(false);
		expect(broken.activePreset).toBeNull();
		expect(errors).toHaveLength(1);
		expect(errors[0]).toMatch(/could not be compiled/);
		expect(errorLog.mock.calls.flat().join('\n')).toMatch(/network error[\s\S]*fake compile error/);
		broken.dispose();
	});

	it('renderer discards stale async preset loads on rapid switch or clear', async () => {
		const canvas = createSourceCanvas();
		const { gl } = createFakeWebGL2();
		const gates = new Map<string, () => void>();
		const errors: string[] = [];
		const renderer = new DisplayFilterRenderer(canvas, {
			createContext: () => gl,
			onError: (detail) => errors.push(detail),
			loadShader: (url) =>
				new Promise((resolve) => {
					if (url.pathname.endsWith('lcd3x.frag')) {
						gates.set('lcd3x', () => resolve('#version 300 es\nprecision highp float;\nvoid main() {}'));
					} else {
						resolve('#version 300 es\nprecision highp float;\nvoid main() {}');
					}
				}),
		});

		const first = renderer.setPreset(resolveFilterPreset('lcd3x'));
		const second = renderer.setPreset(resolveFilterPreset('zfast-lcd'));
		expect(await second).toBe(true);
		expect(renderer.activePreset?.id).toBe('zfast-lcd');

		gates.get('lcd3x')?.();
		expect(await first).toBe(true);
		expect(renderer.activePreset?.id).toBe('zfast-lcd');
		expect(errors).toEqual([]);

		const third = renderer.setPreset(resolveFilterPreset('lcd3x'));
		expect(await renderer.setPreset(null)).toBe(true);
		gates.get('lcd3x')?.();
		expect(await third).toBe(true);
		expect(renderer.activePreset).toBeNull();
		renderer.dispose();
	});

	it('renderer allocates intermediate FBOs only, uses texSubImage2D on steady frames, and stops rAF when paused', async () => {
		const canvas = createSourceCanvas();
		let nextId = 1;
		const scheduled = new Map<number, FrameRequestCallback>();
		vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
			const id = nextId++;
			scheduled.set(id, callback);
			return id;
		});
		vi.stubGlobal('cancelAnimationFrame', (id: number) => {
			scheduled.delete(id);
		});

		const { gl, calls } = createFakeWebGL2();
		const renderer = new DisplayFilterRenderer(canvas, { createContext: () => gl });

		// Single-pass preset allocates zero FBOs and uses a VAO.
		expect(await renderer.setPreset(resolveFilterPreset('lcd3x'))).toBe(true);
		expect(calls.filter((name) => name === 'createFramebuffer')).toHaveLength(0);
		expect(calls.filter((name) => name === 'createVertexArray')).toHaveLength(1);
		expect(scheduled.size).toBe(1);

		// Frame 1 allocates the source texture via texImage2D; frame 2 updates in place via texSubImage2D.
		const firstTick = [...scheduled.values()][0];
		scheduled.clear();
		firstTick(16);
		expect(calls.filter((name) => name === 'texImage2D')).toHaveLength(1);
		expect(calls.filter((name) => name === 'texSubImage2D')).toHaveLength(0);
		expect(calls).toContain('bindVertexArray');

		const secondTick = [...scheduled.values()][0];
		scheduled.clear();
		secondTick(32);
		expect(calls.filter((name) => name === 'texImage2D')).toHaveLength(1);
		expect(calls.filter((name) => name === 'texSubImage2D')).toHaveLength(1);

		// Pausing renders one final frame and cancels the rAF loop; resuming restarts it.
		const subBeforePause = calls.filter((name) => name === 'texSubImage2D').length;
		renderer.setPaused(true);
		expect(calls.filter((name) => name === 'texSubImage2D')).toHaveLength(subBeforePause + 1);
		expect(scheduled.size).toBe(0);
		renderer.setPaused(false);
		expect(scheduled.size).toBe(1);

		// Two-pass preset allocates exactly 1 intermediate FBO (passes.length - 1).
		calls.length = 0;
		expect(await renderer.setPreset(resolveFilterPreset('ags001'))).toBe(true);
		expect(calls.filter((name) => name === 'createFramebuffer')).toHaveLength(1);

		renderer.dispose();
		expect(scheduled.size).toBe(0);
	});

	it('renderer loads and compiles every preset from its standalone GLSL files', async () => {
		const canvas = createSourceCanvas();
		const { gl, shaderSources } = createFakeWebGL2();
		const renderer = new DisplayFilterRenderer(canvas, { createContext: () => gl });

		for (const preset of FILTER_PRESETS) {
			shaderSources.length = 0;
			expect(await renderer.setPreset(preset), preset.id).toBe(true);
			expect(shaderSources, preset.id).toHaveLength(preset.passes.length * 2);
			for (let index = 0; index < preset.passes.length; index += 1) {
				const vertex = shaderSources[index * 2];
				const fragment = shaderSources[index * 2 + 1];
				expect(vertex.type, preset.id).toBe(gl.VERTEX_SHADER);
				expect(fragment.type, preset.id).toBe(gl.FRAGMENT_SHADER);
				expect(vertex.source.startsWith('#version 300 es\n'), preset.id).toBe(true);
				expect(fragment.source.startsWith('#version 300 es\n'), preset.id).toBe(true);
			}
		}

		renderer.dispose();
	});

	it('releases staged programs and vertex arrays when a later pass fails to compile', async () => {
		const canvas = createSourceCanvas();
		const { gl } = createFakeWebGL2(true);
		const createdPrograms: object[] = [];
		const deletedPrograms: object[] = [];
		const createdVaos: object[] = [];
		const deletedVaos: object[] = [];
		const target = gl as unknown as Record<string, (...args: unknown[]) => unknown>;
		const originalCreateProgram = target.createProgram;
		target.createProgram = () => {
			const program = originalCreateProgram();
			createdPrograms.push(program as object);
			return program;
		};
		target.deleteProgram = (program: unknown) => {
			deletedPrograms.push(program as object);
		};
		const originalCreateVao = target.createVertexArray;
		target.createVertexArray = () => {
			const vao = originalCreateVao();
			createdVaos.push(vao as object);
			return vao;
		};
		target.deleteVertexArray = (vao: unknown) => {
			deletedVaos.push(vao as object);
		};
		let shaderCompiles = 0;
		const originalCompileStatus = target.getShaderParameter;
		target.getShaderParameter = (...args: unknown[]) => {
			shaderCompiles += 1;
			if (shaderCompiles === 3) return false;
			return originalCompileStatus(...args);
		};
		const errors: string[] = [];
		const renderer = new DisplayFilterRenderer(canvas, {
			createContext: () => gl,
			onError: (detail) => errors.push(detail),
		});
		expect(await renderer.setPreset(resolveFilterPreset('ags001'))).toBe(false);
		expect(renderer.activePreset).toBeNull();
		expect(errors).toHaveLength(1);
		expect(createdPrograms).toHaveLength(1);
		expect(deletedPrograms).toEqual(createdPrograms);
		expect(createdVaos).toHaveLength(1);
		expect(deletedVaos).toEqual(createdVaos);
		renderer.dispose();
	});

	it('deletes both staged shaders when fragment compilation fails', async () => {
		const canvas = createSourceCanvas();
		const { gl } = createFakeWebGL2(true);
		const target = gl as unknown as Record<string, (...args: unknown[]) => unknown>;
		const created: object[] = [];
		const deleted: object[] = [];
		target.createShader = () => {
			const shader = {};
			created.push(shader);
			return shader;
		};
		target.deleteShader = (shader: unknown) => {
			deleted.push(shader as object);
		};
		let compiles = 0;
		target.getShaderParameter = () => {
			compiles += 1;
			return compiles === 1;
		};
		const renderer = new DisplayFilterRenderer(canvas, { createContext: () => gl });
		expect(await renderer.setPreset(resolveFilterPreset('lcd3x'))).toBe(false);
		expect(created).toHaveLength(2);
		expect(deleted).toEqual(expect.arrayContaining(created));
		renderer.dispose();
	});

	it('cleans up without compiling when disposed during shader loading', async () => {
		const canvas = createSourceCanvas();
		const { gl, calls } = createFakeWebGL2();
		let finishFragment!: () => void;
		const fragmentReady = new Promise<void>((resolve) => {
			finishFragment = resolve;
		});
		const renderer = new DisplayFilterRenderer(canvas, {
			createContext: () => gl,
			loadShader: async (url) => {
				if (url.pathname.endsWith('.frag')) await fragmentReady;
				return '#version 300 es\nprecision highp float;\nvoid main() {}';
			},
		});
		const pending = renderer.setPreset(resolveFilterPreset('lcd3x'));
		await Promise.resolve();
		const callsBeforeDispose = calls.length;
		renderer.dispose();
		finishFragment();
		expect(await pending).toBe(true);
		expect(renderer.activePreset).toBeNull();
		expect(calls.slice(callsBeforeDispose)).not.toContain('createProgram');
	});
});
