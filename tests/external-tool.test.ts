import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowGameData, openExternalTool } from '../entrypoints/overview/external-tool';

afterEach(() => vi.unstubAllGlobals());

function stubBrowser(request: () => Promise<boolean>) {
    const create = vi.fn(async () => ({}));
    const spy = vi.fn(request);
    vi.stubGlobal('browser', { permissions: { request: spy }, tabs: { create } });
    return { request: spy, create };
}

describe('把遊戲資料交給外部工具', () => {
    it('Firefox：先問選用資料權限，拒絕或出錯都不算同意', async () => {
        const denied = stubBrowser(async () => false);
        await expect(allowGameData(true)).resolves.toBe(false);
        expect(denied.request).toHaveBeenCalledWith({ data_collection: ['websiteContent'] });
        stubBrowser(async () => { throw new Error('no gesture'); });
        await expect(allowGameData(true)).resolves.toBe(false);
        stubBrowser(async () => true);
        await expect(allowGameData(true)).resolves.toBe(true);
    });

    it('Firefox：詢問在呼叫當下同步送出，保住點擊手勢', () => {
        const { request } = stubBrowser(async () => true);
        void allowGameData(true);
        expect(request).toHaveBeenCalledOnce();
    });

    it('Firefox 以分頁 API 開啟；Chrome 不詢問、沿用 window.open', async () => {
        const { request, create } = stubBrowser(async () => true);
        const open = vi.fn();
        vi.stubGlobal('window', { open });
        openExternalTool('https://example.com/#a', true);
        expect(create).toHaveBeenCalledWith({ url: 'https://example.com/#a' });
        expect(open).not.toHaveBeenCalled();
        await expect(allowGameData(false)).resolves.toBe(true);
        openExternalTool('https://example.com/#b', false);
        expect(request).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledWith('https://example.com/#b', '_blank', 'noopener');
    });
});
