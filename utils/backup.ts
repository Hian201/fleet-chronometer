// 可攜式備份格式與還原核心。此檔刻意不依賴 DOM，讓格式邊界與 Dexie transaction
// 可用 fake-indexeddb 獨立測試；overview 的 backup 分區只負責檔案與畫面互動。
// 任務導覽釘選經 quest-flow-prefs 讀寫 localStorage；無 storage 的測試環境視為空白名單。
import type {
    BackupRestoreMetaRow, DatabaseMetaRow, EventPlanRow, ExpeditionRow, FactoryLogRow, GoalRow, ItemUseRow, KcDb,
    MaterialUseRow, QuestObservedRow, QuestSeenRow, ReplayRow, ReplayShip, ReplaySupportShip, ResourceMarkRow, ResourceRow,
    ShipObtainedRow, SnapshotRow, SortieBillRow, SortieLogRow, WantedRow,
} from './db';
import { ALARM_SCHEDULE_META_KEY } from './alarm-schedule';
import { borrowEventId } from './event-id-borrow';
import { containsApiToken, isPlainObject } from './plain-object';
import type { SenkaTarget } from './senka-calibration';
import { isSenkaTargetRank, loadSenkaTarget, saveSenkaTarget } from './senka-prefs';
import {
    isAlignedRankingPublishedAt, isSenkaFinalTier, isSenkaMonthKey, senkaCutoffKey, senkaSelfKey,
    type SenkaMonthRow, type SenkaRankingRow,
} from './senka-store';
import { STOCKPILE_GOAL_KEY, isStockpileDate } from './stockpile';
import {
    applyQuestFlowBackupPrefs, hasQuestFlowBackupPrefs, readQuestFlowBackupPrefs,
    type QuestFlowBackupPrefs,
} from './quest-flow-prefs';
import { loadExcludeCatch, loadExcludedMaps, normalizeExcludedMap, saveExcludeCatch, saveExcludedMaps } from './sortie-exclude';
import { loadImprovePins, saveImprovePins } from './improve-pins';

// v4 在 restore envelope 新增 eventPlans（活動作戰板）。
// v5 再新增 resources／resourceMarks（資源紀錄的時間序列與活動特殊時間點）——這兩張表
// **不可能重新產生**（餘額歷史只存在於當初收到的封包裡，events 早被裁剪），不進備份等於
// 每次重裝就歸零，那份序列的價值正是長期連續，故必須帶。
//
// v6 起預設只輸出一個 full envelope：出擊摘要和原始戰鬥封包必須一起回來，否則「還原」
// 後出擊卡雖在、展開內容卻不在，對使用者不是完整還原。v1 legacy-full／v2–v5 split
// 仍可匯入；只有 UI 不再產生拆分檔。
//
// v7 在 full envelope 新增 questObserved（本機觀測到的任務領獎）。raw events 不進備份，
// 裁剪後也無法從 snapshot 重建，不帶就等於重裝後任務導覽失去「這期已經領過」的證據。
//
// v8 在 full envelope 新增 questSeen（本機觀測到出現在任務清單的任務）。同理無法從 snapshot
// 重建；不帶就等於重裝後要重開任務清單或逐項手動標記，才找得回單發前置已完成的推論。
// v7 以前的檔案沒有這張表，照常匯入、表保持空白。v8 同時新增選填的 sortieExclude
// （出擊紀錄「不記錄的海域」），缺席時還原不碰本機設定。
//
// v9 在 full envelope 新增 goals（玩家在「目標規劃」設定的目標）。這是玩家自己輸入的資料，
// 無法從任何封包重建。v8 以前的檔案沒有這張表，照常匯入、表保持空白。
//
// v10 在 full envelope 新增 materialUse（入渠用高速修復材、艦娘改造）。來源 raw events 會被裁剪，
// 不帶就等於重裝後離散資材分帳失去這兩項支出。v9 以前的檔案沒有這張表，照常匯入、表保持空白。
//
// v11 在 full envelope 新增 sortieBills（出擊帳單，含選填的支援艦隊花費），materialUse 多了 airSupply（基地航空隊補充）與
// bucket.shipId。帳單要靠出擊開始當下的 GameState 才算得出，raw events 裁剪後無從重建。
// v10 以前的檔案沒有這張表，照常匯入、表保持空白。
//
// v12 的 goals 多了備蓄目標（kind 'stockpile'，唯一一列）。表組合與 v11 相同；升版是為了讓舊版擴充
// 讀到新檔時明確回報「不支援較新的備份版本」，而不是在目標種類上報欄位錯誤。v11 以前的檔案不會有
// 備蓄目標，夾帶時拒絕。
//
// v13 的 resources 多了選填的 exp（api_port/port 的提督累計經驗值，供戰果換算）。表組合與 v11／v12 相同；
// 升版是為了讓舊版擴充讀到新檔時明確拒絕，而不是在 validateResource() 重建資料列時默默丟掉 exp。
// v12 以前的檔案不會有 exp，夾帶時拒絕；沒有 exp 的舊備份照常匯入。
//
// v14 的 sorties 多了戰鬥當下量表與斬殺相關的選填原始事實欄位（flagshipSunk、flagshipDamage、
// gaugeAtStart、exmapRate、firstClear、landing、clearedBy）。表組合與 v11–v13 相同；
// 升版是為了讓舊版擴充明確拒絕，而不是在 validateSortie() 逐欄重建時默默丟掉這批欄位。
// v13 以前的檔案夾帶任一新欄位時拒絕；缺席的舊備份照常匯入。
//
// v15 在 full envelope 新增 senkaRankings（排行榜本人戰果與榜線紀錄）、senkaMonths（逐月對帳
// 玩家自填最終結果），以及選填的 senkaTarget（戰果目標設定：undefined＝舊檔不動本機、null＝明確不設、
// 物件＝群別或自訂分數）。排行榜歷史與玩家自填結果均無法從 snapshot 重建；v14 以前的檔案不含
// 兩張新表亦不得夾帶 senkaTarget，照常匯入並維持空表、不動本機目標設定。
//
// v16 在 full envelope 新增 itemUse（道具使用／兌換紀錄），並在 questObserved 新增選填的
// m／sel／bonus（領獎實收與選擇報酬原值）。兩者皆由 background 寫入且 raw events 會被裁剪，
// 不帶即遺失該期間的離散資材與道具對帳證據。v15 及更舊檔案照常匯入並維持 itemUse 空表，
// 但不得夾帶 itemUse 或 questObserved 新欄位。
//
// v17 在 full envelope 新增選填的 improvePins（工廠改修裝備釘選的 master id 清單，面板與
// 情報總括共用）。表組合與 v16 相同；升版是為了讓舊版擴充明確拒絕，而不是在還原時默默
// 丟掉釘選。v16 及更舊檔案照常匯入、不動本機既有釘選，亦不得夾帶 improvePins。
//
// v18 的 sorties 多了選填的 dropNew（打撈當下鎮守府有沒有這條艦線）。表組合與 v17 相同；
// 升版是為了讓舊版擴充明確拒絕，而不是在 validateSortie() 逐欄重建時默默丟掉它。
// v17 以前的檔案夾帶 dropNew 時拒絕；缺席的舊備份照常匯入。
export const BACKUP_SCHEMA_VERSION = 18 as const;

export type BackupKind = 'restore' | 'replays' | 'full' | 'legacy-full';
type ExportedKind = Exclude<BackupKind, 'legacy-full'>;

export interface BackupTables {
    snapshot?: SnapshotRow[];
    sorties?: SortieLogRow[];
    expeditions?: ExpeditionRow[];
    factory?: FactoryLogRow[];
    replays?: ReplayRow[];
    wanted?: WantedRow[];
    shipObtained?: ShipObtainedRow[];
    eventPlans?: EventPlanRow[];
    resources?: ResourceRow[];
    resourceMarks?: ResourceMarkRow[];
    questObserved?: QuestObservedRow[];
    itemUse?: ItemUseRow[];
    questSeen?: QuestSeenRow[];
    goals?: GoalRow[];
    materialUse?: MaterialUseRow[];
    sortieBills?: SortieBillRow[];
    senkaRankings?: SenkaRankingRow[];
    senkaMonths?: SenkaMonthRow[];
}

export interface BackupEnvelope {
    schemaVersion: number;
    // v1 沒有 kind；沒有 kind 或以 full 標記的 v1 輸入皆正規化為 legacy-full。
    kind?: ExportedKind;
    exportedAt: number;
    tables: BackupTables;
    // 任務導覽釘選／人工完成（api_no）。舊檔缺席＝還原時不碰本機這兩項。
    questFlow?: QuestFlowBackupPrefs;
    // 不記錄的海域（`${world}-${mapnum}`）。舊檔缺席＝還原時不碰本機設定。
    sortieExclude?: string[];
    // 不記錄的海域「仍統計道具掉落」開關。舊檔缺席＝還原時不碰本機設定。
    sortieExcludeCatch?: boolean;
    // 戰果目標設定（v15 起）。undefined＝舊檔不動本機；null＝明確不設目標；物件＝群別或自訂分數。
    senkaTarget?: SenkaTarget | null;
    // 工廠改修裝備釘選的 master id 清單（v17 起，面板與情報總括共用）。舊檔缺席＝還原時不碰本機釘選。
    improvePins?: number[];
}

export interface ValidatedBackupEnvelope extends Omit<BackupEnvelope, 'kind'> {
    kind: BackupKind;
}

export class BackupValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'BackupValidationError';
    }
}

// destination preflight 拒絕與備份格式錯誤必須能由 UI 明確分流；拒絕時 transaction
// 尚未寫入任何使用者資料，既有資料與 event key generator 都保持原樣。
export class BackupDestinationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'BackupDestinationError';
    }
}

// v1–v5 的 restore/replays 舊拆檔最多各匯入一次；v6 完整檔只需一次 transaction。每次
// transaction 都會用一個 auto-generated guard 驗證 generator rollback，之後還要保留至少
// 一個 safe integer 給真正 ingestion。
export const MAX_RESTORABLE_SOURCE_EVENT_ID = Number.MAX_SAFE_INTEGER - 2;
const BACKUP_RESTORE_META_KEY = 'backup-restore' as const;
const PROJECTION_META_KEY = 'projection' as const;
// 純顯示偏好（遊戲頁靜音／語言鏡像），不影響還原語意，故不算「來源不明的既有資料」。
const GAME_PAGE_META_KEY = 'game-page' as const;
const COND_PHASE_META_KEY = 'cond-phase' as const;
const POST_PROCESS_SKIP_META_KEY = 'post-process-skips' as const;

type UnknownRecord = Record<string, unknown>;
const TABLE_NAMES_V6 = [
    'snapshot', 'sorties', 'expeditions', 'factory', 'replays', 'wanted', 'shipObtained',
    'eventPlans', 'resources', 'resourceMarks',
] as const;
const TABLE_NAMES_V7 = [
    ...TABLE_NAMES_V6,
    'questObserved',
] as const;
const TABLE_NAMES_V8 = [
    ...TABLE_NAMES_V7,
    'questSeen',
] as const;
const TABLE_NAMES_V9 = [
    ...TABLE_NAMES_V8,
    'goals',
] as const;
const TABLE_NAMES_V10 = [
    ...TABLE_NAMES_V9,
    'materialUse',
] as const;
const TABLE_NAMES_V11 = [
    ...TABLE_NAMES_V10,
    'sortieBills',
] as const;
// mapLabels（v19）刻意不列入：內容是遊戲地圖資源的配對結果，再開一次該地圖就會重新取得。
const TABLE_NAMES_V15 = [
    ...TABLE_NAMES_V11,
    'senkaRankings',
    'senkaMonths',
] as const;
const TABLE_NAMES = [
    ...TABLE_NAMES_V15,
    'itemUse',
] as const;
const RESTORE_TABLE_NAMES = TABLE_NAMES.filter(
    (name): name is Exclude<(typeof TABLE_NAMES)[number], 'replays'> => name !== 'replays',
);

/**
 * 唯讀檢查目前資料庫是否仍處於「可匯入還原」的狀態（供 UI 事前停用匯入按鈕）。
 * 沿用 restoreBackup() 的乾淨環境判準，不寫入任何列也不推進 events 自增序號。
 */
export async function canRestoreBackup(database: KcDb): Promise<boolean> {
    const tableList = [
        database.events, database.meta, database.notified,
        ...TABLE_NAMES.map(name => database[name]),
    ];
    return database.transaction('r', tableList, async () => {
        const [eventCount, notifiedCount, metaRows, replayCount, ...restoreCounts] = await Promise.all([
            database.events.count(),
            database.notified.count(),
            database.meta.toArray(),
            database.replays.count(),
            ...RESTORE_TABLE_NAMES.map(name => database[name].count()),
        ]);
        if (eventCount > 0 || notifiedCount > 0) return false;

        let marker: BackupRestoreMetaRow | undefined;
        try {
            marker = restoreMarker(metaRows);
        } catch (error) {
            if (error instanceof BackupDestinationError) return false;
            throw error;
        }

        const restoreRowsExist = restoreCounts.some(count => count > 0);
        const replayRowsExist = replayCount > 0;
        if (!marker) return !restoreRowsExist && !replayRowsExist;
        if (marker.importedRestore && marker.importedReplays) return false;
        if ((!marker.importedRestore && restoreRowsExist) || (!marker.importedReplays && replayRowsExist)) return false;
        return true;
    });
}

function invalid(message: string): never {
    throw new BackupValidationError(message);
}

function destinationInvalid(message: string): never {
    throw new BackupDestinationError(message);
}

function objectAt(value: unknown, where: string): UnknownRecord {
    if (!isPlainObject(value)) invalid(`${where} 必須是一般物件。`);
    return value;
}

function nonEmptyString(value: unknown, where: string): string {
    if (typeof value !== 'string' || value.trim() === '') invalid(`${where} 必須是非空字串。`);
    return value;
}

function isBlankString(value: unknown): boolean {
    return typeof value === 'string' && value.trim() === '';
}

function stringValue(value: unknown, where: string): string {
    if (typeof value !== 'string') invalid(`${where} 必須是字串。`);
    return value;
}

function integer(value: unknown, where: string, minimum = 0): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
        invalid(`${where} 必須是 ${minimum} 以上的安全整數。`);
    }
    return value;
}

function finiteNumber(value: unknown, where: string, minimum = 0): number {
    if (typeof value !== 'number') invalid(`${where} 必須是 ${minimum} 以上的有限數值。`);
    if (!Number.isFinite(value) || value < minimum) {
        invalid(`${where} 必須是 ${minimum} 以上的有限數值。`);
    }
    return value;
}

// 匯出一律寫毫秒數字；匯入也接受標準 ISO 8601 字串，並正規化成 DB 使用的毫秒數字。
function timestamp(value: unknown, where: string): number {
    if (typeof value === 'number') return finiteNumber(value, where);
    if (typeof value === 'string'
        && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    }
    invalid(`${where} 必須是有限的毫秒時間戳或 ISO 8601 UTC 字串。`);
}

function optionalTimestamp(value: unknown, where: string): number | undefined {
    return value === undefined ? undefined : timestamp(value, where);
}

function booleanValue(value: unknown, where: string): boolean {
    if (typeof value !== 'boolean') invalid(`${where} 必須是布林值。`);
    return value;
}

function arrayAt(value: unknown, where: string): unknown[] {
    if (!Array.isArray(value)) invalid(`${where} 必須是陣列。`);
    return value;
}

function numberArray(value: unknown, where: string, minimum = 0): number[] {
    return arrayAt(value, where).map((entry, index) => finiteNumber(entry, `${where}[${index}]`, minimum));
}

// 任務 api_no 名單不大；上限只防惡意超大陣列，不是遊戲目錄上限。
const MAX_QUEST_FLOW_NOS = 4000;

function uniquePositiveIntegers(value: unknown, where: string): number[] {
    const list = arrayAt(value, where);
    if (list.length > MAX_QUEST_FLOW_NOS) invalid(`${where} 超過上限。`);
    return [...new Set(list.map((entry, index) => integer(entry, `${where}[${index}]`, 1)))]
        .sort((a, b) => a - b);
}

function validateQuestFlow(value: unknown): QuestFlowBackupPrefs | undefined {
    if (value === undefined) return undefined;
    const row = objectAt(value, 'questFlow');
    return {
        pinned: uniquePositiveIntegers(row.pinned, 'questFlow.pinned'),
        manualComplete: uniquePositiveIntegers(row.manualComplete, 'questFlow.manualComplete'),
    };
}

// 通常海域最多 9×9 關；上限只防惡意超大陣列。
const MAX_SORTIE_EXCLUDE = 81;

function validateSortieExclude(value: unknown): string[] | undefined {
    if (value === undefined) return undefined;
    const list = arrayAt(value, 'sortieExclude');
    if (list.length > MAX_SORTIE_EXCLUDE) invalid('sortieExclude 超過上限。');
    const maps = list.map((entry, index) => {
        const map = typeof entry === 'string' ? normalizeExcludedMap(entry) : null;
        if (map === null || map !== entry) invalid(`sortieExclude[${index}] 必須是通常海域編號（如 1-5）。`);
        return map;
    });
    if (new Set(maps).size !== maps.length) invalid('sortieExclude 不得重複。');
    return maps;
}

// 戰果目標（v15 起）：undefined＝舊檔缺席；null＝明確不設目標；物件＝標準群別（5/20/100/500）或自訂分數。
function validateSenkaTarget(value: unknown, schemaVersion: number): SenkaTarget | null | undefined {
    if (value === undefined) return undefined;
    if (schemaVersion < 15) invalid('senkaTarget 只支援 schemaVersion 15 以上。');
    if (value === null) return null;
    const obj = objectAt(value, 'senkaTarget');
    if (obj.type === 'rank') {
        if (!isSenkaTargetRank(obj.rank)) invalid('senkaTarget.rank 必須是 5、20、100 或 500。');
        return { type: 'rank', rank: obj.rank };
    }
    if (obj.type === 'custom') {
        const score = integer(obj.score, 'senkaTarget.score', 0);
        return { type: 'custom', score: score === 0 ? 0 : score };
    }
    invalid('senkaTarget.type 必須是 rank 或 custom。');
}

// 工廠改修裝備釘選的 master id 清單（v17 起）：保留玩家釘選先後，正安全整數且不得重複。
const MAX_IMPROVE_PINS = 2000;

function validateImprovePins(value: unknown, schemaVersion: number): number[] | undefined {
    if (value === undefined) return undefined;
    if (schemaVersion < 17) invalid('improvePins 只支援 schemaVersion 17 以上。');
    const list = arrayAt(value, 'improvePins');
    if (list.length > MAX_IMPROVE_PINS) invalid('improvePins 超過上限。');
    const seen = new Set<number>();
    return list.map((entry, index) => {
        const id = integer(entry, `improvePins[${index}]`, 1);
        if (seen.has(id)) invalid('improvePins 不得重複。');
        seen.add(id);
        return id;
    });
}

function optionalPositiveInteger(row: UnknownRecord, key: string, where: string): number | undefined {
    return row[key] === undefined ? undefined : integer(row[key], `${where}.${key}`, 1);
}

function optionalBoolean(row: UnknownRecord, key: string, where: string): boolean | undefined {
    return row[key] === undefined ? undefined : booleanValue(row[key], `${where}.${key}`);
}

function safeRequest(value: unknown, where: string): Record<string, string> | undefined {
    if (value === undefined) return undefined;
    const request = objectAt(value, where);
    for (const [key, entry] of Object.entries(request)) {
        if (key === 'api_token' || key === 'api_verno') invalid(`${where} 不得含有 ${key}。`);
        if (typeof entry !== 'string') invalid(`${where}.${key} 必須是字串。`);
    }
    return request as Record<string, string>;
}

// api 的內容不解讀也不改寫，但 token 不落地是全域硬限制：即使 token 被塞在非預期的
// unknown 欄位或 raw api 內，也不能讓它通過備份邊界。
function assertNoApiToken(value: unknown): void {
    if (containsApiToken(value)) invalid('備份資料不得含有 api_token。');
}

// ── 逐列驗證 ────────────────────────────────────────────────────────────────
// **每個 validateXxx 一律逐欄組出新物件，絕不 `...row` 把未列舉的鍵放行**：備份檔是
// 使用者可以任意編輯的外部輸入，spread 等於讓任何鍵原封不動寫進 IndexedDB，之後被
// 各分區當成自家欄位讀取（例如 UI 對字串欄位呼叫 esc() 會因為拿到物件而整區掛掉）。
// 多餘鍵一律丟棄；已列舉欄位型別不符則整列拒絕（丟 BackupValidationError，整批 rollback）。
// 新增 DB 欄位時**必須同步加進這裡**，否則往返會靜默掉欄位。
function validateSnapshot(value: unknown, index: number): SnapshotRow {
    const where = `tables.snapshot[${index}]`;
    const row = objectAt(value, where);
    return {
        path: nonEmptyString(row.path, `${where}.path`),
        ts: timestamp(row.ts, `${where}.ts`),
        // api 是不解讀的原始封包內容，維持 opaque（token 已由 assertNoApiToken 全域擋下）。
        api: row.api,
        ...(row.req === undefined ? {} : { req: safeRequest(row.req, `${where}.req`) }),
        ...(row.eventId === undefined ? {} : { eventId: integer(row.eventId, `${where}.eventId`, 1) }),
    };
}

function validateSortie(value: unknown, index: number, schemaVersion: number): SortieLogRow {
    const where = `tables.sorties[${index}]`;
    const row = objectAt(value, where);
    const seiku = row.seiku === null ? null : integer(row.seiku, `${where}.seiku`);
    const drop = row.drop === null ? null : nonEmptyString(row.drop, `${where}.drop`);
    if (row.kind !== 'battle' && row.kind !== 'raid') invalid(`${where}.kind 必須是 battle 或 raid。`);

    // v14 新增的量表與斬殺相關選填欄位：v13 以前夾帶即拒絕，避免降版還原時靜默遺失。
    const v14Fields = ['flagshipSunk', 'flagshipDamage', 'gaugeAtStart', 'exmapRate', 'firstClear', 'landing', 'clearedBy'] as const;
    if (schemaVersion < 14) {
        for (const field of v14Fields) {
            if (row[field] !== undefined) invalid(`${where}.${field} 只支援 schemaVersion 14 以上。`);
        }
    }
    const flagshipSunk = row.flagshipSunk === undefined ? undefined
        : booleanValue(row.flagshipSunk, `${where}.flagshipSunk`);
    const flagshipDamage = row.flagshipDamage === undefined ? undefined
        : integer(row.flagshipDamage, `${where}.flagshipDamage`, 0);
    let gaugeAtStart: SortieLogRow['gaugeAtStart'];
    if (row.gaugeAtStart !== undefined) {
        const g = objectAt(row.gaugeAtStart, `${where}.gaugeAtStart`);
        const gaugeNum = g.gaugeNum === undefined ? undefined
            : integer(g.gaugeNum, `${where}.gaugeAtStart.gaugeNum`, 1);
        gaugeAtStart = {
            type: integer(g.type, `${where}.gaugeAtStart.type`, 0),
            now: integer(g.now, `${where}.gaugeAtStart.now`, 0),
            max: integer(g.max, `${where}.gaugeAtStart.max`, 1),
            ...(gaugeNum === undefined ? {} : { gaugeNum }),
        };
    }
    const exmapRate = row.exmapRate === undefined ? undefined
        : integer(row.exmapRate, `${where}.exmapRate`, 1);
    let firstClear: SortieLogRow['firstClear'];
    if (row.firstClear !== undefined) {
        if (row.firstClear !== 0 && row.firstClear !== 1) invalid(`${where}.firstClear 必須是 0 或 1。`);
        firstClear = row.firstClear;
    }
    let landing: SortieLogRow['landing'];
    if (row.landing !== undefined) {
        const l = objectAt(row.landing, `${where}.landing`);
        landing = {
            now: integer(l.now, `${where}.landing.now`, 0),
            max: integer(l.max, `${where}.landing.max`, 1),
            sub: integer(l.sub, `${where}.landing.sub`, 0),
        };
    }
    if (row.dropNew !== undefined && schemaVersion < 18) invalid(`${where}.dropNew 只支援 schemaVersion 18 以上。`);
    const dropNew = row.dropNew === undefined ? undefined : booleanValue(row.dropNew, `${where}.dropNew`);
    let clearedBy: SortieLogRow['clearedBy'];
    if (row.clearedBy !== undefined) {
        if (row.clearedBy !== 'battle' && row.clearedBy !== 'mapinfo') {
            invalid(`${where}.clearedBy 必須是 battle 或 mapinfo。`);
        }
        clearedBy = row.clearedBy;
    }

    return {
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        sortieKey: integer(row.sortieKey, `${where}.sortieKey`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        map: nonEmptyString(row.map, `${where}.map`),
        node: integer(row.node, `${where}.node`),
        boss: booleanValue(row.boss, `${where}.boss`),
        kind: row.kind,
        rank: stringValue(row.rank, `${where}.rank`),
        seiku,
        enemyIds: numberArray(row.enemyIds, `${where}.enemyIds`, 0),
        enemyIdsEscort: numberArray(row.enemyIdsEscort, `${where}.enemyIdsEscort`, 0),
        drop,
        taiha: booleanValue(row.taiha, `${where}.taiha`),
        ...(row.dropMst === undefined ? {} : { dropMst: integer(row.dropMst, `${where}.dropMst`, 1) }),
        ...(dropNew === undefined ? {} : { dropNew }),
        // 道具掉落三態：缺席維持缺席（不可考），[] 照樣保留（確認沒有掉落），重複 id 不去重。
        ...(row.useItemDrops === undefined ? {} : {
            useItemDrops: arrayAt(row.useItemDrops, `${where}.useItemDrops`)
                .map((id, at) => integer(id, `${where}.useItemDrops[${at}]`, 1)),
        }),
        ...(row.catchOnly === undefined ? {} : {
            catchOnly: row.catchOnly === true ? true as const : invalid(`${where}.catchOnly 必須是 true。`),
        }),
        ...(row.newShipOverride === undefined ? {} : {
            newShipOverride: row.newShipOverride === 'old'
                ? 'old' as const : invalid(`${where}.newShipOverride 必須是 old。`),
        }),
        ...(row.raidLostKind === undefined ? {} : { raidLostKind: integer(row.raidLostKind, `${where}.raidLostKind`) }),
        ...(row.cleared === undefined ? {} : { cleared: booleanValue(row.cleared, `${where}.cleared`) }),
        ...(flagshipSunk === undefined ? {} : { flagshipSunk }),
        ...(flagshipDamage === undefined ? {} : { flagshipDamage }),
        ...(gaugeAtStart === undefined ? {} : { gaugeAtStart }),
        ...(exmapRate === undefined ? {} : { exmapRate }),
        ...(firstClear === undefined ? {} : { firstClear }),
        ...(landing === undefined ? {} : { landing }),
        ...(clearedBy === undefined ? {} : { clearedBy }),
        // battleresult 追加欄位（2026-07-22）：舊備份沒有這些鍵，缺席即維持缺席，不補預設值。
        ...(row.getExp === undefined ? {} : { getExp: integer(row.getExp, `${where}.getExp`, 0) }),
        ...(row.mvp === undefined ? {} : { mvp: integer(row.mvp, `${where}.mvp`, 1) }),
        ...(row.mvpEscort === undefined ? {} : { mvpEscort: integer(row.mvpEscort, `${where}.mvpEscort`, 1) }),
        // 舊版曾寫入純空白的敵艦隊名／提督名；視同缺欄位，不讓既有資料擋住整份還原。
        ...(row.enemyName === undefined || isBlankString(row.enemyName) ? {} : { enemyName: nonEmptyString(row.enemyName, `${where}.enemyName`) }),
        ...(row.baseExp === undefined ? {} : { baseExp: integer(row.baseExp, `${where}.baseExp`, 0) }),
        ...(row.nodeEventId === undefined ? {} : { nodeEventId: integer(row.nodeEventId, `${where}.nodeEventId`, 0) }),
        ...(row.nodeEventKind === undefined ? {} : { nodeEventKind: integer(row.nodeEventKind, `${where}.nodeEventKind`, 0) }),
        // 節點遭遇預覽用的選填欄位：舊備份缺席即維持缺席。
        ...(row.enemyFormation === undefined ? {} : { enemyFormation: integer(row.enemyFormation, `${where}.enemyFormation`, 1) }),
        ...(row.gaugeNum === undefined ? {} : { gaugeNum: integer(row.gaugeNum, `${where}.gaugeNum`, 1) }),
        // CSV 匯入的來源標記（utils/drop-log-import.ts）。本機擷取的列一律缺席，不是 false。
        ...(row.imported === undefined ? {} : { imported: booleanValue(row.imported, `${where}.imported`) }),
    };
}

function validateFactory(value: unknown, index: number): FactoryLogRow {
    const where = `tables.factory[${index}]`;
    const row = objectAt(value, where);
    const kinds: FactoryLogRow['kind'][] = ['develop', 'build', 'improve', 'speedup'];
    const kind = kinds.find(name => name === row.kind);
    if (!kind) invalid(`${where}.kind 不支援。`);
    const resultRows = row.results === undefined ? undefined : arrayAt(row.results, `${where}.results`).map((entry, resultIndex) => {
        const result = objectAt(entry, `${where}.results[${resultIndex}]`);
        return { mst: integer(result.mst, `${where}.results[${resultIndex}].mst`, -1) };
    });
    return {
        // 多渠同時建造時現行 projector 會以 eventId + kdockId / 1000 區分同一 raw event，
        // 因此 factory 的主鍵必須接受正的有限小數，不能誤限為整數。
        eventId: finiteNumber(row.eventId, `${where}.eventId`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        kind,
        used: numberArray(row.used, `${where}.used`, 0),
        secretary: integer(row.secretary, `${where}.secretary`, 0),
        // CSV 匯入可能只給到 0（來源沒有司令部等級欄），故下限是 0 而非 1。
        ...(row.hqLv === undefined ? {} : { hqLv: integer(row.hqLv, `${where}.hqLv`, 0) }),
        ...(resultRows === undefined ? {} : { results: resultRows }),
        ...(optionalPositiveInteger(row, 'shipMst', where) === undefined ? {} : { shipMst: optionalPositiveInteger(row, 'shipMst', where) }),
        ...(optionalPositiveInteger(row, 'kdockId', where) === undefined ? {} : { kdockId: optionalPositiveInteger(row, 'kdockId', where) }),
        ...(optionalPositiveInteger(row, 'gearMst', where) === undefined ? {} : { gearMst: optionalPositiveInteger(row, 'gearMst', where) }),
        ...(row.levelBefore === undefined ? {} : { levelBefore: integer(row.levelBefore, `${where}.levelBefore`) }),
        ...(row.levelAfter === undefined ? {} : { levelAfter: integer(row.levelAfter, `${where}.levelAfter`) }),
        ...(optionalBoolean(row, 'success', where) === undefined ? {} : { success: optionalBoolean(row, 'success', where) }),
        ...(optionalBoolean(row, 'certain', where) === undefined ? {} : { certain: optionalBoolean(row, 'certain', where) }),
        // CSV 匯入標記與備援顯示名。**這三欄一定要驗型別**：建造紀錄分區把兩個名字直接
        // 當字串餵給 esc()，放行物件／數字會讓整個分區在渲染時炸掉。
        ...(row.imported === undefined ? {} : { imported: booleanValue(row.imported, `${where}.imported`) }),
        ...(row.importedShipName === undefined ? {} : {
            importedShipName: stringValue(row.importedShipName, `${where}.importedShipName`),
        }),
        ...(row.importedSecretaryName === undefined ? {} : {
            importedSecretaryName: stringValue(row.importedSecretaryName, `${where}.importedSecretaryName`),
        }),
    };
}

// 主隊／隨伴一定有 HP；支援艦隊（KC3Kai logger 的第 3／4 艦隊快照）本來就沒有，
// 故以 overload 表達兩種回傳型別，缺席不得用 0 假裝（見 ReplaySupportShip 註解）。
function validateReplayShip(value: unknown, where: string): ReplayShip;
function validateReplayShip(value: unknown, where: string, support: true): ReplaySupportShip;
function validateReplayShip(value: unknown, where: string, support = false): ReplaySupportShip {
    const ship = objectAt(value, where);
    const nowhp = support && ship.nowhp === undefined
        ? undefined : finiteNumber(ship.nowhp, `${where}.nowhp`, 0);
    const maxhp = support && ship.maxhp === undefined
        ? undefined : finiteNumber(ship.maxhp, `${where}.maxhp`, 1);
    if ((nowhp === undefined) !== (maxhp === undefined)) {
        invalid(`${where}.nowhp 與 ${where}.maxhp 必須同時存在或同時缺席。`);
    }
    if (nowhp !== undefined && maxhp !== undefined && nowhp > maxhp) {
        invalid(`${where}.nowhp 不得大於 maxhp。`);
    }
    return {
        mst_id: integer(ship.mst_id, `${where}.mst_id`, 1),
        lv: integer(ship.lv, `${where}.lv`, 1),
        equip: numberArray(ship.equip, `${where}.equip`, -1),
        stars: numberArray(ship.stars, `${where}.stars`, 0),
        // KC3Kai 以 -1 表示沒有熟練度（兩份既有 logger fixture 都有此值）。
        ace: numberArray(ship.ace, `${where}.ace`, -1),
        exequip: integer(ship.exequip, `${where}.exequip`, -1),
        // 舊備份／KC3Kai 來源可能缺席；有值才保留，缺席不補 0（0 是「未改修」的真實值）。
        ...(ship.exstars === undefined ? {} : { exstars: integer(ship.exstars, `${where}.exstars`, 0) }),
        ...(ship.exace === undefined ? {} : { exace: integer(ship.exace, `${where}.exace`, -1) }),
        ...(nowhp === undefined ? {} : { nowhp }),
        ...(maxhp === undefined ? {} : { maxhp }),
        // Fleet Chronometer 的 toKc3Replay() 沒有 cond；缺席保持缺席，不用 0 假裝赤疲勞。
        ...(ship.cond === undefined ? {} : { cond: finiteNumber(ship.cond, `${where}.cond`, 0) }),
        ...(ship.kyouka === undefined ? {} : { kyouka: numberArray(ship.kyouka, `${where}.kyouka`, 0) }),
        ...(ship.luck === undefined ? {} : { luck: integer(ship.luck, `${where}.luck`, 1) }),
        ...(ship.asw === undefined ? {} : { asw: integer(ship.asw, `${where}.asw`, 0) }),
        ...(ship.onslot === undefined ? {} : { onslot: numberArray(ship.onslot, `${where}.onslot`, 0) }),
        ...(ship.exOpen === undefined ? {} : { exOpen: booleanValue(ship.exOpen, `${where}.exOpen`) }),
        ...(ship.spEffect === undefined ? {} : {
            spEffect: (() => {
                const kind = integer(ship.spEffect, `${where}.spEffect`, 1);
                if (kind !== 1 && kind !== 2) invalid(`${where}.spEffect 必須是 1 或 2。`);
                return kind as 1 | 2;
            })(),
        }),
    };
}

function validateReplay(value: unknown, index: number): ReplayRow {
    const where = `tables.replays[${index}]`;
    const row = objectAt(value, where);
    const battles = arrayAt(row.battles, `${where}.battles`).map((entry, battleIndex) => {
        const battleWhere = `${where}.battles[${battleIndex}]`;
        const battle = objectAt(entry, battleWhere);
        return {
            node: integer(battle.node, `${battleWhere}.node`),
            // data/yasen 是已驗證格式外的原始內容，維持 opaque，不嘗試解讀或改寫。
            data: battle.data,
            ...(battle.yasen === undefined ? {} : { yasen: battle.yasen }),
            ...(battle.rank === undefined ? {} : { rank: stringValue(battle.rank, `${battleWhere}.rank`) }),
            // 單場 JSON 匯入（KC3Kai logger）帶的逐節點結算欄位，見 ReplayNode 註解。
            ...(battle.dropMst === undefined ? {} : { dropMst: integer(battle.dropMst, `${battleWhere}.dropMst`, 1) }),
            ...(battle.mvp === undefined ? {} : { mvp: integer(battle.mvp, `${battleWhere}.mvp`, 1) }),
            ...(battle.mvpEscort === undefined ? {} : { mvpEscort: integer(battle.mvpEscort, `${battleWhere}.mvpEscort`, 1) }),
            ...(battle.getExp === undefined ? {} : { getExp: integer(battle.getExp, `${battleWhere}.getExp`, 0) }),
            ...(battle.baseExp === undefined ? {} : { baseExp: integer(battle.baseExp, `${battleWhere}.baseExp`, 0) }),
            ...(battle.boss === undefined ? {} : { boss: booleanValue(battle.boss, `${battleWhere}.boss`) }),
        };
    });
    return {
        sortieKey: integer(row.sortieKey, `${where}.sortieKey`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        world: integer(row.world, `${where}.world`),
        mapnum: integer(row.mapnum, `${where}.mapnum`),
        diff: integer(row.diff, `${where}.diff`),
        ...(row.gaugeNum === undefined ? {} : { gaugeNum: integer(row.gaugeNum, `${where}.gaugeNum`, 1) }),
        ...(row.bossCellNo === undefined ? {} : { bossCellNo: integer(row.bossCellNo, `${where}.bossCellNo`, 1) }),
        combined: integer(row.combined, `${where}.combined`),
        fleetnum: integer(row.fleetnum, `${where}.fleetnum`, 1),
        fleet1: arrayAt(row.fleet1, `${where}.fleet1`).map((ship, shipIndex) => validateReplayShip(ship, `${where}.fleet1[${shipIndex}]`)),
        fleet2: arrayAt(row.fleet2, `${where}.fleet2`).map((ship, shipIndex) => validateReplayShip(ship, `${where}.fleet2[${shipIndex}]`)),
        // 支援艦隊候補與基地航空隊快照（2026-07-22 新增）：舊備份沒有這些鍵，缺席即維持缺席。
        ...(row.fleet3 === undefined ? {} : {
            fleet3: arrayAt(row.fleet3, `${where}.fleet3`).map((ship, i) => validateReplayShip(ship, `${where}.fleet3[${i}]`, true)),
        }),
        ...(row.fleet4 === undefined ? {} : {
            fleet4: arrayAt(row.fleet4, `${where}.fleet4`).map((ship, i) => validateReplayShip(ship, `${where}.fleet4[${i}]`, true)),
        }),
        ...(row.lbas === undefined ? {} : {
            lbas: arrayAt(row.lbas, `${where}.lbas`).map((entry, i) => {
                const baseWhere = `${where}.lbas[${i}]`;
                const base = objectAt(entry, baseWhere);
                return {
                    areaId: integer(base.areaId, `${baseWhere}.areaId`, 0),
                    rid: integer(base.rid, `${baseWhere}.rid`, 1),
                    action: integer(base.action, `${baseWhere}.action`, 0),
                    distance: integer(base.distance, `${baseWhere}.distance`, 0),
                    squadrons: arrayAt(base.squadrons, `${baseWhere}.squadrons`).map((sq, j) => {
                        const sqWhere = `${baseWhere}.squadrons[${j}]`;
                        const squadron = objectAt(sq, sqWhere);
                        return {
                            mst: integer(squadron.mst, `${sqWhere}.mst`, 0),
                            count: integer(squadron.count, `${sqWhere}.count`, 0),
                            maxCount: integer(squadron.maxCount, `${sqWhere}.maxCount`, 0),
                            stars: integer(squadron.stars, `${sqWhere}.stars`, 0),
                            ace: integer(squadron.ace, `${sqWhere}.ace`, -1),
                            state: integer(squadron.state, `${sqWhere}.state`, 0),
                            cond: integer(squadron.cond, `${sqWhere}.cond`, 0),
                        };
                    }),
                };
            }),
        }),
        battles,
        ...(row.hqLv === undefined ? {} : { hqLv: integer(row.hqLv, `${where}.hqLv`, 1) }),
        ...(row.nickname === undefined || isBlankString(row.nickname) ? {} : { nickname: nonEmptyString(row.nickname, `${where}.nickname`) }),
        ...(row.pinned === undefined ? {} : { pinned: booleanValue(row.pinned, `${where}.pinned`) }),
        ...(row.imported === undefined ? {} : { imported: booleanValue(row.imported, `${where}.imported`) }),
    };
}

function validateExpedition(value: unknown, index: number): ExpeditionRow {
    const where = `tables.expeditions[${index}]`;
    const row = objectAt(value, where);
    const items = arrayAt(row.items, `${where}.items`).map((entry, itemIndex) => {
        const item = objectAt(entry, `${where}.items[${itemIndex}]`);
        return {
            id: integer(item.id, `${where}.items[${itemIndex}].id`, 1),
            count: integer(item.count, `${where}.items[${itemIndex}].count`, 0),
        };
    });
    const fleet = row.fleet === undefined ? undefined : arrayAt(row.fleet, `${where}.fleet`).map((entry, fleetIndex) => {
        const shipWhere = `${where}.fleet[${fleetIndex}]`;
        const ship = objectAt(entry, shipWhere);
        const gear = (raw: unknown, at: string) => {
            const g = objectAt(raw, at);
            return { mst: integer(g.mst, `${at}.mst`, 1), level: integer(g.level, `${at}.level`, 0) };
        };
        return {
            name: nonEmptyString(ship.name, `${shipWhere}.name`),
            level: integer(ship.level, `${shipWhere}.level`, 1),
            ...(ship.gears === undefined ? {} : { gears: arrayAt(ship.gears, `${shipWhere}.gears`).map((g, i) => gear(g, `${shipWhere}.gears[${i}]`)) }),
            ...(ship.ex === undefined ? {} : { ex: gear(ship.ex, `${shipWhere}.ex`) }),
        };
    });
    return {
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        deckId: integer(row.deckId, `${where}.deckId`, 0),
        missionId: integer(row.missionId, `${where}.missionId`, 0),
        name: stringValue(row.name, `${where}.name`),
        result: integer(row.result, `${where}.result`, 0),
        resources: numberArray(row.resources, `${where}.resources`, 0),
        items,
        ...(row.flagItems === undefined ? {} : { flagItems: booleanValue(row.flagItems, `${where}.flagItems`) }),
        ...(fleet === undefined ? {} : { fleet }),
    };
}

function validateWanted(value: unknown, index: number): WantedRow {
    const where = `tables.wanted[${index}]`;
    const row = objectAt(value, where);
    return {
        ...(row.id === undefined ? {} : { id: integer(row.id, `${where}.id`, 1) }),
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        tag: nonEmptyString(row.tag, `${where}.tag`),
        ts: timestamp(row.ts, `${where}.ts`),
        path: nonEmptyString(row.path, `${where}.path`),
    };
}

function validateShipObtained(value: unknown, index: number): ShipObtainedRow {
    const where = `tables.shipObtained[${index}]`;
    const row = objectAt(value, where);
    const sources: ShipObtainedRow['source'][] = ['auto', 'manual', null];
    if (!sources.includes(row.source as ShipObtainedRow['source'])) {
        invalid(`${where}.source 必須是 auto、manual 或 null。`);
    }
    return {
        id: integer(row.id, `${where}.id`, 1),
        mst: integer(row.mst, `${where}.mst`, 1),
        obtainedTs: row.obtainedTs === null ? null : timestamp(row.obtainedTs, `${where}.obtainedTs`),
        source: row.source as ShipObtainedRow['source'],
        ...(row.observedEventId === undefined ? {} : { observedEventId: integer(row.observedEventId, `${where}.observedEventId`, 1) }),
    };
}

// 活動作戰板：**純使用者手輸資料**（標籤名、關卡的標籤約束、編成），不參照任何 event id，
// 故不進 highestReferencedEventId() 的計算。主鍵 areaId。
function validateEventPlan(value: unknown, index: number): EventPlanRow {
    const where = `tables.eventPlans[${index}]`;
    const row = objectAt(value, where);
    const tags = arrayAt(row.tags, `${where}.tags`).map((raw, i) => {
        const w = `${where}.tags[${i}]`;
        const tag = objectAt(raw, w);
        const source: 'auto' | 'manual' = tag.nameSource === 'auto' ? 'auto'
            : tag.nameSource === 'manual' ? 'manual'
                : invalid(`${w}.nameSource 必須是 auto 或 manual。`);
        // color／planByShip 皆 optional：舊備份無此欄仍有效；有則驗證範圍。
        let color: number | undefined;
        if (tag.color !== undefined) {
            color = integer(tag.color, `${w}.color`, 1);
            if (color > 13) invalid(`${w}.color 必須是 1–13。`);
        }
        let columnMaps: number[] | undefined;
        if (tag.columnMaps !== undefined) {
            columnMaps = arrayAt(tag.columnMaps, `${w}.columnMaps`)
                .map((v, j) => integer(v, `${w}.columnMaps[${j}]`, 1));
        }
        return {
            sallyArea: integer(tag.sallyArea, `${w}.sallyArea`, 1),
            name: typeof tag.name === 'string' ? tag.name : invalid(`${w}.name 必須是字串。`),
            nameSource: source,
            ...(tag.manualName === undefined ? {} : {
                manualName: typeof tag.manualName === 'string'
                    ? tag.manualName : invalid(`${w}.manualName 必須是字串。`),
            }),
            ...(color === undefined ? {} : { color }),
            ...(columnMaps === undefined ? {} : { columnMaps }),
        };
    });
    const stages = arrayAt(row.stages, `${where}.stages`).map((raw, i) => {
        const w = `${where}.stages[${i}]`;
        const st = objectAt(raw, w);
        return {
            key: nonEmptyString(st.key, `${w}.key`),
            label: typeof st.label === 'string' ? st.label : invalid(`${w}.label 必須是字串。`),
            allowedTags: arrayAt(st.allowedTags, `${w}.allowedTags`)
                .map((v, j) => integer(v, `${w}.allowedTags[${j}]`, 1)),
            grantsTag: st.grantsTag === null || st.grantsTag === undefined
                ? null : integer(st.grantsTag, `${w}.grantsTag`, 1),
            slots: arrayAt(st.slots, `${w}.slots`).map((rawSlot, j) => {
                const sw = `${w}.slots[${j}]`;
                const slot = objectAt(rawSlot, sw);
                return {
                    ...(slot.shipId === undefined ? {} : { shipId: integer(slot.shipId, `${sw}.shipId`, 1) }),
                    ...(slot.role === undefined ? {} : {
                        role: typeof slot.role === 'string' ? slot.role : invalid(`${sw}.role 必須是字串。`),
                    }),
                };
            }),
            ...(st.mapNo === null || st.mapNo === undefined
                ? {} : { mapNo: integer(st.mapNo, `${w}.mapNo`, 1) }),
            ...(st.phase === undefined ? {} : { phase: booleanValue(st.phase, `${w}.phase`) }),
        };
    });
    // sallySnapshot：活動進行中的貼標快照（結束後計畫會刪，舊備份仍可能帶此欄）。
    // key＝艦實例 id（JSON 物件鍵一律是字串，此處驗證其數值形式）。
    let sallySnapshot: Record<number, number> | undefined;
    if (row.sallySnapshot !== undefined) {
        const snapWhere = `${where}.sallySnapshot`;
        const raw = objectAt(row.sallySnapshot, snapWhere);
        sallySnapshot = {};
        for (const [key, value] of Object.entries(raw)) {
            const shipId = Number(key);
            if (!Number.isSafeInteger(shipId) || shipId < 1) invalid(`${snapWhere} 的鍵必須是艦實例 id。`);
            sallySnapshot[shipId] = integer(value, `${snapWhere}.${key}`, 1);
        }
    }
    // planByShip：配船板計畫歸屬（optional）。值為標籤 id ≥1；不得存 0（自由池＝省略鍵）。
    let planByShip: Record<number, number> | undefined;
    if (row.planByShip !== undefined) {
        const pbWhere = `${where}.planByShip`;
        const raw = objectAt(row.planByShip, pbWhere);
        planByShip = {};
        for (const [key, value] of Object.entries(raw)) {
            const shipId = Number(key);
            if (!Number.isSafeInteger(shipId) || shipId < 1) invalid(`${pbWhere} 的鍵必須是艦實例 id。`);
            planByShip[shipId] = integer(value, `${pbWhere}.${key}`, 1);
        }
    }
    // observedGrants：mapKey → 貼出過的標籤 id[]（optional，只增不減的觀測快取）。
    let observedGrants: Record<number, number[]> | undefined;
    if (row.observedGrants !== undefined) {
        const ogWhere = `${where}.observedGrants`;
        const raw = objectAt(row.observedGrants, ogWhere);
        observedGrants = {};
        for (const [key, value] of Object.entries(raw)) {
            const mapKey = Number(key);
            if (!Number.isSafeInteger(mapKey) || mapKey < 1) invalid(`${ogWhere} 的鍵必須是 mapKey。`);
            observedGrants[mapKey] = arrayAt(value, `${ogWhere}.${key}`)
                .map((v, j) => integer(v, `${ogWhere}.${key}[${j}]`, 1));
        }
    }
    return {
        areaId: integer(row.areaId, `${where}.areaId`, 1),
        title: typeof row.title === 'string' ? row.title : invalid(`${where}.title 必須是字串。`),
        tags,
        stages,
        updatedTs: timestamp(row.updatedTs, `${where}.updatedTs`),
        ...(row.unlocked === undefined ? {} : { unlocked: booleanValue(row.unlocked, `${where}.unlocked`) }),
        ...(sallySnapshot === undefined ? {} : { sallySnapshot }),
        ...(planByShip === undefined ? {} : { planByShip }),
        ...(observedGrants === undefined ? {} : { observedGrants }),
    };
}

// 資源時間序列。八項餘額必須完整（缺一項就無從計算消長），且不接受負值——
// 那不是遊戲會送出的狀態，放行只會讓趨勢圖畫出不存在的谷底。
// exp（v13 起）只在 api_port/port 寫入；v12 以前的檔案夾帶時拒絕，缺席則維持缺席。
function validateResource(value: unknown, index: number, schemaVersion: number): ResourceRow {
    const where = `tables.resources[${index}]`;
    const row = objectAt(value, where);
    const materials = numberArray(row.m, `${where}.m`);
    if (materials.length !== 8) invalid(`${where}.m 必須是八項資材餘額。`);
    let exp: number | undefined;
    if (row.exp !== undefined) {
        if (schemaVersion < 13) invalid(`${where}.exp 只支援 schemaVersion 13 以上。`);
        exp = integer(row.exp, `${where}.exp`, 0);
    }
    return {
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        m: materials,
        ...(exp === undefined ? {} : { exp }),
    };
}

// 資源紀錄的特殊時間點。'gauge-seen' 是偵測狀態機的守衛（見 utils/db.ts），
// **一併帶走才不會在還原後把「已經看過它未歸零」的前提弄丟**，故不是只帶里程碑。
function validateResourceMark(value: unknown, index: number): ResourceMarkRow {
    const where = `tables.resourceMarks[${index}]`;
    const row = objectAt(value, where);
    if (row.kind !== 'stage-open' && row.kind !== 'gauge-clear' && row.kind !== 'gauge-seen') {
        invalid(`${where}.kind 必須是 stage-open、gauge-clear 或 gauge-seen。`);
    }
    return {
        key: nonEmptyString(row.key, `${where}.key`),
        kind: row.kind,
        mapKey: integer(row.mapKey, `${where}.mapKey`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        ...(row.seq === undefined ? {} : { seq: integer(row.seq, `${where}.seq`, 0) }),
        ...(row.gaugeNum === undefined ? {} : { gaugeNum: integer(row.gaugeNum, `${where}.gaugeNum`, 0) }),
    };
}

function intArray(value: unknown, where: string, minimum: number, exactLength?: number): number[] {
    const list = arrayAt(value, where).map((entry, index) => integer(entry, `${where}[${index}]`, minimum));
    if (exactLength !== undefined && list.length !== exactLength) invalid(`${where} 長度必須為 ${exactLength}。`);
    return list;
}

function tuple3Array(value: unknown, where: string): [number, number, number][] {
    return arrayAt(value, where).map((entry, index) => {
        const tuple = intArray(entry, `${where}[${index}]`, 0, 3);
        return tuple as [number, number, number];
    });
}

function validateQuestObserved(value: unknown, index: number, schemaVersion: number): QuestObservedRow {
    const where = `tables.questObserved[${index}]`;
    const row = objectAt(value, where);
    if (schemaVersion < 16 && (row.m !== undefined || row.sel !== undefined || row.bonus !== undefined)) {
        invalid(`schemaVersion ${schemaVersion} 的 ${where} 不得包含 v16 才有的 m／sel／bonus 欄位。`);
    }
    let sel: number[] | undefined;
    if (row.sel !== undefined) {
        sel = intArray(row.sel, `${where}.sel`, 1);
        if (sel.length === 0) invalid(`${where}.sel 不得為空陣列。`);
    }
    return {
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        questNo: integer(row.questNo, `${where}.questNo`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        ...(row.m === undefined ? {} : { m: intArray(row.m, `${where}.m`, 0, 8) }),
        ...(sel === undefined ? {} : { sel }),
        ...(row.bonus === undefined ? {} : { bonus: tuple3Array(row.bonus, `${where}.bonus`) }),
    };
}

function validateItemUse(value: unknown, index: number): ItemUseRow {
    const where = `tables.itemUse[${index}]`;
    const row = objectAt(value, where);
    return {
        eventId: integer(row.eventId, `${where}.eventId`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        itemId: integer(row.itemId, `${where}.itemId`, 1),
        ...(row.exchangeType === undefined ? {} : { exchangeType: integer(row.exchangeType, `${where}.exchangeType`, 1) }),
        m: row.m === null ? null : intArray(row.m, `${where}.m`, 0, 8),
        got: tuple3Array(row.got, `${where}.got`),
    };
}

function validateQuestSeen(value: unknown, index: number): QuestSeenRow {
    const where = `tables.questSeen[${index}]`;
    const row = objectAt(value, where);
    const firstTs = timestamp(row.firstTs, `${where}.firstTs`);
    const lastTs = timestamp(row.lastTs, `${where}.lastTs`);
    if (lastTs < firstTs) invalid(`${where}.lastTs 不得早於 firstTs。`);
    // title／detail 是後來新增的選填欄位，舊備份沒有。
    for (const key of ['title', 'detail'] as const) {
        if (row[key] !== undefined && typeof row[key] !== 'string') invalid(`${where}.${key} 必須是字串。`);
    }
    return {
        questNo: integer(row.questNo, `${where}.questNo`, 1),
        firstTs,
        lastTs,
        firstEventId: integer(row.firstEventId, `${where}.firstEventId`, 1),
        lastEventId: integer(row.lastEventId, `${where}.lastEventId`, 1),
        ...(typeof row.title === 'string' && row.title ? { title: row.title } : {}),
        ...(typeof row.detail === 'string' && row.detail ? { detail: row.detail } : {}),
    };
}

function validateMaterialUse(value: unknown, index: number): MaterialUseRow {
    const where = `tables.materialUse[${index}]`;
    const row = objectAt(value, where);
    const eventId = integer(row.eventId, `${where}.eventId`, 1);
    const ts = timestamp(row.ts, `${where}.ts`);
    if (row.kind === 'bucket') {
        if (row.via !== 'start' && row.via !== 'speedchange') invalid(`${where}.via 必須是 start 或 speedchange。`);
        return {
            eventId, ts, kind: 'bucket', via: row.via,
            ...(row.shipId === undefined ? {} : { shipId: integer(row.shipId, `${where}.shipId`, 1) }),
        };
    }
    if (row.kind === 'airSupply') {
        const cost = (value: unknown, field: string) => (value === null ? null : integer(value, `${where}.${field}`));
        return {
            eventId, ts, kind: 'airSupply',
            areaId: integer(row.areaId, `${where}.areaId`, 1),
            fuel: cost(row.fuel, 'fuel'), bauxite: cost(row.bauxite, 'bauxite'),
        };
    }
    if (row.kind === 'remodel') {
        return {
            eventId, ts, kind: 'remodel',
            shipId: integer(row.shipId, `${where}.shipId`, 1),
            fromMst: integer(row.fromMst, `${where}.fromMst`, 1),
        };
    }
    return invalid(`${where}.kind 必須是 bucket、remodel 或 airSupply。`);
}

function resources4(value: unknown, where: string, minimum: number): [number, number, number, number] {
    const list = numberArray(value, where, minimum);
    if (list.length !== 4) invalid(`${where} 必須是 4 項數值。`);
    return list as [number, number, number, number];
}

function validateSortieBill(value: unknown, index: number): SortieBillRow {
    const where = `tables.sortieBills[${index}]`;
    const row = objectAt(value, where);
    const ids = (field: string) => arrayAt(row[field], `${where}.${field}`)
        .map((entry, at) => integer(entry, `${where}.${field}[${at}]`, 1));
    const delta = (field: string) => (row[field] === null ? null : resources4(row[field], `${where}.${field}`, -Infinity));
    const ships = arrayAt(row.ships, `${where}.ships`).map((entry, at) => {
        const at_ = `${where}.ships[${at}]`;
        const ship = objectAt(entry, at_);
        if (ship.estimated !== undefined && ship.estimated !== true) invalid(`${at_}.estimated 只能是 true。`);
        return {
            id: integer(ship.id, `${at_}.id`, 1), masterId: integer(ship.masterId, `${at_}.masterId`, 1),
            fuel: finiteNumber(ship.fuel, `${at_}.fuel`), ammo: finiteNumber(ship.ammo, `${at_}.ammo`),
            bauxite: finiteNumber(ship.bauxite, `${at_}.bauxite`),
            repairFuel: finiteNumber(ship.repairFuel, `${at_}.repairFuel`),
            repairSteel: finiteNumber(ship.repairSteel, `${at_}.repairSteel`),
            ...(ship.estimated === true ? { estimated: true as const } : {}),
        };
    });
    return {
        sortieKey: integer(row.sortieKey, `${where}.sortieKey`, 1),
        ts: timestamp(row.ts, `${where}.ts`),
        map: nonEmptyString(row.map, `${where}.map`),
        ...(row.difficulty === undefined ? {} : { difficulty: integer(row.difficulty, `${where}.difficulty`, 1) }),
        ships,
        payable: resources4(row.payable, `${where}.payable`, 0),
        balanceDelta: delta('balanceDelta'),
        specialDelta: delta('specialDelta'),
        planesLost: integer(row.planesLost, `${where}.planesLost`),
        estimated: booleanValue(row.estimated, `${where}.estimated`),
        damagedShipIds: ids('damagedShipIds'),
        lostShipIds: ids('lostShipIds'),
        ...(row.support === undefined ? {} : {
            support: arrayAt(row.support, `${where}.support`).map((entry, at) => {
                const at_ = `${where}.support[${at}]`;
                const fleet = objectAt(entry, at_);
                return {
                    deckId: integer(fleet.deckId, `${at_}.deckId`, 1),
                    payable: resources4(fleet.payable, `${at_}.payable`, 0),
                    planesLost: integer(fleet.planesLost, `${at_}.planesLost`),
                    estimated: booleanValue(fleet.estimated, `${at_}.estimated`),
                };
            }),
        }),
    };
}

// 戰果排行榜紀錄（v15 起）：主鍵必須與內容一致（self:${publishedAt} 或 cutoff:${publishedAt}:${rank}），
// publishedAt 必須對齊每日 03:00／15:00 JST 公布時刻；manual 列不得帶 eventId，auto／self 必帶正整數 eventId。
function validateSenkaRanking(value: unknown, index: number): SenkaRankingRow {
    const where = `tables.senkaRankings[${index}]`;
    const row = objectAt(value, where);
    const publishedAt = timestamp(row.publishedAt, `${where}.publishedAt`);
    if (!isAlignedRankingPublishedAt(publishedAt)) {
        invalid(`${where}.publishedAt 必須對齊榜單公布時刻（每日 03:00／15:00 JST）。`);
    }
    const ts = timestamp(row.ts, `${where}.ts`);
    const rank = integer(row.rank, `${where}.rank`, 1);
    const score = integer(row.score, `${where}.score`, 0);
    if (row.kind === 'self') {
        const expectedKey = senkaSelfKey(publishedAt);
        if (row.key !== expectedKey) invalid(`${where}.key 必須是 ${expectedKey}。`);
        const eventId = integer(row.eventId, `${where}.eventId`, 1);
        return { key: expectedKey, kind: 'self', publishedAt, score, rank, ts, eventId };
    }
    if (row.kind === 'cutoff') {
        const expectedKey = senkaCutoffKey(publishedAt, rank);
        if (row.key !== expectedKey) invalid(`${where}.key 必須是 ${expectedKey}。`);
        if (row.mode !== 'auto' && row.mode !== 'manual') invalid(`${where}.mode 必須是 auto 或 manual。`);
        if (row.mode === 'auto') {
            const eventId = integer(row.eventId, `${where}.eventId`, 1);
            return { key: expectedKey, kind: 'cutoff', publishedAt, rank, score, mode: 'auto', ts, eventId };
        }
        if (row.eventId !== undefined) invalid(`${where}.eventId 在 manual 模式不得存在。`);
        return { key: expectedKey, kind: 'cutoff', publishedAt, rank, score, mode: 'manual', ts };
    }
    invalid(`${where}.kind 必須是 self 或 cutoff。`);
}

// 逐月對帳玩家自填最終結果（v15 起）：純使用者輸入，不參照 event id。
function validateSenkaMonth(value: unknown, index: number): SenkaMonthRow {
    const where = `tables.senkaMonths[${index}]`;
    const row = objectAt(value, where);
    if (!isSenkaMonthKey(row.month)) invalid(`${where}.month 必須是 YYYY-MM 格式的作戰月。`);
    if (!isSenkaFinalTier(row.finalTier)) {
        invalid(`${where}.finalTier 必須是 top5、top20、top100、top500 或 out。`);
    }
    return {
        month: row.month,
        finalTier: row.finalTier,
        updatedAt: timestamp(row.updatedAt, `${where}.updatedAt`),
    };
}

function determineKind(schemaVersion: number, kind: unknown, tables: UnknownRecord): BackupKind {
    const names = Object.keys(tables);
    const expected = (allowed: readonly string[]) => names.every(name => allowed.includes(name));
    if (schemaVersion === 1) {
        // legacy-full 是本模組對 v1 無 kind 資料的正規化名稱；接受它可讓 restoreBackup()
        // 安全地再次驗證已解析的 envelope，亦相容 kind 標為 full 的 v1 envelope。
        if (kind !== undefined && kind !== 'full' && kind !== 'legacy-full') {
            invalid('schemaVersion 1 只支援 legacy-full 備份。');
        }
        const required = ['snapshot', 'sorties', 'expeditions', 'factory', 'replays', 'wanted'];
        if (!required.every(name => names.includes(name)) || !expected(required)) {
            invalid('schemaVersion 1 的 legacy-full 備份必須且只能包含完整的六張表。');
        }
        return 'legacy-full';
    }
    // v6 起一律是一份完整備份。拆分檔的「省空間」其實是讓使用者少帶重播資料，
    // 造成出擊詳情無從重建；若真的要縮小檔案，應由保留規則或壓縮處理，不能犧牲還原語意。
    if (schemaVersion >= 6) {
        if (kind !== 'full') invalid(`schemaVersion ${schemaVersion} 的 kind 必須是 full。`);
        const required = schemaVersion >= 16 ? TABLE_NAMES
            : schemaVersion === 15 ? TABLE_NAMES_V15
            : schemaVersion >= 11 ? TABLE_NAMES_V11
            : schemaVersion === 10 ? TABLE_NAMES_V10
            : schemaVersion === 9 ? TABLE_NAMES_V9
            : schemaVersion === 8 ? TABLE_NAMES_V8
            : schemaVersion === 7 ? TABLE_NAMES_V7 : TABLE_NAMES_V6;
        if (!required.every(name => names.includes(name)) || !expected(required)) {
            invalid(`full 備份的 tables 組合與 schemaVersion ${schemaVersion} 不相容。`);
        }
        return 'full';
    }
    if (kind !== 'restore' && kind !== 'replays') invalid(`schemaVersion ${schemaVersion} 的 kind 必須是 restore 或 replays。`);
    // 每個版本的 restore 表組合各自固定：舊檔不得因為缺少後來新增的表而被拒，
    // 新檔也不得少帶。v4 新增 eventPlans（活動作戰板）、v5 新增資源紀錄兩張表。
    const restoreTables = schemaVersion >= 5
        ? ['snapshot', 'sorties', 'expeditions', 'factory', 'wanted', 'shipObtained', 'eventPlans',
            'resources', 'resourceMarks']
        : schemaVersion === 4
        ? ['snapshot', 'sorties', 'expeditions', 'factory', 'wanted', 'shipObtained', 'eventPlans']
        : schemaVersion === 3
            ? ['snapshot', 'sorties', 'expeditions', 'factory', 'wanted', 'shipObtained']
            : ['snapshot', 'sorties', 'expeditions', 'factory', 'wanted'];
    const required = kind === 'restore' ? restoreTables : ['replays'];
    if (!required.every(name => names.includes(name)) || !expected(required)) {
        invalid(`${kind} 備份的 tables 組合與 schemaVersion ${schemaVersion} 不相容。`);
    }
    return kind;
}

function validateTables(value: unknown, schemaVersion: number): BackupTables {
    const tables = objectAt(value, 'tables');
    for (const name of Object.keys(tables)) {
        if (!(TABLE_NAMES as readonly string[]).includes(name)) invalid(`tables.${name} 不是支援的資料表。`);
        arrayAt(tables[name], `tables.${name}`);
    }
    const unique = <T>(rows: T[], keyOf: (row: T) => string | number, where: string): T[] => {
        const keys = new Set<string | number>();
        for (const row of rows) {
            const key = keyOf(row);
            if (keys.has(key)) invalid(`${where} 含有重複主鍵 ${String(key)}。`);
            keys.add(key);
        }
        return rows;
    };
    const snapshot = tables.snapshot === undefined ? undefined
        : unique((tables.snapshot as unknown[]).map(validateSnapshot), row => row.path, 'tables.snapshot');
    const sorties = tables.sorties === undefined ? undefined
        : unique((tables.sorties as unknown[]).map((row, index) => validateSortie(row, index, schemaVersion)), row => row.eventId, 'tables.sorties');
    const expeditions = tables.expeditions === undefined ? undefined
        : unique((tables.expeditions as unknown[]).map(validateExpedition), row => row.eventId, 'tables.expeditions');
    const factory = tables.factory === undefined ? undefined
        : unique((tables.factory as unknown[]).map(validateFactory), row => row.eventId, 'tables.factory');
    const replays = tables.replays === undefined ? undefined
        : unique((tables.replays as unknown[]).map(validateReplay), row => row.sortieKey, 'tables.replays');
    const wanted = tables.wanted === undefined ? undefined : (tables.wanted as unknown[]).map(validateWanted);
    const shipObtained = tables.shipObtained === undefined ? undefined
        : unique((tables.shipObtained as unknown[]).map(validateShipObtained), row => row.id, 'tables.shipObtained');
    const eventPlans = tables.eventPlans === undefined ? undefined
        : unique((tables.eventPlans as unknown[]).map(validateEventPlan), row => row.areaId, 'tables.eventPlans');
    const resources = tables.resources === undefined ? undefined
        : unique((tables.resources as unknown[]).map((row, index) => validateResource(row, index, schemaVersion)), row => row.eventId, 'tables.resources');
    const resourceMarks = tables.resourceMarks === undefined ? undefined
        : unique((tables.resourceMarks as unknown[]).map(validateResourceMark), row => row.key, 'tables.resourceMarks');
    const questObserved = tables.questObserved === undefined ? undefined
        : unique((tables.questObserved as unknown[]).map((row, index) => validateQuestObserved(row, index, schemaVersion)), row => row.eventId, 'tables.questObserved');
    const itemUse = tables.itemUse === undefined ? undefined
        : unique((tables.itemUse as unknown[]).map(validateItemUse), row => row.eventId, 'tables.itemUse');
    const questSeen = tables.questSeen === undefined ? undefined
        : unique((tables.questSeen as unknown[]).map(validateQuestSeen), row => row.questNo, 'tables.questSeen');
    const goals = tables.goals === undefined ? undefined
        : unique((tables.goals as unknown[]).map((row, index) => validateGoal(row, index, schemaVersion)), row => row.key, 'tables.goals');
    const materialUse = tables.materialUse === undefined ? undefined
        : unique((tables.materialUse as unknown[]).map(validateMaterialUse), row => row.eventId, 'tables.materialUse');
    const sortieBills = tables.sortieBills === undefined ? undefined
        : unique((tables.sortieBills as unknown[]).map(validateSortieBill), row => row.sortieKey, 'tables.sortieBills');
    const senkaRankings = tables.senkaRankings === undefined ? undefined
        : unique((tables.senkaRankings as unknown[]).map(validateSenkaRanking), row => row.key, 'tables.senkaRankings');
    const senkaMonths = tables.senkaMonths === undefined ? undefined
        : unique((tables.senkaMonths as unknown[]).map(validateSenkaMonth), row => row.month, 'tables.senkaMonths');
    return {
        ...(snapshot === undefined ? {} : { snapshot }),
        ...(sorties === undefined ? {} : { sorties }),
        ...(expeditions === undefined ? {} : { expeditions }),
        ...(factory === undefined ? {} : { factory }),
        ...(replays === undefined ? {} : { replays }),
        ...(wanted === undefined ? {} : { wanted }),
        ...(shipObtained === undefined ? {} : { shipObtained }),
        ...(eventPlans === undefined ? {} : { eventPlans }),
        ...(resources === undefined ? {} : { resources }),
        ...(resourceMarks === undefined ? {} : { resourceMarks }),
        ...(questObserved === undefined ? {} : { questObserved }),
        ...(itemUse === undefined ? {} : { itemUse }),
        ...(questSeen === undefined ? {} : { questSeen }),
        ...(goals === undefined ? {} : { goals }),
        ...(materialUse === undefined ? {} : { materialUse }),
        ...(sortieBills === undefined ? {} : { sortieBills }),
        ...(senkaRankings === undefined ? {} : { senkaRankings }),
        ...(senkaMonths === undefined ? {} : { senkaMonths }),
    };
}

// 目標的主鍵必須與內容一致（`remodel:${shipId}`），否則同一艘艦可能帶進兩個目標。
// 備蓄目標（v12 起）只有一列，主鍵固定；期限為 null 或有效的 YYYY-MM-DD。
function validateGoal(value: unknown, index: number, schemaVersion: number): GoalRow {
    const where = `tables.goals[${index}]`;
    const row = objectAt(value, where);
    if (row.kind === 'stockpile' && schemaVersion >= 12) {
        if (row.key !== STOCKPILE_GOAL_KEY) invalid(`${where}.key 必須是 ${STOCKPILE_GOAL_KEY}。`);
        if (row.until !== null && !isStockpileDate(row.until)) invalid(`${where}.until 必須是 null 或 YYYY-MM-DD 日期。`);
        return { key: STOCKPILE_GOAL_KEY, kind: 'stockpile', until: row.until };
    }
    if (row.kind !== 'remodel') invalid(`${where}.kind 必須是 remodel${schemaVersion >= 12 ? ' 或 stockpile' : ''}。`);
    const shipId = integer(row.shipId, `${where}.shipId`, 1);
    if (row.key !== `remodel:${shipId}`) invalid(`${where}.key 必須是 remodel:${shipId}。`);
    return {
        key: row.key,
        kind: 'remodel',
        order: integer(row.order, `${where}.order`, 0),
        shipId,
        targetMst: integer(row.targetMst, `${where}.targetMst`, 1),
    };
}

function continuableSourceEventId(value: unknown, where: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
        invalid(`${where} 必須是正的有限來源 event ID。`);
    }
    const reservationKey = Math.ceil(value);
    if (!Number.isSafeInteger(reservationKey)
        || reservationKey > MAX_RESTORABLE_SOURCE_EVENT_ID) {
        invalid(`${where} 超出可安全延續的來源 event ID 範圍。`);
    }
    return value;
}

// 集中列舉所有會引用來源安裝 numeric event ID 的欄位。factory.eventId 可帶小數主鍵，
// 上界會在 reservation 時以 Math.ceil() 正規化，不能只看整數型欄位。
export function highestReferencedEventId(tables: BackupTables): number {
    let highest = 0;
    const include = (value: unknown, where: string) => {
        if (value === undefined) return;
        highest = Math.max(highest, continuableSourceEventId(value, where));
    };

    tables.snapshot?.forEach((row, index) => include(row.eventId, `tables.snapshot[${index}].eventId`));
    tables.sorties?.forEach((row, index) => {
        include(row.eventId, `tables.sorties[${index}].eventId`);
        include(row.sortieKey, `tables.sorties[${index}].sortieKey`);
    });
    tables.factory?.forEach((row, index) => include(row.eventId, `tables.factory[${index}].eventId`));
    tables.replays?.forEach((row, index) => include(row.sortieKey, `tables.replays[${index}].sortieKey`));
    tables.expeditions?.forEach((row, index) => include(row.eventId, `tables.expeditions[${index}].eventId`));
    tables.wanted?.forEach((row, index) => include(row.eventId, `tables.wanted[${index}].eventId`));
    tables.shipObtained?.forEach((row, index) => {
        include(row.observedEventId, `tables.shipObtained[${index}].observedEventId`);
    });
    tables.resources?.forEach((row, index) => include(row.eventId, `tables.resources[${index}].eventId`));
    tables.resourceMarks?.forEach((row, index) => include(row.eventId, `tables.resourceMarks[${index}].eventId`));
    tables.questObserved?.forEach((row, index) => include(row.eventId, `tables.questObserved[${index}].eventId`));
    tables.itemUse?.forEach((row, index) => include(row.eventId, `tables.itemUse[${index}].eventId`));
    tables.questSeen?.forEach((row, index) => {
        include(row.firstEventId, `tables.questSeen[${index}].firstEventId`);
        include(row.lastEventId, `tables.questSeen[${index}].lastEventId`);
    });
    tables.materialUse?.forEach((row, index) => include(row.eventId, `tables.materialUse[${index}].eventId`));
    tables.sortieBills?.forEach((row, index) => include(row.sortieKey, `tables.sortieBills[${index}].sortieKey`));
    tables.senkaRankings?.forEach((row, index) => include(row.eventId, `tables.senkaRankings[${index}].eventId`));
    return highest;
}

// 由 validateBackupEnvelope() 親手產出的 envelope。UI 路徑 parse → combine → restore 會把同一份
// 資料過三關，每關都整份走訪；已在集合內的物件是本模組剛驗證過的產物，不必再驗。
// 只認物件身分，外部傳入的原始輸入（含手工組出的同形物件）一律仍完整驗證。
const validatedEnvelopes = new WeakSet<object>();

function ensureValidated(value: unknown): ValidatedBackupEnvelope {
    return typeof value === 'object' && value !== null && validatedEnvelopes.has(value)
        ? value as ValidatedBackupEnvelope
        : validateBackupEnvelope(value);
}

// 任何寫入之前一次完成全部驗證。回傳值是已驗證、時間戳正規化後的安全資料。
export function validateBackupEnvelope(value: unknown): ValidatedBackupEnvelope {
    const envelope = objectAt(value, '備份 envelope');
    assertNoApiToken(envelope);
    const schemaVersion = integer(envelope.schemaVersion, 'schemaVersion', 1);
    if (schemaVersion > BACKUP_SCHEMA_VERSION) invalid(`不支援較新的備份版本 ${schemaVersion}。`);
    const rawTables = objectAt(envelope.tables, 'tables');
    const kind = determineKind(schemaVersion, envelope.kind, rawTables);
    const tables = validateTables(rawTables, schemaVersion);
    highestReferencedEventId(tables);
    const validated: ValidatedBackupEnvelope = {
        schemaVersion,
        kind,
        exportedAt: timestamp(envelope.exportedAt, 'exportedAt'),
        tables,
        questFlow: validateQuestFlow(envelope.questFlow),
        sortieExclude: validateSortieExclude(envelope.sortieExclude),
        sortieExcludeCatch: envelope.sortieExcludeCatch === undefined
            ? undefined : booleanValue(envelope.sortieExcludeCatch, 'sortieExcludeCatch'),
        senkaTarget: validateSenkaTarget(envelope.senkaTarget, schemaVersion),
        improvePins: validateImprovePins(envelope.improvePins, schemaVersion),
    };
    validatedEnvelopes.add(validated);
    return validated;
}

export function parseBackupJson(text: string): ValidatedBackupEnvelope {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        invalid('備份檔不是有效的 JSON。');
    }
    return validateBackupEnvelope(parsed);
}

/**
 * 唯一的現行匯出格式。完整資訊與重播層同檔，使用者不會因少選一個檔案而得到半套出擊紀錄。
 * 保留規則若已裁掉某場 replay，這裡如實匯出當下仍保留的資料，絕不在備份時額外刪資料。
 */
export async function buildFullEnvelope(
    database: Pick<KcDb, 'snapshot' | 'sorties' | 'expeditions' | 'factory' | 'replays' | 'wanted'
        | 'shipObtained' | 'eventPlans' | 'resources' | 'resourceMarks' | 'questObserved' | 'itemUse' | 'questSeen'
        | 'goals' | 'materialUse' | 'sortieBills' | 'senkaRankings' | 'senkaMonths'>,
): Promise<BackupEnvelope> {
    const [snapshot, sorties, expeditions, factory, wanted, shipObtained, eventPlans,
        resources, resourceMarks, questObserved, itemUse, questSeen, goals, materialUse, sortieBills,
        senkaRankings, senkaMonths, replays] = await Promise.all([
        database.snapshot.toArray(), database.sorties.toArray(), database.expeditions.toArray(),
        database.factory.toArray(), database.wanted.toArray(), database.shipObtained.toArray(),
        database.eventPlans.toArray(), database.resources.toArray(), database.resourceMarks.toArray(),
        database.questObserved.toArray(), database.itemUse.toArray(), database.questSeen.toArray(), database.goals.toArray(),
        database.materialUse.toArray(), database.sortieBills.toArray(),
        database.senkaRankings.toArray(), database.senkaMonths.toArray(), database.replays.toArray(),
    ]);
    return {
        schemaVersion: BACKUP_SCHEMA_VERSION, kind: 'full', exportedAt: Date.now(),
        tables: {
            snapshot, sorties, expeditions, factory, wanted, shipObtained, eventPlans,
            resources, resourceMarks, questObserved, itemUse, questSeen, goals, materialUse, sortieBills,
            senkaRankings, senkaMonths, replays,
        },
        questFlow: readQuestFlowBackupPrefs(),
        sortieExclude: loadExcludedMaps(),
        sortieExcludeCatch: loadExcludeCatch(),
        senkaTarget: loadSenkaTarget(),
        improvePins: loadImprovePins(),
    };
}

/**
 * 把使用者一次選取的檔案正規化成一份可還原資料。
 *
 * 現行 v6 full 與 v1 legacy-full 各自可單檔匯入；v2–v5 的 restore/replays 則必須同時
 * 選取，才不會重新引入「還原成功但出擊詳情消失」的半套狀態。這一步只組記憶體資料，真正
 * 的 destination preflight 與所有 writes 仍由 restoreBackup() 的單一 transaction 負責。
 */
export function combineBackupEnvelopes(inputs: readonly unknown[]): ValidatedBackupEnvelope {
    const envelopes = inputs.map(ensureValidated);
    if (envelopes.length === 1) {
        const only = envelopes[0];
        if (only.kind === 'full' || only.kind === 'legacy-full') return only;
        invalid('舊版拆分備份必須同時選取 restore 與 replays 兩個檔案。');
    }
    if (envelopes.length !== 2) invalid('請選取一個完整備份檔，或一組舊版 restore 與 replays 檔。');

    const restore = envelopes.find(envelope => envelope.kind === 'restore');
    const replays = envelopes.find(envelope => envelope.kind === 'replays');
    if (!restore || !replays) {
        invalid('舊版備份必須剛好包含一個 restore 檔與一個 replays 檔。');
    }

    // 輸入格式未定義的表在遷移成 v6 full 時以空表表示「來源沒有歷史」，
    // 不猜測、更不從 snapshot/raw event 回填。兩張來源表完全不重疊，故不存在 merge 覆寫。
    const tables: BackupTables = {
        snapshot: restore.tables.snapshot ?? [],
        sorties: restore.tables.sorties ?? [],
        expeditions: restore.tables.expeditions ?? [],
        factory: restore.tables.factory ?? [],
        wanted: restore.tables.wanted ?? [],
        shipObtained: restore.tables.shipObtained ?? [],
        eventPlans: restore.tables.eventPlans ?? [],
        resources: restore.tables.resources ?? [],
        resourceMarks: restore.tables.resourceMarks ?? [],
        questObserved: restore.tables.questObserved ?? [],
        itemUse: restore.tables.itemUse ?? [],
        questSeen: restore.tables.questSeen ?? [],
        goals: restore.tables.goals ?? [],
        materialUse: restore.tables.materialUse ?? [],
        sortieBills: restore.tables.sortieBills ?? [],
        senkaRankings: restore.tables.senkaRankings ?? [],
        senkaMonths: restore.tables.senkaMonths ?? [],
        replays: replays.tables.replays ?? [],
    };
    return {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        kind: 'full',
        exportedAt: Math.max(restore.exportedAt, replays.exportedAt),
        tables,
        questFlow: restore.questFlow,
        sortieExclude: restore.sortieExclude,
        sortieExcludeCatch: restore.sortieExcludeCatch,
        senkaTarget: restore.senkaTarget,
        improvePins: restore.improvePins,
    };
}

export function countBackupRecords(tables: BackupTables): number {
    return TABLE_NAMES.reduce((count, name) => count + (tables[name]?.length ?? 0), 0);
}

export interface BackupSummary {
    totalRecords: number;
    sorties: number;
    expeditions: number;
    replays: number;
    latestRecordTs: number | null;
}

/** 產出雙邊比對用的精簡摘要（總筆數、主要紀錄數、最新紀錄時間戳）。 */
export function summarizeBackupTables(tables: BackupTables): BackupSummary {
    let latest: number | null = null;
    const consider = (value: unknown) => {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
            if (latest === null || value > latest) latest = value;
        }
    };
    const tsTables = [
        tables.snapshot, tables.sorties, tables.expeditions, tables.factory, tables.replays,
        tables.resources, tables.resourceMarks, tables.questObserved, tables.itemUse,
        tables.materialUse, tables.sortieBills,
    ] as const;
    for (const rows of tsTables) {
        if (!rows) continue;
        for (const row of rows) consider((row as { ts?: unknown }).ts);
    }
    if (tables.questSeen) {
        for (const row of tables.questSeen) consider(row.lastTs);
    }
    if (tables.senkaRankings) {
        for (const row of tables.senkaRankings) consider(row.publishedAt);
    }
    return {
        totalRecords: countBackupRecords(tables),
        sorties: tables.sorties?.length ?? 0,
        expeditions: tables.expeditions?.length ?? 0,
        replays: tables.replays?.length ?? 0,
        latestRecordTs: latest,
    };
}

/** 備份表全空且沒有任務釘選／人工完成＝全新安裝尚未擷取／還原。這種 envelope 不得寫檔，以免蓋掉資料夾裡的舊備份。 */
export function isEmptyBackup(tables: BackupTables, questFlow?: QuestFlowBackupPrefs): boolean {
    return countBackupRecords(tables) === 0 && !hasQuestFlowBackupPrefs(questFlow);
}

function localFileStamp(exportedAt: number): string {
    const d = new Date(exportedAt);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * 資料夾／下載用檔名。時間戳用**本地**年月日時分秒（不是 UTC），檔系統安全（無冒號）。
 * 每次備份都是新檔：同一天不同時間不會互蓋；同一秒再備由 `seq` 加 `-2`、`-3`。
 */
export function backupFileName(exportedAt: number, seq = 1): string {
    const stamp = localFileStamp(exportedAt);
    return seq <= 1
        ? `kanmusu-backup-${stamp}.json`
        : `kanmusu-backup-${stamp}-${seq}.json`;
}

/** 覆蓋還原前自動下載的本機安全備份檔名。 */
export function safetyBackupFileName(exportedAt: number): string {
    return `kanmusu-before-replace-${localFileStamp(exportedAt)}.json`;
}

/** 在已佔用的檔名上往後加序號，直到找到空位。`taken` 為 true＝這個名字已經有檔。 */
export async function unusedBackupFileName(
    exportedAt: number,
    taken: (name: string) => boolean | Promise<boolean>,
): Promise<string> {
    for (let seq = 1; seq <= 999; seq++) {
        const name = backupFileName(exportedAt, seq);
        if (!(await taken(name))) return name;
    }
    throw new Error('找不到可用的備份檔名。');
}

function hasRestoreRows(tables: BackupTables): boolean {
    return Boolean(
        tables.snapshot?.length
        || tables.sorties?.length
        || tables.expeditions?.length
        || tables.factory?.length
        || tables.wanted?.length
        || tables.shipObtained?.length
        || tables.eventPlans?.length
        || tables.resources?.length
        || tables.resourceMarks?.length
        || tables.questObserved?.length
        || tables.itemUse?.length
        || tables.questSeen?.length
        || tables.goals?.length
        || tables.materialUse?.length
        || tables.sortieBills?.length
        || tables.senkaRankings?.length
        || tables.senkaMonths?.length,
    );
}

function hasReplayRows(tables: BackupTables): boolean {
    return Boolean(tables.replays?.length);
}

function restoreMarker(allMetaRows: DatabaseMetaRow[]): BackupRestoreMetaRow | undefined {
    // 「乾淨環境」判定看的是**會影響還原正確性**的 metadata：projection 游標（代表這台
    // 機器已投影過自己的 raw events）與前一次匯入的 marker。純顯示偏好不在此列——
    // `game-page`（遊戲頁靜音／語言鏡像，見 background.ts）既不引用任何 event id、也不
    // 參與投影，它存在只代表使用者按過靜音鈕，不構成「來源不明的既有資料」。`cond-phase`
    // （士氣回復相位推估，見 utils/cond-phase-store.ts）與 `alarm-schedule`（跨重啟鬧鐘排程，
    // 見 utils/alarm-schedule.ts）同理：遺失只退回重建，還原的乾淨環境判定略過它們。
    // ⚠️ 新增 meta key 前先問：它能不能讓還原後的資料語意出錯？能，就不要放進這個白名單。
    const metaRows = allMetaRows.filter(row =>
        row.key !== GAME_PAGE_META_KEY
        && row.key !== COND_PHASE_META_KEY
        && row.key !== POST_PROCESS_SKIP_META_KEY
        && row.key !== ALARM_SCHEDULE_META_KEY);
    if (metaRows.length === 0) return undefined;
    if (metaRows.length !== 1 || metaRows[0].key !== BACKUP_RESTORE_META_KEY) {
        destinationInvalid('還原環境已有 projection 或來源不明的 metadata。');
    }
    const marker = metaRows[0];
    if (typeof marker.importedRestore !== 'boolean'
        || typeof marker.importedReplays !== 'boolean'
        || (!marker.importedRestore && !marker.importedReplays)
        || typeof marker.highestSourceEventId !== 'number'
        || !Number.isFinite(marker.highestSourceEventId)
        || marker.highestSourceEventId < 0
        || (marker.highestSourceEventId > 0 && marker.highestSourceEventId < 1)
        || !Number.isSafeInteger(Math.ceil(marker.highestSourceEventId))
        || Math.ceil(marker.highestSourceEventId) > MAX_RESTORABLE_SOURCE_EVENT_ID
        || !Number.isSafeInteger(marker.nextEventId)
        || marker.nextEventId < 1
        || marker.nextEventId > Number.MAX_SAFE_INTEGER
        || marker.nextEventId <= Math.ceil(marker.highestSourceEventId)
        || !Number.isFinite(marker.updatedAt)
        || marker.updatedAt < 0) {
        destinationInvalid('還原環境的安全匯入 metadata 已損壞。');
    }
    return marker;
}

const RESERVATION_DEBUG_PATH = '__kc_backup_sequence_reservation__';

function existingTables(
    snapshot: SnapshotRow[],
    sorties: SortieLogRow[],
    expeditions: ExpeditionRow[],
    factory: FactoryLogRow[],
    replays: ReplayRow[],
    wanted: WantedRow[],
    shipObtained: ShipObtainedRow[],
    eventPlans: EventPlanRow[],
    resources: ResourceRow[],
    resourceMarks: ResourceMarkRow[],
    questObserved: QuestObservedRow[],
    itemUse: ItemUseRow[],
    questSeen: QuestSeenRow[],
    goals: GoalRow[],
    materialUse: MaterialUseRow[],
    sortieBills: SortieBillRow[],
    senkaRankings: SenkaRankingRow[],
    senkaMonths: SenkaMonthRow[],
): BackupTables {
    return {
        snapshot, sorties, expeditions, factory, replays, wanted, shipObtained, eventPlans,
        resources, resourceMarks, questObserved, itemUse, questSeen, goals, materialUse, sortieBills,
        senkaRankings, senkaMonths,
    };
}

async function writeBackupTables(database: KcDb, tables: BackupTables): Promise<void> {
    if (tables.snapshot?.length) await database.snapshot.bulkPut(tables.snapshot);
    if (tables.sorties?.length) await database.sorties.bulkPut(tables.sorties);
    if (tables.expeditions?.length) await database.expeditions.bulkPut(tables.expeditions);
    if (tables.factory?.length) await database.factory.bulkPut(tables.factory);
    if (tables.replays?.length) await database.replays.bulkPut(tables.replays);
    if (tables.shipObtained?.length) await database.shipObtained.bulkPut(tables.shipObtained);
    if (tables.eventPlans?.length) await database.eventPlans.bulkPut(tables.eventPlans);
    if (tables.resources?.length) await database.resources.bulkPut(tables.resources);
    if (tables.resourceMarks?.length) await database.resourceMarks.bulkPut(tables.resourceMarks);
    if (tables.questObserved?.length) await database.questObserved.bulkPut(tables.questObserved);
    if (tables.itemUse?.length) await database.itemUse.bulkPut(tables.itemUse);
    if (tables.questSeen?.length) await database.questSeen.bulkPut(tables.questSeen);
    if (tables.goals?.length) await database.goals.bulkPut(tables.goals);
    if (tables.materialUse?.length) await database.materialUse.bulkPut(tables.materialUse);
    if (tables.sortieBills?.length) await database.sortieBills.bulkPut(tables.sortieBills);
    if (tables.senkaRankings?.length) await database.senkaRankings.bulkPut(tables.senkaRankings);
    if (tables.senkaMonths?.length) await database.senkaMonths.bulkPut(tables.senkaMonths);
    if (tables.wanted?.length) {
        await database.wanted.bulkAdd(tables.wanted.map(({ id: _id, ...row }) => row));
    }
}

function applyBackupLocalPrefs(envelope: ValidatedBackupEnvelope): void {
    // IndexedDB 已提交後才寫 localStorage。舊檔沒有 questFlow／sortieExclude／senkaTarget 不得清空本機設定；
    // 只含 replays 的 complementary 匯入也不該覆寫這些偏好。
    const carriesPrefs = envelope.kind === 'full' || envelope.kind === 'legacy-full' || envelope.kind === 'restore';
    if (carriesPrefs && envelope.questFlow !== undefined) applyQuestFlowBackupPrefs(envelope.questFlow);
    if (carriesPrefs && envelope.sortieExclude !== undefined) saveExcludedMaps(envelope.sortieExclude);
    if (carriesPrefs && envelope.sortieExcludeCatch !== undefined) saveExcludeCatch(envelope.sortieExcludeCatch);
    if (carriesPrefs && envelope.senkaTarget !== undefined) saveSenkaTarget(envelope.senkaTarget);
    if (carriesPrefs && envelope.improvePins !== undefined) saveImprovePins(envelope.improvePins);
}

// destination preflight、所有資料寫入、sequence 推進與 import marker 都鎖在同一個
// transaction。第一次只接受完全乾淨且 generator 未被推進的環境；第二次只接受 marker
// 證明的 complementary split kind。任何拒絕或失敗都不得改動 rows 或 generator。
export async function restoreBackup(database: KcDb, input: unknown): Promise<void> {
    // 這層再次驗證，避免其他未來呼叫端繞過 parseBackupJson() 後直接把不可信值寫進 DB；
    // 已由 validateBackupEnvelope() 產出的 envelope 不重複走訪。
    const envelope = ensureValidated(input);
    const tables = envelope.tables;
    const incomingHighest = highestReferencedEventId(tables);
    await database.transaction('rw', [
        database.events, database.meta, database.notified,
        database.snapshot, database.sorties, database.expeditions, database.factory,
        database.replays, database.wanted, database.shipObtained, database.eventPlans,
        database.resources, database.resourceMarks, database.questObserved, database.itemUse, database.questSeen,
        database.goals, database.materialUse, database.sortieBills,
        database.senkaRankings, database.senkaMonths,
    ], async () => {
        const [
            eventCount, notifiedCount, metaRows,
            currentSnapshot, currentSorties, currentExpeditions, currentFactory,
            currentReplays, currentWanted, currentShipObtained, currentEventPlans,
            currentResources, currentResourceMarks, currentQuestObserved, currentItemUse, currentQuestSeen,
            currentGoals, currentMaterialUse, currentSortieBills,
            currentSenkaRankings, currentSenkaMonths,
        ] = await Promise.all([
            database.events.count(), database.notified.count(), database.meta.toArray(),
            database.snapshot.toArray(), database.sorties.toArray(), database.expeditions.toArray(),
            database.factory.toArray(), database.replays.toArray(), database.wanted.toArray(),
            database.shipObtained.toArray(), database.eventPlans.toArray(),
            database.resources.toArray(), database.resourceMarks.toArray(),
            database.questObserved.toArray(), database.itemUse.toArray(), database.questSeen.toArray(), database.goals.toArray(),
            database.materialUse.toArray(), database.sortieBills.toArray(),
            database.senkaRankings.toArray(), database.senkaMonths.toArray(),
        ]);

        if (eventCount > 0) destinationInvalid('還原環境已有 raw events。');
        if (notifiedCount > 0) destinationInvalid('還原環境已有本機 ingestion side-effect 紀錄。');

        const marker = restoreMarker(metaRows);
        const currentTables = existingTables(
            currentSnapshot, currentSorties, currentExpeditions, currentFactory,
            currentReplays, currentWanted, currentShipObtained, currentEventPlans,
            currentResources, currentResourceMarks, currentQuestObserved, currentItemUse, currentQuestSeen, currentGoals,
            currentMaterialUse, currentSortieBills, currentSenkaRankings, currentSenkaMonths,
        );
        const restoreRowsExist = hasRestoreRows(currentTables);
        const replayRowsExist = hasReplayRows(currentTables);

        if (!marker && (restoreRowsExist || replayRowsExist)) {
            destinationInvalid('還原環境已有來源不明的備份目標資料。');
        }
        if (marker && ((!marker.importedRestore && restoreRowsExist)
            || (!marker.importedReplays && replayRowsExist))) {
            destinationInvalid('還原環境含有 import marker 無法解釋的資料。');
        }

        const importsRestore = envelope.kind === 'restore' || envelope.kind === 'legacy-full' || envelope.kind === 'full';
        const importsReplays = envelope.kind === 'replays' || envelope.kind === 'legacy-full' || envelope.kind === 'full';
        if (importsRestore && (restoreRowsExist || marker?.importedRestore)) {
            destinationInvalid('restore envelope 的目標 tables 已有資料或已完成匯入。');
        }
        if (importsReplays && (replayRowsExist || marker?.importedReplays)) {
            destinationInvalid('replays envelope 的目標 table 已有資料或已完成匯入。');
        }

        let currentHighest = 0;
        try {
            currentHighest = highestReferencedEventId(currentTables);
        } catch (error) {
            if (error instanceof BackupValidationError) {
                destinationInvalid('既有 complementary split data 含有無法安全延續的 event ID。');
            }
            throw error;
        }
        const highestSourceEventId = Math.max(
            incomingHighest,
            currentHighest,
            marker?.highestSourceEventId ?? 0,
        );
        const reservationKey = highestSourceEventId === 0 ? 0 : Math.ceil(highestSourceEventId);

        // fake-indexeddb 6.2.5 對 explicit numeric key 的 abort rollback 有缺口；先由真正
        // auto-increment 取得 guard，會登記 generator rollback。真實 IndexedDB 也遵守同一
        // transaction rollback 語意。guard 立刻刪除，不會成為 raw event 或觸發任何副作用。
        const guardId = await borrowEventId(database.events, RESERVATION_DEBUG_PATH, {
            onOverflow: destinationInvalid,
        });
        const expectedGuardId = marker?.nextEventId ?? 1;
        if (guardId !== expectedGuardId) {
            destinationInvalid('events key generator 顯示來源不明的既有 ingestion 歷史。');
        }

        await writeBackupTables(database, tables);

        if (reservationKey > 0) {
            await borrowEventId(database.events, RESERVATION_DEBUG_PATH, { explicitId: reservationKey });
        }
        const nextEventId = Math.max(guardId + 1, reservationKey + 1);
        if (!Number.isSafeInteger(nextEventId) || nextEventId > Number.MAX_SAFE_INTEGER) {
            invalid('匯入後無法保留安全的下一筆 event ID。');
        }
        await database.meta.put({
            key: BACKUP_RESTORE_META_KEY,
            importedRestore: Boolean(marker?.importedRestore || importsRestore),
            importedReplays: Boolean(marker?.importedReplays || importsReplays),
            highestSourceEventId,
            nextEventId,
            updatedAt: Date.now(),
        });
    });

    applyBackupLocalPrefs(envelope);
}

/**
 * 覆蓋還原（跨電腦／跨瀏覽器接力用）：在單一交易內清空本機既有紀錄並寫入完整備份，
 * 同時讓 events 自增序號保持嚴格單調遞增，不與還原資料或保留偏好的狀態衝突。
 * 任一步驟失敗時 IndexedDB 交易完整回滾，本機既有資料不受損。
 */
export async function replaceBackup(database: KcDb, input: unknown): Promise<void> {
    const envelope = ensureValidated(input);
    if (envelope.kind !== 'full' && envelope.kind !== 'legacy-full') {
        invalid('覆蓋還原只支援完整備份檔。');
    }
    if (isEmptyBackup(envelope.tables, envelope.questFlow)) {
        invalid('覆蓋還原不接受空白備份檔。');
    }

    const tables = envelope.tables;
    const incomingHighest = highestReferencedEventId(tables);
    const reservationKey = incomingHighest === 0 ? 0 : Math.ceil(incomingHighest);

    await database.transaction('rw', [
        database.events, database.meta, database.notified,
        ...TABLE_NAMES.map(name => database[name]),
    ], async () => {
        const now = Date.now();
        const hadAlarmSchedule = Boolean(await database.meta.get(ALARM_SCHEDULE_META_KEY));

        await Promise.all([
            database.events.clear(),
            database.notified.clear(),
            ...TABLE_NAMES.map(name => database[name].clear()),
            database.meta.bulkDelete([
                PROJECTION_META_KEY,
                BACKUP_RESTORE_META_KEY,
                COND_PHASE_META_KEY,
                POST_PROCESS_SKIP_META_KEY,
            ]),
        ]);

        if (hadAlarmSchedule) {
            await database.meta.put({
                key: ALARM_SCHEDULE_META_KEY,
                entries: [],
                updatedAt: now,
            });
        }

        const guardId = await borrowEventId(database.events, RESERVATION_DEBUG_PATH, {
            onOverflow: destinationInvalid,
        });
        if (reservationKey > guardId) {
            await borrowEventId(database.events, RESERVATION_DEBUG_PATH, { explicitId: reservationKey });
        }
        const nextEventId = Math.max(guardId + 1, reservationKey + 1);
        if (!Number.isSafeInteger(nextEventId) || nextEventId > Number.MAX_SAFE_INTEGER) {
            invalid('匯入後無法保留安全的下一筆 event ID。');
        }

        await writeBackupTables(database, tables);

        await database.meta.put({
            key: BACKUP_RESTORE_META_KEY,
            importedRestore: true,
            importedReplays: true,
            highestSourceEventId: incomingHighest,
            nextEventId,
            updatedAt: now,
        });
    });

    applyBackupLocalPrefs(envelope);
}
