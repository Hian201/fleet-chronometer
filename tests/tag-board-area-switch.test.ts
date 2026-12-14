// 活動配船板切換海域：快速連續切換時，較早的流程過期後不得寫 DB，也不得蓋掉最後一次的選擇與重繪。
import 'fake-indexeddb/auto';
import { parseHTML } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type EventPlanRow } from '../utils/db';
import { GameState } from '../utils/state';
import { tagBoardSection } from '../entrypoints/overview/sections/tag-board';

const plan = (areaId: number): EventPlanRow => ({
    areaId, title: '', tags: [], stages: [], updatedTs: 1, planByShip: {},
});

beforeEach(async () => {
    const { document, window } = parseHTML('<!doctype html><html><body><div id="host"></div></body></html>');
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', window);
    await db.eventPlans.clear();
    await db.eventPlans.bulkPut([plan(62), plan(63)]);
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('活動配船板切換海域', () => {
    it('快速連續切換兩次，只有最後一次寫入並重繪', async () => {
        const host = document.getElementById('host') as unknown as HTMLElement;
        await tagBoardSection.render(host, {
            state: new GameState(), rerender() {}, async reloadState() {},
        });
        const selectedArea = () =>
            host.querySelector<HTMLSelectElement>('#tb-area option[selected]')?.getAttribute('value');
        expect(selectedArea()).toBe('63');

        // 第一次切換（62）的讀取被擋住；第二次切回 63 先完成
        const realGet = db.eventPlans.get.bind(db.eventPlans);
        let releaseFirst!: () => void;
        const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
        vi.spyOn(db.eventPlans, 'get').mockImplementation(((key: number) =>
            key === 62 ? gate.then(() => realGet(key)) : realGet(key)) as typeof db.eventPlans.get);
        const put = vi.spyOn(db.eventPlans, 'put');

        const select = host.querySelector<HTMLSelectElement>('#tb-area')!;
        // linkedom 的 select.value 只有 getter
        const choose = (value: string) => {
            Object.defineProperty(select, 'value', { value, configurable: true });
            select.dispatchEvent(new window.Event('change'));
        };
        choose('62');
        choose('63');
        await vi.waitFor(() => expect(db.eventPlans.get).toHaveBeenCalledTimes(2));
        // 讓第二次切換跑完（它沒有被擋住）
        await new Promise(resolve => setTimeout(resolve, 50));
        const putsAfterLast = put.mock.calls.length;

        releaseFirst();
        await new Promise(resolve => setTimeout(resolve, 50));

        expect(put.mock.calls.length).toBe(putsAfterLast);
        expect(put.mock.calls.every(([row]) => (row as EventPlanRow).areaId === 63)).toBe(true);
        expect(selectedArea()).toBe('63');
    });
});
