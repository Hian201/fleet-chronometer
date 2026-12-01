// 離線全表自檢與 ElectronicObserver V2 交叉稽核工具。
//
//   npx vite-node --config vitest.config.ts tools/quest-goal/audit-eo.ts           # 有快取讀快取，無快取抓固定 commit
//   npx vite-node --config vitest.config.ts tools/quest-goal/audit-eo.ts --offline # 只讀快取（不連網）
//
// EO 資料僅作第二份校對來源，列出差異供人工依遊戲日文原文與實測裁決，絕不自動匯入。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUEST_CATALOG, QUEST_CATALOG_BY_NO } from '../../utils/quest-flow';
import { WIKI_QUEST_GRAPH_RAW } from '../../utils/quest-graph-data';
import { QUEST_GOAL_RAW } from '../../utils/quest-goal-data';
import { QUEST_GOAL_LOCAL } from '../../utils/quest-goal-local';
import { questGoalFor } from '../../utils/quest-goals';
import { questPrepDef } from '../../utils/quest-prep';

export const EO_DATA_COMMIT = 'd3c6a7d998198b0bc52e0196ff5067dd35c03137';

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = resolve(here, '.cache');
const trackersCache = resolve(cacheDir, `eo-trackers-v2-${EO_DATA_COMMIT.slice(0, 12)}.json`);
const metadataCache = resolve(cacheDir, `eo-metadata-${EO_DATA_COMMIT.slice(0, 12)}.json`);

const TRACKERS_URL = `https://raw.githubusercontent.com/ElectronicObserverEN/Data/${EO_DATA_COMMIT}/Data/QuestTrackersV2.json`;
const METADATA_URL = `https://raw.githubusercontent.com/ElectronicObserverEN/Data/${EO_DATA_COMMIT}/Data/QuestsMetadata.json`;

interface EoMetadataRow { id: number; resetType: number }
interface EoConditionNode {
    type: number;
    Operator?: number;
    Conditions?: EoConditionNode[];
    Condition?: EoConditionNode;
    Id?: number;
    Remodel?: number;
    ShipType?: number;
    ShipClass?: number;
    Positions?: number[];
    Count?: number;
    Reference?: string;
    Nationality?: number;
}
interface EoTracker {
    QuestId: number;
    Tasks: Array<Record<string, unknown>>;
    Conditions?: { Definitions?: Array<{ Name: string; Condition: EoConditionNode }>; Condition?: EoConditionNode };
}

async function loadJson<T>(cachePath: string, url: string, offline: boolean): Promise<T> {
    if (existsSync(cachePath)) return JSON.parse(readFileSync(cachePath, 'utf8').replace(/^\uFEFF/, '')) as T;
    if (offline) throw new Error(`找不到快取：${cachePath}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`抓取失敗（HTTP ${res.status}）：${url}`);
    const text = await res.text();
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(cachePath, text, 'utf8');
    return JSON.parse(text.replace(/^\uFEFF/, '')) as T;
}

/** 判斷 EO 條件樹是否含「複合 OR 分支」（OR 下含非純單艦／單艦種／單艦級的條件，如群組 AND 或數量比較）。 */
function hasCompoundOr(node: EoConditionNode | undefined): boolean {
    if (!node) return false;
    if (node.type === 0 && node.Operator === 1 && node.Conditions?.length) {
        if (node.Conditions.some(child => child.type === 0 || child.type === 6 || child.type === 7)) return true;
    }
    if (node.Conditions?.some(child => hasCompoundOr(child))) return true;
    if (node.Condition && hasCompoundOr(node.Condition)) return true;
    return false;
}

/** 判斷 EO 條件樹是否含「固定計數（Operator === 2，等於）」或「否定（type === 1）」。 */
function hasExactOrNegation(node: EoConditionNode | undefined): boolean {
    if (!node) return false;
    if (node.type === 1) return true;
    if (node.type === 7 && node.Operator !== undefined && node.Operator !== 0) return true;
    if (node.Conditions?.some(child => hasExactOrNegation(child))) return true;
    if (node.Condition && hasExactOrNegation(node.Condition)) return true;
    return false;
}

function summarizeEoTasks(tasks: Array<Record<string, unknown>>): string {
    return tasks.map(t => {
        if (t.type === 1 || t.type === 3) return `sortie(${(t.Map as any)?.Display ?? '?'}:rank${t.Rank}x${t.Count})`;
        if (t.type === 2) return `mission(${t.ExpeditionId}x${t.Count})`;
        if (t.type === 4) return `reach(${(t.Map as any)?.Display ?? '?'}x${t.Count})`;
        if (t.type === 5) return `mapClear(${(t.Map as any)?.Display ?? '?'})`;
        if (t.type === 6) return `practice(rank${t.Rank}x${t.Count})`;
        if (t.type === 7) return `scrapId(${t.Id}x${t.Count})`;
        if (t.type === 8) return `scrapCat(${t.Category}x${t.Count})`;
        if (t.type === 9) return `scrapCard(${t.CardType}x${t.Count})`;
        if (t.type === 10) return `scrapIcon(${t.IconType}x${t.Count})`;
        return `type${t.type}(x${t.Count})`;
    }).join(', ');
}

function labelOf(no: number): string {
    const cat = QUEST_CATALOG_BY_NO.get(no);
    const code = cat?.wikiIds[0] ?? '-';
    return `${no} [${code}] ${cat?.name ?? '(目錄未收錄)'}`;
}

async function main() {
    const offline = process.argv.includes('--offline');
    const trackers = await loadJson<EoTracker[]>(trackersCache, TRACKERS_URL, offline);
    const metadata = await loadJson<EoMetadataRow[]>(metadataCache, METADATA_URL, offline);
    const eoById = new Map(trackers.map(item => [item.QuestId, item]));
    const eoResetById = new Map(metadata.map(item => [item.id, item.resetType]));
    const wikiPeriodById = new Map<number, string>(
        (WIKI_QUEST_GRAPH_RAW as readonly (readonly unknown[])[]).map(row => [Number(row[0]), String(row[4])]),
    );

    console.log(`=== 離線全表與 EO V2 交叉稽核（EO commit ${EO_DATA_COMMIT.slice(0, 12)}）===`);
    console.log(`EO V2 追蹤器：${trackers.length} 筆；EO Metadata：${metadata.length} 筆；本專案條件表：${Object.keys(QUEST_GOAL_RAW).length} 筆\n`);

    // 1. 本日中定期演習缺少每日歸零
    console.log('## 1. 「本日中」定期演習缺少 resetInterval: 1');
    const missingDailyReset: number[] = [];
    for (const q of QUEST_CATALOG) {
        if (!/(本日中|今日中|同日中)/.test(q.detail || '')) continue;
        if (q.period === 'daily' || q.limited) continue;
        const effective = questGoalFor(q.apiNo, q.name);
        if (!effective) continue;
        if (effective.resetInterval !== 1) {
            missingDailyReset.push(q.apiNo);
            const eoReset = eoResetById.get(q.apiNo);
            console.log(`  - ${labelOf(q.apiNo)} | period=${q.period} | EO resetType=${eoReset ?? '無'}`);
        }
    }
    console.log(`  小計：${missingDailyReset.length} 筆\n`);

    // 2. 季節大演習條件缺漏
    console.log('## 2. 季節大演習條件缺漏');
    for (const no of [313, 314, 315, 326]) {
        const effective = questGoalFor(no, QUEST_CATALOG_BY_NO.get(no)?.name);
        const eo = eoById.get(no);
        console.log(`  - ${labelOf(no)} | 本專案=${effective ? `有(resetInterval=${effective.resetInterval ?? '無'})` : '缺漏'} | EO=${eo ? summarizeEoTasks(eo.Tasks) : '無'}`);
    }
    console.log('');

    // 3. 名單長度等於需求艘數（可能可用重複艦頂替）
    console.log('## 3. 名單長度等於需求艘數候選（escortshipId / escortshipIdAll 單條目）');
    const fullListCandidates: number[] = [];
    for (const [key, raw] of Object.entries(QUEST_GOAL_RAW)) {
        const no = Number(key);
        const hitEntries: string[] = [];
        for (const [sk, sv] of Object.entries(raw)) {
            if (!sv || typeof sv !== 'object') continue;
            const sub = sv as Record<string, unknown>;
            for (const field of ['escortshipId', 'escortshipIdAll'] as const) {
                const entries = sub[field];
                if (!Array.isArray(entries)) continue;
                for (const entry of entries) {
                    if (Array.isArray(entry) && Array.isArray(entry[0]) && entry[0].length > 1 && entry[0].length === entry[1]) {
                        hitEntries.push(`${sk}.${field}=${JSON.stringify(entry)}`);
                    }
                }
            }
        }
        if (hitEntries.length) {
            fullListCandidates.push(no);
            const eo = eoById.get(no);
            console.log(`  - ${labelOf(no)} | ${hitEntries[0]} | EO=${eo?.Conditions?.Condition ? JSON.stringify(eo.Conditions.Condition) : '無'}`);
        }
    }
    console.log(`  小計：${fullListCandidates.length} 筆\n`);

    // 4. 目錄週期與 wiki 單發矛盾
    console.log('## 4. 目錄週期與 wiki 開放關係週期矛盾');
    let periodMismatchCount = 0;
    for (const q of QUEST_CATALOG) {
        const wp = wikiPeriodById.get(q.apiNo);
        if (wp && wp !== q.period) {
            periodMismatchCount++;
            console.log(`  - ${labelOf(q.apiNo)} | 目錄=${q.period}(apiType=${q.apiType}) | wiki=${wp}`);
        }
    }
    console.log(`  小計：${periodMismatchCount} 筆\n`);

    // 5. 多分支編成候選（按目錄出擊／演習分類及原文含 または 收錄，再併入 EO V2 複合 OR／精確人數）
    console.log('## 5. 多分支編成候選（出擊／演習含 または，及 EO 複合 OR／精確人數）');
    const branchCandidates = new Set<number>();
    for (const q of QUEST_CATALOG) {
        if (q.category !== 'sortie' && q.category !== 'practice') continue;
        if (!/(または|もしくは|あるいは)/.test(q.detail || '')) continue;
        branchCandidates.add(q.apiNo);
    }
    for (const tracker of trackers) {
        if (hasCompoundOr(tracker.Conditions?.Condition) || hasExactOrNegation(tracker.Conditions?.Condition)) {
            branchCandidates.add(tracker.QuestId);
        }
    }
    const sortedBranches = [...branchCandidates].sort((a, b) => a - b);
    for (const no of sortedBranches) {
        const cat = QUEST_CATALOG_BY_NO.get(no);
        const eo = eoById.get(no);
        const raw = QUEST_GOAL_LOCAL[no]?.goal ?? QUEST_GOAL_RAW[String(no)];
        const events = raw
            ? [...new Set(Object.keys(raw).filter(k => !['type', 'fuzzy', 'resetInterval'].includes(k)).map(k => k.split('@')[0]))]
            : [];
        const tags: string[] = [];
        if (cat?.limited) tags.push('期間限定');
        if (/(または|もしくは|あるいは)/.test(cat?.detail || '')) tags.push('含または');
        if (!raw) tags.push('無條件表');
        else if (events.some(ev => ev === 'reach_mapcell')) tags.push('含reach_mapcell');
        if (hasCompoundOr(eo?.Conditions?.Condition)) tags.push('EO複合OR');
        if (hasExactOrNegation(eo?.Conditions?.Condition)) tags.push('EO精確/否定');
        console.log(`  - ${labelOf(no)} [${tags.join(', ')}]`);
        if (hasCompoundOr(eo?.Conditions?.Condition) || hasExactOrNegation(eo?.Conditions?.Condition)) {
            console.log(`      原文：${cat?.detail ?? ''}`);
            console.log(`      現行：${JSON.stringify(raw ?? null)}`);
            console.log(`      EO ：${JSON.stringify(eo?.Conditions?.Condition ?? null)}`);
        }
    }
    console.log(`  小計：${sortedBranches.length} 筆\n`);

    // 6. EO 有追蹤器但本專案缺少條件表與準備表（含廢棄與工廠）
    console.log('## 6. EO V2 有定義、本專案無條件或僅部分涵蓋的任務（優先檢查廢棄／工廠漏項）');
    let missingCount = 0;
    for (const tracker of trackers) {
        const no = tracker.QuestId;
        const cat = QUEST_CATALOG_BY_NO.get(no);
        const goal = questGoalFor(no, cat?.name);
        const prep = questPrepDef(no);
        if (!goal && !prep) {
            missingCount++;
            console.log(`  - [全缺] ${labelOf(no)} | limited=${cat?.limited ?? '?'} | EO=${summarizeEoTasks(tracker.Tasks)}`);
        } else if (!goal && prep) {
            console.log(`  - [有prep無goal] ${labelOf(no)} | prep.kind=${prep.kind} | EO=${summarizeEoTasks(tracker.Tasks)}`);
        } else if (goal && !prep && tracker.Tasks.some(t => [7, 8, 9, 10].includes(Number(t.type)))) {
            console.log(`  - [有goal無prep(廢棄)] ${labelOf(no)} | EO=${summarizeEoTasks(tracker.Tasks)}`);
        }
    }
    console.log(`  全缺小計：${missingCount} 筆`);
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
