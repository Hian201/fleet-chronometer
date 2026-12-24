// 節點曾遇敵編成：從 db.sorties 彙整「這個海域的這個節點過去遇過哪些敵編成」。純函式，無 chrome.*／DOM。
//
// 只讀 kind === 'battle' 且非 catchOnly 的列：catchOnly 只給道具捕撈統計，raid 是基地空襲敵機，
// 不是該節點的水面敵編成；沒有敵艦資料的列（CSV 匯入的打撈紀錄）也不算。
// 活動海域依難度與量表段數過濾，資料不足時逐層退回並把範圍交給畫面標示。
import type { SortieLogRow } from './db';

export interface EncounterQuery {
    map: string;
    node: number;
    /** 活動海域才依難度與段數過濾。 */
    event: boolean;
    /** 目前難度（api_selected_rank）；0＝未知，不過濾。 */
    difficulty: number;
    /** 目前量表段數；缺席時不過濾。 */
    gaugeNum?: number;
}

export interface EncounterPattern {
    /** 敵陣形（舊列缺席＝不可考）。 */
    formation?: number;
    enemyIds: number[];
    enemyIdsEscort: number[];
    /** 最近一次遭遇的敵艦隊名。 */
    deckName?: string;
    count: number;
    lastTs: number;
    /** 同一節點內可見內容相同、enemyIds 不同的卡片編號（1 起算）；沒有撞名時缺席。 */
    variant?: number;
}

/**
 * 難度範圍：match＝目前難度；unknown＝帳單沒有難度（DB v17 前或未回港結算）；all＝其他難度都算。
 * 段數範圍：match＝目前段數；all＝同難度全段數。一般海域兩者皆為 null。
 */
export interface EncounterSummary {
    patterns: EncounterPattern[];
    runs: number;
    difficultyScope: 'match' | 'unknown' | 'all' | null;
    gaugeScope: 'match' | 'all' | null;
}

const rowGaugeNum = (row: SortieLogRow) => row.gaugeNum ?? row.gaugeAtStart?.gaugeNum;

/**
 * @param difficultyOf 以 sortieKey 查出擊帳單的難度（db.sortieBills.difficulty）；沒有帳單或沒寫難度回 undefined。
 * @param visibleKey 卡片上看得到的內容（陣形＋敵艦顯示名），用來替撞名的不同編成加上形態編號。
 */
export function summarizeEncounters(
    rows: readonly SortieLogRow[],
    query: EncounterQuery,
    difficultyOf: (sortieKey: number) => number | undefined,
    visibleKey?: (pattern: EncounterPattern) => string,
): EncounterSummary {
    let pool = rows.filter(r => r.kind === 'battle' && !r.catchOnly && r.enemyIds.length > 0 && r.map === query.map && r.node === query.node);
    let difficultyScope: EncounterSummary['difficultyScope'] = null;
    let gaugeScope: EncounterSummary['gaugeScope'] = null;
    if (query.event && pool.length) {
        if (query.difficulty > 0) {
            const match = pool.filter(r => difficultyOf(r.sortieKey) === query.difficulty);
            const unknown = pool.filter(r => difficultyOf(r.sortieKey) === undefined);
            if (match.length) { pool = match; difficultyScope = 'match'; }
            else if (unknown.length) { pool = unknown; difficultyScope = 'unknown'; }
            else difficultyScope = 'all';
        } else {
            difficultyScope = 'all';
        }
        if (query.gaugeNum !== undefined) {
            const match = pool.filter(r => rowGaugeNum(r) === query.gaugeNum);
            if (match.length) { pool = match; gaugeScope = 'match'; }
            else gaugeScope = 'all';
        }
    }

    const groups = new Map<string, EncounterPattern>();
    for (const row of pool) {
        const key = `${row.enemyFormation ?? ''}|${row.enemyIds.join(',')}|${row.enemyIdsEscort.join(',')}`;
        const hit = groups.get(key);
        if (!hit) {
            groups.set(key, {
                ...(row.enemyFormation === undefined ? {} : { formation: row.enemyFormation }),
                enemyIds: [...row.enemyIds],
                enemyIdsEscort: [...row.enemyIdsEscort],
                ...(row.enemyName ? { deckName: row.enemyName } : {}),
                count: 1,
                lastTs: row.ts,
            });
            continue;
        }
        hit.count++;
        if (row.ts > hit.lastTs) {
            hit.lastTs = row.ts;
            if (row.enemyName) hit.deckName = row.enemyName;
        }
    }
    const patterns = [...groups.values()].sort((a, b) => b.count - a.count || b.lastTs - a.lastTs);

    if (visibleKey) {
        const byVisible = new Map<string, EncounterPattern[]>();
        for (const p of patterns) {
            const k = visibleKey(p);
            byVisible.set(k, [...(byVisible.get(k) ?? []), p]);
        }
        for (const same of byVisible.values()) {
            if (same.length > 1) same.forEach((p, i) => { p.variant = i + 1; });
        }
    }
    return { patterns, runs: pool.length, difficultyScope, gaugeScope };
}

/**
 * 深海棲艦名與階級後綴的顯示拆分：
 * - 名字剛好以階級結尾（英文 "… Wo-Class Flagship"）→ 拆出尾端，畫面上單獨釘住；
 * - 名字中段已含階級（"… Flagship IV"）→ 原樣顯示，不重複接；
 * - 名字不含階級（中日文）→ 補在尾端。
 */
export function splitEnemyTier(name: string, tier: string): { base: string; tier: string } {
    if (!tier) return { base: name, tier: '' };
    const tail = name.match(new RegExp(`\\s+(${tier})$`, 'i'));
    if (tail?.index !== undefined) return { base: name.slice(0, tail.index).trimEnd(), tier: tail[1] };
    if (new RegExp(`\\b${tier}\\b`, 'i').test(name)) return { base: name, tier: '' };
    return { base: name, tier };
}
