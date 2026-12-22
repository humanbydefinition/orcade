export type FakeWebGL2Result = {
	gl: WebGL2RenderingContext;
	calls: string[];
	shaderSources: Array<{ type: number; source: string }>;
};

/** Recording WebGL2 double: GL constants become small ints, methods no-op and log calls. */
export function createFakeWebGL2(compileOk = true): FakeWebGL2Result {
	const calls: string[] = [];
	const shaderSources: Array<{ type: number; source: string }> = [];
	const shaderTypes = new WeakMap<object, number>();
	const consts = new Map<string, number>();
	const target: Record<string, unknown> = {};
	const gl = new Proxy(target, {
		get(_target, prop) {
			if (typeof prop !== 'string') return undefined;
			if (prop in target) return target[prop];
			if (/^[A-Z][A-Z0-9_]*$/.test(prop)) {
				if (!consts.has(prop)) consts.set(prop, consts.size + 1);
				return consts.get(prop);
			}
			return () => {
				calls.push(prop);
				return undefined;
			};
		},
		set(_target, prop, value) {
			target[prop as string] = value;
			return true;
		},
	}) as unknown as WebGL2RenderingContext;

	target.createShader = (type: number) => {
		const shader = {};
		shaderTypes.set(shader, type);
		return shader;
	};
	target.shaderSource = (shader: object, source: string) => {
		calls.push('shaderSource');
		shaderSources.push({ type: shaderTypes.get(shader) ?? 0, source });
	};
	target.createProgram = () => ({});
	target.createTexture = () => ({});
	target.createBuffer = () => ({});
	target.createFramebuffer = () => {
		calls.push('createFramebuffer');
		return {};
	};
	target.createVertexArray = () => {
		calls.push('createVertexArray');
		return {};
	};
	target.getShaderParameter = () => compileOk;
	target.getShaderInfoLog = () => (compileOk ? '' : 'fake compile error');
	target.getProgramParameter = (_program: unknown, pname: number) =>
		pname === (gl as unknown as Record<string, number>).ACTIVE_UNIFORMS ? 0 : true;
	target.getProgramInfoLog = () => '';
	target.getActiveUniform = () => null;
	target.getAttribLocation = (_program: unknown, name: string) => (name === 'Position' ? 0 : 1);
	target.getUniformLocation = () => ({});
	target.getExtension = () => null;

	return { gl, calls, shaderSources };
}
