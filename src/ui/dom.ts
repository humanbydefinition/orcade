// Tiny DOM helpers. The panel has no framework, so every component builds nodes
// with these and styles them with classes.
/** Child value accepted by {@link el} and {@link append}; falsy values are skipped. */
export type Child = Node | string | number | null | undefined | false;

/** Attributes, dataset entries, text, and event listeners accepted by {@link el}. */
export type ElementProps = {
	class?: string;
	text?: string;
	title?: string;
	role?: string;
	id?: string;
	attrs?: Record<string, string | number | boolean | null | undefined>;
	dataset?: Record<string, string>;
	on?: Record<string, EventListener>;
};

/**
 * Create an HTML element with optional classes, attributes, dataset entries, listeners, and children.
 *
 * @param tag HTML tag name to create.
 * @param props Optional properties, attributes, dataset values, and event handlers.
 * @param children Optional child nodes or primitives to append.
 * @returns Newly created element of the requested tag type.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props: ElementProps = {},
	...children: Child[]
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (props.class) node.className = props.class;
	if (props.text !== undefined) node.textContent = props.text;
	if (props.title) node.title = props.title;
	if (props.role) node.setAttribute('role', props.role);
	if (props.id) node.id = props.id;

	if (props.attrs) {
		for (const [key, value] of Object.entries(props.attrs)) {
			if (value === null || value === undefined || value === false) continue;
			node.setAttribute(key, value === true ? '' : String(value));
		}
	}
	if (props.dataset) {
		for (const [key, value] of Object.entries(props.dataset)) node.dataset[key] = value;
	}
	if (props.on) {
		for (const [key, handler] of Object.entries(props.on)) node.addEventListener(key, handler);
	}

	append(node, children);
	return node;
}

/**
 * Append child nodes and text primitives to a parent node, skipping nullish and `false` entries.
 *
 * @param parent Target DOM node to receive the children.
 * @param children Child nodes, strings, numbers, or skipped sentinel values.
 */
export function append(parent: Node, children: Child[]): void {
	for (const child of children) {
		if (child === null || child === undefined || child === false) continue;
		parent.appendChild(
			typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child
		);
	}
}

function copyTextWithSelection(text: string): boolean {
	const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	const field = document.createElement('textarea');
	field.value = text;
	field.readOnly = true;
	field.tabIndex = -1;
	field.setAttribute('aria-hidden', 'true');
	field.style.cssText =
		'position:fixed;inset-block-start:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;';
	document.body.appendChild(field);
	try {
		field.focus({ preventScroll: true });
		field.select();
		field.setSelectionRange(0, field.value.length);
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		field.remove();
		if (previousFocus?.isConnected) {
			try {
				previousFocus.focus({ preventScroll: true });
			} catch {
				// Focus restoration is best effort.
			}
		}
	}
}

/**
 * Copy text to the clipboard, using the async Clipboard API when permitted and
 * falling back to a temporary selected field when the host frame refuses it.
 *
 * @param text Text to copy.
 * @returns Whether the copy command succeeded.
 */
export async function copyText(text: string): Promise<boolean> {
	let pending: Promise<void> | undefined;
	try {
		pending = navigator.clipboard?.writeText(text);
	} catch {
		pending = undefined;
	}
	if (!pending) return copyTextWithSelection(text);
	try {
		await pending;
		return true;
	} catch {
		return copyTextWithSelection(text);
	}
}

/** Result of attempting to save or download bytes to disk. */
export type SaveFileStatus = 'saved' | 'downloaded' | 'cancelled';

/**
 * Save bytes as a file. Uses the host save dialog (`orca.files.saveAs`)
 * when the frame provides it — anchor downloads do nothing in an
 * isolated frame — and falls back to an anchor download otherwise.
 *
 * @param bytes Raw file bytes to save.
 * @param fileName Suggested download or dialog filename.
 * @param mimeType MIME type passed to the host save dialog.
 * @returns Whether the file was saved via host dialog, downloaded via anchor, or cancelled.
 */
export async function saveFileBytes(bytes: Uint8Array, fileName: string, mimeType: string): Promise<SaveFileStatus> {
	const filesApi = typeof orca !== 'undefined' ? orca.files : undefined;
	if (filesApi?.saveAs) {
		try {
			const result = await filesApi.saveAs({
				suggestedName: fileName,
				mimeType,
				data: new Uint8Array(bytes),
			});
			return result.status;
		} catch {
			// Fall through to the anchor download below.
		}
	}
	const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = fileName;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 0);
	return 'downloaded';
}

function toBase64(bytes: Uint8Array): string {
	let text = '';
	const chunkSize = 0x8000;
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		text += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
	}
	return btoa(text);
}

/**
 * Save a screenshot straight into ~/Pictures/Orcade via the worker
 * (no file dialog). Falls back to the save dialog, then an anchor
 * download, when the worker bridge is unavailable.
 *
 * @param bytes PNG image bytes to save.
 * @param fileName Suggested screenshot filename.
 * @param folder Optional custom destination folder path passed to the worker.
 * @returns Save status and, when written by the worker, the resolved file path.
 */
export async function saveScreenshotBytes(
	bytes: Uint8Array,
	fileName: string,
	folder?: string
): Promise<{ status: SaveFileStatus; path?: string }> {
	try {
		const bridge = typeof orca !== 'undefined' ? orca.plugin : undefined;
		if (bridge?.request) {
			const request = bridge.request as (name: string, input: unknown) => Promise<unknown>;
			const result = (await request('orcade.screenshot.save', {
				fileName,
				data: toBase64(bytes),
				folder,
			})) as { savedPath?: string | null };
			if (result?.savedPath) return { status: 'saved', path: result.savedPath };
		}
	} catch {
		// Fall through to the dialog/anchor path below.
	}
	const status = await saveFileBytes(bytes, fileName, 'image/png');
	return { status };
}

/**
 * Constrain a numeric value to the inclusive range `[min, max]`.
 *
 * @param value Value to clamp.
 * @param min Lower inclusive bound.
 * @param max Upper inclusive bound.
 * @returns Clamped number.
 */
export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

/**
 * Look up a required frame element by ID, throwing if the frame HTML is incomplete.
 *
 * @param id Element ID to query via `document.getElementById`.
 * @param label Prefix used in the thrown error message.
 * @returns Matching DOM element cast to `T`.
 */
export function must<T extends HTMLElement>(id: string, label = 'Orcade'): T {
	const element = document.getElementById(id);
	if (!element) throw new Error(`${label}: missing #${id}`);
	return element as T;
}

/**
 * Return whether an event target is an interactive frame control rather than the document root or emulator canvas.
 *
 * @param target Event target or active element to test.
 * @returns `true` when keyboard focus is on a frame control outside a `<canvas>`.
 */
export function isInteractiveTarget(target: unknown): boolean {
	if (!(target instanceof Element)) return false;
	if (target === document.documentElement || target === document.body) return false;
	return !target.closest('canvas');
}

/**
 * Wire an external anchor to open through `orca.shell.openExternal` when
 * running in an isolated host frame (which blocks normal anchor navigation).
 * Call synchronously from click handling so the host receives a user gesture.
 *
 * @param link Anchor element to intercept clicks on.
 * @param url External URL to open via the host shell bridge.
 * @param options Optional abort signal and error callback when opening fails.
 * @returns The same anchor element for chaining.
 */
export function openExternalLink(
	link: HTMLAnchorElement,
	url: string,
	options: { signal?: AbortSignal; onError?: () => void } = {}
): HTMLAnchorElement {
	if (options.signal?.aborted) return link;
	const onClick = (event: Event): void => {
		const shell = typeof orca !== 'undefined' ? orca.shell : undefined;
		if (!shell) return;
		event.preventDefault();
		void shell
			.openExternal(url)
			.then((result) => {
				if (!result.opened && result.reason !== 'cancelled') options.onError?.();
			})
			.catch(() => options.onError?.());
	};
	link.addEventListener('click', onClick, { signal: options.signal });
	options.signal?.addEventListener('abort', () => link.removeEventListener('click', onClick), { once: true });
	return link;
}
