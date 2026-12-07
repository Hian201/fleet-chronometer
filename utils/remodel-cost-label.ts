// 改造消耗項目的三語名稱與特殊道具拆出（面板看板、改造紀錄與目標規劃共用）。
import type { GameState } from './state';
import { getLang, t } from './ui-i18n';
import { itemCatalog } from './item-catalog';
import {
    BOILER_NAME_JA, REMODEL_MATERIAL_ID, REMODEL_USEITEM_ID, isEstimatedCost,
    type RemodelCost, type RemodelCostKey,
} from './remodel-goals';

/** 除彈藥／鋼材／開發資材／高速建造材／改修資材外的特殊道具消耗鍵，維持「確定在前、推算在後」順序。 */
export const REMODEL_ITEM_KEYS: readonly RemodelCostKey[] = [
    'blueprint', 'catapult', 'report', 'aviationMat', 'armsMat', 'tech', 'boiler',
    'gunMat', 'arsenalMat',
];

export interface RemodelItemEntry {
    key: RemodelCostKey;
    label: string;
    count: number;
    estimated: boolean;
}

/** 消耗項的顯示名：資材走既有文案，道具走道具目錄，缶走裝備譯名；查不到不自編名稱。 */
export function remodelCostName(state: GameState, key: RemodelCostKey): string {
    if (REMODEL_MATERIAL_ID[key] !== undefined) return t(`mat.${key}.full`);
    const itemId = REMODEL_USEITEM_ID[key];
    if (itemId !== undefined) {
        const item = itemCatalog.find(row => row.countSource.kind === 'useitem' && row.countSource.id === itemId);
        return item ? item.names[getLang()] : `#${itemId}`;
    }
    if (key === 'boiler') {
        const id = [...state.masterGears].find(([, gear]) => gear.name === BOILER_NAME_JA)?.[0];
        return id === undefined ? BOILER_NAME_JA : state.gearName(id);
    }
    return key;
}

/** 取出該次改造消耗的非零特殊道具清單（設計圖、甲板、詳報、砲熕資材等）。 */
export function remodelItemEntries(state: GameState, cost: RemodelCost): RemodelItemEntry[] {
    const out: RemodelItemEntry[] = [];
    for (const key of REMODEL_ITEM_KEYS) {
        const count = cost[key] ?? 0;
        if (count > 0) {
            out.push({ key, label: remodelCostName(state, key), count, estimated: isEstimatedCost(key) });
        }
    }
    return out;
}
