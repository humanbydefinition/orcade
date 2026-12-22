import type { GameRecord } from '../../src/library/catalog/types';

export const PLAYER_CHROME_BODY = `
  <section id="stage">
    <div id="canvas-box"><canvas tabindex="0"></canvas></div>
    <div id="overlay" class="hidden">
      <div id="overlay-title"></div>
      <div id="overlay-text"></div>
      <button id="resume" type="button">Start</button>
    </div>
    <div id="agent" class="hidden"></div>
    <div id="stage-volume">
      <input id="volume-range" type="range" min="0" max="1" step="0.05" />
      <button id="volume-mute" type="button"></button>
    </div>
    <details><summary id="stage-summary">Info</summary></details>
    <a id="stage-link" href="#">Link</a>
  </section>
  <header class="now-playing">
    <div id="title"></div>
    <span id="status"></span>
  </header>
  <div id="transport"></div>
  <div id="utility-dock"></div>
  <div id="toast-root"></div>
`;

export const PLAYER_FRAME_BODY = `
  <section id="stage">
    <div id="canvas-box"></div>
    <div id="overlay" class="hidden">
      <div id="overlay-title"></div>
      <div id="overlay-text"></div>
      <button id="resume" type="button">Start</button>
    </div>
    <div id="agent" class="hidden"></div>
    <div id="stage-volume">
      <input id="volume-range" type="range" min="0" max="1" step="0.05" />
      <button id="volume-mute" type="button"></button>
    </div>
  </section>
  <header class="now-playing">
    <div id="title"></div>
    <span id="status"></span>
  </header>
  <div id="transport"></div>
  <div id="utility-dock"></div>
  <div id="toast-root"></div>
  <div id="dialog-root"></div>
`;

export const LIBRARY_VIEW_BODY = `
  <div class="library" id="library">
    <div class="library-toolbar">
      <div id="system-tabs"></div>
      <div class="library-actions">
        <div id="search-wrap"></div>
        <div id="toolbar-actions"></div>
      </div>
    </div>
    <div class="list-scroll" id="list-scroll">
      <div id="list"></div>
    </div>
    <input id="file" type="file" hidden />
  </div>
  <div id="toast-root"></div>
  <div id="dialog-root"></div>
`;

export const LIBRARY_SURFACE_BODY = `
  <div id="app">
    <section id="stage">
      <div id="canvas-box"></div>
      <div id="overlay" class="hidden">
        <div id="overlay-title"></div>
        <div id="overlay-text"></div>
        <button id="resume" type="button">Start</button>
      </div>
      <div id="agent" class="hidden"></div>
      <div id="stage-volume">
        <input id="volume-range" type="range" min="0" max="1" step="0.05" />
        <button id="volume-mute" type="button"></button>
      </div>
    </section>
    <header class="now-playing">
      <div id="title"></div>
      <span id="status"></span>
    </header>
    <div id="transport"></div>
    <div class="library" id="library">
      <div class="library-toolbar">
        <div id="system-tabs"></div>
        <div class="library-actions">
          <div id="search-wrap"></div>
          <div id="toolbar-actions"></div>
        </div>
      </div>
      <div id="list"></div>
    </div>
    <div id="utility-dock"></div>
    <input id="file" type="file" hidden />
    <input id="folder" type="file" hidden />
    <input id="dat" type="file" hidden />
    <div id="toast-root"></div>
    <div id="dialog-root"></div>
  </div>
`;

export function makeGameRecord(id: string, title: string, overrides: Partial<GameRecord> = {}): GameRecord {
	return {
		contentId: id,
		sha1: id,
		crc32: '00000000',
		size: 1024,
		canonicalSha1: id,
		canonicalCrc32: '00000000',
		canonicalSize: 1024,
		headerBytes: 0,
		system: 'gba',
		title,
		customTitle: null,
		code: 'TEST',
		addedAt: 1,
		lastPlayedAt: null,
		playCount: 0,
		playtimeMs: 0,
		favorite: false,
		datName: null,
		region: [],
		languages: [],
		revision: null,
		status: 'verified',
		serial: null,
		groupKey: id,
		variantLabel: '',
		locations: [],
		sourceId: 'imports',
		relativePath: `${title}.gba`,
		fileName: `${title}.gba`,
		missing: false,
		...overrides,
	};
}
