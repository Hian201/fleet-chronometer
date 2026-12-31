// 情報總括「常規導航」分區的離線預覽：linkedom 跑正式 routeForecastSection.render()。
// 艦隊取自真實樣本 samples/slot_to_port.json，依情境挑指定艦種的艦重組第 1 艦隊（只換 deck 的
// api_ship，艦與 master 都是真封包）。每個框模擬一種可視區，標題列印出地圖與側欄的實測尺寸。
//
//   npx vite-node --config vitest.config.ts tools/preview/route-forecast.ts
//   → .preview/route-forecast-{zh-TW,en,ja}.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import '../../tests/setup'; // 補上離線環境沒有的 DOMParser
import { GameState } from '../../utils/state';
import { setLang } from '../../utils/ui-i18n';
import { routeForecastSection } from '../../entrypoints/overview/sections/route-forecast';
// 離線預覽也要顯示艦名與介面文案：安裝 state.ts 的顯示命名（見 utils/state-format.ts）。
import '../../utils/state-display';

type Lang = Parameters<typeof setLang>[0];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = (rel: string) => JSON.parse(readFileSync(resolve(root, rel), 'utf8'));
const overviewHtml = readFileSync(resolve(root, 'entrypoints/overview/index.html'), 'utf8');
const css = overviewHtml.slice(overviewHtml.indexOf('<style>') + 7, overviewHtml.indexOf('</style>'));

const master = readJson('samples/start2-master.json');
const port = readJson('samples/slot_to_port.json');
const stypeOf = new Map<number, number>((master.api_data ?? master).api_mst_ship.map((s: any) => [s.api_id, s.api_stype]));

/** 依艦種序列從樣本母港挑艦（不重複）。 */
function pickShips(stypes: number[]): number[] {
    const used = new Set<number>();
    return stypes.map((st) => {
        const s = port.api_data.api_ship.find((x: any) => !used.has(x.api_id) && stypeOf.get(x.api_ship_id) === st);
        if (!s) throw new Error(`樣本沒有 stype ${st} 的艦`);
        used.add(s.api_id);
        return s.api_id;
    });
}

function fixture(stypes: number[]): GameState {
    const state = new GameState();
    state.applyEvent('api_start2/getData', master);
    const data = structuredClone(port.api_data);
    const ids = pickShips(stypes);
    data.api_deck_port[0].api_ship = [...ids, ...Array(6 - ids.length).fill(-1)];
    state.applyEvent('api_port/port', data);
    return state;
}

interface Scene { title: string; viewport: [number, number]; navPinned: boolean; map: string; stypes: number[]; stage?: string; world?: boolean; tall?: boolean; select?: string; dropQuery?: string; dropClick?: boolean }
const SCENES: Scene[] = [
    { title: '1366×768：世界地圖選擇（浮層展開）', viewport: [1366, 657], navPinned: true, map: '5-5', stypes: [3, 2, 2, 2], world: true },
    { title: '760×640（側欄浮層）：世界地圖選擇', viewport: [760, 640], navPinned: false, map: '1-5', stypes: [3, 2, 2, 2], world: true },
    { title: '760×640（側欄浮層）：世界地圖選擇 2-3（捲到目前海域、左右提示）', viewport: [760, 640], navPinned: false, map: '2-3', stypes: [3, 2, 2, 2], world: true },
    { title: '1366×768：7-3 戦力ゲージ2（階段選擇、A 點規則依階段不同）', viewport: [1366, 657], navPinned: true, map: '7-3', stypes: [3, 2, 2, 2], stage: 'g2' },
    { title: '1366×768：7-4（規則含「條件不可考」的去向）', viewport: [1366, 657], navPinned: true, map: '7-4', stypes: [3, 2, 2, 2] },
    { title: '1366×768：5-2 軽空母2＋駆逐4（指定艦規則多）', viewport: [1366, 657], navPinned: true, map: '5-2', stypes: [7, 7, 2, 2, 2, 2] },
    { title: '1366×768：4-5 補給1 駆逐3（能動分岐多、航路長）', viewport: [1366, 657], navPinned: true, map: '4-5', stypes: [22, 2, 2, 2] },
    { title: '1366×768：1-5 駆逐4（固定到王）', viewport: [1366, 657], navPinned: true, map: '1-5', stypes: [2, 2, 2, 2] },
    { title: '1366×768：1-5 含補給艦（D→E 偏離）', viewport: [1366, 657], navPinned: true, map: '1-5', stypes: [3, 2, 1, 22] },
    { title: '1920×1080：5-5 戦艦2 正規空母2 駆逐2', viewport: [1920, 1032], navPinned: true, map: '5-5', stypes: [9, 9, 11, 11, 2, 2] },
    { title: '1920×1080：5-6 未指定階段', viewport: [1920, 1032], navPinned: true, map: '5-6', stypes: [3, 2, 2, 2, 5, 5] },
    { title: '760×640（側欄浮層）：6-5', viewport: [760, 640], navPinned: false, map: '6-5', stypes: [3, 2, 2, 11, 11, 5] },
    { title: '1366×768：到王編成參考 5-5（裝備擇一、索敵、含隨機）全高', viewport: [1366, 657], navPinned: true, map: '5-5', stypes: [9, 9, 11, 11, 2, 2], tall: true },
    { title: '1366×768：到王編成參考 7-4（與法則不符）全高', viewport: [1366, 657], navPinned: true, map: '7-4', stypes: [3, 2, 2, 2], tall: true },
    { title: '760×640（側欄浮層）：到王編成參考 3-2（可選節點、多路線）全高', viewport: [760, 640], navPinned: false, map: '3-2', stypes: [3, 2, 2, 2], tall: true },
    { title: '1366×768：5-4 高速戦艦2 航巡2 駆逐2（節點制空線、到王需要索敵；選 P）全高', viewport: [1366, 657], navPinned: true, map: '5-4', stypes: [8, 8, 6, 6, 2, 2], tall: true, select: 'P' },
    { title: '760×640（側欄浮層）：6-1 潜水4（索敵門檻依潜水母艦有無而不同；選 K）', viewport: [760, 640], navPinned: false, map: '6-1', stypes: [13, 13, 13, 13], select: 'K' },
    { title: '1366×768：6-5 正規空母2 軽巡1 駆逐3（節點資訊：基地行動半徑、經驗值、稀有掉落；選 M）', viewport: [1366, 657], navPinned: true, map: '6-5', stypes: [11, 11, 3, 2, 2, 2], select: 'M' },
    { title: '1366×768：稀有掉落搜尋輸入羅馬字 yahagi，點 6-2 K（任何介面語言都找得到矢矧；點了選中該節點）', viewport: [1366, 657], navPinned: true, map: '6-2', stypes: [3, 2, 2, 2, 2, 2], dropQuery: 'yahagi', dropClick: true },
    { title: '760×640（側欄浮層）：稀有掉落搜尋「衣笠」（掉落點多、換行）', viewport: [760, 640], navPinned: false, map: '5-4', stypes: [8, 8, 6, 6, 2, 2], dropQuery: '衣笠' },
    { title: '1366×768：1-3 Boss 點期間限定掉落 16 艘（選 J）', viewport: [1366, 657], navPinned: true, map: '1-3', stypes: [3, 2, 2, 2], select: 'J' },
    { title: '760×640（側欄浮層）：1-3 Boss 點期間限定掉落 16 艘（選 J）', viewport: [760, 640], navPinned: false, map: '1-3', stypes: [3, 2, 2, 2], select: 'J' },
    { title: '1366×768：艦名搜尋「ヲ級」（敵艦出現位置依海域分組）', viewport: [1366, 657], navPinned: true, map: '1-1', stypes: [3, 2, 2, 2], dropQuery: 'ヲ級' },
    { title: '760×640（側欄浮層）：艦名搜尋「ta-class」（羅馬字找戰艦タ級）', viewport: [760, 640], navPinned: false, map: '1-1', stypes: [3, 2, 2, 2], dropQuery: 'ta-class' },
    { title: '1366×768：艦名搜尋「nu」（掉落與敵艦兩組都有結果）', viewport: [1366, 657], navPinned: true, map: '3-5', stypes: [3, 2, 2, 2], dropQuery: 'nu' },
    { title: '1366×768：艦名搜尋「ri」（敵艦超過 12 種時的提示）', viewport: [1366, 657], navPinned: true, map: '1-1', stypes: [3, 2, 2, 2], dropQuery: 'ri' },
];

async function renderScene(lang: Lang, scene: Scene): Promise<string> {
    setLang(lang);
    const { document, window } = parseHTML('<!doctype html><html><body><div id="host"></div></body></html>');
    const prefs = { map: scene.map, fleet: 0, stage: scene.stage ? { [scene.map]: scene.stage } : {} };
    const store = new Map<string, string>([['kc-route-forecast', JSON.stringify(prefs)]]);
    const localStorage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, value); },
        removeItem: (key: string) => { store.delete(key); },
    };
    Object.assign(globalThis, { document, window, localStorage });
    const host = document.getElementById('host') as unknown as HTMLElement;
    await routeForecastSection.render(host, { state: fixture(scene.stypes), rerender() {}, async reloadState() {} });
    if (scene.select) {
        // 模擬點選節點：側欄顯示該點的需求與分岐判定
        host.querySelector(`[data-node="${scene.select}"]`)?.dispatchEvent(new window.Event('click', { bubbles: true }) as unknown as Event);
    }
    if (scene.dropQuery) {
        // 模擬在稀有掉落搜尋欄輸入關鍵字（value 屬性讓靜態輸出看得到輸入內容）
        const input = host.querySelector('.rf-drop-q') as unknown as HTMLInputElement;
        input.value = scene.dropQuery;
        input.setAttribute('value', scene.dropQuery);
        input.dispatchEvent(new window.Event('input') as unknown as Event);
        // 模擬點第一個掉落地點：切到該海域並選中節點
        if (scene.dropClick) host.querySelector('.rf-drop-hit')?.dispatchEvent(new window.Event('click', { bubbles: true }) as unknown as Event);
    }
    if (scene.world) {
        const world = host.querySelector('.rf-world') as unknown as HTMLDetailsElement;
        world.setAttribute('open', '');
        world.dispatchEvent(new window.Event('toggle') as unknown as Event);
    }
    return host.innerHTML;
}

const MEASURE = `<script>
addEventListener('load', () => {
    // ?only=N：只顯示第 N 個場景（截圖用）
    const only = new URLSearchParams(location.search).get('only');
    if (only !== null) document.querySelectorAll('.pv-frame').forEach((f, i) => { if (String(i) !== only) { f.previousElementSibling.remove(); f.remove(); } });
    for (const frame of document.querySelectorAll('.pv-frame')) {
        const pop = frame.querySelector('.rf-world[open] .rf-world-pop');
        if (pop) {
            // 靜態預覽沒有分區的事件：照 route-forecast.ts 開啟時的處理，捲到目前海域並顯示左右提示
            const sc0 = pop.querySelector('.rf-world-scroll'), on = sc0.querySelector('.rf-wchip.on');
            if (on && sc0.scrollWidth > sc0.clientWidth + 1) {
                const a = on.getBoundingClientRect(), v = sc0.getBoundingClientRect();
                sc0.scrollLeft += (a.left + a.width / 2) - (v.left + v.width / 2);
            }
            const max = sc0.scrollWidth - sc0.clientWidth, view = pop.querySelector('.rf-world-view');
            const canL = max > 1 && sc0.scrollLeft > 1, canR = max > 1 && sc0.scrollLeft < max - 1;
            pop.querySelector('.rf-world-pan-l').hidden = !canL; pop.querySelector('.rf-world-pan-r').hidden = !canR;
            pop.querySelector('.rf-world-panhint').hidden = max <= 1;
            view.classList.toggle('rf-can-l', canL); view.classList.toggle('rf-can-r', canR);
            const out = frame.previousElementSibling.querySelector('.pv-measure');
            const p = pop.getBoundingClientRect(), sc = pop.querySelector('.rf-world-scroll');
            out.textContent = '浮層 ' + Math.round(p.width) + '×' + Math.round(p.height) + 'px・' + (sc.scrollWidth > sc.clientWidth + 1 ? '浮層內可橫捲 ' + (sc.scrollWidth - sc.clientWidth) + 'px' : '浮層內不需橫捲')
                + '・' + (frame.scrollWidth > frame.clientWidth + 1 ? '⚠ 頁面橫向溢出' : '頁面無橫向溢出');
            continue;
        }
        const svg = frame.querySelector('.rf-svg');
        const side = frame.querySelector('.rf-side');
        const out = frame.previousElementSibling.querySelector('.pv-measure');
        const s = svg.getBoundingClientRect(), d = side.getBoundingClientRect();
        const stacked = d.top >= s.bottom - 1;
        out.textContent = '地圖 ' + Math.round(s.width) + '×' + Math.round(s.height) + 'px・側欄寬 ' + Math.round(d.width)
            + 'px・' + (stacked ? '單欄（側欄在下）' : '雙欄') + '・' + (frame.scrollWidth > frame.clientWidth + 1 ? '⚠ 橫向溢出' : '無橫向溢出');
    }
});
</script>`;

async function page(lang: Lang): Promise<string> {
    const blocks: string[] = [];
    for (const scene of SCENES) {
        const [w, h] = scene.viewport;
        const width = w - (scene.navPinned ? 220 : 0);
        const height = h - 52.8;
        blocks.push(`<h2 class="pv-title">${scene.title}<small>內容區 ${width}×${height}</small><span class="pv-measure"></span></h2>
        <div class="pv-frame" style="width:${width}px;${scene.tall ? 'min-' : ''}height:${height}px">${await renderScene(lang, scene)}</div>`);
    }
    return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Normal map routes</title>
<style>${css}
body { display: block; height: auto; padding: 17.6px; overflow: auto; }
.pv-title { display: flex; flex-wrap: wrap; gap: 4.4px 13.2px; align-items: baseline; font-size: 14.3px; color: var(--text); margin: 30.8px 0 6.6px; }
.pv-title small { color: var(--dim); font-weight: 400; }
.pv-measure { color: var(--sparkle); font-size: 13.2px; font-weight: 400; }
.pv-frame { overflow-x: hidden; overflow-y: auto; padding: 17.6px 22px 13.2px; border: 1px dashed var(--line); }
</style>${MEASURE}</head><body>${blocks.join('')}</body></html>`;
}

mkdirSync(resolve(root, '.preview'), { recursive: true });
for (const lang of ['zh-TW', 'en', 'ja'] as const) {
    const out = resolve(root, `.preview/route-forecast-${lang}.html`);
    writeFileSync(out, await page(lang));
    console.log(out);
}
