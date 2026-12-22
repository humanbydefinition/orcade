/** Owns resources created while a panel is mounted. */
export class PanelLifecycle {
	private readonly abort = new AbortController();
	private cleanups: Array<() => void> = [];

	/** Abort signal triggered when {@link dispose} is called. */
	get signal(): AbortSignal {
		return this.abort.signal;
	}

	/** Whether this lifecycle has already been disposed. */
	get disposed(): boolean {
		return this.signal.aborted;
	}

	/**
	 * Register a cleanup callback to run on disposal, or invoke it immediately if already disposed.
	 *
	 * @param cleanup Cleanup function to run when the panel disposes.
	 */
	add(cleanup: () => void): void {
		if (this.disposed) cleanup();
		else this.cleanups.push(cleanup);
	}

	/**
	 * Attach a DOM listener bound to this lifecycle. Registers an explicit
	 * removeEventListener cleanup in addition to `{ signal }` so test DOMs that
	 * ignore AbortSignal (such as linkedom) also detach cleanly on dispose.
	 *
	 * @param target Event target to attach the listener to.
	 * @param type DOM event name.
	 * @param listener Listener function or object to invoke.
	 * @param options Optional `addEventListener` options.
	 */
	listen<K extends keyof WindowEventMap>(
		target: Window,
		type: K,
		listener: (event: WindowEventMap[K]) => void,
		options?: AddEventListenerOptions
	): void;
	listen<K extends keyof DocumentEventMap>(
		target: Document,
		type: K,
		listener: (event: DocumentEventMap[K]) => void,
		options?: AddEventListenerOptions
	): void;
	listen<K extends keyof HTMLElementEventMap>(
		target: HTMLElement,
		type: K,
		listener: (event: HTMLElementEventMap[K]) => void,
		options?: AddEventListenerOptions
	): void;
	listen(
		target: EventTarget,
		type: string,
		listener: EventListenerOrEventListenerObject,
		options?: AddEventListenerOptions
	): void;
	listen(
		target: EventTarget,
		type: string,
		listener: EventListenerOrEventListenerObject,
		options?: AddEventListenerOptions
	): void {
		if (this.disposed) return;
		const listenerOptions: AddEventListenerOptions = options
			? { ...options, signal: this.signal }
			: { signal: this.signal };
		target.addEventListener(type, listener, listenerOptions);
		const capture = Boolean(options?.capture);
		this.add(() => target.removeEventListener(type, listener, capture));
	}

	/** Abort the lifecycle signal and run all registered cleanups in reverse registration order. */
	dispose(): void {
		if (this.disposed) return;
		this.abort.abort();
		for (const cleanup of this.cleanups.splice(0).reverse()) {
			try {
				cleanup();
			} catch {
				/* Continue releasing the remaining resources. */
			}
		}
	}
}
