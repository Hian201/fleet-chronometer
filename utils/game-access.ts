// 遊戲網站的存取權。
//
// Firefox 把 content script 的網域當成可撤回的網站權限：使用者在 about:addons 關掉後，
// 擷取腳本不會注入、沒有任何錯誤，更新擴充也不會恢復，面板只會停著不動。
// Chrome 的靜態 content script 不受 permissions API 管，查詢結果沒有意義，一律視為可用。

const GAME_FRAME_ACCESS = { origins: ['*://*.kancolle-server.com/*'] };

/** 是否能在遊戲框注入擷取腳本；查詢失敗時不下「沒有權限」的結論。 */
export async function hasGameAccess(firefox: boolean = import.meta.env.FIREFOX): Promise<boolean> {
    if (!firefox) return true;
    return browser.permissions.contains(GAME_FRAME_ACCESS).catch(() => true);
}

/** 請瀏覽器詢問存取權；必須在點擊手勢內呼叫，前面不能有 await。 */
export async function requestGameAccess(): Promise<boolean> {
    return browser.permissions.request(GAME_FRAME_ACCESS).catch(() => false);
}

/** 存取權變動（含使用者在 about:addons 開關）時通知。 */
export function onGameAccessChange(listener: () => void, firefox: boolean = import.meta.env.FIREFOX): void {
    if (!firefox) return;
    browser.permissions.onAdded.addListener(listener);
    browser.permissions.onRemoved.addListener(listener);
}
