import type { SortieNode } from './state';

/**
 * Boss 節點判定比照 KC3Kai：有 `api_event_id` 時只認 5；只有舊封包沒有該欄位時，
 * 才回退既有的 `api_color_no=5` 事實，避免重播／舊資料被新規則洗掉。
 */
export function isBossNode(node: SortieNode | undefined): boolean {
    if (!node) return false;
    return node.eventId !== undefined ? node.eventId === 5 : node.color === 5;
}
