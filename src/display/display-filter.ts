// WebGL2 display-filter renderer. The emulator SDK paints each frame to a
// small 2D canvas; while a filter preset is active this module samples that
// canvas into a texture each animation frame and runs the preset's passes
// into an overlay canvas that exactly covers the core canvas. With no preset
// the overlay stays hidden and the core canvas shows as before.
import {
	loadPresetPasses,
	type FilterPass,
	type FilterPreset,
	type LoadedFilterPass,
	type ShaderLoader,
} from './presets';
import { buildPrograms, deleteProgramInfo, type ProgramInfo } from './webgl-programs';

type Gl = WebGL2RenderingContext;

const MAX_DEVICE_PIXEL_RATIO = 2;

type PassTarget = {
	texture: WebGLTexture;
	framebuffer: WebGLFramebuffer;
	width: number;
	height: number;
};

/** Optional hooks and test seams for {@link DisplayFilterRenderer}. */
export type DisplayFilterOptions = {
	/** Test seam: build the GL context. Defaults to the canvas's WebGL2. */
	createContext?: (canvas: HTMLCanvasElement) => Gl | null;
	/** Test seam: load a shader source URL. Defaults to fetch (or fs on file: URLs). */
	loadShader?: ShaderLoader;
	/** Called with a human-readable detail when a preset fails to load or compile. */
	onError?: (detail: string) => void;
};

function setSizeUniform(gl: Gl, location: WebGLUniformLocation | null, width: number, height: number): void {
	if (!location) return;
	gl.uniform4f(location, width, height, width ? 1 / width : 0, height ? 1 / height : 0);
}

/**
 * WebGL2 post-processing renderer that runs multi-pass display filter presets
 * on an overlay canvas positioned over the emulator's 2D source canvas.
 */
export class DisplayFilterRenderer {
	private readonly gl: Gl | null = null;
	private overlay: HTMLCanvasElement | null = null;
	private sourceTexture: WebGLTexture | null = null;
	private quadBuffer: WebGLBuffer | null = null;
	private preset: FilterPreset | null = null;
	private programs: ProgramInfo[] = [];
	private targets: PassTarget[] = [];
	private frame = 0;
	private raf = 0;
	private paused = false;
	private cssWidth = -1;
	private cssHeight = -1;
	private displayWidth = 0;
	private displayHeight = 0;
	private displayRatio = 0;
	private sourceTexWidth = 0;
	private sourceTexHeight = 0;
	private sourceTexLinear: boolean | null = null;
	private observer: ResizeObserver | null = null;
	private requestVersion = 0;
	private disposed = false;
	private readonly onVisibilityChange = (): void => {
		if (this.shouldRun()) this.startLoop();
		else this.stopLoop();
	};

	constructor(
		private readonly sourceCanvas: HTMLCanvasElement,
		private readonly options: DisplayFilterOptions = {}
	) {
		try {
			this.gl = (
				options.createContext ??
				((canvas) =>
					canvas.getContext('webgl2', {
						alpha: false,
						antialias: false,
						depth: false,
						stencil: false,
					}) as Gl | null)
			)(this.ensureOverlay());
		} catch {
			this.gl = null;
		}
		if (this.gl) this.initGl(this.gl);
		if (typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', this.onVisibilityChange);
		}
	}

	/** Whether a WebGL2 context was created and display filters can run. */
	get supported(): boolean {
		return this.gl !== null;
	}

	/** Currently active display filter preset, or null when rendering unfiltered. */
	get activePreset(): FilterPreset | null {
		return this.preset;
	}

	/**
	 * Apply a display filter preset, or pass null to disable filtering and show the core canvas.
	 *
	 * @param preset - Filter preset to load and compile, or null to clear the active filter.
	 * @returns True if the preset was cleared or compiled successfully; false when WebGL2, loading, or compilation fails.
	 */
	async setPreset(preset: FilterPreset | null): Promise<boolean> {
		if (this.disposed) return false;
		const version = ++this.requestVersion;
		if (!preset) {
			this.preset = null;
			this.stopLoop();
			this.setCoreVisible(true);
			if (this.overlay) this.overlay.style.display = 'none';
			return true;
		}
		const gl = this.gl;
		if (!gl || !this.overlay) return false;
		let loadedPasses: LoadedFilterPass[];
		try {
			loadedPasses = await loadPresetPasses(preset, this.options.loadShader);
		} catch (error) {
			if (this.disposed || version !== this.requestVersion) return true;
			const detail = `Filter "${preset.name}" could not be loaded: ${error instanceof Error ? error.message : String(error)}`;
			console.error(`[orcade] ${detail}`);
			this.options.onError?.(detail);
			return false;
		}
		if (this.disposed || version !== this.requestVersion) return true;
		let programs: ProgramInfo[];
		try {
			programs = buildPrograms(gl, loadedPasses, this.quadBuffer);
		} catch (error) {
			const detail = `Filter "${preset.name}" could not be compiled: ${error instanceof Error ? error.message : String(error)}`;
			console.error(`[orcade] ${detail}`);
			this.options.onError?.(detail);
			return false;
		}
		this.deletePrograms(gl);
		this.programs = programs;
		this.preset = preset;
		this.setCoreVisible(false);
		this.overlay.style.display = 'block';
		this.fitOverlay();
		this.rebuildTargets();
		if (this.shouldRun()) this.startLoop();
		else this.renderFrame();
		return true;
	}

	/**
	 * Pause or resume the filter animation loop, rendering one final frame when pausing.
	 *
	 * @param paused - Whether to pause the animation loop.
	 */
	setPaused(paused: boolean): void {
		if (this.paused === paused) return;
		this.paused = paused;
		if (this.disposed || !this.preset) return;
		if (paused) {
			this.renderFrame();
			this.stopLoop();
		} else if (this.shouldRun()) {
			this.startLoop();
		}
	}

	/** Paint one filtered frame on demand (for example after loading a slot while paused). */
	renderOnce(): void {
		if (!this.disposed && this.preset) this.renderFrame();
	}

	/**
	 * Render one frame immediately and capture the filtered overlay canvas as a PNG blob.
	 *
	 * @returns PNG image blob of the filtered frame, or null when no preset or WebGL2 context is active.
	 */
	capture(): Promise<Blob | null> {
		const overlay = this.overlay;
		if (!this.preset || !this.gl || !overlay) return Promise.resolve(null);
		this.renderFrame();
		return new Promise((resolve) => overlay.toBlob(resolve, 'image/png'));
	}

	/** Release WebGL resources, disconnect observers, remove the overlay canvas, and restore the source canvas. */
	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.requestVersion += 1;
		this.stopLoop();
		if (typeof document !== 'undefined') {
			document.removeEventListener('visibilitychange', this.onVisibilityChange);
		}
		this.observer?.disconnect();
		this.setCoreVisible(true);
		const gl = this.gl;
		if (gl) {
			this.deletePrograms(gl);
			for (const target of this.targets) {
				gl.deleteFramebuffer(target.framebuffer);
				gl.deleteTexture(target.texture);
			}
			if (this.sourceTexture) gl.deleteTexture(this.sourceTexture);
			if (this.quadBuffer) gl.deleteBuffer(this.quadBuffer);
			gl.getExtension('WEBGL_lose_context')?.loseContext();
		}
		this.overlay?.remove();
		this.overlay = null;
		this.programs = [];
		this.targets = [];
		this.preset = null;
	}

	private deletePrograms(gl: Gl): void {
		for (const old of this.programs) deleteProgramInfo(gl, old);
	}

	private shouldRun(): boolean {
		return (
			!this.disposed &&
			this.preset !== null &&
			!this.paused &&
			!(typeof document !== 'undefined' && document.hidden)
		);
	}

	private ensureOverlay(): HTMLCanvasElement {
		if (this.overlay) return this.overlay;
		const canvas = document.createElement('canvas');
		canvas.className = 'display-filter-canvas';
		canvas.setAttribute('aria-hidden', 'true');
		canvas.style.display = 'none';
		this.sourceCanvas.parentElement?.appendChild(canvas);
		this.overlay = canvas;
		if (typeof ResizeObserver !== 'undefined') {
			this.observer = new ResizeObserver(() => {
				if (!this.preset) return;
				if (this.fitOverlay()) this.rebuildTargets();
				if (!this.shouldRun()) this.renderFrame();
			});
			this.observer.observe(this.sourceCanvas);
		}
		return canvas;
	}

	private initGl(gl: Gl): void {
		this.sourceTexture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		const quad = new Float32Array([-1, -1, 0, 1, 0, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1, 1]);
		this.quadBuffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
		gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
		gl.disable(gl.DEPTH_TEST);
		gl.disable(gl.BLEND);
	}

	private setCoreVisible(visible: boolean): void {
		this.sourceCanvas.style.opacity = visible ? '' : '0';
	}

	private fitOverlay(): boolean {
		if (!this.overlay) return false;
		const cssWidth = this.sourceCanvas.clientWidth;
		const cssHeight = this.sourceCanvas.clientHeight;
		const ratio = Math.min(globalThis.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
		const width = Math.max(1, Math.round(cssWidth * ratio));
		const height = Math.max(1, Math.round(cssHeight * ratio));
		if (cssWidth !== this.cssWidth || cssHeight !== this.cssHeight) {
			this.cssWidth = cssWidth;
			this.cssHeight = cssHeight;
			this.overlay.style.width = `${cssWidth}px`;
			this.overlay.style.height = `${cssHeight}px`;
		}
		this.displayRatio = ratio;
		const backingChanged = width !== this.displayWidth || height !== this.displayHeight;
		if (backingChanged || this.overlay.width !== width || this.overlay.height !== height) {
			this.displayWidth = width;
			this.displayHeight = height;
			this.overlay.width = width;
			this.overlay.height = height;
		}
		return backingChanged;
	}

	private passSize(pass: FilterPass): { width: number; height: number } {
		if (pass.scaleType === 'source') {
			return {
				width: Math.max(1, Math.round(this.sourceCanvas.width * pass.scale)),
				height: Math.max(1, Math.round(this.sourceCanvas.height * pass.scale)),
			};
		}
		return { width: this.displayWidth || 1, height: this.displayHeight || 1 };
	}

	private rebuildTargets(): void {
		const gl = this.gl;
		if (!gl || !this.preset) return;
		for (const target of this.targets) {
			gl.deleteFramebuffer(target.framebuffer);
			gl.deleteTexture(target.texture);
		}
		// The final pass renders directly into the default framebuffer, so only
		// intermediate passes need offscreen render targets.
		const intermediateCount = Math.max(0, this.preset.passes.length - 1);
		this.targets = [];
		for (let index = 0; index < intermediateCount; index += 1) {
			const pass = this.preset.passes[index];
			const nextPass = this.preset.passes[index + 1];
			const filter = nextPass.filterLinear ? gl.LINEAR : gl.NEAREST;
			const { width, height } = this.passSize(pass);
			const texture = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, texture);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			const framebuffer = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			this.targets.push({ texture, framebuffer, width, height });
		}
	}

	private startLoop(): void {
		if (this.raf || !this.shouldRun()) return;
		const tick = (): void => {
			this.raf = 0;
			if (!this.shouldRun()) return;
			this.renderFrame();
			if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(tick);
		};
		if (typeof requestAnimationFrame === 'function') this.raf = requestAnimationFrame(tick);
	}

	private stopLoop(): void {
		if (this.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.raf);
		this.raf = 0;
	}

	private uploadSource(gl: Gl, linear: boolean, sourceWidth: number, sourceHeight: number): void {
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.sourceTexture);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
		if (sourceWidth !== this.sourceTexWidth || sourceHeight !== this.sourceTexHeight) {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceCanvas);
			this.sourceTexWidth = sourceWidth;
			this.sourceTexHeight = sourceHeight;
		} else {
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.sourceCanvas);
		}
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		if (this.sourceTexLinear !== linear) {
			const filter = linear ? gl.LINEAR : gl.NEAREST;
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
			this.sourceTexLinear = linear;
		}
	}

	private renderFrame(): void {
		const gl = this.gl;
		const preset = this.preset;
		const overlay = this.overlay;
		const sourceWidth = this.sourceCanvas.width;
		const sourceHeight = this.sourceCanvas.height;
		if (!gl || !preset || !overlay || sourceWidth === 0 || sourceHeight === 0) return;

		const ratio = Math.min(globalThis.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
		const sourceResized = sourceWidth !== this.sourceTexWidth || sourceHeight !== this.sourceTexHeight;
		const needDisplaySync = !this.observer || this.displayWidth === 0 || ratio !== this.displayRatio;
		if ((needDisplaySync && this.fitOverlay()) || (sourceResized && this.targets.length > 0)) {
			this.rebuildTargets();
		}
		const displayWidth = this.displayWidth || 1;
		const displayHeight = this.displayHeight || 1;
		this.frame += 1;

		let inputTexture = this.sourceTexture;
		let inputWidth = sourceWidth;
		let inputHeight = sourceHeight;
		for (let index = 0; index < preset.passes.length; index += 1) {
			const pass = preset.passes[index];
			const info = this.programs[index];
			const last = index === preset.passes.length - 1;
			const target = last ? null : this.targets[index];
			const outputWidth = last ? displayWidth : (target?.width ?? displayWidth);
			const outputHeight = last ? displayHeight : (target?.height ?? displayHeight);

			if (index === 0) {
				this.uploadSource(gl, pass.filterLinear, sourceWidth, sourceHeight);
			} else {
				gl.activeTexture(gl.TEXTURE0);
				gl.bindTexture(gl.TEXTURE_2D, inputTexture);
			}

			if (last) {
				gl.bindFramebuffer(gl.FRAMEBUFFER, null);
				gl.viewport(0, 0, displayWidth, displayHeight);
			} else if (target) {
				gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
				gl.viewport(0, 0, target.width, target.height);
			}

			gl.useProgram(info.program);
			setSizeUniform(gl, info.sourceSizeLoc, inputWidth, inputHeight);
			setSizeUniform(gl, info.originalSizeLoc, sourceWidth, sourceHeight);
			setSizeUniform(gl, info.outputSizeLoc, outputWidth, outputHeight);
			setSizeUniform(gl, info.finalViewportSizeLoc, outputWidth, outputHeight);
			if (info.frameCountLoc) gl.uniform1ui(info.frameCountLoc, this.frame);

			if (info.vao) {
				gl.bindVertexArray(info.vao);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				gl.bindVertexArray(null);
			} else {
				gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
				if (info.positionLocation >= 0) {
					gl.enableVertexAttribArray(info.positionLocation);
					gl.vertexAttribPointer(info.positionLocation, 4, gl.FLOAT, false, 24, 0);
				}
				if (info.texCoordLocation >= 0) {
					gl.enableVertexAttribArray(info.texCoordLocation);
					gl.vertexAttribPointer(info.texCoordLocation, 2, gl.FLOAT, false, 24, 16);
				}
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				if (info.positionLocation >= 0) gl.disableVertexAttribArray(info.positionLocation);
				if (info.texCoordLocation >= 0) gl.disableVertexAttribArray(info.texCoordLocation);
			}

			if (target) {
				if (pass.mipmaps) {
					gl.bindTexture(gl.TEXTURE_2D, target.texture);
					gl.generateMipmap(gl.TEXTURE_2D);
				}
				inputTexture = target.texture;
				inputWidth = target.width;
				inputHeight = target.height;
			}
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}
}
