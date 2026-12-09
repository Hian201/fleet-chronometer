// 資源紀錄分區的**離線版面預覽產生器**（開發用，不進擴充 bundle）。同 preview/sortie-log.ts。
//
// 為什麼需要它：這個分區的版面問題只有在**真實規模**下才看得見——八條線疊在一張圖上
// 會不會糊在一起、六位數字的欄寬、一次活動七、八個里程碑、四十天的取樣密度。
// 少量資料無法顯示實際的密度與欄寬。
// 但資源序列跟出擊紀錄不同：`samples/` 裡沒有現成的餘額歷史（那要跑好幾週才生得出來），
// 故這裡用**有依據的合成序列**——起訖水位、每場出擊的燃彈消耗量級、活動的關卡數、
// 前後段分拆與里程碑順序，都照實際活動的形狀（2025春／秋、2026夏）。
// 合成的是「時間軸」，不是欄位語意；欄位語意仍走與分區完全相同的那一份程式碼。
//
//   npx vite-node --config vitest.config.ts tools/preview/resource-log.ts
//   → .preview/resource-log{,-en,-ja}{,-light}.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { ResourceMarkRow, ResourceRow } from '../../utils/db';
import {
    bucketSamples, buildEventPeriods, delta, downsample, normalizeSamples, type MatIndex,
} from '../../utils/resource-log';
import {
    buildDetailRows, buildEventEntries, chartGeo, chartHtml, colRackHtml, eventCompareHtml, eventDetailHtml,
    basicLedgerHtml, eventFilterOptions, eventListHtml, ledgerHtml, overflowHtml, shellHtml, summaryHtml, tableHtml, type RenderOpts,
} from '../../entrypoints/overview/sections/resource-log';
import { buildMaterialLedger, catalogQuestBasicReward, catalogQuestReward, type LedgerInputs } from '../../utils/material-ledger';
import { buildBasicLedger, type BasicLedgerInputs } from '../../utils/basic-ledger';
import { eventTermLabel } from '../../utils/event-calendar';
import { setLang, t } from '../../utils/ui-i18n';
import type { Lang } from '../../utils/gamedata-i18n';
// 離線預覽也要顯示艦名與介面文案：安裝 state.ts 的顯示命名（見 utils/state-format.ts）。
import '../../utils/state-display';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ── 合成序列 ────────────────────────────────────────────────────────────
// 平時：遠征收入為主，緩慢爬升。活動：每天十幾場出擊，燃彈鋼鋁一路陡降。
// 前段打完會先撈幾天前段，等後段開放；後段打完再撈一陣子（攻略後）。
const rows: ResourceRow[] = [];
const marks: ResourceMarkRow[] = [];
const sortieRows: { ts: number; map: string }[] = [];
let eventId = 1000;
let markEvent = 5_000;
let m = [318_000, 305_000, 340_000, 296_000, 152, 2_400, 1_180, 620];

const push = (ts: number) => rows.push({ eventId: eventId++, ts, m: m.map(Math.round) });
const spend = (fuel: number, ammo: number, steel: number, baux: number, bucket = 0) => {
    m = [m[0] - fuel, m[1] - ammo, m[2] - steel, m[3] - baux, m[4], m[5] - bucket, m[6], m[7]];
};
const sortie = (area: number, mapNo: number, ts: number) => { push(ts); sortieRows.push({ ts, map: `${area}-${mapNo}` }); };

function idle(from: number, days: number): number {
    for (let day = 0; day < days; day++) {
        for (let i = 0; i < 4; i++) {
            spend(-1_800, -1_500, -2_200, -900, -3);
            push(from + day * DAY + i * 5 * HOUR);
        }
    }
    return from + days * DAY;
}

function farm(area: number, mapNo: number, from: number, days: number): number {
    for (let day = 0; day < days; day++) {
        for (let i = 0; i < 5; i++) { spend(420, 560, 120, 80, 1); sortie(area, mapNo, from + day * DAY + i * HOUR + 10 * HOUR); }
        spend(-1_500, -1_300, -1_900, -800, -3);
        push(from + day * DAY + 20 * HOUR);
    }
    return from + days * DAY;
}

/** 一段作戰：逐關開打、出擊、歸零（最後一關可留著不打完）；末關量表分兩段。 */
function part(area: number, firstMap: number, start: number, stageDays: number[], scale: number, leaveLastOpen = false): number {
    let t0 = start;
    stageDays.forEach((days, k) => {
        const mapNo = firstMap + k;
        const mapKey = area * 10 + mapNo;
        marks.push({ key: `open:${mapKey}`, kind: 'stage-open', mapKey, ts: t0 + HOUR, eventId: markEvent++ });
        for (let day = 0; day < days; day++) {
            const n = 8 + ((k + day) % 5) * 2;
            for (let i = 0; i < n; i++) {
                spend((1_050 + (i % 3) * 180) * scale, (1_320 + (i % 4) * 150) * scale, 620 * scale, 980 * scale, 2 + (i % 3));
                sortie(area, mapNo, t0 + day * DAY + i * 40 * 60_000 + 9 * HOUR);
            }
        }
        t0 += days * DAY;
        const last = k === stageDays.length - 1;
        if (last && leaveLastOpen) {
            marks.push({ key: `seen:${mapKey}`, kind: 'gauge-seen', mapKey, ts: t0 - DAY, eventId: markEvent++ });
            return;
        }
        const phases = last ? 2 : 1;
        for (let seq = 0; seq < phases; seq++) {
            marks.push({
                key: `clear:${mapKey}#${seq}`, kind: 'gauge-clear', mapKey,
                ts: t0 - HOUR * (phases - seq) * 4, eventId: markEvent++, seq, gaugeNum: 4,
            });
        }
    });
    return t0;
}

let cur = new Date(2025, 2, 8, 9).getTime();
idle(cur - 10 * DAY, 10);
cur = part(60, 1, cur, [3, 4, 5], 0.9);
cur = idle(farm(60, 3, cur, 3), 8);
cur = idle(part(60, 4, cur, [3, 5, 9], 0.9, true), 10);         // 2025春季：E6 沒打完
cur = idle(cur, 180);
cur = part(61, 1, cur, [2, 3, 5], 1.0);
cur = idle(farm(61, 2, cur, 4), 6);
cur = part(61, 4, cur, [4, 7], 1.0);
cur = idle(farm(61, 5, cur, 12), 200);
cur = part(62, 1, cur, [3, 3, 5], 1.15);
cur = idle(farm(62, 1, cur, 5), 9);
cur = part(62, 4, cur, [6, 9], 1.15);
idle(farm(62, 4, cur, 14), 3);

// ── 走與分區完全相同的那一份程式碼 ────────────────────────────────────────
const all = normalizeSamples(rows);
const periods = buildEventPeriods(marks, all);
// 預設期間是 30 天，這裡刻意用「全部」才看得到活動前後的完整形狀
const view = bucketSamples(all, 'raw');
const chartSamples = downsample(view, 500);
const SERIES: MatIndex[] = [0, 1, 2, 3, 4, 5, 6, 7];
const geo = chartGeo(chartSamples, SERIES, view[0].ts, view[view.length - 1].ts);

// ── 離散資材分帳：最近 30 天（分區預設期間）的合成工廠／遠征／任務領獎 ─────────────
// 餘額取自上面的合成序列，事件是手造的小量級：四種資材都有收入與支出，
// 高速建造材與開發資材支出大於收入（未歸因為正）、改修資材收入大於支出（未歸因為負），
// 另有一筆查無目錄編號的領獎（報酬無法確認，計入 questUnknown）。
// 遠征道具 id 1–4 ＝ 高速修復材、高速建造材、開發資材、改修資材。
const lastTs = all[all.length - 1].ts;
const at = (daysAgo: number) => lastTs - daysAgo * DAY;
const used = (torch = 0, bucket = 0, dev = 0, screw = 0) => [0, 0, 0, 0, torch, bucket, dev, screw];
const ledgerInputs: LedgerInputs = {
    samples: all,
    factory: [
        { ts: at(26), kind: 'develop', used: used(0, 0, 1, 0) },
        { ts: at(25), kind: 'develop', used: used(0, 0, 3, 0) },
        { ts: at(21), kind: 'build', used: used(1, 0, 20, 0) },
        { ts: at(19), kind: 'speedup', used: used(1, 0, 0, 0) },
        { ts: at(12), kind: 'build', used: used(1, 0, 7, 0) },
        { ts: at(9), kind: 'improve', used: used(0, 0, 4, 3) },
        { ts: at(5), kind: 'improve', used: used(0, 0, 2, 2) },
        { ts: at(3), kind: 'speedup', used: used(2, 0, 0, 0) },
    ],
    expeditions: [
        { ts: at(24), items: [{ id: 2, count: 1 }] },
        { ts: at(18), items: [{ id: 1, count: 2 }, { id: 3, count: 1 }] },
        { ts: at(10), items: [{ id: 4, count: 1 }, { id: 1, count: 2 }] },
        { ts: at(4), items: [{ id: 3, count: 1 }] },
    ],
    questClears: [
        { ts: at(23), questNo: 146 },
        { ts: at(17), questNo: 114, m: [400, 400, 400, 0, 0, 2, 3, 4] },
        { ts: at(15), questNo: 119 },
        { ts: at(13), questNo: 108 },
        { ts: at(8), questNo: 146, m: [800, 800, 0, 0, 0, 3, 0, 4] },
        { ts: at(6), questNo: 999_999 },
    ],
    questReward: catalogQuestReward(new Map()),
    itemUses: [
        { ts: at(22), itemId: 57, m: [300, 300, 300, 300, 0, 2, 0, 4] },
        { ts: at(19), itemId: 57, m: null },   // 非資材兌換（例：勳章換設計圖），不計入次數與明細
        { ts: at(16), itemId: 57, m: [300, 300, 300, 300, 0, 0, 0, 4] },
        { ts: at(12), itemId: 60, m: [0, 0, 0, 0, 0, 0, 3, 1] },
        { ts: at(5), itemId: 68, m: [0, 300, 150, 0, 8, 3, 3, 1] },
    ],
    // 入渠用桶與一次改造（北上改二的改造消耗：開發資材 55、高速建造材 550）；一次查不到消耗的改造
    materialUse: [
        { eventId: 9001, ts: at(22), kind: 'bucket', via: 'start' },
        { eventId: 9002, ts: at(14), kind: 'bucket', via: 'speedchange' },
        { eventId: 9003, ts: at(11), kind: 'bucket', via: 'start' },
        { eventId: 9004, ts: at(7), kind: 'remodel', shipId: 101, fromMst: 119 },
        { eventId: 9005, ts: at(2), kind: 'remodel', shipId: 102, fromMst: 1 },
    ],
    remodelCost: fromMst => (fromMst === 119 ? { devmat: 55, torch: 550, screw: 0 } : null),
    sortieBills: [
        { ts: at(20), specialDelta: [1, 3, 2, 0] },
        { ts: at(16), specialDelta: [-6, 0, 1, 2] },
        { ts: at(11), specialDelta: null },
        { ts: at(4) },
    ],
};
const ledger = buildMaterialLedger(ledgerInputs, lastTs - 30 * DAY, lastTs);

// ── 基本資源分帳：同一段 30 天。餘額取自合成序列，事件是手造的量級 ─────────────────
// 上方趨勢圖的合成序列橫跨一年多、基本資源累積到數百萬，不適合當分帳的餘額：這裡另造 30 天、每 4 小時一筆的
// 基本資源餘額（落在 18～35 萬之間），離散資材沿用上面的合成值。鋼材在最近 6 天爬到蓄積上限（350,000），
// 才看得到「落在已滿資源上的收入」；燃料、彈藥、鋁土維持遠高於自然回復上限的庫存，所以自然回復停擺。
const recent = all.filter(sample => sample.ts >= at(30));
const capped = recent.map((sample, i) => ({
    ts: sample.ts,
    m: [
        236_000 + i * 120 - (i % 6) * 900, 198_000 + i * 90 - (i % 5) * 700,
        Math.min(350_000, 312_000 + i * 330), 188_000 + i * 40 - (i % 7) * 300, ...sample.m.slice(4),
    ],
}));
const basicBills = Array.from({ length: 24 }, (_, k) => ({
    ts: at(29 - k * 1.2),
    payable: [1_900 + (k % 5) * 240, 2_300 + (k % 4) * 180, 880 + (k % 3) * 140, 450 + (k % 6) * 55] as [number, number, number, number],
    // 途中進出：基地航空隊出擊的消耗與資源點的收入；有一趟不可考
    balanceDelta: k === 9 ? null : [-(k % 4) * 40, -(k % 3) * 25, k % 7 === 0 ? 60 : 0, -(k % 5) * 18] as [number, number, number, number],
    support: k % 6 === 0 ? [{ deckId: 2, payable: [380, 320, 0, 30] as [number, number, number, number], planesLost: 6, estimated: false }] : undefined,
}));
const basicInputs: BasicLedgerInputs = {
    samples: capped,
    hqLv: 120,
    factory: [
        { ts: at(26), kind: 'develop', used: [10, 10, 10, 10, 0, 0, 1, 0] },
        { ts: at(21), kind: 'build', used: [300, 300, 600, 400, 1, 0, 20, 0] },
        { ts: at(12), kind: 'build', used: [30, 30, 30, 30, 1, 0, 7, 0] },
        { ts: at(9), kind: 'improve', used: [0, 20, 40, 0, 0, 0, 4, 3] },
    ],
    expeditions: [
        { ts: at(24), resources: [600, 0, 800, 100] },
        { ts: at(18), resources: [0, 800, 0, 350] },
        { ts: at(10), resources: [450, 380, 0, 0] },
        { ts: at(4), resources: [0, 0, 1_200, 200] },
        { ts: at(3), resources: [0, 0, 2_400, 0] },
    ],
    questClears: ledgerInputs.questClears,
    questReward: catalogQuestBasicReward(new Map()),
    itemUses: ledgerInputs.itemUses,
    materialUse: [
        { eventId: 9101, ts: at(14), kind: 'airSupply', areaId: 6, fuel: 320, bauxite: 410 },
        { eventId: 9102, ts: at(13), kind: 'airSupply', areaId: 6, fuel: null, bauxite: 180 },
        { eventId: 9004, ts: at(7), kind: 'remodel', shipId: 101, fromMst: 119 },
        { eventId: 9005, ts: at(2), kind: 'remodel', shipId: 102, fromMst: 1 },
    ],
    remodelCost: fromMst => (fromMst === 119 ? { ammo: 2_300, steel: 3_100 } : null),
    sortieBills: basicBills,
};
const basic = buildBasicLedger(basicInputs, lastTs - 30 * DAY, lastTs);
// 庫存較少的玩家：四種基本資源縮到自然回復上限以下，自然回復才有數字可看（版面驗證用）
const lowStock = buildBasicLedger({
    ...basicInputs,
    samples: capped.map(sample => ({ ts: sample.ts, m: sample.m.map((v, i) => (i < 4 ? Math.round(v / 14) : v)) })),
}, lastTs - 30 * DAY, lastTs);
// 司令部等級未知：自然回復欄寫不可考
const unknownHq = buildBasicLedger({ ...basicInputs, hqLv: null }, lastTs - 30 * DAY, lastTs);

// overview 的 <style> 原封取用——預覽要驗的就是那份 CSS 在真實規模下的樣子
const overviewHtml = readFileSync(resolve(root, 'entrypoints/overview/index.html'), 'utf8');
const css = overviewHtml.slice(overviewHtml.indexOf('<style>') + 7, overviewHtml.indexOf('</style>'));

mkdirSync(resolve(root, '.preview'), { recursive: true });
const LANGS: Lang[] = ['zh-TW', 'en', 'ja'];
for (const lang of LANGS) {
    setLang(lang);
    const opts: RenderOpts = {
        cols: [0, 1, 2, 3, 4, 5, 6, 7],
        showDelta: true,
        areaName: area => eventTermLabel(area, t) ?? `#${area}`,
    };
    const entries = buildEventEntries(periods, all, marks, sortieRows, () => undefined, area => `#${area}`);
    const selected = entries[0]?.area ?? null;
    const options = eventFilterOptions(entries);
    const detail = buildDetailRows(view, periods.flatMap(p => p.milestones));
    const prefs = {
        range: 'all', gran: 'raw' as const, series: SERIES, cols: opts.cols, showDelta: true, marks: true, size: 50 as const,
        evView: 'detail' as const, evCmp: 'attack' as const, evAvg: false,
    };
    const shell = shellHtml(prefs)
        .replace('<div class="rl-top"></div>', `<div class="rl-top">${
            summaryHtml(all[all.length - 1], delta(view[0], view[view.length - 1]), view)
            + chartHtml(chartSamples, geo, SERIES, all[all.length - 1])}</div>`)
        .replace(/<select class="rl-ev-fyear">[\s\S]*?<\/select>/, `<select class="rl-ev-fyear">${options.years}</select>`)
        .replace(/<select class="rl-ev-fseason">[\s\S]*?<\/select>/, `<select class="rl-ev-fseason">${options.seasons}</select>`)
        .replace(/<span class="dim rl-ev-count"><\/span>/, `<span class="dim rl-ev-count">${t('ov.rlEvCount', { n: entries.length, total: entries.length })}</span>`)
        .replace(/<div class="rl-ev-list">[\s\S]*?<\/div><\/div>/, `<div class="rl-ev-list">${eventListHtml(entries, selected)}</div>`)
        // 正式介面預設收合，預覽頁預設展開以便一次檢視三語與深亮色的明細表版面
        .replace('<div class="rl-ledger-body"></div>', `<div class="rl-ledger-body">${ledgerHtml(ledger, undefined, { subOpen: true })}</div>`)
        .replace('<div class="rl-basic-body"></div>', `<div class="rl-basic-body">${basicLedgerHtml(basic)}</div>`)
        .replace('<div class="rl-overflow" hidden></div>', `<div class="rl-overflow">${overflowHtml(basic, ledger)}</div>`)
        .replace('<div class="rl-ev-detail"></div>', `<div class="rl-ev-detail">${entries[0] ? eventDetailHtml(entries[0]) : ''}</div>`)
        .replace('<div class="rl-ev-cmp"></div>', `<div class="rl-ev-cmp">${eventCompareHtml(entries, selected)}</div>`)
        .replace('<div class="rl-bottom"></div>', `<div class="rl-bottom">${colRackHtml(opts.cols)}`
            + `<div class="rl-table-wrap">${tableHtml(detail.slice(0, 60), opts)}</div></div>`);

    const page = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<title>資源紀錄版面預覽</title><style>${css}</style></head>
<body><main id="content">${shell}
<div class="rl"><p class="ov-note">預覽用：庫存較少的玩家（基本資源在自然回復上限以下）</p>${basicLedgerHtml(lowStock)}
<p class="ov-note">預覽用：司令部等級未知</p>${basicLedgerHtml(unknownHq)}</div></main></body></html>`
        .replace(/src="\/icons\//g, 'src="../public/icons/');   // 相對路徑：file:// 與從專案根目錄起的 http.server 都能載到
    const suffix = lang === 'zh-TW' ? '' : `-${lang}`;
    const out = resolve(root, `.preview/resource-log${suffix}.html`);
    writeFileSync(out, page);
    // 亮色主題也要看——兩套主題都要能讀（design-guidelines §1.1）
    writeFileSync(out.replace('.html', '-light.html'), page.replace(`<html lang="${lang}">`, `<html lang="${lang}" data-theme="light">`));
    console.log(out);
}
console.log(`ledger=${JSON.stringify(ledger?.counts)}`);
console.log(`basic=${JSON.stringify(basic?.counts)}`);
console.log(`samples=${all.length} marks=${marks.length} periods=${periods.length} sorties=${sortieRows.length}`);
