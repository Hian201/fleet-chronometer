// 分區 chunk 載入失敗時要不要自動重新整理 —— 純函式。
//
// 總括開著時擴充重新 build 或更新，舊頁要的 chunk（檔名帶內容雜湊）已不在。重新整理一次就能接上新版本；
// 但若重新整理後還是載不到（檔案真的壞了），不能一直重整，所以記下上次自動重整的時間。

/** sessionStorage 鍵：上次因 chunk 載入失敗自動重新整理的時間（ms）。 */
export const STALE_RELOAD_KEY = 'kc-overview-stale-reload';

/** 兩次自動重新整理至少相隔多久；在這之內又失敗就改顯示原因。 */
export const STALE_RELOAD_GAP_MS = 30_000;

export function shouldReloadForStaleChunk(lastReloadTs: number | null, now: number): boolean {
    return lastReloadTs === null || lastReloadTs <= 0 || now - lastReloadTs > STALE_RELOAD_GAP_MS;
}
