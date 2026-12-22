export type FakeOpfsFile = {
	bytes: Uint8Array;
	lastModified: number;
};

export type FakeOpfsDir = {
	handle: FileSystemDirectoryHandle;
	files: Map<string, FakeOpfsFile>;
	children: Map<string, FakeOpfsDir>;
};

export type FakeOpfsOptions = {
	denyWrite?: boolean | ((fileName: string, directoryPath: string) => boolean);
	denyDirectory?: boolean;
};

export function createFakeOpfs(options: FakeOpfsOptions = {}) {
	const probes: string[] = [];
	const dirs = new Map<string, FakeOpfsDir>();
	let aborted = 0;

	const makeDir = (path: string): FakeOpfsDir => {
		const files = new Map<string, FakeOpfsFile>();
		const children = new Map<string, FakeOpfsDir>();
		const handle = {
			kind: 'directory',
			name: path.split('/').pop() ?? '',
			async getFileHandle(name: string, opts?: { create?: boolean }) {
				if (!files.has(name)) {
					if (!opts?.create) throw new DOMException('File not found.', 'NotFoundError');
					files.set(name, { bytes: new Uint8Array(0), lastModified: Date.now() });
				}
				if (name.startsWith('.orcade-probe-')) probes.push(path);
				return {
					kind: 'file',
					name,
					async getFile() {
						const entry = files.get(name)!;
						return {
							size: entry.bytes.byteLength,
							lastModified: entry.lastModified,
							async arrayBuffer() {
								return entry.bytes.slice().buffer;
							},
						} as File;
					},
					async createWritable() {
						let pending = new Uint8Array(0);
						return {
							async write(data: Uint8Array) {
								const denied =
									options.denyWrite === true ||
									(typeof options.denyWrite === 'function' && options.denyWrite(name, path));
								if (denied) throw new Error('denied');
								pending = new Uint8Array(data);
							},
							async close() {
								files.set(name, { bytes: pending, lastModified: Date.now() });
							},
							async abort() {
								aborted += 1;
							},
						} as unknown as FileSystemWritableFileStream;
					},
				} as unknown as FileSystemFileHandle;
			},
			async removeEntry(name: string) {
				if (!files.has(name)) throw new DOMException('File not found.', 'NotFoundError');
				files.delete(name);
			},
			async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
				if (options.denyDirectory) throw new Error('denied');
				let child = children.get(name);
				if (!child) {
					if (!opts?.create) throw new DOMException('Directory not found.', 'NotFoundError');
					const childPath = path ? `${path}/${name}` : name;
					child = makeDir(childPath);
					children.set(name, child);
				}
				return child.handle;
			},
		} as unknown as FileSystemDirectoryHandle;

		const dir: FakeOpfsDir = { handle, files, children };
		dirs.set(path, dir);
		return dir;
	};

	const root = makeDir('');

	const seedDir = (path: string, initialFiles: Record<string, Uint8Array | FakeOpfsFile> = {}): FakeOpfsDir => {
		let current = root;
		let currentPath = '';
		for (const segment of path.split('/').filter(Boolean)) {
			currentPath = currentPath ? `${currentPath}/${segment}` : segment;
			let next = current.children.get(segment);
			if (!next) {
				next = makeDir(currentPath);
				current.children.set(segment, next);
			}
			current = next;
		}
		for (const [name, value] of Object.entries(initialFiles)) {
			current.files.set(name, value instanceof Uint8Array ? { bytes: value, lastModified: 100 } : value);
		}
		return current;
	};

	return {
		root,
		dirs,
		probes,
		seedDir,
		get aborted() {
			return aborted;
		},
		storage: {
			async getDirectory() {
				return root.handle;
			},
		},
	};
}
