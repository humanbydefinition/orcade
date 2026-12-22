// WebGL2 shader/program construction with staged GPU resource ownership.
import type { LoadedFilterPass } from './presets';

type Gl = WebGL2RenderingContext;

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Compiled shader program plus cached attribute and uniform locations. */
export type ProgramInfo = {
	program: WebGLProgram;
	vao: WebGLVertexArrayObject | null;
	positionLocation: number;
	texCoordLocation: number;
	sourceSizeLoc: WebGLUniformLocation | null;
	originalSizeLoc: WebGLUniformLocation | null;
	outputSizeLoc: WebGLUniformLocation | null;
	finalViewportSizeLoc: WebGLUniformLocation | null;
	frameCountLoc: WebGLUniformLocation | null;
};

/**
 * Compile one GLSL shader, deleting it when compilation fails.
 *
 * @param gl WebGL2 context.
 * @param type Shader stage constant.
 * @param source Shader source text.
 * @returns Compiled shader owned by the caller.
 */
export function compileShader(gl: Gl, type: number, source: string): WebGLShader {
	const shader = gl.createShader(type);
	if (!shader) throw new Error('could not create a shader');
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
		gl.deleteShader(shader);
		throw new Error(log);
	}
	return shader;
}

/**
 * Release one compiled program and its vertex array.
 *
 * @param gl WebGL2 context.
 * @param info Program resources to delete.
 */
export function deleteProgramInfo(gl: Gl, info: ProgramInfo): void {
	if (info.vao && typeof gl.deleteVertexArray === 'function') gl.deleteVertexArray(info.vao);
	gl.deleteProgram(info.program);
}

/**
 * Build one pass program, releasing every partially created GPU resource if any
 * shader, program, or vertex-array step fails.
 *
 * @param gl WebGL2 context.
 * @param pass Loaded vertex and fragment sources with static parameters.
 * @param quadBuffer Shared full-screen quad vertex buffer.
 * @returns Installed program resources owned by the caller.
 */
export function buildProgram(gl: Gl, pass: LoadedFilterPass, quadBuffer: WebGLBuffer | null): ProgramInfo {
	let vertex: WebGLShader | null = null;
	let fragment: WebGLShader | null = null;
	let program: WebGLProgram | null = null;
	let vao: WebGLVertexArrayObject | null = null;
	try {
		vertex = compileShader(gl, gl.VERTEX_SHADER, pass.vertex);
		fragment = compileShader(gl, gl.FRAGMENT_SHADER, pass.fragment);
		program = gl.createProgram();
		if (!program) throw new Error('could not create a program');
		gl.attachShader(program, vertex);
		gl.attachShader(program, fragment);
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error(gl.getProgramInfoLog(program) ?? 'unknown link error');
		}

		let sourceSizeLoc: WebGLUniformLocation | null = null;
		let originalSizeLoc: WebGLUniformLocation | null = null;
		let outputSizeLoc: WebGLUniformLocation | null = null;
		let finalViewportSizeLoc: WebGLUniformLocation | null = null;
		let frameCountLoc: WebGLUniformLocation | null = null;

		// Upload invariant uniforms once per program instead of every frame.
		gl.useProgram(program);
		const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
		for (let index = 0; index < count; index += 1) {
			const info = gl.getActiveUniform(program, index);
			if (!info) continue;
			const location = gl.getUniformLocation(program, info.name);
			if (!location) continue;
			const name = info.name.replace(/\[0\]$/, '');
			if (
				name === 'Source' ||
				name === 'OriginalHistory0' ||
				name === 'SourceHistory0' ||
				name === 'PrevHistory0' ||
				name === 'PrevHistory1'
			) {
				gl.uniform1i(location, 0);
			} else if (name === 'MVP') {
				gl.uniformMatrix4fv(location, false, IDENTITY);
			} else if (name === 'Rotation') {
				gl.uniform1ui(location, 0);
			} else if (name === 'SourceSize') {
				sourceSizeLoc = location;
			} else if (name === 'OriginalSize') {
				originalSizeLoc = location;
			} else if (name === 'OutputSize') {
				outputSizeLoc = location;
			} else if (name === 'FinalViewportSize') {
				finalViewportSizeLoc = location;
			} else if (name === 'FrameCount') {
				frameCountLoc = location;
			} else if (name in pass.parameters) {
				const value = pass.parameters[name];
				if (info.type === gl.INT) gl.uniform1i(location, Math.trunc(value));
				else if (info.type === gl.UNSIGNED_INT) gl.uniform1ui(location, value);
				else gl.uniform1f(location, value);
			}
		}

		const positionLocation = gl.getAttribLocation(program, 'Position');
		const texCoordLocation = gl.getAttribLocation(program, 'TexCoord');
		if (quadBuffer && typeof gl.createVertexArray === 'function') {
			vao = gl.createVertexArray();
			if (vao) {
				gl.bindVertexArray(vao);
				gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
				if (positionLocation >= 0) {
					gl.enableVertexAttribArray(positionLocation);
					gl.vertexAttribPointer(positionLocation, 4, gl.FLOAT, false, 24, 0);
				}
				if (texCoordLocation >= 0) {
					gl.enableVertexAttribArray(texCoordLocation);
					gl.vertexAttribPointer(texCoordLocation, 2, gl.FLOAT, false, 24, 16);
				}
				gl.bindVertexArray(null);
			}
		}

		return {
			program,
			vao,
			positionLocation,
			texCoordLocation,
			sourceSizeLoc,
			originalSizeLoc,
			outputSizeLoc,
			finalViewportSizeLoc,
			frameCountLoc,
		};
	} catch (error) {
		if (vao && typeof gl.deleteVertexArray === 'function') gl.deleteVertexArray(vao);
		if (program) gl.deleteProgram(program);
		throw error;
	} finally {
		if (vertex) gl.deleteShader(vertex);
		if (fragment) gl.deleteShader(fragment);
	}
}

/**
 * Build a full preset's program list, deleting all staged programs if a later
 * pass fails so no resources survive outside the installed list.
 *
 * @param gl WebGL2 context.
 * @param passes Loaded preset passes in draw order.
 * @param quadBuffer Shared full-screen quad vertex buffer.
 * @returns All compiled programs for the preset.
 */
export function buildPrograms(
	gl: Gl,
	passes: readonly LoadedFilterPass[],
	quadBuffer: WebGLBuffer | null
): ProgramInfo[] {
	const programs: ProgramInfo[] = [];
	try {
		for (const pass of passes) programs.push(buildProgram(gl, pass, quadBuffer));
		return programs;
	} catch (error) {
		for (const program of programs) deleteProgramInfo(gl, program);
		throw error;
	}
}
