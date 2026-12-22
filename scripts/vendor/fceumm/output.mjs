import { chmodSync, cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { FCEUMM_CORE_RELEASE as release } from '../../../src/emulators/fceumm/core-release.ts';
import { checksumLines } from '../shared/integrity.mjs';
import { withStagedOutput } from '../shared/stage.mjs';

const vendorFiles = ['fceumm.js', 'LICENSE', 'VERSION', 'CORE.json'];
const localFiles = [...vendorFiles, release.fileName];

/** Publish verified local build artifacts or refresh the checked-in glue. */
export function publishFceummBuild({ destination, source, wasm, glue, refreshVendor }) {
	const files = refreshVendor ? vendorFiles : localFiles;
	mkdirSync(refreshVendor ? dirname(destination) : destination, { recursive: true });
	withStagedOutput(
		destination,
		(stage) => {
			cpSync(join(source, 'Copying'), join(stage, 'LICENSE'));
			writeFileSync(join(stage, 'VERSION'), release.upstreamRevision + '\n');
			writeFileSync(join(stage, 'fceumm.js'), glue);
			if (!refreshVendor) writeFileSync(join(stage, release.fileName), wasm);
			writeFileSync(
				join(stage, 'CORE.json'),
				JSON.stringify(
					{
						name: 'fceumm',
						fileName: release.fileName,
						version: release.version,
						byteLength: release.byteLength,
						sha256: release.sha256,
						upstreamRevision: release.upstreamRevision,
						emscripten: release.emscripten,
						build: 'node scripts/vendor/fceumm/build.mjs',
						reproducibility:
							'Source-location strings are normalized with -ffile-prefix-map so clean builds match.',
					},
					null,
					'\t'
				) + '\n'
			);
			for (const name of files) chmodSync(join(stage, name), 0o644);
			writeFileSync(join(stage, 'SHA256SUMS'), checksumLines(stage, files).join('\n') + '\n');
		},
		refreshVendor ? undefined : { files: [...localFiles, 'SHA256SUMS'] }
	);
}
