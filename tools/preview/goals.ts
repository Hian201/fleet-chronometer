// 情報總括「目標規劃」分區的離線版面預覽。HTML 直接用正式分區匯出的 goalsHtml()，
// 預覽與正式畫面同一份 markup；樣式取 overview/index.html 的 <style>。
//
// 資料：samples/start2-master.json＋samples/slot_to_port.json（真實封包）。樣本沒有
// useitem 封包，道具一律不可考；為了讓畫面同時出現缺口、足夠與不可考，下面覆寫道具持有量
// （預覽專用的假資料，見 FAKE_USEITEM）。
//
//   npx vite-node --config vitest.config.ts tools/preview/goals.ts
//   → .preview/goals.html、goals-light.html、goals-en.html、goals-ja.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameState } from '../../utils/state';
import { setLang, t } from '../../utils/ui-i18n';
import type { Lang } from '../../utils/gamedata-i18n';
import { goalsHtml, type GoalEta } from '../../entrypoints/overview/sections/goals';
import { remodelTargets, type RemodelGoal } from '../../utils/remodel-goals';
import type { StockpileGoal } from '../../utils/stockpile';
// 離線預覽也要顯示艦名與介面文案：安裝 state.ts 的顯示命名（見 utils/state-format.ts）。
import '../../utils/state-display';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel: string) => JSON.parse(readFileSync(resolve(root, rel), 'utf8'));

const state = new GameState();
state.applyEvent('api_start2/getData', readJson('samples/start2-master.json'));

// 預覽專用的假道具持有量：設計圖、戰鬥詳報、新型兵裝資材給一點，其餘維持 null（不可考）。
// 只覆寫這個 GameState 實例的讀取方法，不寫任何檔案或 DB。
const FAKE_USEITEM: Record<number, number> = { 58: 3, 78: 1, 94: 4 };
state.useItemCount = (id: number) => FAKE_USEITEM[id] ?? null;
// 資材也壓低，讓彈藥、鋼材、開發資材出現缺口，才看得到到達日的各種狀態（api_material 的 api_id）。
const FAKE_MATERIAL: Record<number, number> = { 2: 6000, 3: 9000, 5: 600, 7: 120, 8: 40 };
const realMaterial = state.materialCount.bind(state);
state.materialCount = (id: number) => FAKE_MATERIAL[id] ?? realMaterial(id);
// 假裝備庫存：讓嵐改／川内改二同時呈現足夠、不足與「數量夠但含鎖定」的裝備消耗列（key 為 `mst:minStar`）。
// 熟練見張員★max 持有 1 件但鎖定，川内改二的列應顯示「需解鎖」。
const FAKE_GEAR_STOCK: Record<string, number> = { '28:4': 1, '266:4': 1, '129:10': 1 };
const FAKE_GEAR_UNLOCKED: Record<string, number> = { '28:4': 1, '266:4': 1, '129:10': 0 };
state.slotItemCount = (mst: number, minStar = 0, unlockedOnly = false) =>
    (unlockedOnly ? FAKE_GEAR_UNLOCKED : FAKE_GEAR_STOCK)[`${mst}:${minStar}`] ?? 0;

// 目標（實例 id 取自 slot_to_port.json）：
//   稲木改 Lv81 → 稲木改二：等級已達、道具夠 → 可改造
//   武蔵改 Lv98 → 武蔵改二：設計圖被前面分走而缺 1；新型砲熕兵裝資材為推算且不可考
//   北上改二 Lv75 → 北上改三：等級未達；高速建造材、工廠資源為推算
//   飛龍改二 Lv80 → 飛龍改三：等級與多項道具都缺
//   霧島 Lv1 → 霧島改二丙：三段改造，顯示完整路徑
//   嵐改 Lv95 → 嵐改襲：補強改裝（開發資材、高速建造材、工廠資源）
//   川内改二 Lv97 → 川内改二偵：偵改裝（開發資材、高速建造材、工廠資源）
//   大和改（預覽補入）→ 大和改二：主檔缺 api_boiler_count 仍顯示新型高溫高壓缶 ×2
//   999999：已不在名冊
const portData = readJson('samples/slot_to_port.json').api_data;
const previewPort = {
    ...portData,
    api_ship: [
        ...portData.api_ship,
        // 預覽專用虛擬實例（slot_to_port.json 內只有大和改二重，另補大和改以驗證缶 ×2 顯示）
        { ...portData.api_ship.find((s: { api_id: number }) => s.api_id === 9734), api_id: 999001, api_ship_id: 136, api_lv: 90 },
    ],
};
state.applyEvent('api_port/port', previewPort);

const GOALS: RemodelGoal[] = [
    { shipId: 83513, targetMst: 0 },
    { shipId: 88066, targetMst: 0 },
    { shipId: 11018, targetMst: 0 },
    { shipId: 60891, targetMst: 0 },
    { shipId: 88342, targetMst: 0 },
    { shipId: 5155, targetMst: 0 },
    { shipId: 23, targetMst: 0 },
    { shipId: 999001, targetMst: 911 },
    { shipId: 999999, targetMst: 0 },
];
// 目標形態取該艦可達的最後一個形態，免得手寫 master id 寫錯
const ships = new Map(state.ownedShips().map(ship => [ship.id, ship]));
for (const goal of GOALS) {
    if (goal.targetMst) continue;
    const ship = ships.get(goal.shipId);
    goal.targetMst = ship ? remodelTargets(state, ship.masterId).at(-1)! : 911;
}

// 預覽專用的假流量（每日淨增加）：彈藥兩端都為正 → 區間；鋼材最慢一週為負 → 只有下界；
// 開發資材每週都沒增加 → 湊不齊。起點固定，預覽輸出的日期才穩定。
const ETA: GoalEta = {
    now: Date.UTC(2026, 10, 17, 3),
    flow: {
        fromTs: 0, toTs: 0, weeks: 4,
        rates: {
            fuel: { low: 1200, high: 2500, mean: 1800 },
            bauxite: { low: -100, high: 300, mean: 120 },
            drum: { low: 10, high: 25, mean: 18 },
            ammo: { low: 300, high: 900, mean: 600 },
            steel: { low: -50, high: 600, mean: 250 },
            torch: { low: 2, high: 5, mean: 3 },
            devmat: { low: -10, high: 0, mean: -4 },
            screw: { low: 1, high: 3, mean: 2 },
        },
    },
};

// 備蓄：期限設在約一個月後。燃料會在期限前到上限；鋁土最慢一週為負 → 到上限只有下界。
const STOCKPILE: StockpileGoal = { until: '2026-12-20' };

const SCENES = [
    { title: '1366 寬（側欄釘選）', width: 1366 - 220, pad: '17.6px 22px' },
    { title: '760 寬（側欄浮層）', width: 760, pad: '13.2px 13.2px 22px' },
];

const overviewHtml = readFileSync(resolve(root, 'entrypoints/overview/index.html'), 'utf8');
const css = overviewHtml.slice(overviewHtml.indexOf('<style>') + 7, overviewHtml.indexOf('</style>'));

function page(lang: Lang, theme: 'dark' | 'light'): string {
    setLang(lang);
    // 預覽把「新增目標」展開，候選表格才看得到（正式分區有目標時預設收合）
    const blocks = SCENES.map(scene => `<h2 class="pv-title">${scene.title}<small>內容區 ${scene.width}px</small></h2>
        <div class="pv-frame" style="width:${scene.width}px;padding:${scene.pad}"><div class="ov-section-host">${goalsHtml(state, GOALS, STOCKPILE, '', ETA).replace('<details class="gl-add"', '<details class="gl-add" open')}</div></div>`);
    // 空狀態與「遊戲資料尚未載入」各一格（只看 1366 寬）
    const noFlow = `<h2 class="pv-title">資源紀錄未滿一週</h2><div class="pv-frame" style="width:${SCENES[1].width}px;padding:${SCENES[1].pad}"><div class="ov-section-host">${goalsHtml(state, GOALS.slice(1, 3), STOCKPILE, '', { ...ETA, flow: null })}</div></div>`;
    const stockOnly = `<h2 class="pv-title">只有備蓄、沒設期限</h2><div class="pv-frame" style="width:${SCENES[1].width}px;padding:${SCENES[1].pad}"><div class="ov-section-host">${goalsHtml(state, [], { until: null }, '', ETA)}</div></div>`;
    const empty = `<h2 class="pv-title">沒有目標</h2><div class="pv-frame" style="width:${SCENES[0].width}px;padding:${SCENES[0].pad}"><div class="ov-section-host">${goalsHtml(state, [], null, '', ETA)}</div></div>`;
    const noMaster = `<h2 class="pv-title">遊戲資料尚未載入</h2><div class="pv-frame" style="width:${SCENES[0].width}px;padding:${SCENES[0].pad}"><div class="ov-section-host">${goalsHtml(new GameState(), [], null, '', ETA)}</div></div>`;
    return `<!doctype html><html lang="${lang}" data-theme="${theme}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t('ov.goals')}</title>
<style>${css}
body { display: block; height: auto; padding: 17.6px; overflow: auto; background: var(--bg); color: var(--text); }
.pv-title { display: flex; gap: 13.2px; align-items: baseline; font-size: 14.3px; margin: 30.8px 0 6.6px; }
.pv-title small { color: var(--dim); font-weight: 400; }
.pv-frame { border: 1px dashed var(--line); }
</style></head><body>${blocks.join('')}${noFlow}${stockOnly}${empty}${noMaster}</body></html>`;
}

mkdirSync(resolve(root, '.preview'), { recursive: true });
const outputs: [string, Lang, 'dark' | 'light'][] = [
    ['goals.html', 'zh-TW', 'dark'],
    ['goals-light.html', 'zh-TW', 'light'],
    ['goals-en.html', 'en', 'dark'],
    ['goals-ja.html', 'ja', 'dark'],
];
for (const [name, lang, theme] of outputs) {
    const out = resolve(root, '.preview', name);
    writeFileSync(out, page(lang, theme));
    console.log(out);
}
