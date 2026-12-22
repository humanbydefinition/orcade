import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, URL } from 'node:url';

export async function loadCore(js, wasm) {
	const temporaryDirectory = await mkdtemp(join(tmpdir(), 'orcade-snes9x-loader-'));
	try {
		const modulePath = join(temporaryDirectory, 'snes9x.cjs');
		await writeFile(modulePath, await readFile(js));
		let wasmPath;
		if (wasm instanceof URL) wasmPath = wasm.href;
		else if (typeof wasm === 'string') wasmPath = resolve(wasm);
		else {
			wasmPath = join(temporaryDirectory, 'snes9x.wasm');
			await writeFile(wasmPath, wasm instanceof ArrayBuffer ? new Uint8Array(wasm) : wasm);
		}
		const { default: createModule } = await import(pathToFileURL(modulePath).href);
		return await createModule({ locateFile: () => wasmPath });
	} finally {
		await rm(temporaryDirectory, { recursive: true, force: true });
	}
}
