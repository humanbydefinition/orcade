// Orca frame theme sync shared by the sidebar panel and the editor tab.
// Native controls and light-dark() follow the Orca theme, not the OS theme.
/**
 * Synchronize `document.documentElement.style.colorScheme` to match the Orca theme
 * (or the resolved `--orca-background` luminance when no explicit scheme is passed).
 *
 * @param direct Optional explicit color scheme reported by the host theme event.
 */
export function syncColorScheme(direct?: 'light' | 'dark'): void {
	if (direct) {
		if (document.documentElement.style.colorScheme !== direct) {
			document.documentElement.style.colorScheme = direct;
		}
		return;
	}

	let light = window.matchMedia('(prefers-color-scheme: light)').matches;
	const token = getComputedStyle(document.documentElement).getPropertyValue('--orca-background').trim();
	if (token) {
		const probe = document.createElement('span');
		probe.style.cssText = 'position:absolute;left:-9999px;top:0;color:var(--orca-background)';
		document.body.appendChild(probe);
		const color = getComputedStyle(probe).color;
		probe.remove();
		const channels = color.match(/[\d.]+/g);
		if (channels && channels.length >= 3) {
			const [red, green, blue] = channels.slice(0, 3).map(Number);
			light = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255 > 0.5;
		}
	}

	const scheme = light ? 'light' : 'dark';
	if (document.documentElement.style.colorScheme !== scheme) {
		document.documentElement.style.colorScheme = scheme;
	}
}
