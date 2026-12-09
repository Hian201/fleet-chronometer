import { describe, expect, it } from 'vitest';
import { GameState } from '../utils/state';
import type { QuestObservedRow } from '../utils/db';
import {
    applyArchivedQuestObservations, captureQuestObserved, readQuestClaim, readQuestClaimRewards, readQuestSelectNos,
} from '../utils/quest-observed';
import { buildQuestFlow } from '../utils/quest-flow';

function memoryTable() {
    const rows = new Map<number, QuestObservedRow>();
    return {
        rows,
        questObserved: {
            async put(row: QuestObservedRow) {
                rows.set(row.eventId, row);
            },
        },
    };
}

describe('readQuestClaim', () => {
    it('只接受 clearitemget 的正整數 api_quest_id', () => {
        expect(readQuestClaim('api_req_quest/clearitemget', { api_quest_id: '210' })).toBe(210);
        expect(readQuestClaim('api_req_quest/stop', { api_quest_id: '210' })).toBeNull();
        expect(readQuestClaim('api_req_quest/clearitemget', { api_quest_id: '0' })).toBeNull();
        expect(readQuestClaim('api_req_quest/clearitemget', {})).toBeNull();
    });
});

describe('captureQuestObserved', () => {
    it('同一 eventId 再寫一次不增加列數', async () => {
        const tables = memoryTable();
        const event = {
            id: 9, ts: 1_000, path: 'api_req_quest/clearitemget', req: { api_quest_id: '210' },
        };
        await captureQuestObserved(tables, event);
        await captureQuestObserved(tables, event);
        expect([...tables.rows.values()]).toEqual([{ eventId: 9, questNo: 210, ts: 1_000 }]);
    });

    it('同時保存 api_material 與 api_bounus 實收、bonus 原表及選擇報酬 sel', async () => {
        const tables = memoryTable();
        await captureQuestObserved(tables, {
            id: 10,
            ts: 2_000,
            path: 'api_req_quest/clearitemget',
            req: { api_quest_id: '249', api_select_no2: '3', api_select_no: '1' },
            api: {
                api_material: [300, 400, 500, 200],
                api_bounus_count: 5,
                api_bounus: [
                    null,
                    { api_type: 1, api_count: 2, api_item: { api_id: 5 } },
                    { api_type: 1, api_count: 3, api_item: { api_id: 6 } },
                    { api_type: 1, api_count: 4, api_item: { api_id: 8 } },
                    { api_type: 3, api_count: 1, api_item: null },
                ],
            },
        });
        expect(tables.rows.get(10)).toEqual({
            eventId: 10,
            questNo: 249,
            ts: 2_000,
            sel: [1, 3],
            m: [300, 400, 500, 200, 2, 3, 0, 4],
            bonus: [[1, 5, 2], [1, 6, 3], [1, 8, 4], [3, 0, 1]],
        });
    });

    it('api_bounus 缺席或為 null 時視為空陣列；格式異常時只保存領獎基本欄位不拋錯', async () => {
        const tables = memoryTable();
        await captureQuestObserved(tables, {
            id: 11,
            ts: 3_000,
            path: 'api_req_quest/clearitemget',
            req: { api_quest_id: '201' },
            api: { api_material: [50, 50, 0, 0], api_bounus: null },
        });
        expect(tables.rows.get(11)).toEqual({
            eventId: 11,
            questNo: 201,
            ts: 3_000,
            m: [50, 50, 0, 0, 0, 0, 0, 0],
            bonus: [],
        });

        await captureQuestObserved(tables, {
            id: 12,
            ts: 4_000,
            path: 'api_req_quest/clearitemget',
            req: { api_quest_id: '201', api_select_no: '2' },
            api: { api_material: [50, 50], api_bounus: [] },
        });
        expect(tables.rows.get(12)).toEqual({
            eventId: 12,
            questNo: 201,
            ts: 4_000,
            sel: [2],
        });
    });
});

describe('readQuestSelectNos / readQuestClaimRewards', () => {
    it('無效選擇參數省略；多筆同型 type=1 離散資材累加', () => {
        expect(readQuestSelectNos(undefined)).toBeUndefined();
        expect(readQuestSelectNos({ api_quest_id: '1', api_select_no: '0', api_select_no2: 'abc' })).toBeUndefined();
        expect(readQuestSelectNos({ api_select_no3: '2', api_select_no: '1' })).toEqual([1, 2]);
        expect(readQuestClaimRewards({
            api_material: [0, 0, 0, 0],
            api_bounus: [
                { api_type: 1, api_count: 2, api_item: { api_id: 7 } },
                { api_type: 1, api_count: 3, api_item: { api_id: 7 } },
                { api_type: 13, api_count: 1, api_item: { api_id: 57 } },
            ],
        })).toEqual({
            m: [0, 0, 0, 0, 0, 0, 5, 0],
            bonus: [[1, 7, 2], [1, 7, 3], [13, 57, 1]],
        });
    });
});

describe('applyArchivedQuestObservations', () => {
    it('已重播的 eventId 不重複計數；裁掉的列會補上', () => {
        const state = new GameState();
        state.applyEvent('api_req_quest/clearitemget', {}, { api_quest_id: '210' }, 2_000);
        applyArchivedQuestObservations(state, [
            { eventId: 1, questNo: 210, ts: 1_000 },
            { eventId: 2, questNo: 210, ts: 2_000 },
        ], new Set([2]));
        expect(state.questObservedCompletions_().get(210)).toEqual({ count: 2, lastTs: 2_000 });
    });

    it('日任用領獎時間對目前週期；跨日重置後不再當本期完成', () => {
        const state = new GameState();
        const claimed = Date.UTC(2026, 8, 8, 20, 0);
        applyArchivedQuestObservations(state, [
            { eventId: 1, questNo: 201, ts: claimed },
        ], new Set());

        const sameCycle = buildQuestFlow(state, new Set(), Date.UTC(2026, 8, 9, 19, 0));
        expect(sameCycle.byNo.get(201)?.observedCurrentPeriod).toBe(true);

        const nextCycle = buildQuestFlow(state, new Set(), Date.UTC(2026, 8, 9, 20, 0));
        expect(nextCycle.byNo.get(201)?.status).toBe('observed-complete');
        expect(nextCycle.byNo.get(201)?.observedCurrentPeriod).toBe(false);
    });

    it('季任用 3／6／9／12 月 1 日 05:00 JST，不使用西曆季', () => {
        const state = new GameState();
        const claimed = Date.UTC(2026, 7, 20, 3, 0);
        applyArchivedQuestObservations(state, [
            { eventId: 1, questNo: 284, ts: claimed },
        ], new Set());

        const sameQuarter = buildQuestFlow(state, new Set(), Date.UTC(2026, 7, 31, 19, 0));
        expect(sameQuarter.byNo.get(284)?.observedCurrentPeriod).toBe(true);

        const septemberReset = buildQuestFlow(state, new Set(), Date.UTC(2026, 7, 31, 20, 0));
        expect(septemberReset.byNo.get(284)?.observedCurrentPeriod).toBe(false);

        const marchQuarter = new GameState();
        applyArchivedQuestObservations(marchQuarter, [
            { eventId: 1, questNo: 284, ts: Date.UTC(2026, 2, 15, 3, 0) },
        ], new Set());
        expect(buildQuestFlow(marchQuarter, new Set(), Date.UTC(2026, 3, 2, 3, 0))
            .byNo.get(284)?.observedCurrentPeriod).toBe(true);
        expect(buildQuestFlow(marchQuarter, new Set(), Date.UTC(2026, 4, 31, 20, 0))
            .byNo.get(284)?.observedCurrentPeriod).toBe(false);
    });

    it('年任依目錄的換期月對齊年度週期', () => {
        // 946（By8）6 月換期：2026/06/01 05:00（日本時間）起到 2027/06/01 05:00 前同一期
        const state = new GameState();
        applyArchivedQuestObservations(state, [
            { eventId: 1, questNo: 946, ts: Date.UTC(2026, 8, 1) },
        ], new Set());
        const model = buildQuestFlow(state, new Set(), Date.UTC(2026, 8, 2));
        expect(model.byNo.get(946)?.status).toBe('observed-complete');
        expect(model.byNo.get(946)?.observedCurrentPeriod).toBe(true);
        expect(buildQuestFlow(state, new Set(), Date.UTC(2027, 4, 31, 20, 0)).byNo.get(946)?.observedCurrentPeriod).toBe(false);
    });
});
