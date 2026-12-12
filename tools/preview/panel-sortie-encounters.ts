// 面板「出擊」分頁：節點曾遇敵編成（選陣形前占戰況區）的離線預覽（開發用，不進擴充 bundle）。
// 用正式 panel/index.html 的 CSS 與 entrypoints/panel/sortie-encounters.ts 的 HTML，
// 三語並排檢查一般戰鬥點（含本次敵艦預告、形態編號、連合護衛）、能動分歧、尚無紀錄、非戰鬥點與讀取中。
//
//   npx vite-node --config vitest.config.ts tools/preview/panel-sortie-encounters.ts
//   → .preview/panel-sortie-encounters.html（?theme=light 切淺色）
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc } from '../../utils/html-escape';
import { setLang, t } from '../../utils/ui-i18n';
import type { Lang } from '../../utils/gamedata-i18n';
import { setDisplayLang } from '../../utils/gamedata-i18n';
import { GameState } from '../../utils/state';
import { formationRects } from '../../utils/formation-geometry';
import { summarizeEncounters } from '../../utils/node-encounters';
import { diffLabel } from '../../utils/sortie-detail';
import type { SortieLogRow } from '../../utils/db';
import { encounterScopeLabel, encounterVisibleKey, encountersBodyHtml, encountersNodeOnlyHtml, type EncounterNames } from '../../entrypoints/panel/sortie-encounters';
import '../../utils/state-display';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const panelHtml = readFileSync(resolve(root, 'entrypoints/panel/index.html'), 'utf8');
const css = panelHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

const state = new GameState();
state.applyEvent('api_start2/getData', JSON.parse(readFileSync(resolve(root, 'samples/start2-master.json'), 'utf8')));

const FORMATION_KEYS: Record<number, string> = {
    1: 'form.single', 2: 'form.double', 3: 'form.ring', 4: 'form.ladder', 5: 'form.abreast', 6: 'form.vigilant',
    11: 'form.cruise1', 12: 'form.cruise2', 13: 'form.cruise3', 14: 'form.cruise4',
};
// 與 main.ts 的 formationSvgHtml 同形（預覽不能匯入 main.ts）。
const formationSvg = (id: number) => {
    const marks = `<g transform="translate(31 31) scale(.82) translate(-31 -31)">${formationRects(id).map(([x, y]) => `<rect x="${x}" y="${y}" width="6" height="6" rx="1" />`).join('')}</g>`;
    return `<svg class="s-formation-icon" viewBox="0 0 62 62" role="img" focusable="false"><circle cx="31" cy="31" r="27" fill="none" stroke="currentColor" stroke-width="3" />${marks}</svg>`;
};
const names: EncounterNames = {
    shipName: mst => state.shipName(mst),
    shipStype: mst => state.shipStype(mst),
    shipStypeLabel: mst => state.shipStypeLabel(mst),
    enemyTier: mst => state.enemyTier(mst),
    formationLabel: id => t(FORMATION_KEYS[id] || 'form.unknown'),
    formationSvg,
};

const NOW = Date.UTC(2026, 11, 3, 6);
const DAY = 86_400_000;
let eventId = 1;
const row = (node: number, enemyIds: number[], over: Partial<SortieLogRow> = {}): SortieLogRow => ({
    eventId: eventId++, sortieKey: eventId, ts: NOW - DAY, map: '62-3', node, boss: false, kind: 'battle',
    rank: 'S', seiku: null, enemyIds, enemyIdsEscort: [], drop: null, taiha: false, gaugeNum: 2, ...over,
});
const ROWS: SortieLogRow[] = [
    // 13（M 點）：常見三種＋撞名形態＋連合護衛
    ...Array.from({ length: 6 }, (_, i) => row(13, [1528, 1525, 1527, 1555, 1501, 1501], { enemyFormation: 5, ts: NOW - i * DAY, enemyName: '敵機動部隊' })),
    ...Array.from({ length: 3 }, (_, i) => row(13, [1586, 1528, 1510, 1527], {
        enemyFormation: 14, ts: NOW - (40 + i) * DAY, enemyName: '敵連合機動部隊', enemyIdsEscort: [1555, 1527, 1502, 1502, 1501, 1501],
    })),
    row(13, [1527, 1555, 1501, 1501], { enemyFormation: 1, ts: NOW - 400 * DAY, enemyName: '敵水上打撃部隊' }),
    row(13, [1527, 1555, 1502, 1502], { enemyFormation: 1, ts: NOW - 3 * DAY, enemyName: '敵水上打撃部隊' }),
    row(13, [1530, 1530, 1530], { ts: NOW - 2 * DAY }),
    row(13, [1579, 1525, 1527, 1555, 1501, 1501], { enemyFormation: 5, ts: NOW - 5 * DAY, enemyName: '敵機動部隊' }),
    // 分歧候選 7／9
    ...Array.from({ length: 2 }, () => row(7, [1530, 1530, 1513], { enemyFormation: 6, enemyName: '敵潜水艦隊' })),
    row(9, [2119, 1528, 1525, 1555, 1501, 1501], { enemyFormation: 4, enemyName: '敵空母機動部隊' }),
];
const query = (node: number) => ({ map: '62-3', node, event: true, difficulty: 4, gaugeNum: 2 });
const summary = (node: number) => summarizeEncounters(ROWS, query(node), () => 4, p => encounterVisibleKey(p, names));
const scope = (s: ReturnType<typeof summary>) => encounterScopeLabel(s, diffLabel(4), 2);

function scenes(lang: Lang) {
    setLang(lang);
    setDisplayLang(lang);
    const battle = encountersBodyHtml({
        targets: [{ nodeId: 13, letter: 'M', summary: summary(13) }],
        kindLabel: t('node.battle'),
        preview: [{ shipIds: [1528, 1525, 1527, 1555, 1501, 1501] }],
        scope, names, now: NOW,
    });
    const branch = encountersBodyHtml({
        targets: [{ nodeId: 7, letter: 'G', summary: summary(7) }, { nodeId: 9, letter: 'I', summary: summary(9) }, { nodeId: 11, letter: 'K', summary: summary(11) }],
        kindLabel: t('node.battle'), preview: [], scope, names, now: NOW,
    });
    const empty = encountersBodyHtml({
        targets: [{ nodeId: 21, letter: 'U', summary: summary(21) }],
        kindLabel: t('node.battle'), preview: [], scope, names, now: NOW,
    });
    const nonBattle = encountersNodeOnlyHtml('F', t('node.resource'), t('sortie.encNonBattleBody'));
    const loading = `<p class="s-enc-empty-msg">${esc(t('sortie.encLoading'))}</p>`;
    return [
        ['battle', battle], ['branch', branch], ['empty', empty], ['nonBattle', nonBattle], ['loading', loading],
    ] as const;
}

const win = (lang: Lang, id: string, body: string) => `<div class="pv-win" data-lang="${lang}" data-scene="${id}">
  <div class="pv-label">${lang} · ${id}</div>
  <div class="pv-app"><div id="tabpanel"><div id="tab-sortie"><div id="battle-content"><div class="sortie-container">
    <div class="s-header"><div class="s-map-id">E3<i>甲</i></div></div>
    <div class="s-encounters">${body}</div>
  </div></div></div></div></div>
  <div class="pv-measure"></div>
</div>`;

const LANGS: Lang[] = ['zh-TW', 'en', 'ja'];
const rows = LANGS.map(lang => `<div class="pv-row">${scenes(lang).map(([id, html]) => win(lang, id, html)).join('')}</div>`).join('');

const extraCss = `
body { margin: 0; padding: 13.2px; background: var(--bg); color: var(--text); font-family: system-ui, sans-serif; }
.pv-row { display: flex; gap: 13.2px; margin-bottom: 15.4px; overflow-x: auto; }
.pv-win { width: 407px; min-width: 407px; }
.pv-label { font-size: 12.1px; color: var(--dim); margin-bottom: 4.4px; }
.pv-app { width: 407px; border: 1px solid var(--line); border-radius: 6.6px; background: var(--bg); overflow: hidden; }
.pv-measure { font-size: 12.1px; color: var(--dim); padding: 3.3px 2px; }
.pv-measure.over { color: var(--dmg-major); }
.pv-bar { margin-bottom: 11px; }
`;

const page = `<!doctype html>
<html lang="zh-TW">
<head><meta charset="utf-8"><title>節點曾遇敵編成預覽</title><style>${css}${extraCss}</style></head>
<body>
<div class="pv-bar"><button type="button" id="theme">亮／暗切換</button></div>
${rows}
<script>
if (new URLSearchParams(location.search).get('theme') === 'light') document.documentElement.dataset.theme = 'light';
document.getElementById('theme').onclick = () => {
  const r = document.documentElement;
  r.dataset.theme = r.dataset.theme === 'light' ? 'dark' : 'light';
};
document.addEventListener('click', e => {
  const tab = e.target.closest('[data-enc-tab]');
  if (!tab) return;
  const box = tab.closest('.s-encounters');
  box.querySelectorAll('[data-enc-tab]').forEach(b => { b.classList.toggle('on', b === tab); b.setAttribute('aria-selected', String(b === tab)); });
  box.querySelectorAll('[data-enc-pane]').forEach(p => { p.hidden = p.dataset.encPane !== tab.dataset.encTab; });
});
// 量測：區塊高度、標頭／卡片列是否溢出（scrollWidth > clientWidth）。
for (const w of document.querySelectorAll('.pv-win')) {
  const box = w.querySelector('.s-encounters');
  const over = [...box.querySelectorAll('.s-enc-head, .s-enc-card-h, .s-enc-tags')].filter(el => el.scrollWidth > el.clientWidth + 0.5);
  const m = w.querySelector('.pv-measure');
  m.textContent = 'h=' + box.getBoundingClientRect().height + 'px' + (over.length ? ' · 溢出 ' + over.length : '');
  if (box.getBoundingClientRect().height !== 181 || over.length) m.classList.add('over');
}
</script>
</body></html>`;

mkdirSync(resolve(root, '.preview'), { recursive: true });
writeFileSync(resolve(root, '.preview/panel-sortie-encounters.html'), page);
console.log('→ .preview/panel-sortie-encounters.html');
