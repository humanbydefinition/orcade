import type { CoreStatus } from '../../../emulators/core-store';
import { messageOf } from '../../../shared/message';
import { button, separator } from '../../../ui/controls';
import { openDialog } from '../../../ui/dialog';
import { copyText, el, openExternalLink } from '../../../ui/dom';
import { icon } from '../../../ui/icons';

const COPY_FEEDBACK_MS = 2000;
/** Event dispatched after the Cores dialog closes so surfaces can refresh core state. */
export const CORES_DIALOG_CLOSED_EVENT = 'orcade:cores-closed';
let coresDialogCount = 0;

/** Optional initial selection for {@link openCoresDialog}. */
export type OpenCoresDialogOptions = {
	/** Core configuration id to select when the dialog opens. */
	initialId?: string;
};

/** Source instructions, status, and storage actions for one local emulator core. */
export type CoreDialogConfig = {
	id: string;
	name: string;
	platform: string;
	description: string;
	agentPrompt?: string;
	release: Readonly<{
		version: string;
		sourceUrl: string;
		sourceLabel: string;
		downloadUrl?: string;
		downloadLabel?: string;
		instructions: string;
		expectedPath: string;
		accept: string;
	}>;
	status(): Promise<CoreStatus>;
	importFile(file: Blob): Promise<void>;
	remove(): Promise<void>;
};

type CoreEntry = {
	config: CoreDialogConfig;
	row: HTMLButtonElement;
	panel: HTMLElement;
	badge: HTMLSpanElement;
	statusText: HTMLSpanElement;
	message: HTMLDivElement;
	choose: HTMLButtonElement;
	remove: HTMLButtonElement;
	pending: boolean;
	loaded: boolean;
	state: CoreStatus | null;
};

function setCoreMessage(message: HTMLDivElement, text: string): void {
	const content = message.querySelector<HTMLElement>('.core-message-text');
	if (content) {
		const parts = text.split(/(\b[\w.-]+\.wasm\b)/g);
		content.replaceChildren(
			...parts.map((part) => (/\.wasm$/i.test(part) ? el('code', { text: part }) : document.createTextNode(part)))
		);
	}
	message.hidden = text.length === 0;
}

/**
 * Open the single Cores dialog with a fixed-height master-detail layout.
 * Each core shows its own source instructions, verified status, and Import
 * and Remove actions. The alert stays below the scrollable details.
 *
 * @param configs Core-specific copy, release metadata, and storage actions.
 * @param options Optional initial core selection.
 */
export function openCoresDialog(configs: readonly CoreDialogConfig[], options: OpenCoresDialogOptions = {}): void {
	if (configs.length === 0) return;
	const requestedInitial = options.initialId ? configs.findIndex((config) => config.id === options.initialId) : 0;
	const initialIndex = requestedInitial >= 0 ? requestedInitial : 0;
	const idPrefix = `cores-dialog-${++coresDialogCount}`;
	const headerBadge = el('span', {
		class: 'dialog-status-badge',
		dataset: { tone: 'muted' },
		text: 'Checking…',
	});
	const input = el('input', {
		attrs: { type: 'file', accept: configs[0].release.accept, hidden: true },
	});
	const rows = el('div', {
		class: 'cores-list',
		role: 'tablist',
		attrs: { 'aria-label': 'Cores', 'aria-orientation': 'vertical' },
	});
	const panels = el('div', { class: 'cores-detail-panels' });
	const entries: CoreEntry[] = [];
	const entryById = new Map<string, CoreEntry>();
	const copyCleanups: Array<() => void> = [];
	let activeIndex = 0;
	let dialogOpen = true;

	for (const [index, config] of configs.entries()) {
		const tabId = `${idPrefix}-tab-${config.id}`;
		const panelId = `${idPrefix}-panel-${config.id}`;
		const badge = el('span', {
			class: 'dialog-status-badge',
			dataset: { tone: 'muted', coreBadge: config.id },
			text: 'Checking…',
		});
		const row = el(
			'button',
			{
				class: 'core-row',
				role: 'tab',
				attrs: {
					type: 'button',
					id: tabId,
					'aria-selected': index === initialIndex ? 'true' : 'false',
					tabindex: index === initialIndex ? '0' : '-1',
				},
				dataset: { core: config.id },
			},
			el(
				'span',
				{ class: 'core-row-main' },
				el('span', { class: 'core-name', text: config.name }),
				el('span', { class: 'core-platform', text: config.platform })
			),
			badge
		);
		row.type = 'button';
		row.addEventListener('click', () => selectCore(index, false));
		row.addEventListener('keydown', (event) => {
			const last = entries.length - 1;
			let next = -1;
			if (event.key === 'ArrowDown') next = index === last ? 0 : index + 1;
			else if (event.key === 'ArrowUp') next = index === 0 ? last : index - 1;
			else if (event.key === 'Home') next = 0;
			else if (event.key === 'End') next = last;
			if (next < 0) return;
			event.preventDefault();
			selectCore(next, true);
		});

		const statusText = el('span', {
			class: 'mgba-core-status',
			text: 'Checking…',
			attrs: { 'aria-live': 'polite' },
		});
		const message = el(
			'div',
			{
				class: 'core-message',
				role: 'alert',
				attrs: { 'aria-atomic': 'true' },
			},
			icon('alert'),
			el('span', { class: 'core-message-text' })
		);
		message.hidden = true;
		const choose = button({
			label: 'Import',
			ariaLabel: `Import ${config.name} core`,
			size: 'sm',
			disabled: true,
			onClick: () => {
				if (activeIndex !== index) selectCore(index, false);
				input.accept = config.release.accept;
				input.click();
			},
		});
		const remove = button({
			label: 'Remove',
			ariaLabel: `Remove ${config.name} core`,
			size: 'sm',
			disabled: true,
			onClick: () => void run(config.id, () => config.remove()),
		});
		const upstream = openExternalLink(
			el(
				'a',
				{
					class: 'mgba-core-download',
					attrs: { href: config.release.sourceUrl, target: '_blank', rel: 'noopener noreferrer' },
				},
				config.release.sourceLabel,
				el('span', { text: ' ↗', attrs: { 'aria-hidden': 'true' } })
			),
			config.release.sourceUrl,
			{
				onError: () => {
					setCoreMessage(message, 'Could not open the upstream source.');
				},
			}
		);
		const download = config.release.downloadUrl
			? openExternalLink(
					el(
						'a',
						{
							class: 'btn btn-default btn-sm',
							attrs: {
								href: config.release.downloadUrl,
								target: '_blank',
								rel: 'noopener noreferrer',
							},
						},
						icon('download', 14),
						el('span', { class: 'btn-label', text: config.release.downloadLabel ?? 'Download core' })
					),
					config.release.downloadUrl,
					{
						onError: () => {
							setCoreMessage(message, 'Could not open the core download.');
						},
					}
				)
			: null;

		const { agentPrompt } = config;
		const prompt = agentPrompt
			? (() => {
					const copyStatus = el('span', {
						class: 'sr-only',
						attrs: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
					});
					let copyTimer: number | undefined;
					let copyRequest = 0;
					let lastCopyAnnouncement = '';

					function clearCopyTimer(): void {
						if (copyTimer === undefined) return;
						window.clearTimeout(copyTimer);
						copyTimer = undefined;
					}

					function announceCopy(text: string): void {
						// VoiceOver can skip an identical repeat from the same live region.
						if (text === lastCopyAnnouncement) text += '\u00A0';
						lastCopyAnnouncement = text;
						copyStatus.textContent = text;
					}

					const copy = button({
						label: 'Copy prompt',
						icon: 'copy',
						ariaLabel: `Copy ${config.name} core build prompt`,
						size: 'sm',
					});
					copy.classList.add('core-copy-button');
					const copyLabel = copy.querySelector<HTMLSpanElement>('.btn-label')!;

					function setCopyState(state: 'idle' | 'copied' | 'failed'): void {
						const nextIcon = icon(state === 'copied' ? 'check' : 'copy', 14);
						const currentIcon = copy.querySelector('svg.icon');
						if (currentIcon) currentIcon.replaceWith(nextIcon);
						else copy.prepend(nextIcon);
						copyLabel.textContent =
							state === 'copied' ? 'Prompt copied' : state === 'failed' ? "Couldn't copy" : 'Copy prompt';
						copy.toggleAttribute('data-copied', state === 'copied');
						copy.toggleAttribute('data-failed', state === 'failed');
					}

					copy.addEventListener('click', () => {
						clearCopyTimer();
						const request = ++copyRequest;
						void copyText(agentPrompt).then((copied) => {
							if (!dialogOpen || request !== copyRequest) return;
							setCopyState(copied ? 'copied' : 'failed');
							announceCopy(
								copied
									? 'Prompt copied.'
									: 'Could not copy the prompt. Use the manual build instructions.'
							);
							copyTimer = window.setTimeout(() => {
								copyTimer = undefined;
								if (!dialogOpen) return;
								setCopyState('idle');
								copyStatus.textContent = '';
							}, COPY_FEEDBACK_MS);
						});
					});
					copyCleanups.push(clearCopyTimer);

					return el(
						'div',
						{ class: 'core-prompt' },
						el('span', { class: 'field-label', text: 'Build prompt for your coding agent:' }),
						el('div', { class: 'core-prompt-actions' }, copy, upstream),
						copyStatus
					);
				})()
			: null;

		const instructions = el(
			'p',
			{ class: 'core-instructions' },
			config.release.instructions,
			el('code', { class: 'mgba-core-path', text: config.release.expectedPath })
		);
		const downloadSection = download
			? el(
					'div',
					{ class: 'core-prompt' },
					el('span', { class: 'field-label', text: 'Download the core here:' }),
					el('div', { class: 'core-prompt-actions' }, download, upstream)
				)
			: null;
		const detail = el(
			'div',
			{ class: 'core-detail' },
			el('div', { class: 'core-actions' }, statusText, el('div', { class: 'source-actions' }, choose, remove)),
			separator(),
			el('p', { class: 'core-description', text: config.description }),
			...(prompt ? [prompt, instructions] : [downloadSection ?? upstream, instructions])
		);
		const detailCard = el(
			'div',
			{ class: 'core-detail-card', dataset: { coreCard: config.id } },
			el('div', { class: 'core-detail-scroll' }, detail),
			message
		);
		const panel = el(
			'section',
			{
				class: 'core-detail-panel',
				role: 'tabpanel',
				id: panelId,
				attrs: { 'aria-labelledby': tabId },
				dataset: { corePanel: config.id },
			},
			detailCard
		);
		panel.hidden = index !== initialIndex;
		rows.appendChild(row);
		panels.appendChild(panel);
		const entry: CoreEntry = {
			config,
			row,
			panel,
			badge,
			statusText,
			message,
			choose,
			remove,
			pending: false,
			loaded: false,
			state: null,
		};
		entries.push(entry);
		entryById.set(config.id, entry);
	}

	function syncHeader(): void {
		if (!entries.every((entry) => entry.loaded)) {
			headerBadge.textContent = 'Checking…';
			headerBadge.dataset.tone = 'muted';
			return;
		}
		const count = entries.filter((entry) => entry.state === 'installed').length;
		headerBadge.textContent = `${count} of ${entries.length} installed`;
		headerBadge.dataset.tone = count > 0 ? 'accent' : 'neutral';
	}

	function syncEntry(entry: CoreEntry): void {
		if (!entry.loaded) {
			entry.badge.textContent = 'Checking…';
			entry.badge.dataset.tone = 'muted';
			entry.statusText.textContent = 'Checking…';
		} else if (entry.state === 'installed') {
			entry.badge.textContent = 'Installed';
			entry.badge.dataset.tone = 'accent';
			entry.statusText.textContent = `Installed · ${entry.config.release.version}`;
		} else if (entry.state === 'invalid') {
			entry.badge.textContent = 'Incompatible';
			entry.badge.dataset.tone = 'danger';
			entry.statusText.textContent = 'Incompatible file';
		} else if (entry.state === 'missing') {
			entry.badge.textContent = 'Not installed';
			entry.badge.dataset.tone = 'neutral';
			entry.statusText.textContent = 'Not installed';
		} else {
			entry.badge.textContent = 'Unavailable';
			entry.badge.dataset.tone = 'muted';
			entry.statusText.textContent = 'Unavailable';
		}
		entry.choose.disabled = entry.pending || !entry.loaded;
		entry.remove.disabled = entry.pending || (entry.state !== 'installed' && entry.state !== 'invalid');
		if (entries[activeIndex] === entry) {
			input.accept = entry.config.release.accept;
			input.disabled = entry.pending;
		}
		syncHeader();
	}

	function syncAll(): void {
		for (const entry of entries) syncEntry(entry);
	}

	function selectCore(index: number, moveFocus: boolean): void {
		const entry = entries[index];
		if (!entry) return;
		activeIndex = index;
		for (let i = 0; i < entries.length; i++) {
			const item = entries[i];
			const selected = i === index;
			item.row.setAttribute('aria-selected', String(selected));
			item.row.tabIndex = selected ? 0 : -1;
			item.panel.hidden = !selected;
		}
		input.accept = entry.config.release.accept;
		input.disabled = entry.pending;
		if (moveFocus) entry.row.focus();
	}

	async function refreshCore(entry: CoreEntry): Promise<void> {
		try {
			entry.state = await entry.config.status();
			entry.loaded = true;
		} catch (error) {
			entry.state = null;
			entry.loaded = true;
			setCoreMessage(entry.message, messageOf(error));
		}
		syncEntry(entry);
	}

	function refreshAll(): void {
		for (const entry of entries) {
			if (!entry.pending) void refreshCore(entry);
		}
	}

	async function run(id: string, operation: () => Promise<void>): Promise<void> {
		const entry = entryById.get(id);
		if (!entry || entry.pending) return;
		entry.pending = true;
		syncEntry(entry);
		setCoreMessage(entry.message, '');
		try {
			await operation();
		} catch (error) {
			setCoreMessage(entry.message, messageOf(error));
		} finally {
			await refreshCore(entry);
			entry.pending = false;
			syncEntry(entry);
		}
	}

	const refreshOnFocus = (): void => {
		if (dialogOpen) refreshAll();
	};
	const refreshOnVisible = (): void => {
		if (dialogOpen && document.visibilityState === 'visible') refreshAll();
	};

	input.addEventListener('change', () => {
		const file = input.files?.[0];
		// Reset immediately so choosing the same file after an error fires change again.
		input.value = '';
		if (!file) return;
		const active = entries[activeIndex];
		if (active) void run(active.config.id, () => active.config.importFile(file));
	});

	selectCore(initialIndex, false);
	syncAll();
	const layout = el('div', { class: 'cores-layout' }, rows, panels, input);
	const dialog = openDialog({
		title: 'Cores',
		titleBadge: headerBadge,
		cancelLabel: 'Close',
		onClose: () => {
			dialogOpen = false;
			for (const cleanup of copyCleanups) cleanup();
			window.removeEventListener('focus', refreshOnFocus);
			document.removeEventListener('visibilitychange', refreshOnVisible);
			window.dispatchEvent(new Event(CORES_DIALOG_CLOSED_EVENT));
		},
		body: layout,
	});
	dialog.element.querySelector<HTMLElement>('.dialog')?.classList.add('cores-dialog');
	window.addEventListener('focus', refreshOnFocus);
	document.addEventListener('visibilitychange', refreshOnVisible);
	void refreshAll();
}
