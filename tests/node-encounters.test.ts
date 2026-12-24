import { describe, expect, it } from 'vitest';
import type { SortieLogRow } from '../utils/db';
import { formatShortDate } from '../utils/date-format';
import { splitEnemyTier, summarizeEncounters } from '../utils/node-encounters';

const base: SortieLogRow = {
    eventId: 1, sortieKey: 1, ts: 1000, map: '62-3', node: 7, boss: false, kind: 'battle',
    rank: 'S', seiku: null, enemyIds: [1501, 1502], enemyIdsEscort: [], drop: null, taiha: false,
};
let seq = 0;
const row = (patch: Partial<SortieLogRow>): SortieLogRow => ({ ...base, eventId: ++seq, sortieKey: seq, ...patch });

describe('summarizeEncounters', () => {
    it('只彙整同海域同節點的一般戰鬥列，依次數與最近遭遇排序', () => {
        const rows = [
            row({ enemyFormation: 1, ts: 10 }),
            row({ enemyFormation: 1, ts: 30, enemyName: '新隊名' }),
            row({ enemyFormation: 4, ts: 50 }),
            row({ kind: 'raid' }),
            row({ catchOnly: true }),
            row({ node: 8 }),
            row({ map: '62-2' }),
        ];
        const s = summarizeEncounters(rows, { map: '62-3', node: 7, event: false, difficulty: 0 }, () => undefined);
        expect(s.runs).toBe(3);
        expect(s.difficultyScope).toBeNull();
        expect(s.patterns.map(p => [p.formation, p.count, p.lastTs, p.deckName])).toEqual([
            [1, 2, 30, '新隊名'],
            [4, 1, 50, undefined],
        ]);
    });

    it('沒有敵艦資料的列（CSV 匯入的打撈紀錄）不算一種編成，也不影響難度範圍', () => {
        const blank = row({ enemyIds: [], imported: true, enemyName: '隊名', sortieKey: 201 });
        const q = { map: '62-3', node: 7, event: false, difficulty: 0 };
        expect(summarizeEncounters([blank], q, () => undefined)).toMatchObject({ patterns: [], runs: 0 });
        expect(summarizeEncounters([blank, row({})], q, () => undefined)).toMatchObject({ runs: 1, patterns: [{ enemyIds: [1501, 1502] }] });
        expect(summarizeEncounters([blank, row({ sortieKey: 202 })], { ...q, event: true, difficulty: 3 }, k => k === 202 ? 1 : undefined))
            .toMatchObject({ runs: 1, difficultyScope: 'all' });
    });

    it('活動海域：目前難度 → 難度未詳 → 全難度依序退回', () => {
        const rows = [row({ sortieKey: 101 }), row({ sortieKey: 102 }), row({ sortieKey: 103 })];
        const diff = new Map([[101, 1], [102, undefined], [103, 2]]);
        const q = { map: '62-3', node: 7, event: true };
        expect(summarizeEncounters(rows, { ...q, difficulty: 1 }, k => diff.get(k))).toMatchObject({ runs: 1, difficultyScope: 'match' });
        expect(summarizeEncounters(rows, { ...q, difficulty: 3 }, k => diff.get(k))).toMatchObject({ runs: 1, difficultyScope: 'unknown' });
        expect(summarizeEncounters(rows.filter(r => r.sortieKey !== 102), { ...q, difficulty: 3 }, k => diff.get(k)))
            .toMatchObject({ runs: 2, difficultyScope: 'all' });
    });

    it('段數過濾以 gaugeNum 為主、gaugeAtStart.gaugeNum 為輔，沒有符合時退回全段數', () => {
        const rows = [
            row({ gaugeNum: 2 }),
            row({ gaugeAtStart: { type: 2, now: 1, max: 2, gaugeNum: 2 } }),
            row({ gaugeNum: 1 }),
            row({}),
        ];
        const q = { map: '62-3', node: 7, event: true, difficulty: 0 };
        expect(summarizeEncounters(rows, { ...q, gaugeNum: 2 }, () => undefined)).toMatchObject({ runs: 2, gaugeScope: 'match' });
        expect(summarizeEncounters(rows, { ...q, gaugeNum: 3 }, () => undefined)).toMatchObject({ runs: 4, gaugeScope: 'all' });
    });

    it('可見內容相同但 enemyIds 不同的卡片加上形態編號', () => {
        const rows = [row({ enemyIds: [1501] }), row({ enemyIds: [1501] }), row({ enemyIds: [1601] }), row({ enemyIds: [1700] })];
        const names: Record<number, string> = { 1501: '空母ヲ級', 1601: '空母ヲ級', 1700: '戦艦ル級' };
        const s = summarizeEncounters(rows, { map: '62-3', node: 7, event: false, difficulty: 0 }, () => undefined,
            p => p.enemyIds.map(id => names[id]).join());
        expect(s.patterns.map(p => [p.enemyIds[0], p.variant])).toEqual([[1501, 1], [1601, 2], [1700, undefined]]);
    });
});

describe('splitEnemyTier', () => {
    it('依艦名是否已含階級決定拆出、原樣或補上', () => {
        expect(splitEnemyTier('Standard Carrier Wo-Class Flagship', 'flagship')).toEqual({ base: 'Standard Carrier Wo-Class', tier: 'Flagship' });
        expect(splitEnemyTier('Standard Carrier Wo-Class Flagship IV', 'flagship')).toEqual({ base: 'Standard Carrier Wo-Class Flagship IV', tier: '' });
        expect(splitEnemyTier('空母ヲ級', 'elite')).toEqual({ base: '空母ヲ級', tier: 'elite' });
        expect(splitEnemyTier('駆逐イ級', '')).toEqual({ base: '駆逐イ級', tier: '' });
    });
});

describe('formatShortDate', () => {
    it('同年省略年份，跨年寫完整日期', () => {
        const now = new Date(2026, 11, 3).getTime();
        expect(formatShortDate(new Date(2026, 8, 28).getTime(), now)).toBe('9/28');
        expect(formatShortDate(new Date(2025, 8, 28).getTime(), now)).toBe('2025/09/28');
    });
});
