// 改修日程的裝備釘選與面板檢視偏好（純函式＋localStorage 讀寫契約）。
//
// 比照 utils/item-pins.ts：存 localStorage（kc-improve-pins／kc-panel-improve-cat），
// 不寫入 Dexie；kc-improve-pins 隨完整備份檔（improvePins，v17 起）往返，並透過 storage 事件
// 在情報總括與面板之間同步。面板大類偏好 kc-panel-improve-cat 不進備份。
import { isAkashiCategoryId, type AkashiCategoryId } from './akashi-categories';

export const IMPROVE_PINS_KEY = 'kc-improve-pins';
export const PANEL_IMPROVE_CAT_KEY = 'kc-panel-improve-cat';

/** 從未知 JSON 正規化釘選裝備 master id 清單；非正整數或重複項目丟棄，保留原本先後。 */
export function parseImprovePins(raw: unknown): number[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<number>();
    const out: number[] = [];
    for (const entry of raw) {
        if (typeof entry !== 'number' || !Number.isInteger(entry) || entry <= 0) continue;
        if (seen.has(entry)) continue;
        seen.add(entry);
        out.push(entry);
    }
    return out;
}

export function loadImprovePins(): number[] {
    try {
        const text = localStorage.getItem(IMPROVE_PINS_KEY);
        return text ? parseImprovePins(JSON.parse(text)) : [];
    } catch {
        return [];
    }
}

export function saveImprovePins(pins: readonly number[]): void {
    try {
        localStorage.setItem(IMPROVE_PINS_KEY, JSON.stringify(parseImprovePins(pins)));
    } catch {
        // storage 不可用時只在本次開啟有效，不影響介面其餘運作。
    }
}

/** 切換單一裝備的釘選；新釘選的放最後。回傳新陣列（不修改輸入）。 */
export function toggleImprovePin(pins: readonly number[], gearMst: number): number[] {
    if (!Number.isInteger(gearMst) || gearMst <= 0) return [...pins];
    return pins.includes(gearMst) ? pins.filter(id => id !== gearMst) : [...pins, gearMst];
}

export function loadPanelImproveCat(): AkashiCategoryId | null {
    try {
        const val = localStorage.getItem(PANEL_IMPROVE_CAT_KEY);
        return isAkashiCategoryId(val) ? val : null;
    } catch {
        return null;
    }
}

export function savePanelImproveCat(cat: AkashiCategoryId | null): void {
    try {
        if (cat && isAkashiCategoryId(cat)) localStorage.setItem(PANEL_IMPROVE_CAT_KEY, cat);
        else localStorage.removeItem(PANEL_IMPROVE_CAT_KEY);
    } catch {
        // storage 不可用時僅維持本次開啟。
    }
}
