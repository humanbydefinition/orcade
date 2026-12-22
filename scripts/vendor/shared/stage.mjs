import { lstatSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

function resolveExistingParents(path) {
	try {
		return realpathSync(path);
	} catch (error) {
		if (error.code !== 'ENOENT') throw error;
		return join(resolveExistingParents(dirname(path)), basename(path));
	}
}

function isReservedOutput(repo, destination) {
	const path = relative(repo, destination);
	if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return false;
	const buildPath = join('.orca', 'core-builds');
	return path !== buildPath && !path.startsWith(buildPath + sep);
}

/** Keep in-repository WASM builds under the ignored core build directory. */
export function localBuildOutput(root, output) {
	const destination = resolve(output);
	if (
		isReservedOutput(resolve(root), destination) ||
		isReservedOutput(realpathSync(root), resolveExistingParents(destination))
	) {
		throw new Error('Choose a build directory under .orca/core-builds/ or outside the repository.');
	}
	return destination;
}

/**
 * Build a replacement in a sibling temporary directory before publishing it.
 * With a file list, replace only those files and roll back failed replacements.
 * Without a file list, replace the whole destination directory.
 */
export function withStagedOutput(destination, build, { files } = {}) {
	const parent = files ? destination : dirname(destination);
	const scratch = mkdtempSync(join(parent, '.orcade-vendor-'));
	const stage = join(scratch, 'staged');
	const backup = join(scratch, 'previous');
	let preserveScratch = false;
	try {
		mkdirSync(stage);
		build(stage, scratch);
		if (files) mkdirSync(backup);
		const outputs = files
			? files.map((name) => ({
					target: join(destination, name),
					staged: join(stage, name),
					previous: join(backup, name),
				}))
			: [{ target: destination, staged: stage, previous: backup }];
		const hasExpectedType = (info) => (files ? info.isFile() : info.isDirectory());
		for (const { target, staged } of outputs) {
			const stagedInfo = lstatSync(staged, { throwIfNoEntry: false });
			const targetInfo = lstatSync(target, { throwIfNoEntry: false });
			if (!stagedInfo || !hasExpectedType(stagedInfo)) throw new Error(`Invalid staged output: ${staged}`);
			if (targetInfo && !hasExpectedType(targetInfo)) throw new Error(`Invalid vendored destination: ${target}`);
		}

		const undo = [];
		function move(from, to) {
			renameSync(from, to);
			undo.push(() => renameSync(to, from));
		}
		try {
			for (const { target, staged, previous } of outputs) {
				if (lstatSync(target, { throwIfNoEntry: false })) move(target, previous);
				move(staged, target);
			}
		} catch (error) {
			const rollbackErrors = [];
			for (const restore of undo.reverse()) {
				try {
					restore();
				} catch (rollbackError) {
					rollbackErrors.push(rollbackError);
				}
			}
			if (rollbackErrors.length) {
				preserveScratch = true;
				throw new AggregateError(
					[error, ...rollbackErrors],
					`Could not restore vendored files. Backup: ${backup}`,
					{ cause: error }
				);
			}
			throw error;
		}
	} finally {
		if (!preserveScratch) rmSync(scratch, { recursive: true, force: true });
	}
}
