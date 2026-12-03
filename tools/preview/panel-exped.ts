// 面板「遠征」分頁離線預覽的場景資料：正式 panel/index.html 的 CSS、七船編成與各場景的遠征區
// markup（標頭、收益、成功／大成功門檻）。本檔不輸出頁面；畫面由 panel-exped-editorial.ts 在
// 370×850 假窗內渲染，三語、深淺主題與七船底緣的排版目標量測都在那裡。
//
//   npx vite-node --config vitest.config.ts tools/preview/panel-exped-editorial.ts
//   → .preview/panel-exped-editorial.html
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, gearIconHtml, matIconHtml } from '../../utils/html-escape';
import { setLang, t } from '../../utils/ui-i18n';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
setLang('zh-TW');
export const FLEET_LAYOUT_GOAL = 730;

const panelHtml = readFileSync(resolve(root, 'entrypoints/panel/index.html'), 'utf8');
export const css = panelHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';

// ── 7 船編成假資料（對齊正式 panel 編成資料）────────────────────────────────
const alvMark = (alv: number) =>
    ['', '|', '||', '|||', '/', '//', '///', '&gt;&gt;'][Math.min(7, Math.max(0, alv))];
const alvU = (alv: number) => {
    const cls = alv >= 7 ? 'alv-ace' : alv >= 1 && alv <= 3 ? 'alv-lo' : '';
    return `<u${cls ? ` class="${cls}"` : ''}>${alvMark(alv)}</u>`;
};
const impMark = (level: number) => (level >= 10 ? '★' : level > 0 ? String(level) : '');

type Gear = {
    name: string; short: string; cat: string; icon: number;
    level?: number; alv?: number;
    count?: number; countMax?: number; countEst?: boolean;
};
type Ship = {
    stype: string; name: string; nameJa: string; lv: number;
    hp: number; maxhp: number; cond: number;
    fuel: number; maxFuel: number; bull: number; maxBull: number;
    escaped?: boolean; inDock?: boolean;
    gears: (Gear | null)[];
    ex?: Gear | 'empty' | 'none';
    cap?: (number | undefined)[];
};

const blankChip = (cls: string, ex = false, capacity?: number) =>
    ex
        ? `<span class="chip ${cls}"><span class="g-icon-slot"></span><b></b></span>`
        : `<span class="chip ${cls}"><span class="g-icon-slot"></span><span class="r-col"><span class="r-top"><u></u><b></b></span><em class="oc">${capacity || ''}</em></span></span>`;

const slotCountTitle = (g: Gear) => {
    if (g.count == null) return '';
    const est = g.countEst ? `（${t('fleet.slotCountEst')}）` : '';
    return ` [${g.count}${g.countMax != null ? `/${g.countMax}` : ''}]${est}`;
};

const gearChip = (g: Gear, ex = false) => {
    const title = `${esc(g.name)}${g.level ? ` ★${g.level}` : ''}${g.alv ? ` »${g.alv}` : ''}${esc(slotCountTitle(g))}`;
    if (ex) {
        return `<span class="chip ${g.cat} ex" title="${title}">${gearIconHtml(g.icon, g.short)}<b>${impMark(g.level ?? 0)}</b></span>`;
    }
    const ocCls = g.count == null || g.countMax == null ? '' : g.count <= 0 ? 'zero' : g.count < g.countMax ? 'hit' : '';
    return `<span class="chip ${g.cat}" title="${title}">` +
        `${gearIconHtml(g.icon, g.short)}<span class="r-col"><span class="r-top">${alvU(g.alv ?? 0)}<b>${impMark(g.level ?? 0)}</b></span>` +
        `<em class="oc ${ocCls}">${g.count ?? ''}</em></span></span>`;
};

const vitSupply = (s: Ship) => {
    const pct = (v: number, max: number) => max ? Math.max(0, Math.min(100, Math.round(100 * v / max))) : 100;
    const fp = pct(s.fuel, s.maxFuel), bp = pct(s.bull, s.maxBull);
    const fTitle = `${esc(t('mat.fuel.full'))} ${s.fuel}/${s.maxFuel} (${fp}%)`;
    const aTitle = `${esc(t('mat.ammo.full'))} ${s.bull}/${s.maxBull} (${bp}%)`;
    const bar = (kind: 'fuel' | 'ammo', title: string, value: number) =>
        `<span class="resource-bar ${kind}" role="img" aria-label="${title}" title="${title}">` +
        `<i class="resource-fill" style="width:${value}%"></i><span class="resource-percent">${value}</span></span>`;
    return `<span class="vit-sup resource-pair">${bar('fuel', fTitle, fp)}${bar('ammo', aTitle, bp)}</span>`;
};

const taihaHpMark = (s: Ship) => {
    const st = s.maxhp ? s.hp / s.maxhp : 1;
    if (s.escaped || s.inDock || st > 0.25) return '';
    return `<span class="taiha-hp-mark">${esc(t('fleet.heavyDamage'))}</span>`;
};
const dockMark = (s: Ship) => s.inDock
    ? `<span class="dock-mark" title="${esc(t('fleet.inDockTitle'))}">${esc(t('fleet.inDock'))}</span>`
    : '';
const escapedTag = (s: Ship) => s.escaped
    ? `<span class="esc-tag" title="${esc(t('fleet.escapedTitle'))}">${esc(t('fleet.escaped'))}</span>`
    : '';
const shipStateSlot = (s: Ship) => {
    const inner = s.escaped ? escapedTag(s) : s.inDock ? dockMark(s) : taihaHpMark(s);
    return inner ? `<span class="ship-state">${inner}</span>` : '';
};

const shipRow = (s: Ship) => {
    const r = s.maxhp ? s.hp / s.maxhp : 1;
    const st = r <= 0.25 ? 'st-major' : r <= 0.5 ? 'st-mid' : r <= 0.75 ? 'st-minor' : '';
    const cond = s.cond >= 50 ? 'sparkle' : s.cond <= 19 ? 'heavy' : s.cond <= 29 ? 'tired' : '';
    const realChips = s.gears.map((g, i) => g ? gearChip(g) : blankChip('chip-empty', false, s.cap?.[i])).join('');
    const exChip = s.ex && s.ex !== 'none' && s.ex !== 'empty' ? gearChip(s.ex, true)
        : s.ex === 'empty' ? blankChip('chip-empty ex', true)
            : blankChip('chip-pad', true);
    const padCount = 5 - s.gears.length;
    const chips = realChips + blankChip('chip-pad').repeat(Math.max(0, padCount));
    const stateSlot = shipStateSlot(s);

    return `<div class="ship ${st} ${s.escaped ? 'escaped' : ''} ${s.inDock ? 'in-dock' : ''}">
      <div class="ship-body">
        <div class="ship-kind-status${stateSlot ? ' has-state' : ''}"><span class="stype">${esc(s.stype)}</span>${stateSlot}</div>
        <div class="ship-main">
          <div class="ship-identity-row">
            <div class="ship-id"><span class="num">Lv<span class="lv-n">${s.lv}</span></span><span class="grow" title="${esc(s.nameJa)}">${esc(s.name)}</span></div>
          </div>
          <div class="ship-hp"><span class="hpbar" aria-hidden="true"><i style="width:${Math.round(r * 100)}%"></i></span><span class="hp-pair"><span class="hp-num">${s.hp}</span><span class="hp-max">/${s.maxhp}</span></span></div>
          <div class="ship-gear-row"><span class="cond ${cond}"><span class="cond-spark" aria-hidden="true">✦</span><span class="cond-value">${s.cond}</span></span>${vitSupply(s)}<div class="chips">${chips}${exChip}</div></div>
        </div>
      </div>
    </div>`;
};

const SEVEN_SHIPS: Ship[] = [
    {
        stype: 'CL', name: '能代改二', nameJa: '能代改二', lv: 94, hp: 53, maxhp: 53, cond: 85,
        fuel: 30, maxFuel: 30, bull: 70, maxBull: 70, ex: 'empty',
        gears: [{ name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 10 }, { name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 10 }, { name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 8 }, { name: '特大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 4 }],
    },
    {
        stype: 'DD', name: '江風改二', nameJa: '江風改二', lv: 89, hp: 32, maxhp: 32, cond: 85,
        fuel: 15, maxFuel: 15, bull: 20, maxBull: 20, ex: 'empty',
        gears: [{ name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 10 }, { name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 6 }, { name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 4 }],
    },
    {
        stype: 'DD', name: '大潮改二', nameJa: '大潮改二', lv: 86, hp: 31, maxhp: 31, cond: 85,
        fuel: 15, maxFuel: 15, bull: 20, maxBull: 20, ex: 'empty',
        gears: [{ name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 10 }, { name: '大発動艇', short: '艇', cat: 'c-etc', icon: 24, level: 6 }, { name: 'ドラム缶(輸送用)', short: '缶', cat: 'c-etc', icon: 25 }],
    },
    {
        stype: 'DD', name: '荒潮改二', nameJa: '荒潮改二', lv: 85, hp: 31, maxhp: 31, cond: 85,
        fuel: 15, maxFuel: 15, bull: 20, maxBull: 20, ex: 'empty',
        gears: [{ name: 'ドラム缶(輸送用)', short: '缶', cat: 'c-etc', icon: 25 }, { name: 'ドラム缶(輸送用)', short: '缶', cat: 'c-etc', icon: 25 }, { name: 'ドラム缶(輸送用)', short: '缶', cat: 'c-etc', icon: 25 }],
    },
    {
        stype: 'DE', name: '占守改', nameJa: '占守改', lv: 68, hp: 17, maxhp: 17, cond: 85,
        fuel: 10, maxFuel: 10, bull: 15, maxBull: 15, ex: 'empty',
        gears: [{ name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }, { name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }],
    },
    {
        stype: 'DE', name: '国後改', nameJa: '国後改', lv: 65, hp: 16, maxhp: 16, cond: 85,
        fuel: 10, maxFuel: 10, bull: 15, maxBull: 15, ex: 'empty',
        gears: [{ name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }, { name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }],
    },
    {
        stype: 'DE', name: '八丈改', nameJa: '八丈改', lv: 60, hp: 16, maxhp: 16, cond: 85,
        fuel: 10, maxFuel: 10, bull: 15, maxBull: 15, ex: 'none',
        gears: [{ name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }, { name: '九五式爆雷', short: '爆', cat: 'c-etc', icon: 17 }],
    },
];

const summaryMetrics = () => `<div class="fs-metrics">
  <span class="fs-metric fs-air fs-pri"><span class="fs-label">${t('fleet.airPower')}</span><b class="fs-value">0</b></span>
  <span class="fs-metric fs-los fs-pri"><span class="fs-readout"><span class="fs-label">${t('fleet.scouting33')}</span><b class="fs-value">12.4</b></span><label class="fs-scale" title="${t('fleet.scoutingMultiplier')}"><span class="sr-only">${t('fleet.scoutingMultiplier')}</span><select class="cn" aria-label="${t('fleet.scoutingMultiplier')}"><option selected>×1</option><option>×2</option><option>×3</option><option>×4</option></select><i class="fs-scale-chevron" aria-hidden="true"></i></label></span>
  <span class="fs-metric fs-speed fs-sec speed-slow"><span class="fs-label">${t('order.speed')}</span><b class="fs-value">${t('speed.slow')}</b></span>
  <span class="fs-metric fs-level fs-sec"><span class="fs-label">${t('fleet.lvTotal')}</span><b class="fs-value">547</b></span>
  <span class="fs-metric fs-tp fs-sec"><span class="fs-label">${t('fleet.transportTP')}</span><b class="fs-value">38</b></span>
</div>`;

export const SEVEN_FLEET_HTML = `<section class="fleet fleet-seven fleet-no-ops">
  <div class="fsummary">
    ${summaryMetrics()}
  </div>
  ${SEVEN_SHIPS.map(s => shipRow(s)).join('')}
</section>`;


export const SCENES = [
    {
        id: 'bonus-met',
        label: '遠征達成：東京急行(弐)（大發加成＋大成功・雙欄檢核）',
        note: '第 4 艦隊出擊東京急行(弐)：選單內嵌耗時 (2:55)；單勾成功狀態、無多餘括號、大成功條件精簡（大成功 輸送桶10個/4艘），雙欄對齊不截斷。',
        proposed: `<div class="exped-header">
          <span class="exped-fleet-lbl">第 4 艦隊</span>
          <select id="exped-select" class="exped-select">
            <option>[35] MO作戰 (7:00)</option>
            <option>[36] 水上打撃部隊 (9:00)</option>
            <option>[37] 東京急行 (2:45)</option>
            <option selected>[38] 東京急行(弐) (2:55)</option>
            <option>[40] 水上航空基地建設 (6:40)</option>
          </select>
        </div>
        <div id="exped-check">
          <div class="exped-yield-grid">
            <span class="exped-lbl">成功</span>
            <span class="exped-status ok">條件達成</span>
            <div class="exped-res-line bonus" title="含大発動艇系裝備加成">
              <span class="res-item">${matIconHtml('fuel')} 504</span>
              <span class="res-item">${matIconHtml('steel')} 240</span>
            </div>

            <span class="exped-lbl">大成功</span>
            <span class="exped-status gs" title="桶型滿載+戰意高昂">~100%</span>
            <div class="exped-res-line bonus" title="含大発動艇系裝備加成">
              <span class="res-item">${matIconHtml('fuel')} 756</span>
              <span class="res-item">${matIconHtml('steel')} 360</span>
            </div>

            <span class="exped-lbl">道具</span>
            <div class="exped-items-line" title="家具箱(小)×1 （隨機）">
              <span class="item-name">家具箱(小)×1</span>
              <span class="item-note dim">（隨機）</span>
            </div>
          </div>
          <div class="exped-check-list is-multi-col">
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="旗艦未大破">旗艦未大破</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="全艦補給完畢">全艦補給完畢</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="艦數 6艘以上">艦數 6艘以上</span><span class="num">6艘</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="旗艦Lv 65以上">旗艦Lv 65以上</span><span class="num">Lv96</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="合計Lv 240以上">合計Lv 240以上</span><span class="num">571</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="驅逐 5艘以上">驅逐 5艘以上</span><span class="num">5艘</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="輸送桶 8個以上">輸送桶 8個以上</span><span class="num">10個</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow" title="輸送桶搭載艦 4艘以上">輸送桶搭載艦 4艘以上</span><span class="num">4艘</span></div>
            <div class="check-row ok" data-tier="great"><span class="mark">✓</span><span class="grow" title="大成功 輸送桶10個/4艘">大成功 輸送桶10個/4艘</span><span class="num">10個/4艘</span></div>
          </div>
        </div>`,
    },
    {
        id: 'unmet',
        label: '遠征未達成：北方航路海上護衛（缺條件）',
        note: '第 2 艦隊檢查北方航路：選單標註 (8:20)；旗艦等級不足、輕空母缺席，紅字 ✕ 警示，大成功排除。',
        proposed: `<div class="exped-header">
          <span class="exped-fleet-lbl">第 2 艦隊</span>
          <select id="exped-select" class="exped-select">
            <option>[5] 海上護衛任務 (1:30)</option>
            <option>[9] 兵站輸送作戰 (4:00)</option>
            <option selected>[A2] 北方航路海上護衛 (8:20)</option>
            <option>[A3] 潜水艦前線配備 (12:00)</option>
          </select>
        </div>
        <div id="exped-check">
          <div class="exped-yield-grid">
            <span class="exped-lbl">成功</span>
            <span class="exped-status ng">✕ 條件未達成</span>
            <div class="exped-res-line">
              <span class="res-item">${matIconHtml('fuel')} 500</span>
              <span class="res-item">${matIconHtml('bauxite')} 400</span>
            </div>

            <span class="exped-lbl">大成功</span>
            <span class="exped-status ng">✕ 不列入計算</span>
            <div class="exped-res-line">
              <span class="res-item">${matIconHtml('fuel')} 750</span>
              <span class="res-item">${matIconHtml('bauxite')} 600</span>
            </div>

            <span class="exped-lbl">副產物</span>
            <div class="exped-items-line" title="改修資材×1 （大成功限定）">
              <span class="item-name">改修資材×1</span>
              <span class="item-note gs">（大成功限定）</span>
            </div>
          </div>
          <div class="exped-check-list">
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">艦數 6 艘以上</span><span class="num">目前 7</span></div>
            <div class="check-row ng"><span class="mark">✕</span><span class="grow">旗艦 Lv50 以上</span><span class="num ng">目前 42</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">艦隊 Lv 合計 200 以上</span><span class="num">目前 547</span></div>
            <div class="check-row ng"><span class="mark">✕</span><span class="grow">軽空母 1 艘以上</span><span class="num ng">目前 0</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">軽巡 1 艘以上</span><span class="num">目前 1</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">駆逐 4 艘以上</span><span class="num">目前 3</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">対空値合計 200 以上</span><span class="num">目前 312</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">対潜値合計 200 以上</span><span class="num">目前 280</span></div>
          </div>
        </div>`,
    },
    {
        id: 'max-12',
        label: '12 項條件：雙欄、長文字換行',
        note: '使用者提供的上限情境：12 項條件以逐列雙欄排列，長條件在欄內換行且完整保留，不截斷。',
        proposed: `<div class="exped-header">
          <span class="exped-fleet-lbl">第 2 艦隊</span>
          <select id="exped-select" class="exped-select">
            <option>[37] 東京急行 (2:45)</option>
            <option>[40] 水上航空基地建設 (6:40)</option>
            <option selected>[B4] 南西海域戦闘哨戒 (3:30)</option>
            <option>[46] 南西諸島離島防空作戰 (3:30)</option>
          </select>
        </div>
        <div id="exped-check">
          <div class="exped-yield-grid">
            <span class="exped-lbl">成功</span>
            <span class="exped-status ng">✕ 條件未達成</span>
            <div class="exped-res-line">
              <span class="res-item">${matIconHtml('ammo')} 330</span>
              <span class="res-item">${matIconHtml('bauxite')} 260</span>
            </div>

            <span class="exped-lbl">大成功</span>
            <span class="exped-status ng">條件未達（排除）</span>
            <div class="exped-res-line">
              <span class="res-item">${matIconHtml('ammo')} 495</span>
              <span class="res-item">${matIconHtml('bauxite')} 390</span>
            </div>

            <span class="exped-lbl">副產物</span>
            <div class="exped-items-line" title="開發資材×3 （隨機） 改修資材×1 （大成功限定）">
              <span class="item-name">開發資材×3</span><span class="item-note dim">（隨機）</span>
              <span class="item-name">改修資材×1</span><span class="item-note gs">（大成功限定）</span>
            </div>
          </div>
          <div class="exped-check-list is-multi-col">
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">艦數至少 6 艘</span><span class="num">6</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">旗艦等級至少 Lv50</span><span class="num">94</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">艦隊等級合計至少 264</span><span class="num">547</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">旗艦不得中破或大破</span><span class="num">正常</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">燃料與彈藥必須補滿</span><span class="num">100%</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">重巡至少 1 艘</span><span class="num">1</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">輕巡至少 1 艘</span><span class="num">1</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">驅逐至少 2 艘</span><span class="num">3</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">其他艦種至少 2 艘</span><span class="num">2</span></div>
            <div class="check-row ng"><span class="mark">✕</span><span class="grow">至少 2 艘搭載水上電探</span><span class="num ng">1</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">小型電探至少 1 個</span><span class="num">2</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">艦隊對空值合計至少 200</span><span class="num">312</span></div>
          </div>
        </div>`,
    },
    {
        id: 'english-long-name',
        label: 'English: full long expedition name',
        note: 'The native selector keeps the full English expedition name in its option list and uses the panel dark-menu colours.',
        proposed: `<div class="exped-header">
          <span class="exped-fleet-lbl">Fleet 2</span>
          <select id="exped-select" class="exped-select">
            <option selected>[111] Enemy Harbor Assault Counter Attack Operation (8:00)</option>
          </select>
        </div>
        <div id="exped-check">
          <div class="exped-yield-grid">
            <span class="exped-lbl">Success</span>
            <span class="exped-status ok">✓ Condition Met</span>
            <div class="exped-res-line"><span class="res-item">F 0</span></div>
            <span class="exped-lbl">Great Success</span>
            <span class="exped-status gs">~100%</span>
            <div class="exped-res-line"><span class="res-item">F 0</span></div>
            <span class="exped-lbl">Items</span>
            <div class="exped-items-line" title="Improvement Material ×1 (Great Success Only)">
              <span class="item-name" title="Improvement Material">Imp. Mat.×1</span>
              <span class="item-note gs">Great Success Only</span>
            </div>
          </div>
          <div class="exped-check-list">
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">6+ Ships</span><span class="num">7</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">Flagship Lv 50+</span><span class="num">94</span></div>
            <div class="check-row ok"><span class="mark">✓</span><span class="grow">Total Firepower 200+</span><span class="num">312</span></div>
          </div>
        </div>`,
    },
];
