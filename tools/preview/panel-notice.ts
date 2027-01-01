// 面板狀態橫幅「後處理略過」的離線預覽（開發用，不進擴充 bundle）。
// 套 panel/index.html 的同一份 CSS，三語各一列、深淺色各一份，寬度與正式面板相同（407px）。
//
//   npx vite-node --config vitest.config.ts tools/preview/panel-notice.ts
//   → .preview/panel-notice{,-light}.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { esc } from '../../utils/html-escape';
import { setLang, t } from '../../utils/ui-i18n';
import type { Lang } from '../../utils/gamedata-i18n';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const panelHtml = readFileSync(resolve(root, 'entrypoints/panel/index.html'), 'utf8');
const css = panelHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

const ENTRIES = [
    { path: 'api_port/port', step: 'port-alarms', error: 'TypeError', count: 3 },
    { path: 'api_req_map/next', step: 'resources', error: 'DataError', count: 1 },
];

const LANGS: Lang[] = ['zh-TW', 'en', 'ja'];
const rows = LANGS.map(lang => {
    setLang(lang);
    const title = [t('panel.skippedHint'), '', t('panel.skippedDetail'),
        ...ENTRIES.map(e => `${e.path} · ${e.step} · ${e.error} ×${e.count}`)].join('\n');
    const skipped = `<div id="notice" title="${esc(title)}"><span class="grow">${esc(t('panel.skipped', { n: ENTRIES.length }))}</span><button>${esc(t('panel.dismiss'))}</button></div>`;
    const capture = `<div id="notice" class="err"><span class="grow">${esc(t('panel.captureMissed'))} ${esc(t('panel.captureMissedHint'))}</span></div>`;
    const access = `<div id="notice" class="err"><span class="grow">${esc(t('panel.accessMissing'))} ${esc(t('panel.accessMissingHint'))}</span><button>${esc(t('panel.accessAllow'))}</button></div>`;
    return `<section class="pv-win"><div class="pv-label">${lang}：略過提示（滑過可看詳細）</div><div class="pv-app">${skipped}</div>
<div class="pv-label">${lang}：對照現有的擷取失效提示</div><div class="pv-app">${capture}</div>
<div class="pv-label">${lang}：沒有遊戲網站存取權（Firefox）</div><div class="pv-app">${access}</div>
<pre class="pv-title">${esc(title)}</pre></section>`;
}).join('\n');

const page = `<!DOCTYPE html><html lang="zh-TW"><head><meta charset="utf-8"><title>panel notice preview</title>
<style>${css}
html, body { height: auto; overflow: auto; }
body { display: block; padding: 17.6px; background: var(--bg); color: var(--text); }
.pv-win { width: 407px; margin-bottom: 26.4px; }
.pv-label { font-size: 13.2px; font-weight: 600; color: var(--brass); margin: 8.8px 0 4.4px; }
.pv-app { width: 407px; background: var(--bg); border: 1px solid var(--line); border-radius: 8.8px; overflow: hidden; }
.pv-title { font-size: 12.1px; color: var(--dim); white-space: pre-wrap; margin: 6.6px 0 0; }
</style></head><body>${rows}</body></html>`;

mkdirSync(resolve(root, '.preview'), { recursive: true });
const dark = resolve(root, '.preview/panel-notice.html');
const light = resolve(root, '.preview/panel-notice-light.html');
writeFileSync(dark, page);
writeFileSync(light, page.replace('<html lang="zh-TW">', '<html lang="zh-TW" data-theme="light">'));
console.log('Generated:\n - ' + dark + '\n - ' + light);
