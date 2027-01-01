/**
 * 任務追蹤器：本機受注中／可接受／已觀測的任務清單、進度計數、判定紀錄與伺服器對照，
 * 以及這些資料的檢視（QuestView／QuestTrackingView／QuestTrackingDetail）。
 *
 * 由 GameState 建立並持有，只寫任務自己的狀態；需要鎮守府資料（艦娘、裝備、主檔、出擊與演習
 * 編成、戰鬥結算）時經建構子收到的 GameState 唯讀取用。任務事件的分派仍在 GameState.applyEvent，
 * 該處依事件順序呼叫本類別的處理方法。外部程式讀任務資料一律走 GameState 同名的轉呼叫。
 * 與 GameState 一樣是純函式核心：不得依賴 chrome.* 或 DOM。
 */
import type { GameState } from './state';
import type {
    QuestConditionCheck, QuestConditionKind, QuestFleetPlanView, QuestPrepView, QuestTargetView,
    QuestTrackingDetail, QuestTrackingView, QuestView, SortieInfoView, SortieNode,
} from './state';
import { stateFormatters } from './state-format';
import { isBossNode } from './boss-node';
import { parseQuestGoal, resolveQuestGoal, meetsRank, QUEST_ID_OVERRIDES, type QuestActionKind, type QuestGoal } from './quest-progress';
import { questCatalogIdentity } from './quest-identity';
import { yearlyResetMonthFromLabel } from './quest-cycle';
import { questCategoryFromApi, type QuestCategory } from './quest-category';
import {
    compareWithServer, extractTextRule, isVerified, judgeTextBattle, needsRecheck, progressRange, questTier,
    type BattleFacts, type QuestJudgement, type ServerObservation, type TextRule,
} from './quest-tracking';
import {
    evaluateFleetFilter, factoryGains, goalCount, goalTotal, judgeBattleGoals, judgeMissionGoals, judgePracticeGoals, judgeReachGoals,
    questDay, questGoalFor,
    simpleGoalFromDef, sinkingGains,
    type FactoryFacts, type FleetFacts, type QuestGoalDef,
} from './quest-goals';
import { nodeLetter } from './map-node-letters';
import { checkPrep, prepGateOpen, questPrepDef, type PrepFacts, type PrepFleet, type QuestPrepDef } from './quest-prep';

// 顯示命名一律經 state-format.ts 注入（理由見該檔檔頭）。
const localizeShip = (masterId: number | undefined, ja: string | undefined) => stateFormatters.localizeShip(masterId, ja);
const localizeGear = (mstId: number | undefined, ja: string | undefined) => stateFormatters.localizeGear(mstId, ja);
const localizeEquipmentType = (typeId: number | undefined, ja: string | undefined) => stateFormatters.localizeEquipmentType(typeId, ja);

/** 判定紀錄的保留上限；超過時只留最新的，避免長期受注的任務無限成長。 */
const QUEST_JUDGEMENT_CAP = 100;
const QUEST_SERVER_CAP = 30;
interface QuestTrackRecord {
    acceptedTs: number;
    detail: string;
    /** 條件表各子目標的計數；沒有可支援的條件表時為 null。 */
    goalCounts: number[] | null;
    /** 計數所屬的遊戲日（resetInterval 1 的任務換日歸零用）。 */
    goalDay: number;
    textRule: TextRule | null | undefined;
    judgements: QuestJudgement[];
    server: ServerObservation[];
}

export class QuestTracker {
    constructor(private readonly state: GameState) {}

    // apiType＝questlist 的 api_type（1 每日、2 每週、3 每月、4 單發、5 其他），閒置檢查判斷換期用。
    quests = new Map<number, { name: string; detail: string; done: boolean; category: QuestCategory; apiType?: number }>();
    // state 1 是遊戲清單當下可接受的任務；與受注中／達成待領取分開保存，讓總括能誠實
    // 區分「目前看得到但尚未接受」和「本機沒有看過」。
    availableQuests = new Map<number, { name: string; detail: string; category: QuestCategory }>();
    // 任務離開清單後仍保留已觀測的身分差異，避免領獎或放棄後重新套用舊目錄關係。
    private questCatalogMismatches = new Map<number, { name: string; detail: string; category: QuestCategory }>();
    // 任務本機進度追蹤：key＝api_no，只有 resolveQuestGoal() 解得出目標的任務才有條目。
    // count 從「本機首次觀測到該任務」起算（baseline 誠實原則，見 quest-progress.ts）。
    // area/bossOnly/minRank/missionIds 為選填過濾條件，沿用 QuestGoal 的欄位（見該檔說明）。
    questProgress = new Map<number, QuestGoal & { count: number }>();
    // 任務判定紀錄與伺服器對照（quest-tracking.ts）。與 questProgress 同樣只由保留的 raw events
    // 重建、不另存 DB：raw event 裁剪後，較早的判定紀錄隨之消失，進度仍以伺服器回報為準。
    questTracking = new Map<number, QuestTrackRecord>();
    // clearitemget 是本機確實觀測到領取獎勵的證據。仍在 raw events 裡的領獎由 applyEvent
    // 記入；已裁剪或只存在備份 derived table 的列經 ingestArchivedQuestClaim 補回。
    questObservedCompletions = new Map<number, { count: number; lastTs: number }>();
    // 最近一次「全部」或「單發」tab 看到的 api_no。這兩個 tab 才是該分類當下的完整清單，
    // 可用來對「沒出現的單發任務」做缺席推論；遂行中／每日等子集 tab 不得寫入。
    // null＝尚未觀測到這類完整清單，與空陣列（當時 0 件）不同。
    questOnceCatalogNos: number[] | null = null;
    // 曾經出現在任何 questlist tab 的任務（受注中／達成／可接受）。單發前置因此永久可推為完成；
    // 已裁剪的觀測由 db.questSeen 經 ingestArchivedQuestSeen 補回（見 quest-seen.ts）。
    questSeenNos = new Set<number>();
    // 最近一次在清單看到的遊戲標題與說明；任務離開清單後任務導覽仍以封包原文顯示。
    private questSeenText = new Map<number, { title: string; detail: string; ts: number }>();
    // questlist 的 api_label_type 101–112＝年任換期月（見 quest-cycle.ts）。任務離開清單後保留，
    // 下次出現時以新值覆寫；只由保留的 raw events 重建，裁剪後退回目錄的換期月。
    private questYearlyResetMonths = new Map<number, number>();

    onGetMemberQuestlist(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 2020-03-27 起 API 不再分頁：單一 tab 回傳該分類的**全部**任務（遊戲 UI 仍
        // 可能分頁顯示）。api_tab_id：0=全て／1=デイリー／2=ウィークリー／3=マンスリー／
        // 4=単発／5=他／9=遂行中（EO apilist／KC3Kai QuestManager.definePage）。
        // 受注中／達成只在 tab 0 與 9 缺席時刪除；可接受任務只有 tab 0 才是完整集合，
        // tab 9 本來就不含未受注列，缺席不得清掉「全部」剛看到的可接受任務。
        // 單發缺席推論只採 tab 0／4：這兩個才是該範圍當下的完整清單。
        const tabId = Number(req?.api_tab_id);
        const syncActive = tabId === 0 || tabId === 9;
        const syncAvailable = tabId === 0;
        const catalogTab = tabId === 0 || tabId === 4;
        const list = api.api_list;
        const recordOnceCatalog = (nos: number[]) => {
            this.questOnceCatalogNos = nos;
        };
        // api_list 為 null：該 tab 目前 0 件（EO：任務完遂時會變 null）。
        // 子集 tab 的 null 不代表其他分類也空了。
        if (list == null) {
            if (syncActive) {
                this.quests.clear();
                this.questProgress.clear();
                this.questTracking.clear();
            }
            if (syncAvailable) this.availableQuests.clear();
            if (catalogTab) recordOnceCatalog([]);
        } else if (Array.isArray(list)) {
            const seen = new Set<number>();
            for (const q of list) {
                // 空欄是 -1（不是物件），不可當任務讀。
                if (!q || typeof q !== 'object' || !(q.api_no > 0)) continue;
                seen.add(q.api_no);
                const identity = questCatalogIdentity(q.api_no, q.api_title, ts);
                if (identity === 'mismatch') this.questCatalogMismatches.set(q.api_no, {
                    name: q.api_title, detail: q.api_detail ?? '', category: questCategoryFromApi(q.api_category),
                });
                else if (identity === 'match') this.questCatalogMismatches.delete(q.api_no);
                if (q.api_state === 1 || q.api_state === 2 || q.api_state === 3) {
                    this.questSeenNos.add(q.api_no);
                    if (typeof q.api_title === 'string' && q.api_title) {
                        this.recordQuestSeenText(q.api_no, q.api_title, typeof q.api_detail === 'string' ? q.api_detail : '', ts);
                    }
                }
                if (typeof q.api_label_type === 'number') {
                    const resetMonth = yearlyResetMonthFromLabel(q.api_label_type);
                    if (resetMonth !== null) this.questYearlyResetMonths.set(q.api_no, resetMonth);
                    else this.questYearlyResetMonths.delete(q.api_no);
                }
                if (q.api_state === 2 || q.api_state === 3) {
                    this.quests.set(q.api_no, {
                        name: q.api_title,
                        detail: q.api_detail ?? '',
                        done: q.api_state === 3,
                        category: questCategoryFromApi(q.api_category),
                        ...(Number.isInteger(q.api_type) ? { apiType: q.api_type as number } : {}),
                    });
                    this.availableQuests.delete(q.api_no);
                    // 進度只在「本機第一次看到這個任務編號」時初始化——重複的 questlist
                    // 不得把已累積的計數洗回 0。
                    const def = this.questGoal(q.api_no);
                    if (!this.questProgress.has(q.api_no) && !def?.supported) {
                        // 條件表有收錄但事件尚未支援時，不用文字推算次數：那類任務多帶編成或評價條件，
                        // 文字推算會多算。只接受人工核對的目標或單純計數。營運重用編號的新任務
                        // （標題與目錄不同）不套用以編號對應的人工目標，只剩文字推算。
                        const reused = questCatalogIdentity(q.api_no, q.api_title, ts) === 'mismatch';
                        const goal = def
                            ? QUEST_ID_OVERRIDES[q.api_no] ?? simpleGoalFromDef(def)
                            : reused
                                ? parseQuestGoal(q.api_title ?? '', q.api_detail ?? '')
                                : resolveQuestGoal(q.api_no, q.api_title ?? '', q.api_detail ?? '');
                        if (goal) this.questProgress.set(q.api_no, { ...goal, count: 0 });
                    }
                    this.observeQuestServer(q.api_no, q.api_detail ?? '', q.api_progress_flag, q.api_state === 3, ts);
                } else {
                    // state 1=未受注：若已追蹤過（例如放棄後），從面板拿掉。
                    this.quests.delete(q.api_no);
                    this.questProgress.delete(q.api_no);
                    this.questTracking.delete(q.api_no);
                    this.availableQuests.set(q.api_no, {
                        name: q.api_title ?? '', detail: q.api_detail ?? '',
                        category: questCategoryFromApi(q.api_category),
                    });
                }
            }
            if (syncActive) {
                for (const no of [...this.quests.keys()]) {
                    if (seen.has(no)) continue;
                    this.quests.delete(no);
                    this.questProgress.delete(no);
                    this.questTracking.delete(no);
                }
            }
            if (syncAvailable) {
                for (const no of [...this.availableQuests.keys()]) {
                    if (!seen.has(no)) this.availableQuests.delete(no);
                }
            }
            if (catalogTab) recordOnceCatalog([...seen].sort((a, b) => a - b));
        }
    }

    onReqQuestClearitemget(path: string, api: any, req: Record<string, string>, ts: number) {
        // 達成後領取獎勵（clearitemget）或放棄任務（stop）：該任務即從清單消失。
        // 即時刪除；完整 tab 的下一次 questlist 也會以缺席同步清掉（見上方）。
        // 獎勵欄只在它真的帶「實例 api_id＋master api_slotitem_id」時才寫入。舊格式／
        // 未驗證的 api_bounus.api_id 可能只是 master id，不能拿它當裝備實例鍵；保留原始
        // 事件，等待後續 slot_item 或局部快照補齊，避免把兩件後期裝備誤合併成假實例。
        this.state.ingestSlotItems(api?.api_slot_data);
        this.state.ingestSlotItems(api?.api_slotitem);
        this.state.ingestSlotItems(api?.api_slot_item);
        const questId = Number(req.api_quest_id);
        if (Number.isFinite(questId) && questId > 0) {
            if (path === 'api_req_quest/clearitemget') {
                const previous = this.questObservedCompletions.get(questId);
                this.questObservedCompletions.set(questId, {
                    count: (previous?.count ?? 0) + 1,
                    lastTs: ts,
                });
            }
            this.quests.delete(questId);
            this.questProgress.delete(questId);
            this.questTracking.delete(questId);
        }
    }

    // 幫所有「正在追蹤且種類相符」的任務進度 +1（封頂於 target，避免超額顯示）。
    // 一次動作可能同時符合多個任務（例：同天有兩個「遠征N回」任務），故一律全數命中。
    // ctx 帶這次動作的上下文（海域/boss/rank/遠征任務id），只有任務本身設定了對應過濾條件
    // （area/bossOnly/minRank/missionIds）才會用來篩選；沒設定的任務維持無條件累加，行為
    // 與擴充過濾條件前完全相同。
    bumpQuestProgress(
        kind: QuestActionKind,
        amount = 1,
        ctx?: { area?: number; boss?: boolean; rank?: string; missionId?: number },
    ): void {
        for (const p of this.questProgress.values()) {
            if (p.kind !== kind || p.count >= p.target) continue;
            if (p.area && (ctx?.area === undefined || !p.area.includes(ctx.area))) continue;
            if (p.bossOnly && !ctx?.boss) continue;
            if (p.missionIds && (ctx?.missionId === undefined || !p.missionIds.includes(ctx.missionId))) continue;
            if (kind === 'battleWin' && !meetsRank(ctx?.rank, p.minRank ?? 'B')) continue;
            p.count = Math.min(p.target, p.count + amount);
        }
    }

    /** 任務判定用的出擊艦隊；沒有出擊編成或戰鬥封包的艦隊與出擊時不同時為 null（艦隊不可考）。 */
    private questSortieFleet(): number[] | null {
        return this.state.sortieFleetMismatch || !this.state.sortieFleetMasters?.length ? null : this.state.sortieFleetMasters;
    }

    private fleetFacts(masters: readonly number[], deck?: number | null, soku?: readonly number[] | null): FleetFacts {
        return {
            countsAs: masters.map(id => this.state.shipCountsAs(id)),
            stype: masters.map(id => this.state.master.get(id)?.stype ?? -1),
            ctype: masters.map(id => this.state.master.get(id)?.ctype ?? -1),
            ...(deck !== undefined ? { deck } : {}),
            ...(soku ? { soku } : {}),
        };
    }

    /**
     * 任務的進度條件（本機條件優先；標題與目錄不同的重用編號新任務不套用舊條件，見 questGoalFor）。
     */
    private questGoal(no: number): QuestGoalDef | null {
        return questGoalFor(no, this.quests.get(no)?.name);
    }

    private trackRecord(no: number, detail: string, ts: number): QuestTrackRecord {
        let record = this.questTracking.get(no);
        if (!record) {
            const def = this.questGoal(no);
            record = {
                acceptedTs: ts, detail,
                goalCounts: def?.supported ? def.subgoals.map(sub => sub.init) : null,
                goalDay: questDay(ts),
                textRule: undefined, judgements: [], server: [],
            };
            this.questTracking.set(no, record);
        }
        return record;
    }

    /** 可支援的條件表；「本日中」任務（resetInterval 1）未達成且換日時計數歸回初值。 */
    private activeGoal(no: number, record: QuestTrackRecord, ts: number, done = false): QuestGoalDef | null {
        const def = this.questGoal(no);
        if (!def?.supported || !record.goalCounts) return null;
        const day = questDay(ts);
        if (def.resetInterval === 1 && !done && day !== record.goalDay) record.goalCounts = def.subgoals.map(sub => sub.init);
        if (!done) record.goalDay = day;
        return def;
    }

    /** 讀取檢視用的當日計數（不更動 record）；每日歸零且未達成的任務在跨日後回傳初值。 */
    private countsForView(def: QuestGoalDef | null, record: QuestTrackRecord | undefined, done: boolean, nowTs?: number): number[] | null {
        if (!def?.supported || !record?.goalCounts) return null;
        if (def.resetInterval === 1 && !done && nowTs !== undefined && questDay(nowTs) !== record.goalDay) {
            return def.subgoals.map(sub => sub.init);
        }
        return record.goalCounts;
    }

    /** 讀取檢視用的伺服器對照摘要：每日歸零任務跨日後僅採同遊戲日觀測；昨日已達成未領時保留昨日觀測並標示等待今日回報。 */
    private serverForView(
        def: QuestGoalDef | null, record: QuestTrackRecord, done: boolean, nowTs?: number,
    ): { latest: ServerObservation | null; recheck: boolean; waitingTodayServer: boolean } {
        if (def?.resetInterval === 1 && nowTs !== undefined) {
            const today = questDay(nowTs);
            const todayObs = record.server.filter(obs => questDay(obs.ts) === today);
            if (todayObs.length > 0) {
                return { latest: todayObs.at(-1)!, recheck: needsRecheck(todayObs), waitingTodayServer: false };
            }
            const crossed = record.server.length > 0 || questDay(record.acceptedTs) !== today;
            if (done) {
                return { latest: record.server.at(-1) ?? null, recheck: false, waitingTodayServer: crossed };
            }
            return { latest: null, recheck: false, waitingTodayServer: crossed };
        }
        return {
            latest: record.server.at(-1) ?? null,
            recheck: needsRecheck(record.server),
            waitingTodayServer: false,
        };
    }

    /** 本機計數與目標：條件表優先，其次 questProgress；都沒有回傳 null。 */
    private questLocal(
        no: number, record: QuestTrackRecord | undefined, done = false, nowTs?: number,
    ): { count: number; target: number; single: boolean } | null {
        const def = this.questGoal(no);
        const counts = this.countsForView(def, record, done, nowTs);
        if (def?.supported && counts) {
            return { count: goalCount(def, counts), target: goalTotal(def), single: def.subgoals.length === 1 };
        }
        const goal = this.questProgress.get(no);
        return goal ? { count: goal.count, target: goal.target, single: true } : null;
    }

    // questlist 每次都會重送；只在伺服器回報、本機計數或（每日歸零任務）遊戲日有變化時才記一筆，避免洗版。
    private observeQuestServer(no: number, detail: string, rawFlag: unknown, done: boolean, ts: number): void {
        const record = this.trackRecord(no, detail, ts);
        const def = this.activeGoal(no, record, ts, done);
        const flagNum = Number(rawFlag);
        const flag = Number.isSafeInteger(flagNum) && flagNum >= 0 && flagNum <= 2 ? flagNum : null;
        const local = this.questLocal(no, record, done);
        const previous = record.server.at(-1);
        const sameDay = def?.resetInterval !== 1 || !previous || questDay(previous.ts) === questDay(ts);
        if (previous && sameDay && previous.flag === flag && previous.done === done && previous.local === (local?.count ?? null)) return;
        // 裝備準備類與領取時要維持編成的任務：計數已滿而伺服器未達成是正常的（尚待編成、裝備、持有條件或伺服器確認），
        // 採獨立 pendingPrep 狀態：不判多算，亦不構成 isVerified() 的驗證證據。
        const prepExtra = this.questPrepHasExtra(no);
        record.server.push({
            ts, flag, done,
            local: local?.count ?? null,
            target: local?.target ?? null,
            status: !local ? null
                : (prepExtra || def?.claimCheck) && !done && local.count >= local.target ? 'pendingPrep'
                    : compareWithServer(local.count, local.target, flag, done, local.single && !prepExtra, no),
        });
        if (record.server.length > QUEST_SERVER_CAP) record.server.splice(0, record.server.length - QUEST_SERVER_CAP);
    }

    /** 文字級規則：只在沒有條件表與 questProgress 時才從說明文字抽，且需帶「出撃」。 */
    private questTextRule(no: number, record: QuestTrackRecord): TextRule | null {
        if (record.textRule !== undefined) return record.textRule;
        if (this.questGoal(no) || this.questProgress.has(no) || !record.detail.includes('出撃') || !this.state.master.size) return null;
        const mapNames = new Map<string, string>();
        for (const info of this.state.masterMapInfo.values()) {
            if (info.area > 0 && info.area < 10 && info.no > 0) mapNames.set(`${info.area}-${info.no}`, info.name);
        }
        const shipIdsByName = new Map<string, number[]>();
        for (const [id, ship] of this.state.master) {
            const list = shipIdsByName.get(ship.name);
            if (list) list.push(id); else shipIdsByName.set(ship.name, [id]);
        }
        record.textRule = extractTextRule(record.detail, mapNames, shipIdsByName);
        return record.textRule;
    }

    private pushJudgement(record: QuestTrackRecord, judgement: QuestJudgement): void {
        record.judgements.push(judgement);
        if (record.judgements.length > QUEST_JUDGEMENT_CAP) record.judgements.splice(0, record.judgements.length - QUEST_JUDGEMENT_CAP);
    }

    private addGoalCounts(def: QuestGoalDef, record: QuestTrackRecord, gains: Iterable<[number, number]>): boolean {
        let changed = false;
        for (const [index, amount] of gains) {
            const sub = def.subgoals[index];
            const current = record.goalCounts![index] ?? 0;
            if (!sub || current >= sub.required) continue;
            record.goalCounts![index] = Math.min(sub.required, current + amount);
            changed = true;
        }
        return changed;
    }

    /** 出擊（map/start）：只有完全不帶篩選的 sally 子目標會計入（出擊封包沒有海域與艦隊事實）。 */
    countQuestSally(ts: number): void {
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            const gains = def.subgoals.flatMap((sub, index) =>
                sub.event === 'sally' && Object.keys(sub).every(key => ['key', 'event', 'required', 'init'].includes(key))
                    ? [[index, 1] as [number, number]] : []);
            this.addGoalCounts(def, record, gains);
        }
    }

    /** 抵達節點（map/next）：reach_mapcell 子目標以進入節點的 edge 比對。 */
    judgeQuestReach(map: SortieInfoView, node: SortieNode, ts: number): void {
        const maparea = map.mapArea * 10 + map.mapNo;
        const mapKey = `${map.mapArea}-${map.mapNo}`;
        const masters = this.questSortieFleet();
        const deck = this.state.sortieFleetDeckIdx >= 0 ? this.state.sortieFleetDeckIdx + 1 : null;
        const fleet = masters ? this.fleetFacts(masters, deck, this.state.sortieFleetSoku) : null;
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            const result = judgeReachGoals(def, record.goalCounts!, maparea, Number(node.id), fleet);
            if (!result) continue;
            this.addGoalCounts(def, record, result.counted.map(index => [index, 1] as [number, number]));
            this.pushJudgement(record, {
                ts, map: mapKey, nodeLetter: nodeLetter(mapKey, Number(node.id)), boss: isBossNode(node), rank: '',
                flagship: masters?.[0] ?? null, counted: result.counted.length > 0, reach: true, reason: result.reason,
            });
        }
    }

    /** 演習結算：只看條件表的演習子目標（questProgress 的演習計數仍由 bumpQuestProgress 處理）。 */
    judgeQuestPractice(rank: string | undefined, ts: number): void {
        const fleet = this.state.practiceFleetMasters?.length
            ? this.fleetFacts(this.state.practiceFleetMasters, this.state.practiceFleetDeck) : null;
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            const result = judgePracticeGoals(def, record.goalCounts!, rank, fleet);
            if (!result) continue;
            this.addGoalCounts(def, record, result.counted.map(index => [index, 1] as [number, number]));
            this.pushJudgement(record, {
                ts, map: '', nodeLetter: null, boss: false, rank: rank ?? '',
                flagship: this.state.practiceFleetMasters?.[0] ?? null, counted: result.counted.length > 0,
                practice: true, reason: result.reason,
            });
        }
    }

    /** 工廠、補給入渠與近代化改修：只累加條件表的對應子目標，不記判定紀錄（沒有海域與評價可對照）。 */
    countQuestFactory(facts: FactoryFacts, ts: number): void {
        let prepFacts: PrepFacts | null = null;
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            // 機種轉換類：秘書艦與裝備要在廢棄當下就成立，否則遊戲不計入。
            const prep = facts.event === 'destory_item' ? this.questPrep(no) : null;
            if (prep?.gate && !prepGateOpen(prep, prepFacts ??= this.prepFacts())) continue;
            this.addGoalCounts(def, record, factoryGains(def, facts));
        }
    }

    /** 任務達成條件；營運重用編號（即時標題與目錄不同）時不套用。 */
    private questPrep(no: number): QuestPrepDef | null {
        return questCatalogIdentity(no, this.quests.get(no)?.name) === 'mismatch' ? null : questPrepDef(no);
    }

    /** 達成條件不只廢棄計數（還要編成、裝備或持有）：伺服器在條件齊備前不會回報達成。 */
    private questPrepHasExtra(no: number): boolean {
        const prep = this.questPrep(no);
        return !!prep && !!(prep.reqs?.length || prep.slots || prep.hold || prep.res || prep.items);
    }

    private deckSlots(deckIdx: number, position: number): (PrepGear | null)[] {
        const ship = this.state.ships.get(Number(this.state.decks[deckIdx]?.api_ship?.[position]));
        return ((ship?.api_slot ?? []) as number[]).map(id => {
            const item = Number(id) > 0 ? this.state.slotItems.get(Number(id)) : undefined;
            return item ? { mst: item.mst, level: item.level, alv: item.alv, locked: item.locked } : null;
        });
    }

    private prepFleet(deckIdx: number): PrepFleet {
        const ships = ((this.state.decks[deckIdx]?.api_ship ?? []) as number[])
            .filter(id => id > 0).map(id => this.state.ships.get(id)).filter((ship): ship is any => !!ship);
        const masters = ships.map(ship => Number(ship.api_ship_id));
        return {
            countsAs: masters.map(id => this.state.shipCountsAs(id)),
            stype: masters.map(id => this.state.master.get(id)?.stype ?? -1),
            ctype: masters.map(id => this.state.master.get(id)?.ctype ?? -1),
            lv: ships.map(ship => Number(ship.api_lv) || 0),
            soku: ships.map(ship => Number(ship.api_soku) || 0),
        };
    }

    /** 任務達成條件用的目前鎮守府狀態。未裝備＝不在任何艦上、也不在基地航空隊。 */
    private prepFacts(): PrepFacts {
        const equipped = new Set<number>();
        for (const ship of this.state.ships.values()) {
            for (const id of [...(ship.api_slot ?? []), ship.api_slot_ex]) if (Number(id) > 0) equipped.add(Number(id));
        }
        for (const base of this.state.airBases.values()) {
            for (const plane of base?.api_plane_info ?? []) if (Number(plane?.api_slotid) > 0) equipped.add(Number(plane.api_slotid));
        }
        const flagship = this.state.ships.get(Number(this.state.decks[0]?.api_ship?.[0]));
        const exId = Number(flagship?.api_slot_ex);
        const exItem = exId > 0 ? this.state.slotItems.get(exId) : undefined;
        const secretaryExSlot: PrepFacts['secretaryExSlot'] = !(exId > 0) ? null
            : exItem ? { mst: exItem.mst, level: exItem.level, alv: exItem.alv, locked: exItem.locked } : 'unknown';
        return {
            fleets: [0, 1, 2, 3].map(index => this.prepFleet(index)),
            secretarySlots: this.deckSlots(0, 0),
            secondShipSlots: this.deckSlots(0, 1),
            secretaryExSlot,
            freeGears: this.state.slotItemInventoryKnown
                ? [...this.state.slotItems].filter(([id]) => !equipped.has(id)).map(([, item]) => ({ mst: item.mst, level: item.level, alv: item.alv, locked: item.locked }))
                : null,
            materials: this.state.materials.length >= 8 ? this.state.materials : null,
            useItems: this.state.useItemCounts,
            furnitureCoins: this.state.furnitureCoins,
            mapCleared: id => this.state.mapGauges.get(id)?.cleared ?? null,
        };
    }

    private questPrepView(no: number, record: QuestTrackRecord, done = false, nowTs?: number): QuestPrepView | null {
        const prep = this.questPrep(no);
        if (!prep) return null;
        const result = checkPrep(prep, this.prepFacts());
        // 廢棄／演習計數也要滿才算條件齊備（使用同一份當日計數）。
        const local = this.questLocal(no, record, done, nowTs);
        const scrapDone = !local || local.count >= local.target;
        const ready = result.ready === false || !scrapDone ? false : result.ready;
        const ships: Record<number, string> = {};
        const classes: Record<number, string> = {};
        const gears: Record<number, string> = {};
        for (const check of result.checks) {
            for (const id of check.ids) {
                if (['flag', 'second', 'ships'].includes(check.kind)) ships[id] ??= localizeShip(id, this.state.master.get(id)?.name);
                else if (['flagClass', 'classes', 'classesMax'].includes(check.kind)) classes[id] ??= this.state.classRepresentative(id);
                else if (check.kind === 'slot' || check.kind === 'hold') gears[id] ??= localizeGear(id, this.state.masterGears.get(id)?.name);
            }
        }
        return { kind: prep.kind, ready, fleet: result.fleet, anyFleet: prep.fleet === 'any', gate: !!prep.gate, checks: result.checks, names: { ships, classes, gears } };
    }

    /** 遠征成功：只看條件表的遠征子目標；不相關的遠征不記錄。 */
    judgeQuestMission(missionId: number | undefined, ts: number): void {
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            const result = judgeMissionGoals(def, record.goalCounts!, missionId);
            if (!result) continue;
            this.addGoalCounts(def, record, result.counted.map(index => [index, 1] as [number, number]));
            this.pushJudgement(record, {
                ts, map: '', nodeLetter: null, boss: false, rank: '', flagship: null,
                counted: result.counted.length > 0, ...(missionId === undefined ? {} : { mission: missionId }), reason: result.reason,
            });
        }
    }

    /** 本場結算後 HP 為 0 的敵艦艦種（主隊＋隨伴）。 */
    private sunkEnemyTypes(): number[] {
        const info = this.state.battleInfo;
        const fleets = info?.resultFleets;
        if (!info || !fleets) return [];
        const pairs: [number | undefined, { hp: number } | undefined][] = [
            ...fleets.enemyMain.map((ship, index) => [info.enemyIds?.[index], ship] as [number | undefined, { hp: number }]),
            ...fleets.enemyEscort.map((ship, index) => [info.enemyIdsEscort?.[index], ship] as [number | undefined, { hp: number }]),
        ];
        return pairs.flatMap(([id, ship]) => id && ship && ship.hp <= 0 ? [this.state.master.get(id)?.stype ?? -1] : []);
    }

    /**
     * 戰鬥結算：條件表、questProgress 的戰鬥類目標或文字級規則各自記錄判定。
     * 沒有出擊資訊（map/start 已被裁剪）時海域與節點不可考：不限海域的子目標照常計入，限定者不計。
     */
    judgeQuestBattle(map: SortieInfoView | null, rank: string | undefined, ts: number): void {
        const mapKey = map ? `${map.mapArea}-${map.mapNo}` : '?';
        const maparea = map ? map.mapArea * 10 + map.mapNo : NaN;
        const node = map?.nodes[map.nodes.length - 1];
        // 沒有出擊資訊時艦隊同樣不可考，不能用空艦隊去比對（禁止艦種、艦數上限會被當成符合）。
        const masters = map ? this.questSortieFleet() : null;
        const facts: BattleFacts = {
            ts, map: mapKey,
            nodeLetter: node ? nodeLetter(mapKey, Number(node.id)) : null,
            boss: isBossNode(node),
            rank,
            fleet: masters,
        };
        const base = {
            ts, map: mapKey, nodeLetter: facts.nodeLetter, boss: facts.boss,
            rank: rank ?? '', flagship: masters?.[0] ?? null,
        };
        const sortieDeck = this.state.sortieFleetDeckIdx >= 0 ? this.state.sortieFleetDeckIdx + 1 : null;
        const fleet = masters ? this.fleetFacts(masters, sortieDeck, this.state.sortieFleetSoku) : null;
        const sunk = this.sunkEnemyTypes();
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (def) {
                const result = judgeBattleGoals(def, record.goalCounts!, {
                    maparea, mapcell: Number(node?.id), boss: facts.boss, rank, fleet,
                });
                const battleGain = this.addGoalCounts(def, record, (result?.counted ?? []).map(index => [index, 1] as [number, number]));
                const sinkGain = this.addGoalCounts(def, record, sinkingGains(def, sunk));
                if (result || sinkGain) {
                    this.pushJudgement(record, { ...base, counted: battleGain || sinkGain, reason: battleGain || sinkGain ? null : result?.reason ?? null });
                }
                continue;
            }
            const goal = this.questProgress.get(no);
            if (goal) {
                if (goal.kind !== 'battleWin' && goal.kind !== 'battleEngage') continue;
                if (goal.area && !goal.area.includes(maparea)) continue;
                const reason = goal.bossOnly && !facts.boss ? 'notBoss' as const
                    : goal.kind === 'battleWin' && !meetsRank(rank, goal.minRank ?? 'B') ? 'rank' as const
                        : goal.count >= goal.target ? 'full' as const : null;
                this.pushJudgement(record, { ...base, counted: reason === null, reason });
                continue;
            }
            const text = this.questTextRule(no, record);
            const judgement = text ? judgeTextBattle(text, facts) : null;
            if (judgement) this.pushJudgement(record, judgement);
        }
    }

    private goalViews(def: QuestGoalDef, counts: readonly number[]): QuestTargetView[] {
        return def.subgoals.map((sub, index) => {
            const maps = sub.maparea ? [...sub.maparea] : null;
            // 節點字母只在單一海域時查得到（edge 編號各海域獨立）。
            const letters = maps?.length === 1 && sub.mapcell
                ? [...new Set(sub.mapcell.map(edge => nodeLetter(`${Math.floor(maps[0] / 10)}-${maps[0] % 10}`, edge) ?? `#${edge}`))]
                : [];
            return {
                event: sub.event, maparea: maps, nodeLetters: letters,
                shipType: sub.shipType ? [...sub.shipType] : null,
                missions: sub.missionId ? sub.missionId.map(id => ({ id, name: this.state.masterMissions.get(id)?.name ?? `#${id}`, dispNo: this.state.masterMissions.get(id)?.dispNo ?? String(id) })) : null,
                ...(sub.slotitemType2 ? { gearTypes: sub.slotitemType2.map(id => localizeEquipmentType(id, this.state.masterEquipTypes.get(id) || `#${id}`)) } : {}),
                ...(sub.slotitemId ? { gears: sub.slotitemId.map(id => localizeGear(id, this.state.masterGears.get(id)?.name ?? `#${id}`)) } : {}),
                ...(sub.materialShipType ? { material: { types: [...sub.materialShipType], min: sub.materialShipMinCount ?? 3 } } : {}),
                count: Math.min(sub.required, counts[index] ?? 0), need: sub.required,
            };
        });
    }

    private questTrackingView(no: number, record: QuestTrackRecord, done = false, nowTs?: number): QuestTrackingView {
        const def = this.questGoal(no);
        const counts = this.countsForView(def, record, done, nowTs);
        const local = this.questLocal(no, record, done, nowTs);
        const { latest, recheck, waitingTodayServer } = this.serverForView(def, record, done, nowTs);
        const prep = this.questPrepView(no, record, done, nowTs);
        const text = local || prep ? null : this.questTextRule(no, record);
        const hasDef = !!local || !!prep;
        const tier = hasDef ? (isVerified(record.server) && !recheck ? 'verified' : 'unchecked')
            : questTier(false, !!text, record.server);
        return {
            tier,
            recheck,
            range: local ? progressRange(local.count, local.target, latest ?? undefined, no) : null,
            targets: def?.supported && counts && def.subgoals.length > 1 ? this.goalViews(def, counts) : null,
            latestServer: latest,
            ...(waitingTodayServer ? { waitingTodayServer: true } : {}),
            lastJudgement: record.judgements.at(-1) ?? null,
            candidates: record.judgements.filter(item => item.candidate).length,
            hasLog: record.judgements.length > 0 || record.server.length > 0,
            ...this.questFleetConditions(def?.supported && counts ? def : null),
            prep,
        };
    }

    /** 條件表的編成條件對照目前第一艦隊，連同條件用到的艦名與艦級代表艦名。 */
    private questFleetConditions(def: QuestGoalDef | null): Pick<QuestTrackingView, 'fleetCheck' | 'fleetPlans' | 'conditionNames'> {
        const masters = def ? this.state.deckMasters(0) : null;
        const { fleetCheck, fleetPlans } = def && masters
            ? this.goalFleetChecks(def, masters)
            : { fleetCheck: [] as QuestConditionCheck[], fleetPlans: [] as QuestFleetPlanView[] };
        const shipKinds: QuestConditionKind[] = ['flagshipId', 'secondshipId', 'escortshipId', 'escortshipIdAll'];
        const allChecks: QuestConditionCheck[] = [
            ...fleetCheck,
            ...fleetPlans.flatMap(plan => [...plan.shared, ...plan.branches.flatMap(b => b.checks)]),
        ];
        const ships: Record<number, string> = {};
        for (const check of allChecks) {
            for (const id of [...check.hits, ...(shipKinds.includes(check.kind) ? check.ids : [])]) {
                ships[id] ??= localizeShip(id, this.state.master.get(id)?.name);
            }
        }
        const classes: Record<number, string> = {};
        for (const check of allChecks) {
            if (!check.kind.endsWith('class')) continue;
            for (const ctype of check.ids) classes[ctype] = this.state.classRepresentative(ctype);
        }
        return {
            fleetCheck,
            ...(fleetPlans.length ? { fleetPlans } : {}),
            conditionNames: { ships, classes },
        };
    }

    /** 條件表的編成條件逐條對照艦隊（與戰鬥判定共用 evaluateFleetFilter）；保留多分支方案與子目標的關聯。 */
    private goalFleetChecks(def: QuestGoalDef, masters: readonly number[]): {
        fleetCheck: QuestConditionCheck[];
        fleetPlans: QuestFleetPlanView[];
    } {
        const fleet = this.fleetFacts(masters, 1, this.state.deckSoku(0));
        const rows = new Map<string, QuestConditionCheck>();
        const plans = new Map<string, QuestFleetPlanView>();
        const rowKey = (row: QuestConditionCheck) => JSON.stringify([row.kind, row.ids, row.min, row.ignoreFlagship, row.limit, row.exact, row.deck]);
        for (const sub of def.subgoals) {
            const evaluated = evaluateFleetFilter(sub, fleet, masters);
            for (const row of evaluated.checks) rows.set(rowKey(row), row);
            if (evaluated.branches?.length) {
                const sig = JSON.stringify([
                    evaluated.checks.map(rowKey),
                    evaluated.branches.map(b => b.checks.map(rowKey)),
                ]);
                const existing = plans.get(sig);
                if (existing) {
                    existing.subgoalKeys.push(sub.key);
                } else {
                    plans.set(sig, {
                        subgoalKeys: [sub.key],
                        shared: evaluated.checks,
                        branches: evaluated.branches.map(b => ({ ok: b.ok, checks: b.checks })),
                        matched: evaluated.matchedBranch ?? null,
                        closest: evaluated.closestBranch ?? 0,
                    });
                }
            }
        }
        return { fleetCheck: [...rows.values()], fleetPlans: [...plans.values()] };
    }

    /** 情報總括「進度紀錄」分頁用的完整紀錄；任務不在受注中時回傳 null。 */
    questTrackingDetail(no: number, nowTs?: number): QuestTrackingDetail | null {
        const record = this.questTracking.get(no);
        const quest = this.quests.get(no);
        if (!record || !quest) return null;
        const def = this.questGoal(no);
        const counts = this.countsForView(def, record, quest.done, nowTs);
        const supported = def?.supported && counts ? def : null;
        const local = this.questLocal(no, record, quest.done, nowTs);
        const view = this.questTrackingView(no, record, quest.done, nowTs);
        const textRule = local ? null : this.questTextRule(no, record);
        const shipNames: Record<number, string> = { ...view.conditionNames.ships };
        for (const id of [...record.judgements.flatMap(item => item.flagship === null ? [] : [item.flagship]), ...(textRule?.flagship ?? [])]) {
            shipNames[id] ??= localizeShip(id, this.state.master.get(id)?.name);
        }
        const missionNames: Record<number, string> = {};
        for (const item of record.judgements) {
            if (item.mission !== undefined) missionNames[item.mission] = this.state.masterMissions.get(item.mission)?.name ?? `#${item.mission}`;
        }
        return {
            ...view,
            no,
            acceptedTs: record.acceptedTs,
            count: local?.count ?? null,
            target: local?.target ?? null,
            judgements: [...record.judgements],
            server: [...record.server],
            goals: supported && counts ? this.goalViews(supported, counts) : null,
            textRule,
            shipNames,
            classNames: view.conditionNames.classes,
            missionNames,
        };
    }

    quests_(nowTs?: number): QuestView[] {
        return [...this.quests.entries()].map(([no, q]) => {
            const record = this.questTracking.get(no);
            const local = this.questLocal(no, record, q.done, nowTs);
            return {
                no, name: q.name, detail: q.detail, done: q.done, category: q.category,
                progress: local ? { count: local.count, target: local.target } : null,
                ...(record ? { tracking: this.questTrackingView(no, record, q.done, nowTs) } : {}),
            };
        });
    }

    /** 任務清單中目前可接受、但尚未受注的任務；與 quests_() 分開避免狀態混淆。 */
    availableQuests_(): QuestView[] {
        return [...this.availableQuests.entries()].map(([no, q]) => ({
            no,
            name: q.name,
            detail: q.detail,
            done: false,
            category: q.category,
            progress: null,
        }));
    }

    /** 本機確實觀測到領取獎勵的任務；回傳副本避免顯示層改動核心狀態。 */
    questObservedCompletions_(): ReadonlyMap<number, { count: number; lastTs: number }> {
        return new Map(this.questObservedCompletions);
    }

    /** 已裁剪或不在本次重播範圍的領獎列；同一 eventId 不得由呼叫端重複送入。 */
    ingestArchivedQuestClaim(questNo: number, ts: number): void {
        if (!Number.isSafeInteger(questNo) || questNo < 1 || !Number.isFinite(ts) || ts < 0) return;
        const previous = this.questObservedCompletions.get(questNo);
        this.questObservedCompletions.set(questNo, {
            count: (previous?.count ?? 0) + 1,
            lastTs: Math.max(previous?.lastTs ?? 0, ts),
        });
    }

    /** 已裁剪或只存在備份的任務清單觀測；集合語意，重複送入無副作用。 */
    ingestArchivedQuestSeen(questNo: number, text?: { title?: string; detail?: string; ts?: number }): void {
        if (!Number.isSafeInteger(questNo) || questNo < 1) return;
        this.questSeenNos.add(questNo);
        if (text?.title) this.recordQuestSeenText(questNo, text.title, text.detail ?? '', text.ts ?? 0);
    }

    private recordQuestSeenText(no: number, title: string, detail: string, ts: number): void {
        const previous = this.questSeenText.get(no);
        if (!previous || ts >= previous.ts) this.questSeenText.set(no, { title, detail, ts });
    }

    /** 最近一次在任務清單看到的遊戲標題、說明與觀測時間。 */
    questSeenText_(no: number): { title: string; detail: string; ts: number } | undefined {
        const text = this.questSeenText.get(no);
        return text && { ...text };
    }

    /** 本機曾觀測到出現在任務清單的任務編號。 */
    questCatalogMismatches_() {
        return [...this.questCatalogMismatches].map(([no, quest]) => ({ no, ...quest }));
    }

    questSeenNos_(): ReadonlySet<number> {
        return new Set(this.questSeenNos);
    }

    /** 遊戲在任務清單標示的年任換期月（api_no → 1–12）。 */
    questYearlyResetMonths_(): ReadonlyMap<number, number> {
        return new Map(this.questYearlyResetMonths);
    }

    /**
     * 最近一次「全部」或「單發」tab 的完整 api_no 清單。
     * null＝還沒看過這類 tab，不能把缺席當成完成。
     */
    questOnceCatalogNos_(): readonly number[] | null {
        return this.questOnceCatalogNos === null ? null : [...this.questOnceCatalogNos];
    }
}
