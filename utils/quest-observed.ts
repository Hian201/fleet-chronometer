// 本機觀測到的任務領獎（clearitemget）。
//
// 為什麼落在 background 而不是 EventProjector：領獎證據只需要 req.api_quest_id 與
// 事件時間（以及實收獎勵的回應欄位），不需要 GameState 上下文；面板沒開的那幾天若漏記，
// 還原／裁剪後就無法證明「這期日任／週任已經領過」，也無法記錄實際選領的報酬。與 snapshot、resources 同層，put 以 eventId 冪等。
//
// 循環任務不另存「本期已完成」旗標：還原後用領獎時間對日本時間 05:00 的週期邊界比對
// （見 quest-flow.ts）。年任的開始月尚未進目錄，故只保存紀錄、不自行對齊年度週期。
//
// 實收報酬與選擇參數欄位依據（依 clean-room 獨立實作，見 THIRD-PARTY-NOTICES.md）：
//   · KC3Kai src/library/modules/Kcsapi.js（`api_req_quest/clearitemget`：`api_material`＋`api_bounus`）
//   · ElectronicObserver ElectronicObserver/Other/Information/apilist.txt（`api_select_no`、`api_bounus`）
import type { QuestObservedRow } from './db';

export interface QuestObservedTables {
    questObserved: { put(row: QuestObservedRow): PromiseLike<unknown> };
}

export interface QuestClaimEvent {
    id: number;
    ts: number;
    path: string;
    req?: Record<string, string>;
    api?: unknown;
}

const isNonNegSafeInt = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function readQuestClaim(path: string, req: Record<string, string> | undefined): number | null {
    if (path !== 'api_req_quest/clearitemget') return null;
    const questNo = Number(req?.api_quest_id);
    if (!Number.isSafeInteger(questNo) || questNo < 1) return null;
    return questNo;
}

/**
 * 讀取請求中的選擇報酬編號（`api_select_no`、`api_select_no2`…）。
 * 第二組以上參數（`api_select_no2`）目前無外部專案明文佐證，僅原樣保存供日後核對，分帳不依賴它。
 */
export function readQuestSelectNos(req: Record<string, string> | undefined): number[] | undefined {
    if (!req) return undefined;
    const picked: { order: number; value: number }[] = [];
    for (const [key, raw] of Object.entries(req)) {
        const match = /^api_select_no(\d*)$/.exec(key);
        if (!match) continue;
        const order = match[1] === '' ? 1 : Number(match[1]);
        const value = Number(raw);
        if (!Number.isSafeInteger(order) || order < 1) continue;
        if (!Number.isSafeInteger(value) || value < 1) continue;
        picked.push({ order, value });
    }
    if (!picked.length) return undefined;
    picked.sort((a, b) => a.order - b.order);
    return picked.map(entry => entry.value);
}

/**
 * 從 `clearitemget` 回應讀取實收 8 項資材與精簡 `bonus` 原始項。
 * `api_bounus` 缺席／null 視為空陣列；陣列內遇 null 元素略過（對齊 KC3Kai）。
 * 任一欄位格式異常時回 null，由呼叫端回退僅寫 `{ eventId, questNo, ts }`，避免遺失領獎紀錄。
 */
export function readQuestClaimRewards(
    api: unknown,
): { m: number[]; bonus: [number, number, number][] } | null {
    if (!api || typeof api !== 'object' || Array.isArray(api)) return null;
    const data = api as Record<string, unknown>;
    const rawMat = data.api_material;
    if (!Array.isArray(rawMat) || rawMat.length < 4) return null;
    const m = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
        if (!isNonNegSafeInt(rawMat[i])) return null;
        m[i] = rawMat[i] as number;
    }

    const rawBonus = data.api_bounus;
    if (rawBonus !== undefined && rawBonus !== null && !Array.isArray(rawBonus)) return null;
    const bonus: [number, number, number][] = [];
    for (const entry of rawBonus ?? []) {
        if (entry === null || entry === undefined) continue;
        if (typeof entry !== 'object' || Array.isArray(entry)) return null;
        const itemObj = entry as Record<string, unknown>;
        const type = itemObj.api_type;
        const count = itemObj.api_count;
        if (!isNonNegSafeInt(type) || !isNonNegSafeInt(count)) return null;
        const sub = itemObj.api_item;
        const rawId = sub && typeof sub === 'object' && !Array.isArray(sub)
            ? (sub as Record<string, unknown>).api_id
            : undefined;
        const id = isNonNegSafeInt(rawId) ? rawId : 0;
        bonus.push([type, id, count]);
        if (type === 1 && id >= 5 && id <= 8) {
            m[id - 1] += count;
        }
    }
    return { m, bonus };
}

export async function captureQuestObserved(
    tables: QuestObservedTables,
    event: QuestClaimEvent,
): Promise<void> {
    const questNo = readQuestClaim(event.path, event.req);
    if (questNo === null) return;
    const sel = readQuestSelectNos(event.req);
    const rewards = readQuestClaimRewards(event.api);
    await tables.questObserved.put({
        eventId: event.id,
        questNo,
        ts: event.ts,
        ...(sel ? { sel } : {}),
        ...(rewards ? { m: rewards.m, bonus: rewards.bonus } : {}),
    });
}

export interface QuestObservedSink {
    ingestArchivedQuestClaim(questNo: number, ts: number): void;
}

/** 把已裁剪或不在本次重播範圍內的領獎列補進 GameState；已重播過的 eventId 不重複計數。 */
export function applyArchivedQuestObservations(
    sink: QuestObservedSink,
    rows: readonly QuestObservedRow[],
    appliedEventIds: ReadonlySet<number>,
): void {
    for (const row of rows) {
        if (appliedEventIds.has(row.eventId)) continue;
        sink.ingestArchivedQuestClaim(row.questNo, row.ts);
    }
}
