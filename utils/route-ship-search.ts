// 常規導航的艦名搜尋：輸入艦名（台灣華語／日文／英文皆可），列出會掉這艘艦、或會出現這種深海棲艦的海域與節點 —— 純函式。
import { shipMatchesQuery } from './name-search';
import { searchKey } from './search-key';
import { DROP_SHIP_JA, ROUTE_NODES } from './route-nodes-data';

export interface DropHit {
    map: string;
    node: string;
    /** 期間限定掉落（否則是較難撈到的常駐掉落）。 */
    limited: boolean;
}

export interface DropMatch {
    /** 艦船 master id（未改造形態）。 */
    id: number;
    hits: DropHit[];
}

export interface EnemyMatch {
    /** 深海棲艦 master id（同名中最小者；elite／flagship 與各變體歸為一種）。 */
    id: number;
    /** 出現的海域（1-1～7-5 順序）與該海域的節點（字母順序）。 */
    maps: { map: string; nodes: string[] }[];
}

/** 收錄的掉落艦：id → 掉落地點（海域依 1-1～7-5 順序、節點依字母順序）。 */
function dropIndex(): Map<number, DropHit[]> {
    const index = new Map<number, DropHit[]>();
    for (const [map, nodes] of Object.entries(ROUTE_NODES)) {
        for (const [node, info] of Object.entries(nodes)) {
            for (const [ids, limited] of [[info.rare ?? [], false], [info.limited ?? [], true]] as const) {
                for (const id of ids) (index.get(id) ?? index.set(id, []).get(id)!).push({ map, node, limited });
            }
        }
    }
    return index;
}

/** 出現的深海棲艦：id → 海域 → 節點。 */
function enemyIndex(): Map<number, Map<string, string[]>> {
    const index = new Map<number, Map<string, string[]>>();
    for (const [map, nodes] of Object.entries(ROUTE_NODES)) {
        for (const [node, info] of Object.entries(nodes)) {
            for (const id of info.enemies ?? []) {
                const maps = index.get(id) ?? index.set(id, new Map()).get(id)!;
                (maps.get(map) ?? maps.set(map, []).get(map)!).push(node);
            }
        }
    }
    return index;
}

let drops: Map<number, DropHit[]> | null = null;
let enemies: Map<number, Map<string, string[]>> | null = null;

/** 名稱符合關鍵字的掉落艦，依艦船 id 排序；正規化後為空（空白、只有標點）回傳空陣列。 */
export function findDrops(query: string): DropMatch[] {
    if (!searchKey(query)) return [];
    drops ??= dropIndex();
    return [...drops].filter(([id]) => shipMatchesQuery(id, query, DROP_SHIP_JA[id]))
        .sort(([a], [b]) => a - b)
        .map(([id, hits]) => ({ id, hits }));
}

/** 名稱符合關鍵字的深海棲艦（日文名走共用索引 utils/name-search-data.ts），依 id 排序；空關鍵字同 findDrops。 */
export function findEnemies(query: string): EnemyMatch[] {
    if (!searchKey(query)) return [];
    enemies ??= enemyIndex();
    return [...enemies].filter(([id]) => shipMatchesQuery(id, query))
        .sort(([a], [b]) => a - b)
        .map(([id, maps]) => ({ id, maps: [...maps].map(([map, nodes]) => ({ map, nodes: nodes.sort() })) }));
}
