import { describe, expect, it, vi } from 'vitest';
import {
    getKcsapiPath,
    KcsapiResultError,
    parseKcsapiResponse,
    readFetchRequestBody,
    readRequestBody,
    sanitizeFormRequestBody,
    sanitizeRequestFields,
    serializeRequestBody,
} from '../utils/kcsapi';

describe('艦隊 Collection API path 判斷', () => {
    it('正確辨識完整 API URL 與 path', () => {
        expect(getKcsapiPath('https://203.104.209.7/kcsapi/api_port/port')).toBe('api_port/port');
        expect(getKcsapiPath('/kcsapi/api_req_map/start?api_maparea_id=1')).toBe('api_req_map/start');
    });

    it('不將非相關 URL 視為遊戲 API', () => {
        expect(getKcsapiPath('https://example.test/assets/kcsapi/api_port/port')).toBeNull();
        expect(getKcsapiPath('https://example.test/api_port/port')).toBeNull();
    });
});

describe('kcsapi response 還原', () => {
    it('移除 svdata 前綴並取出 api_data', () => {
        expect(parseKcsapiResponse('svdata={"api_result":1,"api_data":{"marker":"data"}}'))
            .toEqual({ marker: 'data' });
    });

    it('沒有 api_data 時保留完整 response 物件', () => {
        expect(parseKcsapiResponse('{"api_result":1,"marker":"fallback"}'))
            .toEqual({ api_result: 1, marker: 'fallback' });
    });

    it('外層 api_result 不是 1 時拒絕整筆回應', () => {
        expect(() => parseKcsapiResponse('svdata={"api_result":201,"api_result_msg":"error"}'))
            .toThrow(KcsapiResultError);
        expect(() => parseKcsapiResponse('svdata={"api_result":0}')).toThrow(KcsapiResultError);
        expect(() => parseKcsapiResponse('svdata={"marker":"no-result"}')).toThrow(KcsapiResultError);
        expect(() => parseKcsapiResponse('svdata=null')).toThrow(KcsapiResultError);
    });

    it('api_data 內部的同名欄位不影響判斷', () => {
        const text = 'svdata={"api_result":1,"api_data":{"api_airsearch":{"api_result":0}}}';
        expect(parseKcsapiResponse(text)).toEqual({ api_airsearch: { api_result: 0 } });
    });
});

describe('fetch request body 擷取', () => {
    it('讀取字串格式的 RequestInit.body', async () => {
        await expect(readFetchRequestBody('https://example.test', { body: 'api_deck_id=1' }))
            .resolves.toBe('api_deck_id=1');
    });

    it('讀取 URLSearchParams 格式的 RequestInit.body', async () => {
        const body = new URLSearchParams({ api_deck_id: '1', api_token: 'secret' });
        await expect(readFetchRequestBody('https://example.test', { body }))
            .resolves.toBe('api_deck_id=1&api_token=secret');
    });

    it('讀取 Request 物件本身的 body 而不消耗原物件', async () => {
        const request = new Request('https://example.test', { method: 'POST', body: 'api_deck_id=1' });
        await expect(readFetchRequestBody(request)).resolves.toBe('api_deck_id=1');
        await expect(request.text()).resolves.toBe('api_deck_id=1');
    });

    it('優先使用 RequestInit.body，而非 Request 本身的 body', async () => {
        const request = new Request('https://example.test', { method: 'POST', body: 'from-request=1' });
        await expect(readFetchRequestBody(request, { body: 'from-init=1' })).resolves.toBe('from-init=1');
    });

    it('未提供 body 時安全回傳空字串', async () => {
        await expect(readFetchRequestBody('https://example.test')).resolves.toBe('');
    });

    it('不支援的 body 類型安全回傳空字串', () => {
        expect(serializeRequestBody(new Blob(['unsupported']))).toBe('');
    });

    it('body 無法讀取時安全回傳空字串', async () => {
        const unreadable = {
            clone: () => ({ text: async () => { throw new Error('無法讀取'); } }),
        } as unknown as Request;
        await expect(readRequestBody(unreadable)).resolves.toBe('');
    });

    it('body 讀取失敗不會影響原始 fetch', async () => {
        const unreadable = {
            clone: vi.fn(() => { throw new Error('無法 clone'); }),
        } as unknown as Request;
        const originalFetch = vi.fn().mockResolvedValue(new Response('ok'));

        const body = readRequestBody(unreadable);
        const response = originalFetch(unreadable);

        await expect(body).resolves.toBe('');
        await expect(response).resolves.toBeInstanceOf(Response);
        expect(originalFetch).toHaveBeenCalledWith(unreadable);
    });
});

describe('請求內容的敏感欄位清理', () => {
    it('表單內容移除 api_token／api_verno，含編碼過的鍵名與重複鍵', () => {
        expect(sanitizeFormRequestBody('api_deck_id=1&api_token=FAKE&api_verno=1')).toEqual({ api_deck_id: '1' });
        expect(sanitizeFormRequestBody('api%5Ftoken=FAKE&api_id=2&api_token=FAKE2')).toEqual({ api_id: '2' });
    });

    it('JSON 字串或鍵名帶 JSON 字元時整份捨棄', () => {
        expect(sanitizeFormRequestBody('{"api_token":"FAKE","api_id":1}')).toEqual({});
        expect(sanitizeFormRequestBody('  [1,2]')).toEqual({});
        expect(sanitizeFormRequestBody('x={"api_token":"FAKE"}&a"b=1')).toEqual({});
        expect(sanitizeRequestFields(Object.entries({ '{"api_token":"FAKE"}': '' }))).toEqual({});
    });

    it('合法改名值的日文、空白與 & = + 完整保留', () => {
        const value = '第一航空隊 & 改=二+α';
        const body = new URLSearchParams({ api_base_id: '1', api_name: value, api_token: 'FAKE' }).toString();
        expect(sanitizeFormRequestBody(body)).toEqual({ api_base_id: '1', api_name: value });
    });
});
