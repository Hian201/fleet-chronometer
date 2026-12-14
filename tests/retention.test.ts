import { describe, expect, it } from 'vitest';
import type { ReplayRow, ShipObtainedRow, SortieLogRow } from '../utils/db';
import {
    computePrunableKeys,
    DEFAULT_RETENTION,
    newShipSortieKeys,
    planRetention,
    prunableSortieKeys,
    type RetentionConfig,
} from '../utils/retention';

const DAY = 86_400_000;

function sortie(overrides: Partial<SortieLogRow> & Pick<SortieLogRow, 'eventId' | 'sortieKey'>): SortieLogRow {
    return {
        ts: overrides.eventId,
        map: '1-1',
        node: 1,
        boss: false,
        kind: 'battle',
        rank: 'S',
        seiku: null,
        enemyIds: [],
        enemyIdsEscort: [],
        drop: null,
        taiha: false,
        ...overrides,
    };
}

function obtained(overrides: Partial<ShipObtainedRow> & Pick<ShipObtainedRow, 'id' | 'mst'>): ShipObtainedRow {
    return { obtainedTs: null, source: null, ...overrides };
}

function replay(sortieKey: number, ts: number, overrides: Partial<ReplayRow> = {}): ReplayRow {
    return {
        sortieKey,
        ts,
        world: 1,
        mapnum: 1,
        diff: 0,
        combined: 0,
        fleetnum: 1,
        fleet1: [],
        fleet2: [],
        battles: [],
        ...overrides,
    };
}

// 測試用的基礎形態：124／125 同一條艦線（鈴谷／鈴谷改），其餘原樣。
const baseOf = (mst: number | undefined) => mst == null || mst <= 0 ? null : mst === 125 ? 124 : mst;

describe('newShipSortieKeys', () => {
    it('有 dropNew 的列直接照用，拆解後再撈到也保護；缺欄位的舊列以艦線第一次入手推算', () => {
        const keys = newShipSortieKeys([
            sortie({ eventId: 30, sortieKey: 3, dropMst: 124, dropNew: true }),
            sortie({ eventId: 40, sortieKey: 4, dropMst: 124, dropNew: false }),
            sortie({ eventId: 20, sortieKey: 2, dropMst: 600 }),
        ], [obtained({ id: 101, mst: 600, source: 'auto', obtainedTs: 21, observedEventId: 21 })], baseOf);

        expect([...keys].sort()).toEqual([2, 3]);
    });

    it('舊列以艦線比對：當時已有改造形態，撈到本體不算新船', () => {
        const keys = newShipSortieKeys(
            [sortie({ eventId: 20, sortieKey: 2, dropMst: 124 })],
            [
                obtained({ id: 101, mst: 125, source: null }),
                obtained({ id: 102, mst: 124, source: 'auto', obtainedTs: 21, observedEventId: 21 }),
            ],
            baseOf,
        );

        expect([...keys]).toEqual([]);
    });

    it('同一場出擊任一筆掉落是新船，就保護整場', () => {
        const keys = newShipSortieKeys([
            sortie({ eventId: 20, sortieKey: 2, dropMst: 124, dropNew: false }),
            sortie({ eventId: 21, sortieKey: 2, dropMst: 600, dropNew: true }),
        ], [], baseOf);

        expect([...keys]).toEqual([2]);
    });

    it('基地空襲與只統計道具的列不參與', () => {
        const keys = newShipSortieKeys([
            sortie({ eventId: 20, sortieKey: 2, dropMst: 124, dropNew: true, kind: 'raid' }),
            sortie({ eventId: 30, sortieKey: 3, dropMst: 124, dropNew: true, catchOnly: true }),
        ], [], baseOf);

        expect([...keys]).toEqual([]);
    });
});

describe('planRetention', () => {
    it('維持既有保護理由優先序、最近天數、保底場數與裁剪政策', () => {
        const now = 200 * DAY;
        const replays = [
            replay(1, now - 100 * DAY, { pinned: true }),
            replay(2, now - 100 * DAY),
            replay(3, now - 100 * DAY),
            replay(4, now - 100 * DAY, { diff: 2 }),
            replay(5, now - 100 * DAY, { mapnum: 5 }),
            replay(6, now - DAY),
            replay(7, now - 70 * DAY),
            replay(8, now - 60 * DAY),
        ];
        const sorties = [
            sortie({ eventId: 20, sortieKey: 2, dropMst: 124 }),
            sortie({ eventId: 30, sortieKey: 3, cleared: true }),
            sortie({ eventId: 40, sortieKey: 4, boss: true }),
        ];
        const observations = [
            obtained({ id: 101, mst: 124, source: 'auto', obtainedTs: 21, observedEventId: 21 }),
        ];
        const cfg: RetentionConfig = { ...DEFAULT_RETENTION, keepRecentCount: 2 };

        const decisions = planRetention(replays, sorties, observations, baseOf, new Set(['1-5']), cfg, now);
        const byKey = new Map(decisions.map(decision => [decision.sortieKey, decision]));

        expect(byKey.get(1)).toMatchObject({ keep: true, reason: 'pinned' });
        expect(byKey.get(2)).toMatchObject({ keep: true, reason: 'newShip' });
        expect(byKey.get(3)).toMatchObject({ keep: true, reason: 'cleared' });
        expect(byKey.get(4)).toMatchObject({ keep: true, reason: 'eventBoss' });
        expect(byKey.get(5)).toMatchObject({ keep: true, reason: 'uncleared' });
        expect(byKey.get(6)).toMatchObject({ keep: true, reason: 'recent' });
        expect(byKey.get(7)).toEqual({ sortieKey: 7, keep: false, reason: null });
        expect(byKey.get(8)).toMatchObject({ keep: true, reason: 'recent' });
    });

    it('舊 sortie／舊 backup row 缺少新欄位時可讀取，但不給 newShip', () => {
        const oldSortie = sortie({ eventId: 20, sortieKey: 2, drop: '鈴谷' });
        const oldObservation = obtained({ id: 101, mst: 124, source: 'auto' });
        const cfg = { ...DEFAULT_RETENTION, keepRecentDays: 0, keepRecentCount: 0 };

        expect(planRetention(
            [replay(2, 1)],
            [oldSortie],
            [oldObservation],
            baseOf,
            new Set(),
            cfg,
            100 * DAY,
        )).toEqual([{ sortieKey: 2, keep: false, reason: null }]);
    });

    it('prunableSortieKeys／computePrunableKeys：釘選後不再出現在可刪清單', () => {
        const now = 200 * DAY;
        const cfg = { ...DEFAULT_RETENTION, keepRecentDays: 0, keepRecentCount: 0 };
        const sorties: SortieLogRow[] = [];
        const obtainedRows: ShipObtainedRow[] = [];
        const uncleared = new Set<string>();

        const before = computePrunableKeys(
            [replay(7, now - 70 * DAY), replay(8, now - 60 * DAY)],
            sorties, obtainedRows, baseOf, uncleared, cfg, now,
        );
        expect(before.sort()).toEqual([7, 8]);
        expect(prunableSortieKeys(planRetention(
            [replay(7, now - 70 * DAY), replay(8, now - 60 * DAY)],
            sorties, obtainedRows, baseOf, uncleared, cfg, now,
        )).sort()).toEqual([7, 8]);

        // 模擬確認框期間另一分頁釘選 sortieKey=7
        const afterPin = computePrunableKeys(
            [replay(7, now - 70 * DAY, { pinned: true }), replay(8, now - 60 * DAY)],
            sorties, obtainedRows, baseOf, uncleared, cfg, now,
        );
        expect(afterPin).toEqual([8]);
    });
});
