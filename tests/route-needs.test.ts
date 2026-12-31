import { describe, expect, it } from 'vitest';
import { MAP_SPOTS } from '../utils/map-spots';
import { DROP_SHIP_JA, ROUTE_ITEMS, ROUTE_NODES } from '../utils/route-nodes-data';
import { SHIP_NAMES } from '../utils/gamedata-names';
import { SHIP_JA } from '../utils/name-search-data';
import { findDrops, findEnemies } from '../utils/route-ship-search';
import { airLines, losNeeds, losThresholds, nodeAir, routeAir } from '../utils/route-needs';
import { ROUTE_RULES } from '../utils/route-rules-data';
import { suggestionFleet, type SuggestShip } from '../utils/route-suggest';

describe('制空線', () => {
    it('優勢＝敵 ×1.5 進位、確保＝敵 ×3（wikiwiki 敵編成表 5-4 P／G 的數值）', () => {
        expect(airLines(93)).toEqual({ superiority: 140, supremacy: 279 });
        expect(airLines(206)).toEqual({ superiority: 309, supremacy: 618 });
    });

    it('產生物的節點都在地圖上，制空值為正且由小到大', () => {
        for (const [map, nodes] of Object.entries(ROUTE_NODES)) {
            expect(MAP_SPOTS[map], map).toBeDefined();
            expect(ROUTE_ITEMS[map], map).toBeDefined();
            for (const [node, info] of Object.entries(nodes)) {
                expect(MAP_SPOTS[map].spots[node], `${map} ${node}`).toBeDefined();
                const list = info.air ?? [];
                expect([...list].sort((a, b) => a - b)).toEqual(list);
                expect(list.every((v) => Number.isInteger(v) && v > 0)).toBe(true);
                if (info.exp) expect(info.exp[0]).toBeLessThanOrEqual(info.exp[1]);
                // 掉落艦都有日文原名可回退
                for (const id of [...info.rare ?? [], ...info.limited ?? []]) expect(DROP_SHIP_JA[id], `${map} ${node} ${id}`).toBeDefined();
            }
        }
    });

    it('5-4 節點資料：夜戰點、經驗值範圍、王點的稀有與期間限定掉落', () => {
        const nodes = ROUTE_NODES['5-4'];
        expect(nodes.J.kinds).toEqual(['night']);
        expect(nodes.P.exp).toEqual([510, 550]);
        expect(nodes.P.rare).toContain(123); // 衣笠
        expect(nodes.P.limited?.length).toBeGreaterThan(0);
        expect(ROUTE_NODES['6-5'].M.radius).toBe(5);
    });

    it('期間限定掉落補充表：寫入 Boss 點，艦名搜尋找得到', () => {
        expect(ROUTE_NODES['1-1'].C.limited).toEqual(expect.arrayContaining([132, 453, 540])); // 秋雲、風雲、対馬
        expect(ROUTE_NODES['1-3'].J.limited).toEqual(expect.arrayContaining([181, 186, 922])); // 天津風、時津風、稲木
        expect(ROUTE_NODES['1-4'].L.limited).toEqual(expect.arrayContaining([924, 898])); // Nevada、第二十二号海防艦
        expect(ROUTE_NODES['1-4'].L.limited).not.toContain(962); // Mogador：12/27 維護後沒有回報
        expect(findDrops('Valiant').flatMap(match => match.hits)).toContainEqual({ map: '2-4', node: 'P', limited: true });
        expect(ROUTE_NODES['3-3'].M.limited).toContain(999); // Eidsvold
        expect(findDrops('Eidsvold').find(match => match.id === 999)?.hits).toContainEqual({ map: '3-3', node: 'M', limited: true });
        expect(ROUTE_NODES['4-5'].T.limited).toContain(1055); // Béarn
        expect(findDrops('Béarn').find(match => match.id === 1055)?.hits).toContainEqual({ map: '4-5', node: 'T', limited: true });
    });

    it('節點取各編成最高的敵制空值；沒有敵機的點為 null', () => {
        expect(nodeAir('5-4', 'P')).toMatchObject({ enemy: 93, superiority: 140, supremacy: 279 });
        expect(nodeAir('5-4', 'A')).toBeNull();
    });

    it('路線取最高的點', () => {
        expect(routeAir('5-4', ['A', 'G', 'P'])).toMatchObject({ node: 'G', enemy: 206 });
        expect(routeAir('5-4', ['A', 'B'])).toBeNull();
    });
});

describe('索敵需求', () => {
    // 高速戦艦2航巡2駆逐2（高速統一，非高速+）：5-4 經 M 到 P，M 的索敵門檻（係數 2）是 45
    const ship = (stype: number, soku = 10): SuggestShip => ({ stype, soku });
    const fleet = (soku: number) => suggestionFleet([ship(8, soku), ship(8, soku), ship(6, soku), ship(6, soku), ship(2, soku), ship(2, soku)], { 2: 30 });

    it('收集規則裡的門檻', () => {
        expect(losThresholds(ROUTE_RULES['5-4']).get(2)).toEqual([41, 45, 56, 60]);
        expect(losThresholds(ROUTE_RULES['1-1']).size).toBe(0);
    });

    it('只改變索敵推算：到王需要 45，並帶出目前值', () => {
        const needs = losNeeds('5-4', ROUTE_RULES['5-4'], fleet(10), null);
        expect(needs.get('P')).toEqual([{ cn: 2, need: 45, reach: 'sure', current: 30 }]);
        // 索敵不足時才會去的點不算需求
        expect(needs.has('O')).toBe(false);
    });

    it('能動分岐取玩家最有利的一側：5-5 F 選 D 經 O 到王只需 66，不受 J 側 P 的 80 影響', () => {
        const fleet55 = suggestionFleet([ship(9, 5), ship(9, 5), ship(5), ship(5), ship(2), ship(2)], { 2: 30 });
        expect(losNeeds('5-5', ROUTE_RULES['5-5'], fleet55, null).get('S')).toEqual([{ cn: 2, need: 66, reach: 'sure', current: 30 }]);
    });

    it('隨機分岐造成的「可能到達」帶出分岐點：6-1 潜水艦4 到 K 需要 36，之後看 G 的隨機', () => {
        const ss = suggestionFleet([ship(13), ship(13), ship(13), ship(13)], { 4: 20 });
        expect(losNeeds('6-1', ROUTE_RULES['6-1'], ss, null).get('K')).toEqual([{ cn: 4, need: 36, reach: 'possible', current: 20, random: ['G'] }]);
    });

    it('高速+統一在 M 直接到王，不需要索敵', () => {
        const needs = losNeeds('5-4', ROUTE_RULES['5-4'], fleet(15), null);
        expect(needs.has('P')).toBe(false);
    });
});

describe('稀有掉落搜尋', () => {
    it('任何語言都找得到同一艘：矢矧（6-2 王點 K 的稀有掉落）', () => {
        for (const q of ['yahagi', '矢矧', 'やはぎ', 'ヤハギ']) {
            const found = findDrops(q);
            expect(found.map((m) => m.id), q).toEqual([139]);
            expect(found[0].hits).toContainEqual({ map: '6-2', node: 'K', limited: false });
        }
    });

    it('期間限定掉落標 limited；空關鍵字與找不到時回傳空陣列', () => {
        const ariake = findDrops('有明');
        expect(ariake[0].hits).toContainEqual({ map: '5-4', node: 'P', limited: true });
        expect(findDrops('  ')).toEqual([]);
        expect(findDrops('-・')).toEqual([]);
        expect(findDrops('不存在的艦')).toEqual([]);
    });
});

describe('敵艦搜尋', () => {
    const enemyIds = [...new Set(Object.values(ROUTE_NODES).flatMap((nodes) => Object.values(nodes).flatMap((n) => n.enemies ?? [])))];

    it('常規海域出現的深海棲艦都有日文與英文名稱，華語不翻譯（顯示日文原名）', () => {
        expect(enemyIds.length).toBeGreaterThan(40);
        for (const id of enemyIds) {
            expect(id, String(id)).toBeGreaterThanOrEqual(1500);
            expect(SHIP_NAMES[id]?.['zh-TW'], String(id)).toBeUndefined();
            expect(SHIP_NAMES[id]?.en, String(id)).toBeTruthy();
            expect(SHIP_JA[id]?.[0], String(id)).toBeTruthy();
        }
    });

    it('任何語言都找得到同一種：駆逐イ級（1-1 A），elite／flagship 歸為一種', () => {
        for (const q of ['駆逐イ級', '駆逐い級', 'Destroyer I-Class']) {
            const found = findEnemies(q);
            expect(found[0]?.id, q).toBe(1501);
            expect(found[0].maps[0]).toEqual({ map: '1-1', nodes: expect.arrayContaining(['A']) });
        }
        // elite／flagship 不另列：ヲ級只有「空母ヲ級」「空母ヲ級改」兩種
        expect(findEnemies('ヲ級').map((m) => SHIP_JA[m.id][0])).toEqual(['空母ヲ級', '空母ヲ級改']);
        expect(findEnemies('-・')).toEqual([]);
        expect(findEnemies('不存在的艦')).toEqual([]);
    });
});
