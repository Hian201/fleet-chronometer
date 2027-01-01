import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasGameAccess, onGameAccessChange, requestGameAccess } from '../utils/game-access';

afterEach(() => vi.unstubAllGlobals());

const ORIGINS = { origins: ['*://*.kancolle-server.com/*'] };

function stubPermissions(answer: () => Promise<boolean>) {
    const permissions = {
        contains: vi.fn(answer), request: vi.fn(answer),
        onAdded: { addListener: vi.fn() }, onRemoved: { addListener: vi.fn() },
    };
    vi.stubGlobal('browser', { permissions });
    return permissions;
}

describe('遊戲網站存取權', () => {
    it('Firefox：依瀏覽器回覆；查詢失敗不算沒有權限', async () => {
        const p = stubPermissions(async () => false);
        await expect(hasGameAccess(true)).resolves.toBe(false);
        expect(p.contains).toHaveBeenCalledWith(ORIGINS);
        stubPermissions(async () => { throw new Error('unavailable'); });
        await expect(hasGameAccess(true)).resolves.toBe(true);
    });

    it('Chrome：不查詢、不監聽', async () => {
        const p = stubPermissions(async () => false);
        await expect(hasGameAccess(false)).resolves.toBe(true);
        onGameAccessChange(() => { }, false);
        expect(p.contains).not.toHaveBeenCalled();
        expect(p.onAdded.addListener).not.toHaveBeenCalled();
    });

    it('詢問在呼叫當下同步送出，保住點擊手勢；出錯視為未允許', async () => {
        const p = stubPermissions(async () => true);
        const asked = requestGameAccess();
        expect(p.request).toHaveBeenCalledWith(ORIGINS);
        await expect(asked).resolves.toBe(true);
        stubPermissions(async () => { throw new Error('no gesture'); });
        await expect(requestGameAccess()).resolves.toBe(false);
    });

    it('Firefox：開啟與關閉都會通知', () => {
        const p = stubPermissions(async () => true);
        const listener = () => { };
        onGameAccessChange(listener, true);
        expect(p.onAdded.addListener).toHaveBeenCalledWith(listener);
        expect(p.onRemoved.addListener).toHaveBeenCalledWith(listener);
    });
});
