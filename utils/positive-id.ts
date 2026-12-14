/** 裝備／艦／艦隊實例 id 一律正規化成正整數，避免封包字串鍵與 Map 數字鍵分裂；不合格回 null。 */
export function positiveId(value: unknown): number | null {
    if (value == null || typeof value === 'boolean'
        || (typeof value === 'string' && value.trim() === '')) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}
