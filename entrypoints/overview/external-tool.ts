// 把遊戲資料放進網址、交給外部工具時的唯一入口。
//
// Firefox 把交到擴充以外的資料都算傳輸，manifest 將 websiteContent 列為選用資料權限；
// 第一次使用時由瀏覽器詢問，玩家可拒絕，也可在 about:addons 撤回。Chrome 沒有這項權限，照常開啟。

const GAME_DATA_CONSENT = { data_collection: ['websiteContent'] };

/**
 * 取得把遊戲資料交給外部工具的同意；已同意過不會再跳詢問。
 * Firefox 的 permissions.request() 必須在點擊手勢內呼叫，前面不能有 await。
 */
export async function allowGameData(firefox: boolean = import.meta.env.FIREFOX): Promise<boolean> {
    if (!firefox) return true;
    return browser.permissions.request(GAME_DATA_CONSENT as Parameters<typeof browser.permissions.request>[0])
        .catch(() => false);
}

/** 開啟帶有遊戲資料的網址；呼叫前須先通過 allowGameData()。 */
export function openExternalTool(url: string, firefox: boolean = import.meta.env.FIREFOX): void {
    // 詢問視窗會耗掉點擊手勢，之後的 window.open() 會被彈窗封鎖擋下；tabs.create() 不受影響。
    if (firefox) void browser.tabs.create({ url });
    else window.open(url, '_blank', 'noopener');
}
