// 改修日程要用的「玩家持有」彙總（純函式，無 chrome.*／DOM）。
// 面板「今日改修」與情報總括「改修日程」共用，避免兩邊各算一份。
import type { GameState } from './state';
import { AKASHI_SOURCE } from './akashi-schedule-data';
import { akashiMaxLevel, helperBase, helperDepth, type AkashiHelper } from './akashi-schedule';
import { formatDate } from './date-format';
import { esc } from './html-escape';
import { t } from './ui-i18n';

/** 玩家持有的裝備 master id → 件數（含已裝備者）。裝備庫尚未取得時為空。 */
export function heldGearCounts(state: Pick<GameState, 'slotItems'>): Map<number, number> {
    const counts = new Map<number, number>();
    for (const item of state.slotItems.values()) counts.set(item.mst, (counts.get(item.mst) ?? 0) + 1);
    return counts;
}

/** 玩家持有的艦 master id（以形態計：持有改二不代表持有改）。 */
export function ownedShipMasterIds(state: Pick<GameState, 'ships'>): Set<number> {
    const ids = new Set<number>();
    for (const ship of state.ships.values()) {
        const id = Number(ship?.api_ship_id);
        if (id > 0) ids.add(id);
    }
    return ids;
}

/** 第一艦隊目前二番艦（第 2 位）的 master id；未編入二番艦或資料尚未就緒時為 null。 */
export function currentHelperMasterId(state: Pick<GameState, 'decks' | 'ships'>): number | null {
    const instId = Number(state.decks?.[0]?.api_ship?.[1] ?? 0);
    if (!(instId > 0)) return null;
    const mst = Number(state.ships.get(instId)?.api_ship_id ?? 0);
    return mst > 0 ? mst : null;
}

/** 持有中的同型裝備「每一件都已達改修上限（★10 或資料表記上限）」的裝備 master id 集合。未持有者不列入。 */
export function allHeldMaxedGears(state: Pick<GameState, 'slotItems' | 'remodelMaxLevel'>): Set<number> {
    const minLevel = new Map<number, number>();
    for (const item of state.slotItems.values()) {
        const prev = minLevel.get(item.mst);
        if (prev === undefined || item.level < prev) minLevel.set(item.mst, item.level);
    }
    const maxed = new Set<number>();
    for (const [mst, lvl] of minLevel) {
        const cap = akashiMaxLevel(mst, state.remodelMaxLevel(mst))?.cap ?? 10;
        if (lvl >= cap) maxed.add(mst);
    }
    return maxed;
}

/** 改修上限標記（面板「今日改修」與總括一週總表共用）；可改到 ★10 且沒有提高可提示時為空字串。 */
export function akashiCapHtml(state: Pick<GameState, 'remodelMaxLevel'>, gearMst: number, cls: string): string {
    const info = akashiMaxLevel(gearMst, state.remodelMaxLevel(gearMst));
    if (!info) return '';
    const { cap, raisedFrom } = info;
    const text = raisedFrom === null ? t('factory.todayCap', { n: cap })
        : cap >= 10 ? t('factory.capLifted') : t('factory.capRaised', { n: cap });
    const title = raisedFrom === null ? t('factory.todayCapTitle', { n: cap })
        : cap >= 10 ? t('factory.capLiftedTitle', { old: raisedFrom }) : t('factory.capRaisedTitle', { old: raisedFrom, n: cap });
    return `<span class="${cls}" title="${esc(title)}">${esc(text)}</span>`;
}

/** 全滿星標記（面板「今日改修」與總括共用）；省略並排的 ≤★N，改將低於 ★10 的上限寫進 hover 說明。 */
export function akashiMaxedHtml(state: Pick<GameState, 'remodelMaxLevel'>, gearMst: number, cls: string): string {
    const cap = akashiMaxLevel(gearMst, state.remodelMaxLevel(gearMst))?.cap ?? 10;
    const title = cap < 10 ? t('factory.todayAllMaxedCapTitle', { n: cap }) : t('factory.todayAllMaxedTitle');
    return `<span class="${cls}" title="${esc(title)}">${esc(t('factory.todayAllMaxed'))}</span>`;
}

/** 改修秘書艦 hover 顯示名稱：「當前語言名稱（日文原名）」；括號依語系本地化，不分大小寫相同時省略括號。 */
export function helperHoverName(state: Pick<GameState, 'shipName' | 'shipNameJa'>, shipMst: number): string {
    const name = state.shipName(shipMst);
    const ja = state.shipNameJa(shipMst);
    return ja && ja.toLowerCase() !== name.toLowerCase() ? t('factory.todayHelperWithJa', { name, ja }) : name;
}

/** 資料表的更新日（YYYY/MM/DD）。只取日期、以本機日曆組出，避免 UTC 零時在西半球退一天。 */
export function akashiDataDate(): string {
    const [year, month, day] = AKASHI_SOURCE.wikiLastModified.slice(0, 10).split('-').map(Number);
    return formatDate(new Date(year, month - 1, day).getTime());
}

export interface HelperGroup {
    /** 改造鏈起點的 master id */
    base: number;
    /** 要顯示的形態：目前二番艦優先，其次持有者顯示持有的那個形態，都沒持有時顯示該組裡最早的形態（起點本身常不在可用清單內） */
    shown: number;
    owned: boolean;
    current: boolean;
}

/** 同一艘艦的各改造形態歸成一組；目前二番艦排最前，其次持有的組，同組內維持原順序。 */
export function groupHelpers(helpers: readonly AkashiHelper[], currentHelperId: number | null = null): HelperGroup[] {
    const groups = new Map<number, HelperGroup>();
    for (const helper of helpers) {
        const base = helperBase(helper.masterId);
        const isCurrent = currentHelperId !== null && helper.masterId === currentHelperId;
        const group = groups.get(base);
        if (!group) groups.set(base, { base, shown: helper.masterId, owned: helper.owned || isCurrent, current: isCurrent });
        else if (isCurrent && !group.current) { group.current = true; group.owned = true; group.shown = helper.masterId; }
        else if (helper.owned && !group.owned) { group.owned = true; group.shown = helper.masterId; }
        else if (!group.owned && helperDepth(helper.masterId) < helperDepth(group.shown)) group.shown = helper.masterId;
    }
    return [...groups.values()].sort((a, b) => Number(b.current) - Number(a.current) || Number(b.owned) - Number(a.owned));
}
