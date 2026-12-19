// item-catch 預覽的瀏覽器端入口：以正式 dropLogSection（含道具捕撈子頁）在記憶體 IndexedDB 上跑。
// 資料：samples 的真實 master／port；出擊紀錄、道具掉落與持有數都是預覽專用的假資料。
// 情境由網址參數選：?scene=default|ended|empty|unknown|error，open=1 展開第一個大海域與海域，sub=ship 看艦娘打撈。
import 'fake-indexeddb/auto';
import { db, type SortieLogRow } from '../../utils/db';
import { GameState } from '../../utils/state';
import { setLang } from '../../utils/ui-i18n';
import { latestSeason } from '../../utils/catch-season';
const CATCH_SEASON = latestSeason();
const CATCH_SEASON_START = CATCH_SEASON.start;
import { dropLogSection } from '../../entrypoints/overview/sections/drop-log';
import type { SectionContext } from '../../entrypoints/overview/sections/types';
import start2 from '../../samples/start2-master.json';
import port from '../../samples/slot_to_port.json';
import '../../utils/state-display';

const lang = (window as unknown as { __lang?: Parameters<typeof setLang>[0] }).__lang ?? 'zh-TW';
setLang(lang);
document.documentElement.lang = lang;
const params = new URLSearchParams(location.search);
const scene = params.get('scene') ?? 'default';
const hasData = scene === 'default' || scene === 'ended';
const width = Number(params.get('w')) || 1146;

const state = new GameState();
state.applyEvent('api_start2/getData', start2);
state.applyEvent('api_port/port', (port as { api_data: unknown }).api_data);
if (hasData) state.applyEvent('api_get_member/useitem', [{ api_id: 68, api_count: 37 }]);

const H = 3_600_000;
// 統計預設只算最新一季開始之後；default 固定在開始後 16 天（季中），ended 固定在官方截止後 24 小時（季末）。
// 400 小時前的匯入列刻意落在起點之前，用來確認會被排除。
const NOW = scene === 'ended' && CATCH_SEASON.end !== null
    ? CATCH_SEASON.end + 24 * H
    : CATCH_SEASON_START + 16 * 24 * H;
Date.now = () => NOW;
// 任務鏈：本季領過 866、369；868 只有去年（重用編號）的領獎紀錄，必須不算完成。蒲燒勾掉一次。
if (hasData) {
    state.ingestArchivedQuestClaim(866, NOW - 48 * H);
    state.ingestArchivedQuestClaim(369, NOW - 30 * H);
    state.ingestArchivedQuestClaim(868, CATCH_SEASON_START - 300 * 24 * H);
    // ?chain=done：持有任務全做完、1110（消耗 8）也交了
    if (params.get('chain') === 'done') {
        state.ingestArchivedQuestClaim(867, NOW - 20 * H);
        state.ingestArchivedQuestClaim(868, NOW - 10 * H);
        state.ingestArchivedQuestClaim(1110, NOW - 5 * H);
    }
    // ?chain=55：只放棄蒲燒（核心大獎全拿的目標量）
    const marks = params.get('chain') === '55' ? { kabayaki: 2 } : { kabayaki: 1 };
    localStorage.setItem('kc-saury-chain', JSON.stringify({ [latestSeason().id]: marks }));
} else localStorage.removeItem('kc-saury-chain');
const rows: SortieLogRow[] = [];
let id = 1;
const add = (map: string, node: number, rank: string, ago: number, drops: number[] | undefined, sortieKey = id, extra: Partial<SortieLogRow> = {}) => {
    const row: SortieLogRow = {
        eventId: id++, sortieKey, ts: NOW - ago * H, map, node, boss: false, kind: 'battle', rank,
        seiku: null, enemyIds: [], enemyIdsEscort: [], drop: null, taiha: false, ...extra,
    };
    if (drops) row.useItemDrops = drops;
    rows.push(row);
};
if (hasData) {
    // 1-4：一趟兩個漁點（8=H、10=J）；3-3（7=G）／3-5（7=G）同大海域；5-4 從未捕獲；其他道具 69；舊紀錄不可考
    for (let i = 0; i < 18; i++) {
        const key = 1000 + i;
        add('1-4', 8, i % 3 ? 'S' : 'A', 40 - i * 2, i % 4 === 0 ? [68] : [], key);
        add('1-4', 10, 'S', 40 - i * 2 - 0.1, i % 5 === 0 ? [68, 68] : [], key);
    }
    for (let i = 0; i < 9; i++) add('3-3', 7, 'S', 30 - i * 3, i === 2 || i === 4 ? [68] : []);
    for (let i = 0; i < 6; i++) add('3-5', 7, i % 2 ? 'B' : 'S', 20 - i, i === 5 ? [69] : []);
    for (let i = 0; i < 5; i++) add('3-3', 7, 'S', 200 + i, undefined);
    add('3-3', 7, 'S', 5, undefined);
    for (let i = 0; i < 4; i++) add('5-4', 2, 'S', 10 + i, []);
    // 參考範圍外（2026 季不含 5-4）撈到一條：預覽「範圍外」標記。
    add('5-4', 2, 'S', 9, [68]);
    for (let i = 0; i < 3; i++) add('62-3', 7, 'A', 50 + i, [68]);
    add('1-4', 8, 'S', 400, undefined, 999, { imported: true });
    add('1-4', 10, 'S', 3, [68], 2000, { drop: '雪風', dropMst: 20 });
    // 不記錄的 1-1（2=B）在「仍統計道具掉落」開啟時寫的列：道具捕撈要算，艦娘打撈不得出現
    for (let i = 0; i < 8; i++) add('1-1', 2, 'S', 4 + i, i % 3 ? [] : [68], 3000 + i, { catchOnly: true, ...(i === 0 ? { drop: '睦月', dropMst: 1 } : {}) });
} else if (scene === 'unknown') {
    for (let i = 0; i < 6; i++) add('1-4', 8, 'S', 10 + i, undefined);
}
void (async () => {
    await db.sorties.clear();
    await db.sorties.bulkPut(rows);
    if (scene === 'error') {
        (db.sorties as unknown as { toArray: () => Promise<never> }).toArray = () => Promise.reject(new Error('preview: 模擬讀取失敗'));
    }
    try {
        localStorage.setItem('kc-sortie-exclude-maps', JSON.stringify(hasData ? ['1-1', '1-5'] : []));
        localStorage.setItem('kc-sortie-exclude-catch', params.get('catch') === '1' ? '1' : '0');
        // 自訂換海域提醒：alert=1 設好「6 小時 2 條」並展開設定；alert=bad 是勾了但沒填
        if (params.get('alert') === '1') localStorage.setItem('kc-catch-alert', JSON.stringify({ enabled: true, itemId: 68, hours: 6, count: 2 }));
        else localStorage.removeItem('kc-catch-alert');
        // season=inferred：本季結束已由回收推算（30 小時前最後一次捕獲、2 小時前重新登入時已回收）
        if (params.get('season') === 'inferred') localStorage.setItem('kc-catch-season-end', JSON.stringify({ [latestSeason().id]: { after: NOW - 30 * H, before: NOW - 2 * H } }));
        else localStorage.removeItem('kc-catch-season-end');
        // season=user：玩家自填結束時刻（優先於推算）
        if (params.get('season') === 'user') localStorage.setItem('kc-catch-season-user-end', JSON.stringify({ [latestSeason().id]: NOW - 2 * H }));
        else localStorage.removeItem('kc-catch-season-user-end');
        // dc=panel：爆雷提醒已從面板關閉
        if (params.get('dc') === 'panel') localStorage.setItem('kc-dc-reminder-off', JSON.stringify({ season: CATCH_SEASON_START, from: 'panel' }));
        else localStorage.removeItem('kc-dc-reminder-off');
    } catch { /* 預覽 */ }
    const hash = `#/drop-log?sub=${params.get('sub') ?? 'item'}`;
    try { history.replaceState(null, '', `${location.pathname}${location.search}${hash}`); } catch { location.hash = hash; }

    const ctx: SectionContext = { rerender() { }, state, reloadState: async () => { }, onStateChange() { } };
    const host = document.createElement('div');
    host.className = 'ov-section-host';
    document.getElementById('frame')!.style.width = `${width}px`;
    document.getElementById('frame')!.append(host);
    await dropLogSection.render(host, ctx);
    await new Promise(resolve => setTimeout(resolve, 300));
    if (params.get('tips') === '1') host.querySelector<HTMLDetailsElement>('.ic-tips')?.setAttribute('open', '');
    if (params.get('open') === '1') {
        host.querySelector<HTMLDetailsElement>('.ic-area')?.setAttribute('open', '');
        host.querySelector<HTMLDetailsElement>('.ic-map')?.setAttribute('open', '');
        // 切換道具再切回：展開狀態要還在
        const sel = host.querySelector<HTMLSelectElement>('.ic-item')!;
        sel.value = '69'; sel.dispatchEvent(new Event('change'));
        sel.value = '68'; sel.dispatchEvent(new Event('change'));
    }
    if (params.get('alert')) host.querySelector<HTMLDetailsElement>('.ic-settings')?.setAttribute('open', '');
    if (params.get('alert') === 'bad') {
        const on = host.querySelector<HTMLInputElement>('.ic-alert-on')!;
        on.checked = true; on.dispatchEvent(new Event('change'));
    }
    const grid = host.querySelector<HTMLElement>('.ic-grid');
    const split = host.querySelector<HTMLElement>('.ic-split');
    document.getElementById('measure')!.textContent = JSON.stringify({
        scene, width,
        activeTab: host.querySelector('.fa-tab[aria-selected="true"]')?.textContent ?? '',
        areas: host.querySelectorAll('.ic-area').length,
        shipRows: host.querySelectorAll('.dl-table tbody tr').length,
        openKept: host.querySelectorAll('details[open]').length,
        splitCols: split ? getComputedStyle(split).gridTemplateColumns.split(' ').length : null,
        gridOverflow: grid ? grid.scrollWidth > grid.clientWidth : null,
        summary: host.querySelector('.ic-hero')?.textContent?.replace(/\s+/g, ' ').trim(),
        excludedNote: host.querySelector('.ic-excluded')?.textContent ?? '',
        alertHits: host.querySelectorAll('.ic-alert-hit').length,
        alertInvalid: !host.querySelector<HTMLElement>('.ic-alert-invalid')?.hidden,
        body: host.querySelector('.ic-body > .ov-empty, .ic-body > .ov-note')?.textContent ?? '',
    });
})();
