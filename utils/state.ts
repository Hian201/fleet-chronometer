import RAW_EXPED from './expedition-data';
import { analyzeBattle, taihaFlags } from './battle';
import type { BattleShipView, BattleFleetView, BattleInfoView } from './battle-types';
import { stateFormatters } from './state-format';
// 顯示命名一律經 state-format.ts 注入（理由見該檔檔頭）。這幾個 shim 讓本檔原有的呼叫點
// 不必改寫，也讓 background 匯入本檔時不會連帶載入介面字串表與譯名表。
const t = (key: string, vars?: Record<string, string | number>) => stateFormatters.t(key, vars);
const localizeShip = (masterId: number | undefined, ja: string | undefined) => stateFormatters.localizeShip(masterId, ja);
const localizeGear = (mstId: number | undefined, ja: string | undefined) => stateFormatters.localizeGear(mstId, ja);
const localizeEquipmentType = (typeId: number | undefined, ja: string | undefined) => stateFormatters.localizeEquipmentType(typeId, ja);
const expedItemDisplayName = (itemType: number, rawName: string) => stateFormatters.expedItemDisplayName(itemType, rawName);
const expedItemFullName = (itemType: number, rawName: string) => stateFormatters.expedItemFullName(itemType, rawName);
const getLang = () => stateFormatters.getLang();
import { AREA_NAMES, areaName } from './map-names';
import { parseQuestGoal, resolveQuestGoal, meetsRank, QUEST_ID_OVERRIDES, type QuestActionKind, type QuestGoal } from './quest-progress';
import { questCatalogIdentity } from './quest-identity';
import { yearlyResetMonthFromLabel } from './quest-cycle';
import { questCategoryFromApi, type QuestCategory } from './quest-category';
import {
    compareWithServer, extractTextRule, isVerified, judgeTextBattle, needsRecheck, progressRange, questTier,
    type BattleFacts, type QuestJudgement, type QuestTier, type ServerObservation, type TextRule,
} from './quest-tracking';
import {
    evaluateFleetFilter, factoryGains, goalCount, goalTotal, judgeBattleGoals, judgeMissionGoals, judgePracticeGoals, judgeReachGoals,
    questDay, questGoalFor,
    simpleGoalFromDef, sinkingGains,
    type FactoryFacts, type FleetCheckItem, type FleetCheckKind, type FleetFacts, type QuestGoalDef,
} from './quest-goals';
import { nodeLetter } from './map-node-letters';
import { checkPrep, prepGateOpen, questPrepDef, type PrepCheck, type PrepFacts, type PrepFleet, type QuestPrepDef } from './quest-prep';
import {
    COND_DOCK_FLOOR, COND_NATURAL_CAP, COND_PHASE_UNKNOWN, COND_STEP_GAIN, condPhaseConstraint, narrowCondPhase, type CondPhase,
} from './cond';
import { MORALE_INTERVAL_MS, NOSAKI_MST, REPAIR_INTERVAL_MS, isRepairShip, planAnchorageRepair, planMoraleSupply } from './repair';
import { collectLandingCraftGears, computeExpeditionBonus, applyExpeditionBonus } from './expedition-bonus';
import {
    LBAS_COND_EXHAUSTED, LBAS_COND_MILD, LBAS_COND_TIRED,
    lbasCondCertainty, lbasCondDowngrade, lbasRecoveryRate,
} from './lbas-cond';
import { lookupMaelstromLoss, MAELSTROM_RADAR_CATS } from './maelstrom-data';
import { planMaelstromLosses, readMaelstromHappening, type MaelstromShipSnap } from './maelstrom';
import {
    computePostBattleGauge, evaluateBattleGaugeClear, extractFlagshipOutcome,
    gaugeEstimateMismatch, parseBattleResultGaugeFields, parsePacketInt,
    type GaugeAtStart, type MapGaugeSource,
} from './gauge-clear';

// ── 遠征需求表的型別(poi-plugin-expedition, MIT)──
interface ExpedEntry {
    id: number;
    flagship_lv: number;
    fleet_lv: number;
    flagship_shiptype: number;
    ship_count: number;
    drum_ship_count: number;
    drum_count: number;
    required_shiptypes: { shiptype: number[]; count: number }[];
    required_extra?: { asw?: number; aa?: number; los?: number; firepower?: number };
    big_success?: string | null;
    /** true＝出擊條件已核對（ElectronicObserver `MissionClearCondition.cs`），但
     * `reward_fuel/bullet/steel/alum` 尚無可信來源、僅為佔位 0。`reward_items` 不受影響
     * （直接來自封包 `api_win_item1/2`，即使條件未收錄的遠征也一樣是封包事實）。 */
    rewardAmountsUnverified?: boolean;
    [k: string]: any;
}
const EXPEDITION_DATA = RAW_EXPED as ExpedEntry[];
const EXPEDITION_STAT_FIELDS = [
    ['asw', 'api_taisen', 'tais', 'exped.reqAsw'],
    ['aa', 'api_taiku', 'tyku', 'exped.reqAa'],
    ['los', 'api_sakuteki', 'saku', 'exped.reqLos'],
    ['firepower', 'api_karyoku', 'houg', 'exped.reqFirepower'],
] as const;
type ExpeditionShipStat = typeof EXPEDITION_STAT_FIELDS[number][1];

// count/countMax：艦載機槽的目前搭載數／滿載數（僅裝備為飛機的槽有值；滿載數需
// start2 的 api_maxeq，未取得時 countMax 為 undefined、面板只顯示數字不判戰損）。
// mst：裝備 master id。判定特定裝備（如泊地修理的「艦艇修理施設」=86）必須用它——
// icon（api_type[3]）是圖示分類、會與其他裝備共用，拿來當身分判定會誤判。
// type：裝備類別 id（api_type[2]，`api_mst_slotitem_equiptype` 的 id）。cat 是圖示退路用的
// CSS class 字串、icon 是 api_type[3]，兩者都答不了「這顆是不是ソナー／甲標的」，
// 而先制對潛與開幕雷擊的判定正需要類別 id，故獨立一欄。master 未載入時為 0。
// countEst：`count`（搭載數）是出擊途中的**估算值**而非封包實數（見
// GameState.queuePlaneLoss／spreadPlaneLoss）。UI 必須據此標示，回港後即恢復為 false。
export interface GearView { mst: number; name: string; short: string; cat: string; type: number; asw: number; icon: number; level: number; alv: number; count?: number; countMax?: number; countEst?: boolean }
export type BattleHpPhase = 'day' | 'night' | 'nightToDay';
export interface ShipView {
    name: string;
    // nameJa：封包原始日文艦名（api_mst_ship 的 api_name）。面板以譯名顯示，hover 才
    // 給原名——譯名查得到的船在遊戲畫面上長的是原名，對照時需要看得到它。master 未載入
    // 時退回 name（不留空字串，避免 tooltip 顯示成空白）。
    nameJa: string;
    stype: string; lv: number; hp: number; maxhp: number; cond: number;
    // 本階段戰鬥開打前的 HP 與階段種類（只在本階段扣血量 > 0 時存在；回地圖／離開戰鬥即省略）。
    battleHpStart?: number;
    battleHpPhase?: BattleHpPhase;
    fuel: number; maxFuel: number; bull: number; maxBull: number;
    // 火力／運＝艦實例的顯示素質（api_karyoku[0]／api_lucky[0]，**已含裝備加成**，
    // 與 ownedShips() 的 stats 同一份封包事實）。艦隊全覽的艦卡要顯示運、艦隊列要顯示
    // 火力合計，故一併帶進 view，不讓顯示層自己去 ownedShips() 反查 id（那會為了兩個
    // 數字重算全鎮守府的裸素質與可裝備表）。缺欄位一律 0＝不可考，不猜。
    firepower: number; luck: number;
    // mst／stypeId：艦 master id 與艦種 id。僅有艦種縮寫字串無法判定
    // 「這艘是不是明石／野埼」，泊地修理與給糧範圍計算需要，故補上原始 id。
    mst: number; stypeId: number;
    /** 顯示對潛值含裝備加成；缺少封包欄位時不可考。 */
    asw?: number | null;
    aswEquipmentKnown?: boolean;
    ctype?: number;
    // id：艦實例 id（api_id）。艦隊全覽輸出 DeckBuilder 格式（給 KanColleImgBuilder／
    // 制空権シミュレータ）時要拿它去 ownedShips() 反查精確素質（已含裝備加成），
    // 不能用 mst 反查——同型艦會撞號。
    id: number;
    // ndockTime：遊戲直接給的「入渠修好所需毫秒」（api_ndock_time）。泊地修理的
    // 回復量 ≒ 同時長入渠，故用它換算每 1HP 所需時間，**不必猜艦種係數表**。
    // 無損傷時為 0。
    ndockTime: number;
    // 入渠中：泊地修理與野埼給糧都會跳過入渠中的艦。
    inDock: boolean;
    // 入渠完成時刻（api_ndock 的 api_complete_time，毫秒）。未入渠為 null。
    dockCompleteAt: number | null;
    // 自上次母港以來完成入渠（高速修復或經 api_get_member/ndock 觀測出渠）的時刻：cond 未滿 40
    // 在此刻補到 40（見 utils/cond.ts）。沒有這件事為 null／省略。
    condFloorAt?: number | null;
    // condFloorAt 來自高速修復（true）或觀測出渠（省略）。兩者推算方式不同，見 utils/cond.ts。
    condFloorByBucket?: boolean;
    // 補值前、最近一次母港觀測的 cond。`cond` 已是補到 40 後畫面上的值，推算自然回復仍須從
    // 母港時刻的原值起算，否則會把母港到補值之間的回復重複計入。沒有補值時省略。
    condAtPort?: number;
    // 本次出擊已由艦隊司令部施設退避：已離開艦隊，不再參戰，也不計入該隊的
    // 等級／制空／索敵／TP（見 GameState.escapedShipIds）。回港即歸零。
    escaped: boolean;
    // gears 保留空格為 null（不 filter 掉）：讓面板能畫出空裝備槽位，使不同艦
    // 即使實際裝備數不同，只要槽位數相同就能對齊寬度。
    gears: (GearView | null)[]; exGear: GearView | null;
    // exEmpty：該艦有補強增設能力（打洞格）但目前未裝備。與「exGear === null」
    // 一起看：exGear 有值＝已裝備，exGear 為 null 但 exEmpty＝有格未裝，兩者皆否＝
    // 該艦根本沒有這個格（見 fleets() 的 api_slot_ex 語意註解）。
    exEmpty: boolean;
    // slotCapacity：與 gears 同長度、逐槽對齊。該槽是可搭載飛機的槽（mst.maxeq 有值）
    // 才有數字＝滿載容量；未裝備飛機時（真的空著，或裝了非飛機的裝備）也要顯示這個
    // 容量數字——飛機槽的搭載狀態跟裡面裝什麼是分開的兩件事，跟 GearView.count（只在
    // 裝備本身是飛機時才有、代表即時搭載數）不同層次，故不能塞進 GearView，得獨立一份。
    slotCapacity: (number | undefined)[];
}

// 裝備自身的基礎素質（api_mst_slotitem 的同名欄位，全 741 顆皆有值、非可選欄位）。
// 裝備全覽不顯示 luck；該欄仍保留在共用模型，供艦娘裸素質扣除裝備加成時使用。
//   houg 火力／houm 命中／leng 射程（0無 1短 2中 3長 4超長）／luck 運／houk 迴避／
//   baku 爆裝／raig 雷裝／saku 索敵／tais 對潛／tyku 對空／souk 裝甲
export interface GearStats {
    houg: number; houm: number; leng: number; luck: number; houk: number; baku: number;
    raig: number; saku: number; tais: number; tyku: number; souk: number;
}

// 鎮守府情報總括的全持有裝備唯讀 view（**一列一顆裝備實例**，非彙總）。
// 彙總（依 master 分組、數量、改修分佈）交給 utils/gear-inventory.ts 的純函式，
// 本層只負責「把 slotItems 的實例接上 master 與持有者」這件需要 GameState 的事。
export interface OwnedGearView {
    /** 裝備實例 id（api_slotitem 的 api_id）。同款裝備的每一顆各自有一個。 */
    id: number;
    mst: number;
    /** 依當前語言解析的裝備名（同 gearName()）。 */
    name: string;
    /** api_type[3]＝圖示 id，對應 public/icons/equipment/<icon>.svg。 */
    icon: number;
    /** api_type[2]＝裝備類別 id。 */
    catId: number;
    /** 類別名（api_mst_slotitem_equiptype）；master 未載入時為空字串。 */
    catName: string;
    sortNo: number;
    /** 消耗品（洋上補給・戦闘糧食・応急修理要員…）。不計入裝備欄上限，故獨立標示。 */
    consumable: boolean;
    /** 改修星數（api_level，0–10）。 */
    level: number;
    /** 艦載機熟練度（api_alv，0–7；非飛機為 0）。 */
    alv: number;
    /** 裝備基礎素質。**未含改修 ★ 加成**（見 masterGears.stats 說明）。 */
    stats: GearStats;
    /** 誰裝著它。null＝閒置（在裝備庫裡沒被任何艦或基地航空隊使用）。 */
    holder: GearHolderView | null;
}

// 持有者。基地航空隊也吃同一批裝備實例，漏掉它會把出擊中的陸攻誤報成「閒置」。
export interface GearHolderView {
    kind: 'ship' | 'lbas';
    /** 艦名或基地航空隊名。 */
    name: string;
    /** 補充說明：艦＝艦種名、基地＝空欄。 */
    sub: string;
    /** 補強增設格（僅 kind='ship'）。 */
    ex: boolean;
}

// 鎮守府情報總括的全持有艦唯讀 view。與 fleets() 不同，這裡以 this.ships 為唯一
// 母集合，因此不會遺漏未編成艦；名稱與裝備仍經既有 shipName()/gearOf() 掛鉤解析。
export interface OwnedShipView {
    id: number;
    masterId: number;
    nameJa?: string;
    aswEquipmentKnown?: boolean;
    // 基礎形態的 master id（改造形態沿用本體身分）。查官方登場日一律用它，見 baseShipId()。
    // master 尚未載入（無 start2）時為 null，UI 需可降級。
    baseMst: number | null;
    // 図鑑番号——**取「基礎形態」的 api_sortno**，不是本形態自己的。理由：改造形態自身的
    // sortno 不可靠（真實 start2 實測：睦月=31、睦月改=1354、睦月改二=234，落在不同區間），
    // 拿它排序會讓改造形態跟本體離很遠。用基礎形態的番号，收藏視角才與官方図鑑一致。
    bookNo: number | null;
    // 本形態的 api_sort_id。遊戲清單在主排序鍵同值時依它升冪，各瀏覽清單的同值次序
    // 一律用它對齊遊戲（見 ship-filter.ts compareGameOrder）。master 未載入時為 null。
    sortId: number | null;
    name: string;
    stypeId: number;
    stype: string;
    // 艦型 id＝master 的 api_ctype；先制對潛仍需區分艦級內各改造階段。
    ctype: number;
    lv: number;
    hp: number;
    maxhp: number;
    cond: number;
    locked: boolean;
    // 航速（api_ship.api_soku，**艦實例上的即時值**，已含裝備加成）。真封包實測 427 艘的
    // 分佈為 {10: 300, 5: 127}＝高速／低速。遊戲另有 15 高速+／20 最速（缶・タービン 組合
    // 達成），但**該樣本未出現**，故值域屬未實測；篩選一律用「>= 門檻」寫法，不列舉數值。
    soku: number;
    // 可裝備的裝備類別 id（見 GameState.equipTypesOf 的驗證說明）。用於「大發系／內火艇／
    // 司令部／水戰」這類篩選——這些的可裝備性是**逐艦**決定的，不能只看艦種。
    equipTypes: number[];
    // 出擊標籤（api_sally_area）。0＝無標籤；>0＝已被貼上該 id 的標籤。欄位已用真封包確認
    // （samples/slot_to_port.json 每艘 api_ship 末三欄 api_locked/api_locked_equip/
    // api_sally_area），但樣本取自非活動期故值全為 0——「id N 對應遊戲裡哪個標籤」的語意
    // 尚未實測。只透出遊戲給的數字，標籤名 API 不提供，見 utils/event-plan.ts 檔頭。
    sallyArea: number;
    // 1–4 為所屬艦隊編號；null 表示目前未編成。僅提供編號，避免 view 攜帶未驗證語意。
    fleetNo: number | null;
    // 保留空槽與缺少 slot item 的 null，讓 UI 可安全降級且不猜測缺失裝備。
    gears: (GearView | null)[];
    exGear: GearView | null;
    exEmpty: boolean;

    // ── 以下為「艦娘全覽」詳細清單的欄位／篩選來源 ──────────────────────
    // 累計經驗（api_exp[0]）。
    exp: number;
    // 射程 api_leng：1 短／2 中／3 長／4 超長（真封包實測欄位存在，值域取自遊戲通例）。
    leng: number;
    // 補給狀態（api_fuel/api_bull 對 master 的 api_fuel_max/api_bull_max）。
    fuel: number; fuelMax: number; bull: number; bullMax: number;
    // 顯示素質＝api_karyoku 等的 [0]，**已含裝備加成**；max 為同陣列的 [1]（該項上限）。
    stats: ShipStats;
    statsMax: ShipStats;
    // 裸素質＝顯示值扣掉所有已裝備裝備的自身加成。**估算值**：遊戲的裝備ボーナス
    // （特定艦×特定裝備的隱藏加成）已計入顯示值卻不在裝備 master 裡，相減後會偏高。
    bareStats: ShipStats;
    // 近代化改修累計（api_kyouka）。實測 7 格：[火力,雷装,対空,装甲,運,耐久,対潜]。
    // 前四格對得上 master 的 (max-初期)，故「四項全滿」是精確判定；後三格（運/耐久/対潜）
    // 只有女神・改修材等特殊手段能加，各格上限見 modernCap。
    kyouka: number[];
    // 前四項的上限（master 推得）。master 未載入時為空陣列 → UI 不可判定「已滿」。
    kyoukaMax: number[];
    // 改修上限，與 api_kyouka 同序 7 格：[火力,雷装,対空,装甲,運,耐久,対潜]；0＝該項不可改修。
    // master 未載入時為空陣列＝不可考。前五格由 master 推得（運見 master.luckMod）；
    // 耐久 +2、對潛 +9 是遊戲規則常數，ElectronicObserver Data/ShipDataMaster.cs
    // （HPModernizableLimit／ASWModernizableLimit）與 KC3Kai src/library/objects/Ship.js
    // （getMaxHpModernize／getMaxAswModernize）一致。耐久另受 api_taik[1] 限制，結婚後的
    // 基礎耐久依兩者共同的增量表；427 艘真樣本的 api_maxhp 全部符合此公式。
    modernCap: number[];
    // 已達改造終點（master api_aftershipid === '0'）。master 未載入時為 null＝不可考。
    remodelDone: boolean | null;
    // 補強增設孔已開（api_slot_ex !== 0；0＝無孔、-1＝有孔未裝、>0＝已裝）。
    exSlotOpen: boolean;
    // 可放進補強增設的「特殊」裝備類別 id（逐艦例外，見 GameState.exSlotSpecialTypes）。
    exSlotSpecials: number[];
}

/** 耐久／對潛近代化改修的固定上限（來源見 OwnedShipView.modernCap）。 */
export const HP_MODERN_LIMIT = 2;
export const ASW_MODERN_LIMIT = 9;

/**
 * 耐久可改修量：結婚（Lv100 以上）後基礎耐久依初期耐久加 4–9，再與 +2 一起受 api_taik[1] 限制。
 * 增量表同 ElectronicObserver Data/ShipDataMaster.cs HPMaxMarried。
 */
export function modernHpCap(taik0: number, taikMax: number, married: boolean): number {
    const inc = taik0 < 30 ? 4 : taik0 < 40 ? 5 : taik0 < 50 ? 6 : taik0 < 70 ? 7 : taik0 < 90 ? 8 : 9;
    const base = married ? Math.min(taik0 + inc, taikMax) : taik0;
    return Math.max(Math.min(taikMax - base, HP_MODERN_LIMIT), 0);
}

/** 八項顯示素質。命名用英文以免與 GameState 的 raw 欄位混淆。 */
export interface ShipStats {
    firepower: number; torpedo: number; aa: number; armor: number;
    asw: number; evasion: number; los: number; luck: number;
}

// ── 戰鬥監控 ──
export type {
    BattleShipView,
    BattleFleetView,
    BattleHpView,
    BattleHpSnapshot,
    BattlePhaseKind,
    BattleEventSide,
    BattleDamageKind,
    BattleDamageEvent,
    BattlePhaseView,
    BattleNightEffectsView,
    BattleAaciView,
    BattleInfoView,
    BattleEnemyShipView,
    BattleSupportView,
    BattleLbasView
} from './battle-types';
export interface SortieNode {
    id: number;
    color: number; // 4, 5 typically boss, etc.
    // 節點類型（api_req_map/start|next 的 api_event_id／api_event_kind）。**皆為封包事實**，
    // 語意對照見 utils/map-node-kind.ts。舊的出擊紀錄沒有這兩欄 → 一律當不可考。
    eventId?: number;
    eventKind?: number;
    /**
     * 能動分歧的候選節點（`api_select_route.api_select_cells`，edge id 陣列，長度照封包、不假設兩個）。
     * 讀法交叉比對 KC3Kai `library/objects.js` `KC3Node.defineAsSelector` 與 ElectronicObserver
     * `ElectronicObserver/Data/CompassData.cs` `RouteChoices`；本專案尚無樣本。
     */
    selectCells?: number[];
    /**
     * 遊戲在海圖上公開的本次敵艦（`api_e_deck_info`）。`kind` 是 `api_kind` 原始值，語意未解讀。
     * 樣本：samples/base-air-raid-2.json、-3.json；KC3Kai `KC3Node` 的 `enemyPreview` 與
     * ElectronicObserver `CompassData.cs` `EnemyFleetPreview` 讀同一欄。
     */
    enemyPreview?: { kind: number; shipIds: number[] }[];
}
const positiveIntArray = (raw: unknown): number[] | undefined =>
    Array.isArray(raw) && raw.length > 0 && raw.every(v => Number.isSafeInteger(v) && v > 0) ? [...raw as number[]] : undefined;
/** map/start・map/next 的節點欄位（`api_event_id`／`api_event_kind` 等缺席就不寫，不補預設值）。 */
export function sortieNodeOf(api: any): SortieNode {
    const selectCells = positiveIntArray(api?.api_select_route?.api_select_cells);
    const enemyPreview = Array.isArray(api?.api_e_deck_info)
        ? (api.api_e_deck_info as any[]).flatMap(d => {
            const shipIds = positiveIntArray(d?.api_ship_ids);
            return shipIds && Number.isSafeInteger(d?.api_kind) ? [{ kind: d.api_kind as number, shipIds }] : [];
        })
        : [];
    return {
        id: api?.api_no,
        color: api?.api_color_no,
        ...(Number.isSafeInteger(api?.api_event_id) ? { eventId: api.api_event_id } : {}),
        ...(Number.isSafeInteger(api?.api_event_kind) ? { eventKind: api.api_event_kind } : {}),
        ...(selectCells ? { selectCells } : {}),
        ...(enemyPreview.length ? { enemyPreview } : {}),
    };
}

/**
 * 出擊結算的道具掉落（`api_get_useitem`），三態：
 * - 欄位缺席 → `[]`（這場沒有道具掉落）
 * - `api_useitem_id` 是正整數 → `[id]`
 * - 欄位存在但格式無法識別 → `undefined`（不可考，不偽裝成沒有掉落）
 * 讀法依 KC3Kai `src/library/objects/Node.js` 的戰鬥結算處理：欄位存在取 `api_useitem_id`，
 * 缺席視為沒有道具，每場只取一個 id。本專案尚無含道具掉落的真封包樣本，取得後應補進 samples/。
 * `api_get_exmap_useitem_id` 是 EO 通關附帶的固定獎勵（如勳章 57，見 samples/6-5-battleresult-clear.json，
 * 對照 poi `views/redux/info/useitems.ts` 以非 0 累加庫存），不收進一般道具掉落統計。
 */
export function battleResultUseItemDrops(api: any): number[] | undefined {
    // 不是物件就不能說「確認沒有掉落」，維持不可考。
    if (!api || typeof api !== 'object') return undefined;
    const reward = api?.api_get_useitem;
    if (reward === undefined) return [];
    const id = reward?.api_useitem_id;
    return Number.isSafeInteger(id) && id > 0 ? [id] : undefined;
}

/**
 * Boss 節點判定比照 KC3Kai：有 `api_event_id` 時只認 5；只有舊封包沒有該欄位時，
 * 才回退既有的 `api_color_no=5` 事實，避免重播／舊資料被新規則洗掉。
 */
export function isBossNode(node: SortieNode | undefined): boolean {
    if (!node) return false;
    return node.eventId !== undefined ? node.eventId === 5 : node.color === 5;
}

/**
 * 目前血條的有效 Boss。`bossCellNo` 缺席只用於舊封包相容；有明示目標時，其他同樣
 * `api_event_id=5` 的節點仍是 Boss 戰，但不能拿來更新這條 gauge 的 baseHp。
 */
export function isGaugeBossNode(
    node: SortieNode | undefined,
    bossCellNo: number | undefined,
    requireBossCell = false,
): boolean {
    if (!isBossNode(node)) return false;
    if (bossCellNo === undefined) return !requireBossCell;
    return node?.id === bossCellNo;
}

/**
 * 夜戰接續封包常只重送 HP 與夜戰階段，白天的陣形／制空／索敵欄位則留在前一包。
 * 這些欄位是同一節點的上下文，不應因 reducer 只收到夜戰包而被 0 洗掉；只有在
 * 夜戰包確實帶出新值時才覆蓋。此合併不碰 resultFleets，避免把夜戰後血量回退。
 */
function mergeNightBattleContext(
    next: BattleInfoView,
    previous: BattleInfoView | null,
    packets: any[],
    isNight: boolean,
): BattleInfoView {
    if (!isNight) return next;
    const hasSearch = packets.some(api => Array.isArray(api?.api_search));
    const hasAir = packets.some(api => !!api?.api_kouku?.api_stage1
        || !!api?.api_kouku?.api_stage2
        || !!api?.api_kouku2?.api_stage1
        || !!api?.api_kouku2?.api_stage2);
    const formation = next.formation.map((value, index) => {
        const n = Number(value);
        if (Number.isSafeInteger(n) && n > 0) return n;
        const old = Number(previous?.formation?.[index]);
        return Number.isSafeInteger(old) && old > 0 ? old : value;
    });
    const touchPlane = next.touchPlane.map((value, index) => {
        const n = Number(value);
        if (Number.isFinite(n) && n > 0) return n;
        const old = Number(previous?.touchPlane?.[index]);
        return Number.isFinite(old) && old > 0 ? old : value;
    });
    return {
        ...next,
        ...(previous ? { formation } : {}),
        ...(previous && !hasSearch && previous.search ? { search: previous.search } : {}),
        ...(previous && !hasAir ? {
            seiku: previous.seiku,
            planes: previous.planes,
            aaci: previous.aaci,
        } : {}),
        ...(previous && (next.aaciDetails?.length ?? 0) === 0 && previous.aaciDetails?.length ? {
            aaci: previous.aaci,
            aaciDetails: previous.aaciDetails,
        } : {}),
        ...(previous ? { touchPlane } : {}),
    };
}

/** `api_gauge_num` 只保存為血條身分鍵，不對數字本身作語意推論。 */
function rawGaugeNum(value: unknown): number | undefined {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** 只接受封包明示的正整數難度；欄位缺席與明示 0 必須由呼叫端分開處理。 */
function positiveRank(value: unknown): number | undefined {
    // mapinfo 的這個欄位已驗證為 number；字串即使看起來像數字也保留為不可考，
    // 不把未確認的型別轉換成難度事實。
    const n = typeof value === 'number' ? value : NaN;
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export interface SortieInfoView {
    mapArea: number;
    mapNo: number;
    nodes: SortieNode[];
    // map/start／next 明示的目前血條目標 Boss 節點。活動破甲路線可能回到另一個同樣
    // api_event_id=5 的舊 Boss，該節點仍是 Boss 戰，但不得更新目前 gauge 的 baseHp。
    bossCellNo?: number;
    // 僅在 api_req_map/start 帶 api_eventmap 時記錄出擊起點的伺服器量表快照（供結算判定與歸檔）。
    gaugeAtStart?: GaugeAtStart;
}
// 關卡進度。已用 api_get_member/mapinfo、api_req_map/select_eventmap_rank
// 與 api_req_map/start 的封包結構驗證兩種量表類型：
//   gaugeType 1：擊破數式（一般圖5番艦隊決戦等）— api_defeat_count / api_required_defeat_count
//   gaugeType 2：HP量表式（活動圖／EO 拡張作戦等）— api_eventmap.api_now_maphp / api_max_maphp
//     （mapinfo 的 9999/9999 是尚未取得實際量表時的佔位值；選定難度的回應與出擊起點
//      回應會提供該難度的實際總 HP，不能只以先前的 mapinfo 快照判定。）
export interface MapGaugeView {
    cleared: boolean;
    gaugeType: number;   // 0=無量表, 1=擊破數式, 2/3=HP量表式
    defeatCount: number;
    requiredDefeatCount: number;
    nowHp: number;
    maxHp: number;
    // api_eventmap.api_selected_rank；由選難度請求的 api_rank 與 mapinfo 同步。沒有這兩者
    // 的有效值時一律為 0，不能從其他 event-map 欄位推測。
    selectedRank: number;
    // `api_gauge_num` 的原始整數，只作同一張活動圖不同血條的識別鍵；不解讀其數字語意。
    // 一般海域或舊封包缺席時維持 undefined。
    gaugeNum?: number;
    // 伺服器值或本機戰後推算；舊快照或未設定時視為 'server'。
    source?: MapGaugeSource;
}
// ── 工廠（開發/建造/改修）──────────────────────────────
// createitem 回應結構已用真實封包驗證（samples/kousyou_1.json 單發失敗、
// kousyou_2.json 三發連續（2成功1失敗）＋api_unset_items（裝備庫已滿的同型
// 候補清單，換裝提示用，本專案不涉及庫存管理，略過不處理）：
//   api_create_flag：0/1，至少一項成功即為 1（與各 api_get_items 逐項判定重複，未使用）
//   api_get_items：恆為陣列（單發也是長度1的陣列，無另一種舊格式）
//   api_material：8 項資材「回應後餘額」，皆為純數字（非 {api_value} 物件）
//   請求 req.api_item1~api_item4 為單次投入的燃／彈／鋼／鋁（KC3Kai Kcsapi.js、
//   ElectronicObserver DevelopmentData.cs 交叉確認）；開發資材只在成功時消耗 1 顆，
//   失敗不消耗（wikiwiki「開発」、KC3Kai Kcsapi.js）。以此直接計算消耗，避免改造、入渠或
//   自然回復等前置餘額變動混進開發紀錄。
// remodel_slot **已完整驗證**（回應與請求皆有真封包核對，見 samples/remodel_1.json／
// remodel_2.json 系列，含成功／確実化／失敗三種案例，其中最後一組是同一顆裝備先
// 成功（req.api_slot_id=20581 → ★9）、緊接著再次挑戰同一顆卻失敗的真實配對）：
//   req.api_slot_id＝目標裝備實例、req.api_certain_flag＝確実化（'0'/'1'）——欄位名確認正確。
//   成功：api_after_slot={api_id,api_slotitem_id,api_level,...}、api_use_slot_id=消耗的
//     同型裝備實例 id 陣列（可多筆）、api_after_material=8 項純數字餘額。
//   **失敗：api_after_slot 完全不存在（undefined，不是「存在但值不變」）；
//     api_use_slot_id 仍然存在**——飼料無論成敗都會被消耗，這是改修的風險本質。
//     下方 applyEvent 分支本就用 optional chaining／回退鏈處理，兩種案例皆已驗證通過。
//   確実化在回應中無任何可辨識欄位（跟一般成功長得一樣，僅資材消耗量較高），
//   純靠 req.api_certain_flag 判斷，此欄位名現已確認無誤。
//   若先前收到對應的 remodel_slotlist 與 remodel_slotlist_detail，消耗直接取自該配方
//   （KC3Kai Kcsapi.js、ElectronicObserver apilist.txt 交叉確認）；缺席時才退回餘額差。
//
// createship（建造發起）回應不含投入量；api_get_member/kdock 的渠物件帶
// api_item1~api_item5，分別表示燃彈、鋼、鋁與開發資材的實際投入。封包沒有標示大型建造
// 的布林欄位，BuildStartView 直接呈現這些數字；applyEvent 以 created_ship_id 變化辨識新建造，
// 並涵蓋 state 2 與 3。api_item1~5 維持建造投入量，不因高速完工改變；高速建造材的消耗量
// 未由 createship_speedchange 回應提供，故不推定。
//
// 名稱不存 view（只存 master id），渲染時經 gearName()/shipName() 取當前語言譯名，
// 語言切換即時生效。
export interface DevelopView {
    results: { mst: number }[];  // 開發結果（1 或 3 筆）；mst=-1 為開發失敗
    secretary: number;           // 秘書艦（第一艦隊旗艦）master id
    used: number[];              // 8 項資材實際消耗（含開發資材）
}
export interface ImproveView {
    gearMst: number;             // 改修後裝備 master id（★max 更新変換時為新裝備）
    levelBefore: number; levelAfter: number;
    success: boolean; certain: boolean;   // certain=確実化（req.api_certain_flag，已用真封包驗證）
    secretary: number;
    used: number[];
}
export interface BuildStartView {
    kdockId: number; shipMst: number; secretary: number;
    used: number[];              // 8 項資材，直接取自 kdock 該渠的 api_item1-5（真封包驗證，非估算）
}
// 高速建造材完工（api_req_kousyou/createship_speedchange）。qty：消耗顆數，依使用者提供
// 的遊戲設定（普通1／大型10，見 LARGE_BUILD_MIN 判定），非封包驗證（該端點回應本身
// 不帶資料，無法用差分校正，屬固定常數）。
export interface SpeedupView {
    kdockId: number; shipMst: number; qty: number; secretary: number;
}
export interface RemodelView {
    shipId: number;
    fromMst: number;
    toMst: number;   // 0＝master 尚未載入或查無改造後形態
}
// repairAnchor：全帳號共用的泊地修理計時器（見 GameState.repairAnchor），遠征中的艦隊為 null；
// moraleAnchor：全帳號共用的給糧計時器（見 GameState.moraleAnchor），出門中的艦隊為 null。
// null＝出門中、undefined＝從未觀測到重置事件（不可考）——兩者都不該顯示倒數。
export interface FleetView {
    name: string; ships: ShipView[]; mission: boolean;
    repairAnchor: number | null | undefined;
    moraleAnchor: number | null | undefined;
    /** 給糧計時器因士氣條件暫停（見 GameState.moraleHeld）：進港只結算 1 次。 */
    moraleHeld?: boolean;
    /** cond 的觀測時刻＝最近一次 api_port/port（伺服器在此刻補算自然回復）；未觀測過為 undefined。 */
    condAsOf?: number;
    /** 自然回復週期相位的推估範圍（見 GameState.condPhase）；省略＝不可考。 */
    condPhase?: CondPhase;
}
// missionId＝遠征 master id（`api_mission[1]`）。顯示層要靠它辨識活動限定的支援遠征
// （301/302），dispNo 是給人看的字串、不當鍵用。
/**
 * 退避成立的編制種類（見 GameState.retreatAvailability）。三顆司令部系裝備各自綁定一種
 * 編制，`combined` 是護衛退避（大破艦＋一艘健康驅逐艦一起離場），另兩種是單艦退避
 * （只有大破艦離場、不需要護衛艦）。
 */
export type RetreatFacilityKind = 'combined' | 'striking' | 'torpedo';
export interface RetreatAvailability {
    state: 'none' | 'ready' | 'noEscort';
    /** 成立的是哪一顆司令部；`state === 'none'` 時為 null。 */
    kind: RetreatFacilityKind | null;
}
/**
 * 退避位置（結算封包的 1-based 位置）解出來的「哪一艘、在哪一隊的第幾格」。
 * escapedShipIds 與 battleInfo.resultFleets 兩邊都要標到同一格，故一起帶著走
 * （見 GameState.shipAtSortiePos 的說明）。
 */
interface EscapeSlot { id: number; escort: boolean; index: number }
/** 演習對手清單的一列（api_get_member/practice 的 api_list）。 */
export interface PracticeOpponentView {
    name: string;
    level: number | null;
    /** 階級原字串（元帥、大将…），未翻譯。 */
    rank: string;
    /** 旗艦 master id；缺值為 null。 */
    flagship: number | null;
    comment: string;
    /** 甲種勲章數。 */
    medals: number;
    /** 清單上的 api_state：0＝本輪未交戰、1–6＝E–S。 */
    state: number;
    /** 清單之後本機觀測到對這位對手開戰。 */
    fought: boolean;
    /** 清單之後本機觀測到的結算評價（api_win_rank）；清單重開後以清單為準。 */
    localRank: string | null;
}
export interface MissionView { fleet: string; missionId: number; dispNo: string; name: string; completeAt: number }
export interface NdockView { ship: string; completeAt: number }
// 入渠渠位：state -1＝未開放、0＝空渠、1＝入渠中（api_get_member/ndock／port 的 api_ndock）。
export interface NdockSlotView { id: number; state: number; ship: string | null; completeAt: number | null }
// 待修艦：耐久未滿且不在入渠中的艦。ndockTime 是遊戲給的入渠所需毫秒（api_ndock_time）；
// 出擊中的艦血量已依戰鬥更新，但這個值要回港才會刷新，因此給 null 而不沿用舊值。
export interface DamagedShipView {
    id: number; name: string; nameJa: string; stypeId: number; lv: number; hp: number; maxhp: number;
    fleet: number | null; onExpedition: boolean; ndockTime: number | null;
}
// state：-1=未解鎖、0=空塢、2=建造中、3=建造完成待領取（已用真實 api_get_member/kdock 封包驗證）
export interface KdockView { id: number; state: number; ship: string; completeAt: number }
// progress：本機觀測到的「已完成次數/目標次數」，null＝任務內文解不出可累加的目標
// （單次型任務或以「隻」為單位者），UI 應回退顯示受注中／達成。見 quest-progress.ts。
export interface QuestView {
    no: number; name: string; detail: string; done: boolean;
    /** 取自即時 api_category；未收錄的值為 unknown。 */
    category: QuestCategory;
    progress: { count: number; target: number } | null;
    // 可信度與伺服器對照（quest-tracking.ts）；只有受注中／達成的任務才有。
    tracking?: QuestTrackingView;
}
/** 條件表子目標的進度；標籤由介面依事件、海域、節點字母與艦種組出。 */
export interface QuestTargetView {
    event: string;
    maparea: number[] | null;
    nodeLetters: string[];
    shipType: number[] | null;
    /** 遠征成功的子目標：限定的遠征（名稱取自 start2）；不限遠征時為 null。 */
    missions: { id: number; name: string; dispNo: string }[] | null;
    /** 廢棄裝備的子目標：限定的裝備類別名或裝備名（目前語言）；不限時缺席。 */
    gearTypes?: string[];
    gears?: string[];
    /** 近代化改修的子目標：素材艦種與最少艘數。 */
    material?: { types: number[]; min: number };
    count: number;
    need: number;
}
export interface QuestTrackingView {
    tier: QuestTier;
    recheck: boolean;
    /** 伺服器下限高於本機計數時的推算範圍。 */
    range: { lo: number; hi: number } | null;
    /** 多個子目標時的逐項進度；單一計數的任務為 null。 */
    targets: QuestTargetView[] | null;
    latestServer: ServerObservation | null;
    /** 每日歸零任務跨日後尚未收到今日 questlist 時為 true（含昨日已達成未領）。 */
    waitingTodayServer?: boolean;
    lastJudgement: QuestJudgement | null;
    /** text 級的候選場次數。 */
    candidates: number;
    hasLog: boolean;
    /** 條件表對照目前第一艦隊；沒有編成條件時為空陣列。 */
    fleetCheck: QuestConditionCheck[];
    /** 含多分支編成（fleetAny）時的完整方案求值結果；無多分支時省略。 */
    fleetPlans?: QuestFleetPlanView[];
    /** 任務達成條件（編成、裝備準備、海域攻略）對照目前鎮守府；沒有收錄時為 null。 */
    prep: QuestPrepView | null;
    /** fleetCheck 用到的艦娘 master id → 艦名；艦級 id → 代表艦的艦名（介面顯示為「○○型」）。 */
    conditionNames: { ships: Record<number, string>; classes: Record<number, string> };
}
/** 任務達成條件對照目前鎮守府的結果。ready：條件與廢棄計數都齊（true）、有缺（false）、只差不可考的項目（null）。 */
export interface QuestPrepView {
    kind: QuestPrepDef['kind'];
    ready: boolean | null;
    /** 判定所用的艦隊（1 起算）；anyFleet 為任一艦隊皆可。 */
    fleet: number | null;
    anyFleet: boolean;
    /** 廢棄只在秘書艦條件成立時計入。 */
    gate: boolean;
    checks: PrepCheck[];
    /** 條件用到的艦娘、艦級代表艦、裝備的目前語言名稱。 */
    names: { ships: Record<number, string>; classes: Record<number, string>; gears: Record<number, string> };
}
export type QuestConditionKind = FleetCheckKind;
/** 編成條件逐條對照目前第一艦隊（與戰鬥／演習判定共用 evaluateFleetFilter）。 */
export type QuestConditionCheck = FleetCheckItem;
export interface QuestFleetPlanView {
    subgoalKeys: string[];
    shared: QuestConditionCheck[];
    branches: { ok: boolean; checks: QuestConditionCheck[] }[];
    matched: number | null;
    closest: number;
}
export interface QuestTrackingDetail extends QuestTrackingView {
    no: number;
    acceptedTs: number;
    count: number | null;
    target: number | null;
    judgements: QuestJudgement[];
    server: ServerObservation[];
    /** 條件表的子目標進度（含單一子目標）；沒有條件表時為 null。 */
    goals: QuestTargetView[] | null;
    textRule: TextRule | null;
    /** 判定紀錄與條件中出現的艦娘 master id → 目前語言的艦名。 */
    shipNames: Record<number, string>;
    /** 艦級 id → 代表艦的艦名（介面顯示為「○○型」）。 */
    classNames: Record<number, string>;
    /** 判定紀錄中出現的遠征 id → start2 的遠征名稱。 */
    missionNames: Record<number, string>;
}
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
export interface ExpedCheckRow { label: string; ok: boolean | null; cur?: string; note?: string }

// ── 基地航空隊 ──
export interface SquadronView {
    slotId: number;         // 裝備實例 ID
    state: number;          // 1=配備済, 2=未配備
    name: string;           // 裝備名
    short: string;          // 短縮表記（圖示載入失敗時的文字退路）
    cat: string;            // CSS class
    icon: number;           // api_type[3] 原始 id（面板組 /icons/equipment/<id>.png）；未配備＝-1
    mst: number;             // 裝備 master id（api_slotitem 的 mst）；未配備＝0。
                              // DeckBuilder 匯出（艦隊全覽）要用它，icon 只是圖示分類 id 不是唯一裝備識別。
    level: number; alv: number;
    count: number; maxCount: number;
    // `api_cond` 是面板用的狀態碼，不是遊戲內部 0–46 的疲勞值。
    // 0/1=無標記、2=黃標記、3=紅標記；其餘值保留為未知，避免猜測。
    cond: number | null;
}
export interface AirBaseView {
    areaId: number; rid: number;
    name: string;
    actionKind: number;     // 0=待機, 1=出擊, 2=防空, 3=退避, 4=休息
    distance: number;       // 作戰半徑 (base + bonus)
    squadrons: SquadronView[];
    airPower: { min: number; max: number };
    // 疲勞（`SquadronView.cond`）是這個時刻的觀測值，不是「現在」的值——遊戲的疲勞回復
    // 不推封包（見 utils/lbas-cond.ts）。null＝沒看過任何帶 plane_info 的封包。
    condAsOf: number | null;
    // 自 `condAsOf` 起看過的最慢回復速度（每 3 分鐘 tick 的回復量）
    condRate: number;
}

/**
 * 基地航空隊的唯一鍵＝**海域(maparea) id ＋ rid**，就是 `GameState.airBases` 的 map key
 * 本身——所有組鍵處一律呼叫這一支，避免不同分隔符造成查詢失敗。
 *
 * ⚠️ **rid 單獨不是唯一鍵**：rid 是「該海域的第幾個基地」，中部海域與活動海域各自都有
 * 第一/第二/第三基地航空隊。若只用 rid，來自不同海域的基地會互相覆蓋，造成海域名稱與
 * 顯示範圍錯配；**任何以基地為單位的資料結構都必須使用複合鍵**——要嘛用
 * 這支的複合鍵，要嘛以「海域」為單位（顯示範圍開關就是走後者，見
 * entrypoints/overview/lib.ts 的 FleetMarkdownScope）。
 */
export const airBaseKey = (b: { areaId: number | string; rid: number | string }): string =>
    `${b.areaId}_${b.rid}`;

const GEAR_ICON: Record<number, { s: string; c: string }> = {
    1: { s: '砲', c: 'c-gun' }, 2: { s: '砲', c: 'c-gun' }, 3: { s: '砲', c: 'c-gun' },
    4: { s: '副', c: 'c-sec' }, 5: { s: '雷', c: 'c-torp' }, 6: { s: '戦', c: 'c-ftr' },
    7: { s: '爆', c: 'c-db' }, 8: { s: '攻', c: 'c-tb' }, 9: { s: '偵', c: 'c-rec' },
    10: { s: '水', c: 'c-sea' }, 11: { s: '電', c: 'c-radar' }, 12: { s: '三', c: 'c-sec' },
    13: { s: '徹', c: 'c-etc' }, 14: { s: 'ダ', c: 'c-etc' }, 15: { s: '銃', c: 'c-ftr' },
    16: { s: '高', c: 'c-sec' }, 17: { s: '爆雷', c: 'c-asw' }, 18: { s: 'ソ', c: 'c-asw' },
    19: { s: '機', c: 'c-etc' }, 20: { s: '発', c: 'c-etc' }, 21: { s: '回', c: 'c-sea' },
    22: { s: '哨', c: 'c-asw' }, 24: { s: '探', c: 'c-etc' }, 25: { s: '缶', c: 'c-etc' },
    27: { s: '照', c: 'c-etc' }, 28: { s: '司', c: 'c-etc' }, 30: { s: '射', c: 'c-sec' },
};

const CONSUMABLE_NAMES = new Set([
    '洋上補給', '戦闘糧食', '戦闘糧食(特別なおにぎり)',
    '秋刀魚の缶詰', '応急修理要員', '応急修理女神',
]);

// 艦種 id → 表示名(api_stype)。字典缺該 id 時 t() 回傳 key 本身，回退顯示原始數字。
function stypeName(id: number): string {
    const key = `stype.${id}`;
    const v = t(key);
    return v === key ? String(id) : v;
}

// 艦載機的裝備類別（api_type[2]）：6艦戰 7艦爆 8艦攻 9艦偵 10水偵 11水爆
// 25回轉翼機 26對潛哨戒機 41大型飛行艇 45水戰 56-59噴式機。用於判斷「這個槽
// 顯示搭載機數」；比制空計算用的子集（僅戰/爆/攻）寬，因為搭載數對偵察機等
// 也有意義。陸攻系（47-49）不會裝在艦上，不列。
const AIRCRAFT_CATS = new Set([6, 7, 8, 9, 10, 11, 25, 26, 41, 45, 56, 57, 58, 59]);

// 會在航空戰（制空戰 stage1 ／對空砲火 stage2）折損的艦載機類別，即實際出擊參戰的
// 那幾類：6艦戰 7艦爆 8艦攻 11水爆 45水戰 56-58噴式機。偵察機系（9艦偵/10水偵/
// 41大艇）與對潛機系（25回轉翼/26對潛哨戒）只做觸接／索敵／對潛，不編入航空戰的
// 出擊機數，故不分攤損失。**這是機制轉寫（wikiwiki 航空戰頁），非封包欄位事實**，
// 只用於 spreadPlaneLoss 的估算分攤（見該方法說明）。
const AIR_COMBAT_CATS = new Set([6, 7, 8, 11, 45, 56, 57, 58]);

// 制空値の「機種類型加成」對象（`BONUS_F`／`BONUS_SPB` 查表，依熟練度階級）。
// 依日wiki「艦載機熟練度」：**艦戦・水戦・陸戦・局戦**吃戰鬥機表、**水爆**吃水爆表，
// **艦攻・艦爆・噴式機・陸攻・全偵察機一律 0**。
//
// ⚠️ 分類必須維持：56／57 是**噴式戦闘機／噴式戦闘爆撃機**，真正的局地戦闘機是
// **48**。戰鬥機表只套用艦戦（6）、水戦（45）與局戦／陸戦（48）；噴式機不套用這組
// 機種類型加成，否則會同時漏算局戰制空並誤加噴式機加成。
const AIR_TB_FIGHTER = new Set([6, 45, 48]);   // 艦戦・水戦・局戦（＝陸戦）
const AIR_TB_SEAPLANE_BOMBER = 11;             // 水爆
// 制空値の改修★補正：艦戦・水戦・局戦 +0.2×★、艦爆 +0.25×★。噴式機的★補正**未經
// 查證**，噴式機目前套用 0.2×★；機種類型加成與改修補正分開計算。
const AIR_IMP_FIGHTER = new Set([6, 45, 48, 56, 57]);

// 艦種 id → 英文縮寫（艦名前綴用）
const STYPE_ABBR: Record<number, string> = {
    1: 'DE', 2: 'DD', 3: 'CL', 4: 'CLT', 5: 'CA', 6: 'CAV',
    7: 'CVL', 8: 'BB', 9: 'BB', 10: 'BBV', 11: 'CV', 12: 'BB',
    13: 'SS', 14: 'SSV', 16: 'AV', 17: 'LHA', 18: 'CVB',
    19: 'AR', 20: 'AS', 21: 'CT', 22: 'AO',
};

const DRUM_MST_ID = 75;   // ドラム缶(輸送用)

// 大型艦建造的最低資源門檻 [燃,彈,鋼,鋁]＝1500/1500/2000/1000（開發資材則 1/20/100
// 三選一皆可、不影響是否算大型）。用來判定 createship_speedchange 該扣 1 還是 10 個
// 高速建造材——來源：使用者提供之遊戲設定（非封包驗證，該端點回應本身不帶資料）。
const LARGE_BUILD_MIN = [1500, 1500, 2000, 1000];

// ── 大成功率モデル（日wiki「遠征」大成功節、2020検証値。社群推定・非公式）──
// 遠征により大成功の判定式が異なる。3 種類に分岐（詳細は expedCheck の分岐コメント）。
//
// キー化は dispNo（遊戲実際に表示される遠征番号文字列、例:"37""A2""E2"）で行う。
// api_id（内部管理番号）はイベント系だとゲーム側の割当次第で不定だが、dispNo は wiki の表記と
// 直接一致するため、これなら実測不要でイベント遠征も収録できる。masterMissions は
// api_start2/getData で実戰時にサーバーから貰う値をそのまま使うので、ここでの見た目上の
// 「37」等はただの識別ラベルであり、遊戲内表示と一致する前提。
//
// Model B（ドラム缶型）：理論大成功率 = 5 + 15×キラ + 35×clamp((桶数-n1)/(n2-n1),0,1)（切捨）。
//   n1=成功に必要な桶数（poi成功条件由来。24/40/44 は wiki 明記の 0）、n2=大成功に必要な桶数（wiki表）、
//   ships=桶を積む必要艦数。満載(n2)＋キラ4 で理論 100%超＝確定大成功。桶を n2 超で積んでも上昇せず。
//   桶搭載艦が ships 未満なら満載ボーナス無し（キラ分のみ）。
const GS_DRUM: Record<string, { ships: number; n1: number; n2: number }> = {
    '21': { ships: 3, n1: 3, n2: 4 },    // 北方鼠輸送作戦（n1 は搭載艦3隻ぶんで概算）
    '24': { ships: 1, n1: 0, n2: 2 },    // 北方航路海上護衛（wiki 明記 n1=0）
    '37': { ships: 3, n1: 4, n2: 5 },    // 東京急行
    '38': { ships: 4, n1: 8, n2: 10 },   // 東京急行(弐)
    '40': { ships: 1, n1: 0, n2: 4 },    // 水上機前線輸送（wiki 明記 n1=0）
    '44': { ships: 3, n1: 0, n2: 8 },    // 航空装備輸送任務（wiki: 隻数3・個数8、桶数は「待検証」注記あり）
    'E2': { ships: 3, n1: 3, n2: 6 },    // 強行鼠輸送作戦（n1 は搭載艦3隻ぶんで概算）
};
// Model C（旗艦Lv式）：大成功率 = 16 + 15×キラ + (√旗艦Lv + 旗艦Lv/10)。キラ0でも大成功しうる遠征。
//   wiki 適用/適用可能性リスト全件を dispNo で収録（2020/09時点「検証中」注記あり、変動の可能性）。
const GS_FORMULA = new Set([
    '32', '41', '43', '45', '46',                 // 南西海域/西方海域(数字表記分)
    'A2', 'A3', 'A4', 'A5', 'A6',                  // 鎮守府海域
    'B3', 'B4', 'B5', 'B6',                        // 南西諸島海域
    'D1', 'D2', 'D3',                              // 西方海域
    'E1',                                          // 南方海域
]);
// 上記以外は Model A（通常キラキラ式）：出発時「在籍全艦」がキラキラなら大成功可、1隻でも非キラで大成功せず。
//   全艦キラ時の目安：6隻→100%・5隻→95%・4隻以下→80%（wiki 実測目安）。

/** 艦隊最慢艦的 api_soku → 航速代碼（對應 ui-i18n 的 `speed.*`）。 */
export function speedKeyOf(minSoku: number): 'fastest' | 'fastPlus' | 'fast' | 'slow' {
    return minSoku >= 20 ? 'fastest' : minSoku >= 15 ? 'fastPlus' : minSoku >= 10 ? 'fast' : 'slow';
}

/** 每次請求固定消耗 1 個的道具操作：path → useitem id。來源與限制見 applyUseItemDelta。 */
const USEITEM_COST_PER_REQUEST: Readonly<Record<string, number>> = {
    'api_req_kaisou/marriage': 55,                      // 書類一式與戒指
    'api_req_kaisou/open_exslot': 64,                   // 補強增設
    'api_req_hensei/preset_expand': 49,                 // 船塢開放鑰匙：編成預設槽
    'api_req_kaisou/preset_slot_expand': 49,            // 船塢開放鑰匙：艦裝預設槽
    'api_req_kousyou/open_new_dock': 49,                // 船塢開放鑰匙：建造船塢
    'api_req_nyukyo/open_new_dock': 49,                 // 船塢開放鑰匙：入渠船塢
    'api_req_map/anchorage_repair': 91,                 // 應急修理材
    'api_req_air_corps/expand_base': 73,                // 設營隊：增設基地
    'api_req_air_corps/expand_maintenance_level': 73,   // 設營隊：提升整備等級
    'api_req_air_corps/cond_recovery': 102,             // 航空特別增量糧食
};

export class GameState {
    nickname = '';
    hqLv = 1;
    /** 家具幣（api_basic.api_fcoin）；尚未收到時為 null。 */
    furnitureCoins: number | null = null;
    master = new Map<number, {
        name: string; stype: number; fuelMax: number; bullMax: number;
        slotNum?: number; maxeq?: number[]; sortno?: number;
        // api_sort_id：遊戲清單同值時的次序鍵，見 OwnedShipView.sortId。
        sortId?: number;
        // 以下四項為「艦娘全覽」的篩選所需，見 api_start2/getData 分支的逐欄說明。
        ctype: number; afterLv: number; afterShipId: number; kyoukaMax: number[];
        // 改造到 afterShipId 所需的彈藥與鋼材（見 api_start2/getData 分支；目標分區用）。
        afterAmmo: number; afterSteel: number;
        // 基礎耐久 api_taik[0]。配裝參考的戰艦 A/B 群分界用它，不能用實例 maxhp（結婚會加）。
        taik0: number;
        // 運的初期／上限／改修總量（api_luck[0]／api_luck[1]／差值）與耐久上限 api_taik[1]。
        luck0: number; luckMax: number; luckMod: number; taikMax: number;
        // 深海棲艦的階級（api_yomi 為 'elite'／'flagship' 時；samples/start2-master.json 驗證值域，
        // 其餘為 '-' 或空字串，不存）。中日文艦名不含階級，顯示時要另外補上。
        enemyTier?: 'elite' | 'flagship';
    }>();
    // 改造形態 → 基礎形態的反解來源（皆由 api_start2/getData 建立，見 baseShipId()）：
    //   upgradeOriginal：api_mst_shipupgrade 的 api_id → api_original_ship_id，**主要解法**
    //   remodelPrev    ：api_aftershipid 的反向圖（改造後 → **所有**前身），備援
    // 只用 aftershipid 覆蓋率僅 94%——部分改二（例 鈴谷改二 503）不在鏈上，唯有 shipupgrade
    // 查得到（→ api_original_ship_id 124 ＝鈴谷）。兩段合用達 100%。
    // **前身必須存成陣列**：可逆轉換改裝（同名不同艦種、可來回改裝）會讓兩個形態互指成環，
    // 例 Glorious改 戦艦(740) ⇄ Glorious改 正規空母(741)。只留單一前身時會困在環裡繞不出去；
    // 存全部前身才能繞經 741 的另一個前身 1027 一路回到真正的基礎形態 1022。
    upgradeOriginal = new Map<number, number>();
    remodelPrev = new Map<number, number[]>();
    // 改造前 master id → 該次改造消耗的道具數（api_mst_shipupgrade）。各欄語意以
    // samples/start2-master.json 對照 wikiwiki「改造」頁核對：drawing＝改裝設計圖（伊勢改二 2）、
    // catapult＝試製甲板カタパルト（伊勢改二 1）、report＝戦闘詳報（時雨改三 2）、
    // aviation_mat＝新型航空兵装資材（赤城改二 2）、arms_mat＝新型兵装資材（榛名改二乙 2）、
    // tech＝海外艦最新技術（Richelieu Deux 2）、boiler＝新型高温高圧缶（大和改二 2，是裝備）。
    // KC3Kai src/library/modules/RemodelDb.js 以同名欄位讀取。沒有列的艦＝該次改造不需道具。
    remodelItems = new Map<number, {
        blueprint: number; catapult: number; report: number; aviationMat: number;
        armsMat: number; tech: number; boiler: number;
    }>();
    // baseShipId() 的結果快取。輸入只有上面兩張 master 表（start2 之後就不再變動），故
    // 快取只需在 start2 重建它們時清空。**沒有快取會很痛**：ownsShip() 每次打撈都要對
    // 全名冊（常 300-500 艘）各跑一次帶 visited 的圖搜尋，而 battleresult 在面板啟動
    // 重播時會逐筆重跑，成本再乘上歷史結算筆數；艦娘全覽也是每艘各查一次。
    private baseShipIdCache = new Map<number, number | null>();
    // 本次出擊已撈到的基礎形態。撈到的船要等 api_port/port 才進名冊，同一次出擊再撈到
    // 同一條艦線時，伺服器端鎮守府其實已經有了，第二艘起不算新船。出擊開始與回港時清空。
    private sortieDropBases = new Set<number>();
    // shipCountsAs() 的快取；與 baseShipIdCache 同樣只在 start2 重建 master 時清空。
    private shipCountsAsCache = new Map<number, number[]>();
    // 可裝備類別（裝備篩選用）。兩張表的關係已用真實完整 start2 驗證（見 equipTypesOf）：
    //   stypeEquip       ：api_mst_stype[].api_equip_type 中值為 1 的類別 id（艦種層級預設）
    //   shipEquipOverride：api_mst_equip_ship（逐艦例外，**完整覆蓋** stype 預設而非疊加）
    stypeEquip = new Map<number, Set<number>>();
    shipEquipOverride = new Map<number, Set<number>>();
    masterGears = new Map<number, {
        name: string; icon: number; cat: number; aa: number; los: number; distance: number;
        // sortNo：api_sortno＝遊戲自己的裝備圖鑑排序。「裝備全覽」的預設瀏覽順序用它，
        // 才會與遊戲內的裝備一覧同序（拿 master id 排會把改修版本散到各處）。
        sortNo: number;
        // 裝備自身的素質加成（api_mst_slotitem 的同名欄位）。用途有二：
        //   1. 「艦娘全覽」把 api_ship 的顯示值（**含裝備**）減回裸值。**這是估算**：
        //      遊戲的裝備ボーナス（特定艦×特定裝備的隱藏加成，例 大和型＋51cm）已算進
        //      顯示值卻不在這裡，相減後會偏高，故 UI 標示為估算值。見 ownedShips() 的 bare。
        //   2. 「裝備全覽」直接顯示這顆裝備的基礎素質（未含改修 ★ 加成——加成公式依
        //      裝備類別與戰鬥情境而異，本專案不自行推導，見 ownedGears() 說明）。
        stats: GearStats;
    }>();
    /** 裝備類別 id（api_type[2]）→ 名稱，來自 api_mst_slotitem_equiptype。 */
    masterEquipTypes = new Map<number, string>();
    /**
     * 補強增設（api_slot_ex）可裝什麼，來自 start2 的三張表（皆已用真實 start2 核對）：
     *   exSlotTypes     ：api_mst_equip_exslot＝**全艦通用**可放進增設的裝備類別 id
     *                     （實測 [16,21,23,27,28,36,39,43,44]＝追加装甲/機銃/応急/中大装甲/
     *                     高射装置/水上艦要員/戦闘糧食/補給物資）
     *   exSlotItemShips ：api_mst_equip_exslot_ship＝**逐裝備例外**。key 是
     *                     **slotitem master id 而非類別 id**（已實證：key 413＝
     *                     「精鋭水雷戦隊 司令部」、key 45＝「三式爆雷投射機」），
     *                     值以 ship_ids／stypes／ctypes 三種方式指定哪些艦可放進增設。
     *   exSlotLimit     ：api_mst_equip_limit_exslot＝逐艦的增設**排除**類別（實測值全為
     *                     [27] 追加装甲(中型)）。語意未經真封包行為驗證，目前只存不用。
     */
    exSlotTypes = new Set<number>();
    exSlotItemShips = new Map<number, { shipIds: Set<number>; stypes: Set<number>; ctypes: Set<number>; reqLevel: number }>();
    exSlotLimit = new Map<number, Set<number>>();
    masterMapAreas = new Map<number, string>();
    // resetType：api_reset_type（0＝可重複、1＝每月只能通關一次的月常遠征）。依據見 start2 解析處。
    // winItems：[api_win_item1, api_win_item2]，各為 [useitem id, 數量]（0 為無）；1＝成功或大成功時隨機、2＝大成功限定。
    // use：[api_use_fuel, api_use_bull]，遠征出發時各艦燃彈的消費率。
    // damageType：api_damage_type（0＝一般、1＝交戰 I 型、2＝交戰 II 型）。samples/start2-master.json 中值為 1 的是
    // 43、A5、B4、D2，值為 2 的是 46、A6、B5、B6、D3、E1、E2，與 wikiwiki.jp/kancolle「遠征」交戦型遠征的兩份清單逐條相符。
    masterMissions = new Map<number, { dispNo: string; name: string; maparea: number; time: number; deckNum: number; resetType: number; damageType: number; winItems: [number, number][]; use: [number, number] }>();
    ships = new Map<number, any>();
    // 只記住仍待校正的素質所對應的裝備，不覆寫遊戲回報的艦船素質。
    private expeditionStatSlots = new WeakMap<object, Partial<Record<ExpeditionShipStat, ReadonlySet<number>>>>();
    // locked：api_locked（1＝鎖定）；局部資料不帶時沿用既有值，新取得的裝備為未鎖定。
    slotItems = new Map<number, { mst: number; level: number; alv: number; locked?: boolean }>();
    masterUseItems = new Map<number, string>();
    // 道具清單是最近一次觀測到的完整快照；null 代表尚未收到，空 Map 代表收到空清單。
    useItemCounts: Map<number, number> | null = null;
    payItemCounts: Map<number, number> | null = null;
    // 最近一次遠征畫面（api_get_member/mission）的遠征清單；尚未收到為 null。
    // states：清單裡的遠征 id → api_state（samples/mission-list.json：已通關的一般遠征 2、本期還沒跑的月常 1）。
    // 不在清單的遠征目前不能派（同樣本：缺的月常正好是本期前置還沒成功的那些）。
    // resetAt：下次月常換期（毫秒）；api_limit_time[0] 是 Unix 秒（同樣本，KC3Kai src/library/modules/Kcsapi.js 同樣取 [0]）。
    missionList: { ts: number; states: Map<number, number>; resetAt: number | null } | null = null;
    // 最近一次改修確認畫面（slotlist_detail）的 useitem 需求，等 remodel_slot 對上才扣。
    pendingRemodelUseItems: { recipeId: string; slotId: string; items: [unknown, unknown][] } | null = null;
    // 最近一次改修選單（remodel_slotlist）各配方的基本資源消耗（燃／彈／鋼／鋁）。
    private remodelRecipeBasics = new Map<string, [number, number, number, number]>();
    // 改修選單（remodel_slotlist）看到的改修上限：裝備 master id → 最高可改到的星數（無上限記 10）。
    // 只放已見過的裝備；同一裝備多個配方時取最寬。
    private remodelMaxLevels = new Map<number, number>();
    // 最近一次改修確認畫面（remodel_slotlist_detail）的開發資材／改修資材消耗（一般與確実化）。
    private pendingRemodelCost: {
        recipeId: string; slotId: string;
        reqBuildkit: number; reqRemodelkit: number;
        certainBuildkit: number; certainRemodelkit: number;
    } | null = null;
    slotItemInventoryKnown = false;
    decks: any[] = [];
    ndockData: any[] = [];
    kdockData: any[] = [];
    kdockCap = 0;   // 已解鎖建造渠數（api_port/port 的 api_count_kdock，非即時狀態）
    materials: number[] = [];
    maxChara = 0; maxSlotitem = 0;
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
    // 出擊當下的艦隊 master id（連合時為第一艦隊），供任務判定旗艦／僚艦；出擊中編成不會變動。
    private sortieFleetMasters: number[] | null = null;
    // 出擊當下的艦隊（0 起算）。戰鬥封包明示的 api_deck_id 與它不同時，出擊時記下的編成不能
    // 代表這場戰鬥：本次出擊剩下的判定一律視為艦隊不可考，帶編成條件的子目標不計入。
    private sortieFleetDeckIdx = -1;
    private sortieFleetMismatch = false;
    // 演習艦隊的 master id 與艦隊編號（1 起算）；演習戰鬥封包的 api_deck_id（缺席時用請求的 api_deck_id）
    // 解不出或任一佔用槽位缺艦娘資料時為 null，帶編成條件的演習任務此時判為艦隊不可考。
    private practiceFleetMasters: number[] | null = null;
    private practiceFleetDeck: number | null = null;
    // 最近一次演習對手清單（api_state 0＝本輪未交戰、1–6＝E–S）。清單之後的開戰若對得上
    // 對手，就記在該對手的 fought／localRank；對不上的開戰計入 battlesSince。換輪判斷在 idle-check.ts。
    private practiceList: { opponents: PracticeOpponentView[]; createKind: number | null; ts: number; battlesSince: number } | null = null;
    // 正在進行的演習戰鬥（api_req_practice/battle 起、回港或重開清單止）；opponent 是清單索引，對不上為 null。
    private practiceBattle: { opponent: number | null } | null = null;
    // 演習艦隊開戰前的實際血量（艦實例 id → api_nowhp）。演習受損不會留下，戰鬥中寫回 this.ships 的
    // 血量只給編成面板顯示；入渠候選（damagedShips）在演習期間用這份，與 practiceBattle 同時清除。
    private practiceRealHp: Map<number, number> | null = null;
    // 本階段戰鬥開打時的艦隊起點 HP（艦實例 id → 該封包自身的 api_f_nowhps／api_f_nowhps_combined，
    // 只保存扣血量 > 0 的艦）與所屬階段。夜戰接續會以夜戰封包自己的起點整份覆寫；
    // 離開戰鬥（ship_deck/ship3/ship2、map/next、map/start、*/goback_port、port、practice）即清空。
    private battleHpStart = new Map<number, number>();
    private battleHpPhase: BattleHpPhase | null = null;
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
    consumableGearIds = new Set<number>();
    airBases = new Map<string, any>();   // key: `${area_id}_${rid}`
    // `api_get_member/mapinfo.api_air_base_expanded_info[]`：以海域 area_id 為單位的
    // 基地整備等級（api_maintenance_level），不是個別航空隊或中隊的 api_level。
    // 本專案尚未有原始封包樣本，欄位與範圍以公開檢視器的封包處理及遊戲 UI 機制交叉確認；
    // 因此只保存封包明示的原始整數，缺席維持不可考，絕不以 0 補值。
    airBaseMaintenanceLevels = new Map<number, number>();
    // 中隊疲勞（api_cond）是**觀測時刻的快照**：遊戲的疲勞回復在伺服器端每 3 分鐘進行一次，
    // 且回復時不推任何封包（見 utils/lbas-cond.ts）。故必須記住「這份 cond 是什麼時候的」，
    // 否則面板會一直掛著遊戲裡早就消失的疲勞標記。key 同 airBases。
    airBaseCondAsOf = new Map<string, number>();
    // 自上述時刻起、該基地出現過的**最慢**回復速度（札會被玩家中途改掉；取最慢＝保守，
    // 只會晚一點才判定回復完成，不會提早）。key 同 airBases。
    airBaseCondMinRate = new Map<string, number>();
    lastDayBattle: any = null;
    // `lastDayBattle` 當下（＝晝戰開打前）的損管狀態。夜戰接續會把晝戰封包整場重放一次，
    // 損管必須用**那一刻**的值：晝戰觸發過損管的艦已被記進 damaconUsed，若在夜戰重算
    // getPlayerDamecons()，重放晝戰傷害時那艘船會沒有損管可用而被誤判轟沈（連帶洗掉
    // 血量與 rank）。故與 lastDayBattle 成對保存、成對清空。
    private lastDayDamecons: { main: number[]; escort: number[] } | null = null;
    // 面板開在夜戰畫面而缺少晝戰起點（孤立夜戰接續包）時為 true，不寫 flagshipDamage。
    private battleMissingDayStart = false;
    // 每次進入新交戰（晝戰／開幕夜戰／夜轉日／無晝戰基準的夜戰）遞增；同一場的夜戰接續與
    // 結算沿用同一個識別值，供面板區分「同場重繪」與「換場」。
    private battleSeq = 0;
    battleInfo: BattleInfoView | null = null;
    /** 目前交戰的識別值；不在交戰中（battleInfo 為 null）時回傳 null。 */
    battleEngagementId(): number | null {
        return this.battleInfo ? this.battleSeq : null;
    }
    sortieInfo: SortieInfoView | null = null;
    currentSortieFleetId: number = 0;
    // 聯合艦隊旗標（api_port/port 的 api_combined_flag）：0=單艦隊, 1=機動, 2=水上, 3=輸送。
    // 出擊重播快照（replayFleetSnapshot）需要它來決定要不要一併帶第二艦隊（隨伴）。
    combinedFlag = 0;
    mapGauges = new Map<number, MapGaugeView>();   // key: api_id = mapArea*10+mapNo
    // 海域 master（`api_mst_mapinfo`）。key＝api_id＝mapArea*10+mapNo。已用真實完整 start2
    // 驗證：一般圖如 11＝「鎮守府正面海域／近海警備」，活動圖如 621＝「九州沖/南西諸島沖／
    // 第三十一戦隊駆逐艦の出撃」。**活動期間 start2 就會帶當次活動的全部海域**，比 runtime
    // 的 api_get_member/mapinfo 更早可用（後者要玩家開過海域畫面才有）。
    masterMapInfo = new Map<number, { area: number; no: number; name: string; opetext: string }>();
    // 同一活動海域可能有多個 Boss 節點與多條血條；以
    // map／難度／gaugeNum 分開保存 baseHp，並只讓目前 gauge 的有效 Boss 節點更新。
    // 同一有效 Boss 遇到較低的最終形態時才向下更新。
    // `mapBossHp` 是目前 gauge 的相容快取；完整歷史放在下表，切回前一條血條時可恢復。
    mapBossHp = new Map<number, number>();
    private mapBossHpByGauge = new Map<string, number>();
    private sallyKeySampleCount = 0;  // 未知 sally 系欄位樣本擷取次數上限（標籤名驗證鉤子）
    private maelstromUnknownCount = 0; // 渦潮表外節點樣本上限（查表未收錄時才抓）
    // 工廠分頁的「最新結果」看板（開發/改修/建造發起）。EventProjector 在對應事件到達時
    // 讀取這些 view 歸檔進 db.factory（消化後摘要，同 sorties 設計）。
    lastDevelop: DevelopView | null = null;
    lastImprove: ImproveView | null = null;
    // 通常一次 kdock 事件只會有一筆新建造（見下方分支），但無法排除「extension 全新
    // 安裝時、requireInfo 基準尚未建立前就先收到一筆已有多渠同時在建的 kdock」這種邊界
    // 情況（此時 prevById 為空，多個渠可能同時判定為新建造）——故用陣列而非單一值，
    // 確保 EventProjector 不會漏記除了最後一筆以外的建造。
    newBuilds: BuildStartView[] = [];
    lastSpeedup: SpeedupView | null = null;
    lastRemodel: RemodelView | null = null;
    // 各艦隊「上次執行的遠征」master mission id（key: deckIdx）。遠征回港後 api_mission 會歸零，
    // 故在發遠征/母港時捕捉，供遠征分頁切到該艦隊時預設帶出上次的遠征。
    // EventProjector 的遠征紀錄擷取也要讀，故公開（唯讀用途）。
    lastMissionByDeck = new Map<number, number>();
    // 本節點各戰待套用的燃彈消耗費率。出擊途中先不寫回（面板維持戰前油彈，與遊戲戰鬥畫面一致），
    // 直到 battleresult 結算畫面才一併套用（見 battle 分支說明）。
    private pendingConsumption: { fuelRate: number; bullRate: number; nightAmmoBoost: boolean; hasEscort: boolean }[] = [];
    // 本節點各航空戰段待套用的艦載機損失架數（與 pendingConsumption 同一個 pattern，
    // 生命週期也完全一致）。**交戰途中不寫回**：寫回會讓編成的制空在打到一半時往下掉，
    // 但戰鬥中要看的正是「這一場交戰時的制空」。結算（battleresult）才逐段套用。
    private pendingPlaneLoss: number[] = [];
    // 応急修理要員／女神本場出擊已觸發過的艦（key: 艦實例 id）。遊戲不會在節點之間重送裝備
    // 欄位，故 getDamecon() 單看目前裝備欄位無法分辨「還沒用過」與「已經用掉、封包只是還沒
    // 反映」——同一艘船在下個節點又被打到 0 血時會誤判成再次獲救（甚至連帶壓下大破警告，見
    // battle.ts isTaiha 的 damecon===0 判斷），而非正確判定轟沈。故額外記本場出擊已消耗的艦，
    // 於 api_req_map/start 歸零（見下方分支）。
    private damaconUsed = new Set<number>();
    // 本場出擊觸發過応急修理女神的艦（key: 艦實例 id）。女神除了 HP 全快，燃彈也全快，
    // 但燃彈消耗是在 battleresult 才一併寫回（見 applyConsumption），所以不能在戰鬥封包
    // 當下就補滿——會被緊接著的消耗再扣一次。改在 battleresult 套完消耗後補，然後清空。
    private goddessRestored = new Set<number>();

    // ── 退避（艦隊司令部施設）────────────────────────────────────────────
    // 本次出擊已退避的艦（艦實例 id）。退避艦離開艦隊：不再參戰、不再消耗燃彈，
    // 該隊的等級／制空／索敵／TP 一律按剩下的船重算（七艘退避一艘就是六艘繼續進擊）。
    // api_req_map/start 與 api_port/port 清空。
    //
    // inspired by KC3Kai `SortieManager.checkFCF`／`sendFCFHome`（MIT）：
    // `api_escape_idx`／`api_tow_idx` 陣列可能列多艘候補，但一場只退一艘——**只取各陣列
    // [0]**；索引 1-based，連合時 >6 屬第二艦隊。缺欄位就不標（維持大破警告）。
    escapedShipIds = new Set<number>();
    // 最近一次 battleresult 收斂後的退避位置，要等 goback_port 才算數。
    private pendingEscape: { escape: number; tow: number | null } | null = null;

    // ── 出擊途中的艦載機戰損（估算）──────────────────────────────────────
    // 本次出擊已被 spreadPlaneLoss 估算調整過搭載數的艦（艦實例 id）。這批艦的
    // api_onslot 已經不是封包實數而是估算值，UI 必須標示（見 ShipView.gears 的
    // GearView.countEst）。api_req_map/start 與 api_port/port 清空——回港的
    // api_port/port 會帶實數搭載，那一刻起又是封包事實。
    private planeLossEstimated = new Set<number>();

    // ── 熟練度（api_alv）過時旗標 ────────────────────────────────────────
    // 艦載機被擊墜之後熟練度會下降，制空值跟著掉（`airPower()` 的 BONUS_F／EXP_LO/HI
    // 三項都吃 alv）。但**沒有任何一個出擊中／回港的封包帶熟練度**：已逐一查證
    // `api_port/port`（samples/slot_to_port.json：只有 api_ship，無 slotitem）與
    // `battleresult`（samples/6-5-ec_result.json：只有 rank/掉落/經驗/MVP）皆不帶。
    // `slotItems` 只有 `api_get_member/require_info`（登入）與
    // `api_get_member/slot_item`（開裝備畫面等）會整批刷新。
    //
    // 也就是說：撈完回港之後，遊戲裡的熟練度已經掉了，本擴充卻還握著出擊前那份，
    // **制空會顯示偏高的舊值，直到遊戲再送一次帶裝備資料的封包**。
    //
    // 這個集合記的是「熟練度可能已經不準」的**裝備實例 id**（逐格而非逐艦）：哪幾格真的
    // 被擊墜過就只標那幾格；整批 `require_info`／`slot_item` 刷新才一次清掉。
    // ⚠️ ship3／ship_deck 的 `api_slot_data` **不是**裝備＋alv（KC3Kai／EO：等同 unsetslot），
    // 不可拿來消過時標記。
    //
    // ⚠️ 刻意**不推算掉了多少**：制空公式本身早就實作好了（見 airPower()），缺的是輸入值
    // alv——部分損耗的下降量 wiki 沒給公式。誠實標示「可能偏高，開一次裝備庫即校正」。
    private alvStaleGears = new Set<number>();
    /** 任何一格的熟練度可能已過時（＝制空可能偏高）。 */
    get alvStale(): boolean { return this.alvStaleGears.size > 0; }

    // 出擊當下各艦載機格的搭載數（裝備實例 id → 架數）。**熟練度是在「回港那一刻」依
    // 「出撃時の残数 vs 帰投時の残数」結算的**（日wiki 艦載機熟練度），不是每場戰鬥即時
    // 掉——所以出擊途中我們手上的 alv 其實還是對的，回港才開始不準。兩端的搭載數都要
    // 留著才比得出來：出擊時這一份是母港封包的實數（尚未被 spreadPlaneLoss 的估算動過），
    // 回港那一份直接取母港封包。api_req_map/start 重建，回港結算完清空。
    private sortieStartOnslot = new Map<number, number>();

    // ── 抵達 boss 節點當下的大破狀態 ────────────────────────────────────
    // `null`＝這次出擊還沒踏進 boss 節點（也包含面板中途才開、沒看到那一步的情況）。
    //
    // 用途：**純顯示層的版面決策**，不參與任何大破判定。boss 是路線最後一個節點，之後
    // 沒有節點可以進擊，使用者沒有「要不要進擊」要決定，面板因此不必把警告展開成遮蔽式
    // 大框（警告本身照樣顯示）。**這不代表 boss 的大破無害**——大破進王一樣會被轟沈，
    // 夜戰也照樣可能被打沉；不展開的理由只有「沒有下一個節點」這一條。
    // 但「進 boss 之前就已經大破」是另一回事——那是玩家自己冒險帶傷進來的，照舊大聲講。
    //
    // **只在第一次抵達 boss 節點時拍一次，之後不再更新**：它要回答的是「進去之前的狀態」，
    // boss 戰打完的血量不能污染這個問題。`null` 一律不當「沒有大破」用（未知不是安全）。
    bossEntryTaiha: boolean | null = null;

    // ── 泊地修理計時器：**全帳號共用一個**，與給糧互相獨立 ──
    // 遊戲不送泊地修理封包，只能靠觀察會重置它的封包推算，一律視為估算值（UI 需標示）。
    // 依據：wikiwiki「明石」（修理時間のタイマーは共通）、５－４水上編成研究室〈明石 泊地修理バグ 応用編〉
    // 的多明石實測，並與 KancolleSniffer KancolleSniffer/Model/AkashiTimer.cs、
    // ElectronicObserver ElectronicObserver/Data/FleetManager.cs・FleetData.cs 的實作交叉比對：
    // ・編成變更（含換來的艦所在的別隊）後，該隊旗艦是工作艦 → 重置。明石與 2 號艦互換而離開旗艦不重置。
    // ・工作艦所在的艦隊出發遠征 → 重置（wikiwiki）。
    // ・進母港時距上次重置 ≥20 分即結算並重置，不論當下有沒有工作艦旗艦的艦隊。
    // ・出擊不影響計時（wikiwiki：出撃中はカウントが継続）。
    // **不重置**：陣容讀取（preset_select）、隨伴艦一括解除（change 的 api_ship_id=-2）、僅更換裝備、
    // 解體／改修使工作艦遞補為旗艦（５－４水上編成研究室實測）——刻意的例外，別「順手」補進重置清單。
    // undefined＝不可考；兩次觀測到的進港相隔 ≥20 分，或觀測到修理範圍內的艦 HP 回升時，即在該次進港確定。
    repairAnchor: number | undefined;
    // 出擊中的艦隊（回港時清空）：不在母港，給糧不結算（見 fleets() 的 moraleAnchor）。
    sortieAwayDecks = new Set<number>();
    // ── 給糧（野埼）計時器：**全帳號共用一個**，與泊地修理互相獨立 ──
    // wikiwiki「野埼」：複数の艦隊でそれぞれ野埼を運用する場合でもタイマーは共通；NGA 野埼研究
    // （2025-12）：重置對象是所有艦隊含預設、沒有野埼時計時器也在跑。兩者一致：
    // ・進母港時距上次重置 ≥15 分即結算並重置（不足 15 分的零頭捨去；結算次數＝floor(經過/15)）。
    // ・編成變更後 1、2 號位有野埼（任一艦隊）→ 重置。野埼移出、從 3 號位以後放入、
    //   與 3 號位以後互換都不重置。
    // ・不重置：預設展開、隨伴艦一括解除、解體／改修素材使野埼遞補到 1、2 號位、出擊與演習。
    // undefined＝不可考；兩次觀測到的進港相隔 ≥15 分時，後一次必定是重置點（見 onPortPort）。
    moraleAnchor: number | undefined;
    // 士氣條件落空時計時器不重置（NGA 野埼研究，社群驗證）：滿 15 分進港時，若沒有任何艦隊結算、
    // 而有艦隊只因士氣條件（野埼自身 <30，或未改野埼的給糧對象都未滿 49）落空，錨點保留並標記暫停；
    // 之後條件滿足的那次進港只結算 1 次（不按經過時間累積）並重置。燃彈、損傷等其他條件落空照常重置。
    moraleHeld = false;
    // 最近一次 api_port/port 的時間戳：伺服器只在進入母港時補算士氣自然回復，
    // 推算「何時回到 49」必須從這個時刻起算（見 utils/cond.ts）。
    portAt: number | undefined;
    // 自上次母港以來完成入渠（高速修復或經 api_get_member/ndock 觀測出渠）的時刻與補值前的 cond
    // （key: 艦實例 id）。母港封包的 cond 已含補值，回港即清空。
    bucketDockAtByShip = new Map<number, { at: number; condBefore: number; bucket: boolean }>();
    // 士氣自然回復的 3 分鐘週期相位推估：前後兩次母港之間只受自然回復影響的艦，回復次數告訴我們
    // 回復時點落在哪一段（見 utils/cond.ts condPhaseConstraint；ElectronicObserver
    // Data/FleetManager.cs UpdateConditionPrediction 同樣以此推估）。
    condPhase: CondPhase = COND_PHASE_UNKNOWN;
    // 上次母港觀測的 cond（key: 艦實例 id），以及當時不能拿來推估的艦（入渠中、遠征中、給糧艦所在艦隊）。
    private condAtLastPort = new Map<number, number>();
    private condUnreliableAtLastPort = new Set<number>();
    // 自上次母港以來 cond 可能被自然回復以外的因素改動的艦（出擊、演習、遠征、入渠、間宮伊良湖、改造）。
    private condTouched = new Set<number>();

    // 入渠完成：遊戲當下就把未滿 40 的 cond 補到 40，面板跟著改，不必等母港封包。
    // 同一次母港之間重複觸發時保留第一次的補值時刻與原值，推算才不會從已補過的值重算。
    private applyBucketCondFloor(shipId: number, ship: any, ts: number, bucket: boolean) {
        if (!ship) return;
        const cond = Number(ship.api_cond);
        if (!Number.isFinite(cond)) return;
        if (!this.bucketDockAtByShip.has(shipId)) this.bucketDockAtByShip.set(shipId, { at: ts, condBefore: cond, bucket });
        ship.api_cond = Math.max(cond, COND_DOCK_FLOOR);
    }

    // 修到滿＝HP 全快且修理費歸零（不清的話，不經母港直接出擊時出擊帳單會拿殘值當出擊前的修理費），
    // 並記下補到 40 的時刻。高速修復與 ndock 觀測出渠共用。
    private completeShipRepair(shipId: number, floorAt: number, bucket: boolean) {
        const ship = this.ships.get(shipId);
        if (ship) { ship.api_nowhp = ship.api_maxhp; ship.api_ndock_time = 0; ship.api_ndock_item = [0, 0]; }
        if (Number.isFinite(shipId)) this.applyBucketCondFloor(shipId, ship, floorAt, bucket);
    }

    // 編成變更後該隊旗艦是工作艦才重置全域修理計時器（見 repairAnchor）。
    private resetRepairIfRepairShipFlagship(deckIdx: number, ts: number) {
        const flagship = this.decks[deckIdx]?.api_ship?.[0];
        if (flagship > 0 && isRepairShip(this.ships.get(flagship)?.api_ship_id)) this.repairAnchor = ts;
    }

    // 編成變更後該隊 1、2 號位有野埼才重置全域給糧計時器（見 moraleAnchor）。
    private resetMoraleIfNosakiFront(deckIdx: number, ts: number) {
        const ships = this.decks[deckIdx]?.api_ship;
        if (!Array.isArray(ships)) return;
        if (ships.slice(0, 2).some((id: number) => NOSAKI_MST.includes(this.ships.get(id)?.api_ship_id))) {
            this.moraleAnchor = ts;
            this.moraleHeld = false;
        }
    }

    // 滿 15 分進港時各艦隊的給糧結果。母港封包的 cond 已含本次自然回復與給糧：結算成功的未改野埼
    // 對象會 ≥51，故「給糧對象都未滿 49」只會出現在落空時。
    private moraleSettlement(): 'settled' | 'held' | 'reset' {
        let held = false;
        for (const fleet of this.fleets()) {
            const plan = planMoraleSupply(fleet);
            if (plan.reason === 'low-cond') { held = true; continue; }
            if (!plan.active) continue;
            const targets = plan.slots.filter(slot => slot.willRecover).map(slot => fleet.ships[slot.index]!);
            if (targets.length && targets.every(ship => ship.cond < plan.targetMinCond)) { held = true; continue; }
            return 'settled';
        }
        return held ? 'held' : 'reset';
    }

    // 解体與近代化改修共用：移除艦娘，destroyGear 時連同一般槽與補強增設的裝備一起移出倉庫
    // （KC3Kai ShipManager.remove 亦含補強增設）。必須在刪艦前讀 api_slot，刪後就查不到。
    // 移出編成不重置泊地修理計時器（５－４水上編成研究室：解体・改修で明石が旗艦になってもリセットなし），
    // 給糧計時器也不重置（wikiwiki：除籍で野埼が旗艦または2番艦になった場合はリセットされない）。
    private removeShips(ids: number[], destroyGear: boolean, ts: number) {
        for (const sid of ids) {
            const s = this.ships.get(sid);
            if (s && destroyGear)
                for (const gid of [...(s.api_slot ?? []), s.api_slot_ex])
                    if (gid > 0) this.slotItems.delete(gid);
            this.ships.delete(sid);
        }
        this.decks.forEach(d => {
            if (!d.api_ship.some((id: number) => ids.includes(id))) return;
            d.api_ship = d.api_ship.map((id: number) => (ids.includes(id) ? -1 : id));
            this.compactDeckShips(d);
        });
    }

    /**
     * 遊戲編成不會留下空位：id>0 的艦一律往前擠，尾端補 -1，陣列長度不變（6 或遊撃 7）。
     * `api_req_hensei/change` 的回應通常不含新編成（只有一括解除才帶 api_change_count），
     * 必須在本機維持這個不變量；漏補會讓後續請求的 api_ship_idx 對到錯格，把還在隊上的艦蓋掉。
     */
    private compactDeckShips(deck: any) {
        const ships = deck?.api_ship;
        if (!Array.isArray(ships)) return;
        const kept = ships.filter((id: number) => id > 0);
        for (let i = 0; i < ships.length; i++) ships[i] = i < kept.length ? kept[i] : -1;
    }

    /**
     * `ship_deck`／`ship3` 的 api_deck_data 可以只回傳剛被讀取的一支艦隊，且陣列
     * 順序不是艦隊位置；艦隊位置只能由 api_id 決定。直接指定整個陣列會使「第3艦隊」
     * 變成索引 0，並遺失其餘艦隊。KC3Kai 的 PlayerManager.setFleets 與 poi 的
     * mergeIndexifiedFleets 都以 api_id 合併，這裡維持同一個不變量。
     */
    private mergeDeckData(deckData: unknown) {
        if (!Array.isArray(deckData)) return;
        const merged = this.decks.slice();
        let changed = false;
        for (const deck of deckData) {
            const deckIdx = Number(deck?.api_id) - 1;
            if (!Number.isInteger(deckIdx) || deckIdx < 0 || deckIdx > 3) continue;
            // 尚無 port 基準時只收接得上的艦隊；跳號會留下空洞，讓走訪 decks 的地方拿到 undefined。
            if (deckIdx > merged.length) continue;
            merged[deckIdx] = deck;
            changed = true;
        }
        if (changed) this.decks = merged;
    }

    // 進港前泊地修理範圍內待修艦的 HP（key: 艦實例 id），供進港時偵測回復。入渠中的艦已由
    // planAnchorageRepair 排除，入渠完成的回升不會被誤判為泊地修理。
    private repairTargetHp(): Map<number, number> {
        const hp = new Map<number, number>();
        if (!this.ships.size) return hp;
        for (const fleet of this.fleets()) {
            const plan = planAnchorageRepair(fleet);
            if (!plan.active) continue;
            for (const slot of plan.slots) if (slot.willRepair) hp.set(fleet.ships[slot.index]!.id, fleet.ships[slot.index]!.hp);
        }
        return hp;
    }

    private markFleetAway(deckIdx: number) {
        if (deckIdx >= 0) this.sortieAwayDecks.add(deckIdx);
    }

    // 這則戰鬥封包是否真的帶隨伴（第2）艦隊——只有連合艦隊出擊才會有 *_combined 血量欄位。
    // **不能只看 currentSortieFleetId === 0**：第1艦隊「單獨」出擊時它同樣是 0，
    // 若據此就把第2艦隊當隨伴，會讓沒出門的第2艦隊被寫回血量／扣燃彈
    // （實際發生過：第1艦隊出擊，面板顯示第2艦隊莫名被扣燃彈並跳出未補給提醒）。
    private static hasEscortFleet(api: any) {
        return Array.isArray(api?.api_f_nowhps_combined) && api.api_f_nowhps_combined.length > 0;
    }

    /** 只接受非負的整數槽位；未知欄位不應被轉成 0 而誤改狀態。 */
    private static slotIndex(value: unknown): number | null {
        if (value == null || String(value).trim() === '') return null;
        const n = Number(value);
        return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }

    /** 同步交換裝備實例與對應搭載數，確保艦載機換位後制空資料仍跟著槽位走。 */
    private swapShipSlots(ship: any, first: number, second: number): boolean {
        const slots = ship?.api_slot;
        if (!Array.isArray(slots) || first === second
            || first < 0 || second < 0 || first >= slots.length || second >= slots.length) return false;
        [slots[first], slots[second]] = [slots[second], slots[first]];

        const onslot = ship.api_onslot;
        if (Array.isArray(onslot) && first < onslot.length && second < onslot.length)
            [onslot[first], onslot[second]] = [onslot[second], onslot[first]];
        return true;
    }

    /** 裝備／艦／艦隊實例 id 一律正規化成正整數，避免封包字串鍵與 Map 數字鍵分裂。 */
    private static positiveId(value: unknown): number | null {
        if (value == null || typeof value === 'boolean'
            || (typeof value === 'string' && value.trim() === '')) return null;
        const n = Number(value);
        return Number.isSafeInteger(n) && n > 0 ? n : null;
    }

    /** 僅接受明確的非負整數；缺席或格式不明都回 null。 */
    private static nonNegativeIntOrNull(value: unknown): number | null {
        if (value == null || typeof value === 'boolean'
            || (typeof value === 'string' && value.trim() === '')) return null;
        const n = Number(value);
        return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }

    /** 缺席欄位沿用既有值；有值但格式不明時也不以猜測值覆蓋。 */
    private static nonNegativeInt(value: unknown, fallback: number): number {
        return GameState.nonNegativeIntOrNull(value) ?? fallback;
    }

    /** 接受明確的陣列或單筆物件；不把未知物件的欄位順序當成資料語意。 */
    private static recordList(value: unknown): any[] | null {
        if (Array.isArray(value)) return value;
        return value && typeof value === 'object' ? [value] : null;
    }

    /** 只寫入同一筆同時帶有裝備實例 id 與 master id 的資料。 */
    private upsertSlotItem(record: any): number | null {
        const id = GameState.positiveId(record?.api_id);
        const mst = GameState.positiveId(record?.api_slotitem_id);
        if (id == null || mst == null) return null;

        const previous = this.slotItems.get(id);
        const parsedLevel = GameState.nonNegativeIntOrNull(record.api_level);
        const parsedAlv = GameState.nonNegativeIntOrNull(record.api_alv);
        const level = parsedLevel ?? previous?.level ?? 0;
        const alv = parsedAlv ?? previous?.alv ?? 0;
        const locked = record.api_locked === undefined ? previous?.locked ?? false : Number(record.api_locked) === 1;
        this.slotItems.set(id, { mst, level, alv, locked });
        // 只有封包明確送出有效熟練度時才算完成校正；僅有 id/master 或改修值的局部資料
        // 不能證明既有熟練度仍正確。
        if (parsedAlv != null) this.alvStaleGears.delete(id);
        return id;
    }

    /**
     * 裝備實例的唯一共用入口。整批資料才允許 replace；編成／改裝等局部資料只合併，
     * 並且整批必須先通過「每筆都有正確 api_id＋api_slotitem_id」的檢查，避免半猜半寫。
     */
    private ingestSlotItems(value: unknown, replace = false): boolean {
        const list = GameState.recordList(value);
        if (!list || !list.every((it: any) => it && typeof it === 'object'
            && GameState.positiveId(it.api_id) != null
            && GameState.positiveId(it.api_slotitem_id) != null)) return false;

        if (replace) {
            this.slotItems.clear();
            this.alvStaleGears.clear();
            this.slotItemInventoryKnown = true;
        }
        for (const it of list) this.upsertSlotItem(it);
        return true;
    }

    private static itemCountMap(value: unknown, idKey: string): Map<number, number> | null | undefined {
        if (value === null) return new Map();
        if (!Array.isArray(value)) return undefined;
        const result = new Map<number, number>();
        for (const row of value) {
            const id = row?.[idKey];
            const count = row?.api_count;
            if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(count) || count < 0
                || result.has(id)) return undefined;
            result.set(id, count);
        }
        return result;
    }

    private observeUseItems(value: unknown) {
        const counts = GameState.itemCountMap(value, 'api_id');
        if (counts !== undefined) this.useItemCounts = counts;
    }

    private observePayItems(value: unknown) {
        const counts = GameState.itemCountMap(value, 'api_payitem_id');
        if (counts !== undefined) this.payItemCounts = counts;
    }

    // 清單不是陣列時不覆蓋舊值；單筆 id 或狀態不是整數的略過。
    private observeMissionList(api: any, ts: number) {
        if (!Array.isArray(api?.api_list_items)) return;
        const states = new Map<number, number>();
        for (const item of api.api_list_items) {
            const id = item?.api_mission_id, state = item?.api_state;
            if (Number.isInteger(id) && id > 0 && Number.isInteger(state)) states.set(id, state);
        }
        const limit = Array.isArray(api.api_limit_time) ? api.api_limit_time[0] : undefined;
        this.missionList = { ts, states, resetAt: Number.isInteger(limit) && limit > 0 ? limit * 1000 : null };
    }

    private changeUseItemCount(idValue: unknown, deltaValue: unknown) {
        if (!this.useItemCounts) return;
        const id = Number(idValue), delta = Number(deltaValue);
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(delta)) return;
        this.useItemCounts.set(id, Math.max(0, (this.useItemCounts.get(id) ?? 0) + delta));
    }

    private applyUseItemDelta(path: string, api: any, req?: Record<string, string>) {
        // slotlist_detail 是打開改修確認畫面就會送的封包，玩家可能看完取消；remodel_slot
        // 回應又不帶道具欄位。故 detail 只記下需求，等同配方＋同裝備的 remodel_slot 才扣
        // （成敗都會消耗），扣完即清，避免重複嘗試或只看不改時多扣。
        if (path === 'api_req_kousyou/remodel_slotlist_detail') {
            const recipeId = req?.api_id, slotId = req?.api_slot_id;
            this.pendingRemodelUseItems = recipeId && slotId ? {
                recipeId, slotId,
                items: [
                    [api?.api_req_useitem_id, api?.api_req_useitem_num],
                    [api?.api_req_useitem_id2, api?.api_req_useitem_num2],
                ],
            } : null;
            return;
        }
        if (path === 'api_req_kousyou/remodel_slot') {
            const pending = this.pendingRemodelUseItems;
            this.pendingRemodelUseItems = null;
            if (pending && req?.api_id === pending.recipeId && req?.api_slot_id === pending.slotId) {
                for (const [id, num] of pending.items) this.changeUseItemCount(id, -Number(num));
            }
            return;
        }
        // HTML5 版遊戲在下列操作後不會重送 api_get_member/useitem，不補扣就會停在登入時的數量。
        // 扣量與道具對應取自 KC3Kai src/library/modules/Kcsapi.js 各端點（clean-room 重寫）；
        // 本專案尚無這些請求的真封包樣本，poi 也未處理。每次請求固定消耗 1 個。
        const fixed = USEITEM_COST_PER_REQUEST[path];
        if (fixed !== undefined) {
            this.changeUseItemCount(fixed, -1);
            return;
        }
        // 近代化改修的「南瓜運氣改修」：請求帶 api_limited_feed_type=1 時消耗南瓜（useitem 96）。
        // 欄位名另見 poi 的 kcsapi 型別（APIReqKaisouPowerupRequest）。
        if (path === 'api_req_kaisou/powerup') {
            if (req?.api_limited_feed_type === '1') this.changeUseItemCount(96, -1);
            return;
        }
        // 間宮（54）／伊良湖（59）：api_use_type 的 bit0／bit1（KC3Kai api_req_member/itemuse_cond）。
        if (path === 'api_req_member/itemuse_cond') {
            const flags = Number(req?.api_use_type);
            if (Number.isSafeInteger(flags)) {
                if (flags & 1) this.changeUseItemCount(54, -1);
                if (flags & 2) this.changeUseItemCount(59, -1);
            }
            return;
        }
        if (path === 'api_req_mission/result') {
            // 大成功的第二格道具在 api_get_item2，判讀同第一格（見 event-projector 的遠征紀錄）。
            for (const key of ['api_get_item1', 'api_get_item2']) {
                const reward = api?.[key];
                if (Number(reward?.api_useitem_id) > 0)
                    this.changeUseItemCount(reward.api_useitem_id, reward.api_useitem_count);
            }
            return;
        }
        if (path === 'api_req_sortie/battleresult' || path === 'api_req_combined_battle/battleresult') {
            const reward = api?.api_get_useitem;
            if (Number(reward?.api_useitem_id) > 0) this.changeUseItemCount(reward.api_useitem_id, 1);
            const extra = Number(api?.api_get_exmap_useitem_id);
            if (Number.isSafeInteger(extra) && extra > 0) this.changeUseItemCount(extra, 1);
        }
    }

    useItemCount(id: number): number | null {
        return this.useItemCounts === null ? null : this.useItemCounts.get(id) ?? 0;
    }

    payItemCount(id: number): number | null {
        return this.payItemCounts === null ? null : this.payItemCounts.get(id) ?? 0;
    }

    materialCount(apiId: number): number | null {
        const value = this.materials[apiId - 1];
        return Number.isFinite(value) ? value : null;
    }

    slotItemCountByJapaneseName(name: string): number | null {
        if (!this.slotItemInventoryKnown) return null;
        const masterIds = new Set([...this.masterGears.entries()]
            .filter(([, master]) => master.name === name)
            .map(([id]) => id));
        if (!masterIds.size) return null;
        return [...this.slotItems.values()].filter(item => masterIds.has(item.mst)).length;
    }

    useItemName(id: number): string | undefined {
        return this.masterUseItems.get(id);
    }

    observedUseItems_(): { id: number; count: number }[] | null {
        return this.useItemCounts === null ? null : [...this.useItemCounts]
            .map(([id, count]) => ({ id, count }));
    }

    /** 接受帶 api_id 的艦娘資料；局部更新只合併實際送出的欄位，保留既有槽位關聯。 */
    private ingestShips(value: unknown, opts?: { requireMaster?: boolean }): boolean {
        const list = GameState.recordList(value);
        if (!list || !list.every((s: any) => s && typeof s === 'object'
            && GameState.positiveId(s.api_id) != null
            && (!opts?.requireMaster || GameState.positiveId(s.api_ship_id) != null))) return false;
        for (const s of list) {
            const id = GameState.positiveId(s.api_id);
            if (id != null) {
                const previous = this.ships.get(id);
                const next = previous ? { ...previous, ...s } : s;
                const pending = previous && this.expeditionStatSlots.get(previous);
                const slotsChanged = previous && ('api_slot' in s || 'api_slot_ex' in s)
                    && Array.isArray(previous.api_slot) && Array.isArray(next.api_slot);
                if (pending || slotsChanged) {
                    const priorSlots = slotsChanged ? this.expeditionGearIds(previous) : undefined;
                    const nextSlots = slotsChanged ? this.expeditionGearIds(next) : undefined;
                    const changed = priorSlots && nextSlots
                        && (priorSlots.size !== nextSlots.size || [...priorSlots].some(id => !nextSlots.has(id)));
                    const baselines: Partial<Record<ExpeditionShipStat, ReadonlySet<number>>> = {};
                    for (const [, field] of EXPEDITION_STAT_FIELDS) {
                        // 即使只收到個別素質，也只校正該項；未回傳的欄位繼續用原本的基準。
                        if (!(field in s)) {
                            const baseline = pending?.[field] ?? (changed ? priorSlots : undefined);
                            if (baseline) baselines[field] = baseline;
                        }
                    }
                    if (Object.keys(baselines).length > 0) this.expeditionStatSlots.set(next, baselines);
                }
                this.ships.set(id, next);
            }
        }
        return true;
    }

    // ts：該封包的擷取時間戳。replay 時必須帶入原始 event.ts，否則泊地修理計時器會被
    // 重播當下的時間污染；live 事件未帶時退回 Date.now()。
    applyEvent(path: string, api: any, req?: Record<string, string>, ts: number = Date.now()) {
        this.noteCondTouch(path, req);
        this.applyUseItemDelta(path, api, req);
        if (path === 'api_start2/getData') {
            this.onStart2GetData(path, api, req, ts);
        } else if (path === 'api_get_member/require_info' || path === 'api_get_member/slot_item') {
            this.onGetMemberRequireInfo(path, api, req, ts);
        } else if (path === 'api_get_member/basic') {
            // 提督基本資料：欄位與 api_port/port 的 api_basic 同名，但直接放在 api_data。
            // 任務獎勵擴充艦娘／裝備保有上限後，遊戲在回港前就會以此封包送出新上限。
            this.maxChara = api.api_max_chara ?? this.maxChara;
            this.maxSlotitem = api.api_max_slotitem ?? this.maxSlotitem;
            this.nickname = api.api_nickname ?? this.nickname;
            this.hqLv = api.api_level ?? this.hqLv;
            this.furnitureCoins = GameState.nonNegativeIntOrNull(api.api_fcoin) ?? this.furnitureCoins;
        } else if (path === 'api_get_member/record') {
            // 戰績畫面：api_ship／api_slotitem 是 [目前數量, 上限]，上限值與 api_max_chara／
            // api_max_slotitem 相同（KC3Kai 與 EO 的型別定義一致）。上限格不是非負整數時保留原值。
            const cap = (v: unknown) =>
                Array.isArray(v) && v.length >= 2 && Number.isInteger(v[1]) && v[1] >= 0 ? v[1] as number : null;
            this.maxChara = cap(api.api_ship) ?? this.maxChara;
            this.maxSlotitem = cap(api.api_slotitem) ?? this.maxSlotitem;
        } else if (path === 'api_get_member/material') {
            // 改造、建造、任務領獎後遊戲會直接送最新八項餘額而不經母港。回應主體為 8 筆
            // { api_id: 1–8, api_value } 陣列（KC3Kai Kcsapi.js、ElectronicObserver
            // Data/MaterialData.cs、poi views/redux/info/resources.ts 三方一致）。
            this.updateMaterials(Array.isArray(api) ? api : api?.api_material);
        } else if (path === 'api_get_member/useitem') {
            this.observeUseItems(api);
        } else if (path === 'api_get_member/payitem') {
            this.observePayItems(api);
        } else if (path === 'api_get_member/mission') {
            this.observeMissionList(api, ts);
        } else if (path === 'api_get_member/ship_deck' || path === 'api_get_member/ship3'
            || path === 'api_get_member/ship2') {
            this.onGetMemberShipDeck(path, api, req, ts);
        } else if (path === 'api_get_member/ndock') {
            this.onGetMemberNdock(path, api, req, ts);
        } else if (path === 'api_get_member/kdock') {
            this.onGetMemberKdock(path, api, req, ts);
        } else if (path === 'api_req_kousyou/getship') {
            // 建造完成領取：回應本身就帶更新後的 api_kdock（該渠回到 state 0）＋新船 api_ship＋
            // 隨船裝備 api_slotitem，面板可立即反映，不用等下次 api_port/port 才刷新。已用真實封包驗證。
            if (Array.isArray(api.api_kdock)) this.kdockData = api.api_kdock;
            this.ingestShips(api.api_ship);
            this.ingestSlotItems(api.api_slotitem);
        } else if (path === 'api_req_kousyou/createship_speedchange' && req) {
            this.onReqKousyouCreateshipSpeedchange(path, api, req, ts);
        } else if (path === 'api_req_kousyou/createitem') {
            this.onReqKousyouCreateitem(path, api, req, ts);
        } else if (path === 'api_req_member/itemuse') {
            this.onReqMemberItemuse(path, api, req, ts);
        } else if (path === 'api_req_kousyou/remodel_slotlist') {
            this.onReqKousyouRemodelSlotlist(api);
        } else if (path === 'api_req_kousyou/remodel_slotlist_detail' && req) {
            this.onReqKousyouRemodelSlotlistDetail(api, req);
        } else if (path === 'api_req_kousyou/remodel_slot' && req) {
            this.onReqKousyouRemodelSlot(path, api, req, ts);
        } else if (path === 'api_get_member/questlist') {
            this.onGetMemberQuestlist(path, api, req, ts);
        } else if (path === 'api_get_member/practice') {
            // api_state 語意：KC3Kai src/pages/devtools/themes/natsuiro/natsuiro.js（PvPList），
            // 0＝未交戰、1–6＝評價 E–S；samples/practice-list-after-battles.json 交叉比對。
            // 提督名、等級、階級、旗艦、留言、勳章：samples/practice-list-after-battles.json；
            // api_create_kind＝這份清單抽自哪一群（0 第一群、1 第二群、2 舊式全體）：KC3Kai
            // natsuiro.js PvPList 讀它並以 kc3-translations terms.json PvpListCreateType0–2 顯示。
            // api_enemy_flag、api_selected_kind 語意未證實，不讀。
            const list = api?.api_list;
            this.practiceList = Array.isArray(list) && list.length > 0
                && list.every((e: any) => Number.isInteger(e?.api_state))
                ? {
                    opponents: list.map((e: any): PracticeOpponentView => ({
                        name: typeof e.api_enemy_name === 'string' ? e.api_enemy_name : '',
                        level: Number.isInteger(e.api_enemy_level) ? e.api_enemy_level : null,
                        rank: typeof e.api_enemy_rank === 'string' ? e.api_enemy_rank : '',
                        flagship: Number.isInteger(e.api_enemy_flag_ship) && e.api_enemy_flag_ship > 0 ? e.api_enemy_flag_ship : null,
                        comment: typeof e.api_enemy_comment === 'string' ? e.api_enemy_comment : '',
                        medals: Number.isInteger(e.api_medals) ? e.api_medals : 0,
                        state: e.api_state as number,
                        fought: false,
                        localRank: null,
                    })),
                    createKind: Number.isInteger(api?.api_create_kind) ? api.api_create_kind : null,
                    ts,
                    battlesSince: 0,
                }
                : null;
            this.practiceBattle = null;
            this.practiceRealHp = null;
            this.clearBattleHpDelta();
        } else if ((path === 'api_req_quest/clearitemget' || path === 'api_req_quest/stop') && req) {
            this.onReqQuestClearitemget(path, api, req, ts);
        } else if (path === 'api_port/port') {
            this.onPortPort(path, api, req, ts);
        } else if (path === 'api_req_map/select_eventmap_rank' && req) {
            this.onReqMapSelectEventmapRank(path, api, req, ts);
        } else if (path === 'api_req_map/start' && req) {
            this.onReqMapStart(path, api, req, ts);
        } else if (path === 'api_req_map/next') {
            this.onReqMapNext(path, api, req, ts);
        } else if (path === 'api_req_hensei/change' && req) {
            this.onReqHenseiChange(path, api, req, ts);
        } else if (path === 'api_req_hensei/preset_select' && req) {
            const idx = Number(req.api_deck_id) - 1;
            if (api && this.decks[idx]) this.decks[idx] = api;
        } else if (path === 'api_req_hensei/combined') {
            // 母港「連合艦隊」切換鈕：型別值在 req.api_combined_type（1=機動、3=輸送
            // 兩個值都已用真封包交叉驗證，見 samples/hensei-combined-*.json），2=水上
            // 用刪去法推得（僅 3 種型別，1/3 已確定，未直接驗證）。api_data.api_combined
            // api_data.api_combined 恆為 1，是「連合已啟用」的通用成功旗標、不是型別值；
            // 編制類型必須讀取 req.api_combined_type。
            this.combinedFlag = Number(req?.api_combined_type ?? 0);
        } else if (path === 'api_req_kousyou/destroyship' && req) {
            this.onReqKousyouDestroyship(path, api, req, ts);
        } else if (path === 'api_req_kousyou/destroyitem2' && req) {
            this.onReqKousyouDestroyitem2(path, api, req, ts);
        } else if (path === 'api_req_kaisou/remodeling') {
            // 現代真封包樣本仍缺席，回應欄位不可拿來覆蓋完整艦／艦隊／裝備狀態；
            // 只記下請求艦的改造前形態供面板看板顯示，後續 ship3／slot_item／material 會完成校正。
            const shipId = GameState.positiveId(req?.api_id);
            const fromMst = shipId == null ? null : GameState.positiveId(this.ships.get(shipId)?.api_ship_id);
            if (shipId != null && fromMst != null) {
                const toMst = this.master.get(fromMst)?.afterShipId ?? 0;
                this.lastRemodel = { shipId, fromMst, toMst: toMst > 0 ? toMst : 0 };
            }
        } else if (path === 'api_req_kaisou/powerup' && req) {
            this.onReqKaisouPowerup(path, api, req, ts);
        } else if (path === 'api_req_kaisou/slot_exchange_index' && req) {
            this.onReqKaisouSlotExchangeIndex(path, api, req, ts);
        } else if (path === 'api_req_kaisou/slot_deprive') {
            // KC3Kai src/library/modules/Kcsapi.js：跨艦移裝同時回傳裝入與卸下裝備的兩艘艦。
            const setShip = api?.api_ship_data?.api_set_ship;
            const unsetShip = api?.api_ship_data?.api_unset_ship;
            if (Array.isArray(setShip?.api_slot) && Array.isArray(unsetShip?.api_slot)
                && GameState.positiveId(setShip.api_id) !== GameState.positiveId(unsetShip.api_id)) {
                this.ingestShips([setShip, unsetShip], { requireMaster: true });
            }
        } else if (path === 'api_req_kaisou/slotset' && req) {
            this.onReqKaisouSlotset(path, api, req, ts);
        } else if (path === 'api_req_kaisou/lock' && req) {
            // 裝備鎖定切換：請求 api_slotitem_id、回應 api_locked（KC3Kai src/library/modules/Kcsapi.js、
            // poi views/redux/info/equips.ts 交叉比對；本專案尚無樣本）。回應欄位不是 0／1 時不改。
            const item = this.slotItems.get(Number(req.api_slotitem_id));
            const locked = Number(api?.api_locked);
            if (item && (locked === 0 || locked === 1)) item.locked = locked === 1;
        } else if (path === 'api_req_kaisou/slotset_ex' && req) {
            // 補強增設（ex slot）：無 api_slot_idx，只有 api_id + api_item_id（-1=卸下）。
            // 已用真實封包驗證（req: api_id=215&api_item_id=71340，無 idx 欄位）。
            const s = this.ships.get(Number(req.api_id));
            const itemId = Number(req.api_item_id);
            if (s && (itemId === -1 || GameState.positiveId(itemId) !== null))
                this.ingestShips({ api_id: s.api_id, api_slot_ex: itemId });
        } else if (path === 'api_req_kaisou/unsetslot_all' && req) {
            // 全裝備解除：一鍵卸下該艦所有一般裝備欄（0-3 番），面板即時反映裝備 chip 清空。
            // req 只帶 api_id（艦船 id）。補強增設（ex slot）為獨立槽位、此按鈕不影響（遊戲上需另行卸下），故保留。
            const s = this.ships.get(Number(req.api_id));
            if (s && Array.isArray(s.api_slot))
                this.ingestShips({ api_id: s.api_id, api_slot: s.api_slot.map(() => -1) });
        } else if (path === 'api_req_mission/start' && req) {
            const deckIdx = Number(req.api_deck_id) - 1;
            const deck = this.decks[deckIdx];
            if (deck) deck.api_mission = [1, Number(req.api_mission_id), api.api_complatetime, 0];
            this.lastMissionByDeck.set(deckIdx, Number(req.api_mission_id));
            // 工作艦所在的艦隊出發遠征會重置全域修理計時器（wikiwiki「明石」）。
            if (deck?.api_ship?.some((id: number) => id > 0 && isRepairShip(this.ships.get(id)?.api_ship_id))) this.repairAnchor = ts;
        } else if (path === 'api_req_mission/return_instruction' && req) {
            const deck = this.decks[Number(req.api_deck_id) - 1];
            if (deck && api?.api_mission) deck.api_mission = api.api_mission;
        } else if (path === 'api_req_mission/result') {
            this.onReqMissionResult(path, api, req, ts);
        } else if (path === 'api_req_nyukyo/start' && req) {
            this.onReqNyukyoStart(path, api, req, ts);
        } else if (path === 'api_req_hokyu/charge') {
            this.onReqHokyuCharge(path, api, req, ts);
        } else if (path === 'api_req_nyukyo/speedchange' && req) {
            this.onReqNyukyoSpeedchange(path, api, req, ts);
        } else if (path === 'api_get_member/base_air_corps') {
            this.onGetMemberBaseAirCorps(path, api, req, ts);
        } else if (path === 'api_get_member/mapinfo') {
            this.onGetMemberMapinfo(path, api, req, ts);
        } else if (path === 'api_req_air_corps/set_plane' && req) {
            this.onReqAirCorpsSetPlane(path, api, req, ts);
        } else if (path === 'api_req_air_corps/set_action' && req) {
            this.onReqAirCorpsSetAction(path, api, req, ts);
        } else if (path === 'api_req_air_corps/supply' && req) {
            this.onReqAirCorpsSupply(path, api, req, ts);
        } else if (path === 'api_req_air_corps/change_name' && req) {
            // 同 set_plane／supply：一律經 resolveAirBaseKeys，別自己組鍵（api_base_id
            // 可能逗號分隔、api_area_id 可能缺席）。改名只影響顯示，故解不出來時
            // 降級成 debug 級別的紀錄即可，但仍不靜默。
            const keys = this.resolveAirBaseKeys(req);
            const ab = keys.length === 1 ? this.airBases.get(keys[0]!.key) : undefined;
            if (ab) ab.api_name = req.api_name ?? ab.api_name;
            else console.warn('[Fleet Chronometer] 基地航空隊改名無法套用，面板仍顯示舊名', { req, bases: keys });
        } else if (
            (path.startsWith('api_req_sortie/battle')
                || path === 'api_req_sortie/ld_shooting'   // 單艦隊雷達射擊點（連合艦隊版走 api_req_combined_battle/）
                || path.includes('airbattle')   // api_req_sortie/(ld_)airbattle・api_req_combined_battle/(ld_)airbattle 航空戰/空襲節點
                || path.startsWith('api_req_combined_battle/')
                || path.startsWith('api_req_battle_midnight/')
                || path.endsWith('/night_to_day')
                || path.startsWith('api_req_practice/battle')
                || path === 'api_req_practice/midnight_battle')   // 演習夜戰接續，名稱不以 battle 開頭
            && !path.endsWith('result')   // 排除 battleresult：startsWith('...battle') 會誤吞它
            && api?.api_f_nowhps          // 只處理帶有戰鬥血量的封包（現行格式），避免 goback_port 等把 battleInfo 洗空
        ) {
            this.onReqSortieBattle(path, api, req, ts);
        } else if (path === 'api_req_sortie/battleresult' || path === 'api_req_combined_battle/battleresult') {
            this.onReqSortieBattleresult(path, api, req, ts);
        } else if (path.endsWith('/goback_port')) {
            this.onGobackPort(path, api, req, ts);
        } else if (path === 'api_req_practice/battle_result') {
            this.onReqPracticeBattleResult(path, api, req, ts);
        }
    }

    // ── applyEvent 各 path 分支的本體。只由 applyEvent 呼叫，參數與其相同。
    private onStart2GetData(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        this.remodelPrev.clear();
        this.baseShipIdCache.clear();   // 反解來源要重建了，舊答案一律作廢
        this.shipCountsAsCache.clear();
        this.masterUseItems.clear();
        for (const s of api.api_mst_ship) {
            this.master.set(s.api_id, {
                name: s.api_name, stype: s.api_stype ?? 0,
                fuelMax: s.api_fuel_max ?? 0, bullMax: s.api_bull_max ?? 0,
                // api_ctype＝艦型（艦級）id。補強增設的逐艦例外表 api_mst_equip_exslot_ship
                // 以 ship_ids／stypes／**ctypes** 三種方式指定對象，缺這欄就查不了 ctype 條件。
                ctype: s.api_ctype ?? 0,
                // 改造鏈：api_afterlv＝下一段改造所需等級，api_aftershipid（**字串**）＝
                // 改造後 master id，'0' 表示已是最終形態。「完成改造」篩選只認後者。
                afterLv: s.api_afterlv ?? 0,
                afterShipId: Number(s.api_aftershipid ?? 0) || 0,
                // 改造消耗：api_afterbull＝彈藥、api_afterfuel＝**鋼材**（欄名是 fuel 但不是燃料）。
                // samples/start2-master.json 核對：長門改→長門改二 afterbull 8800／afterfuel 9200，
                // 與遊戲改造畫面的彈藥 8800、鋼材 9200 一致；KC3Kai src/library/modules/
                // RemodelDb.js 同樣把 api_afterfuel 讀成 steel。
                afterAmmo: s.api_afterbull ?? 0,
                afterSteel: s.api_afterfuel ?? 0,
                // 近代化改修上限：master 的 api_houg/raig/tyku/souk 是 [初期値, 最大値]，
                // 兩者差＝該項可改修的總量，恰好對得上 api_ship.api_kyouka 的累計值。
                // **已用真封包核對**（叢雲改二 420：houg[14,57] 差 43＝kyouka[0]、
                // raig[32,89] 差 57＝kyouka[1]、tyku[27,74] 差 47＝kyouka[2]、
                // souk[14,51] 差 37＝kyouka[3]，四項全中），故「改修已滿」是精確判定。
                kyoukaMax: [
                    (s.api_houg?.[1] ?? 0) - (s.api_houg?.[0] ?? 0),
                    (s.api_raig?.[1] ?? 0) - (s.api_raig?.[0] ?? 0),
                    (s.api_tyku?.[1] ?? 0) - (s.api_tyku?.[0] ?? 0),
                    (s.api_souk?.[1] ?? 0) - (s.api_souk?.[0] ?? 0),
                ],
                // api_slot_num：該艦真實裝備槽數。api_ship.api_slot 陣列本身可能帶超出
                // 真實槽數的 -1 padding（例如 3 槽驅逐艦仍收到長度較長的陣列），需靠這個
                // 欄位截斷，否則會把 padding 誤畫成「未裝備的空槽」。
                // 已用真實 start2 核對（samples/start2-master.json：必填 number）。
                slotNum: s.api_slot_num,
                // api_maxeq：各槽滿載機數（判定艦載機戰損用）。真實 start2 核對為 number[]
                // （例 睦月 [0,0,0,0,0]）；undefined 時面板僅顯示搭載數、不做戰損變色。
                maxeq: s.api_maxeq,
                // api_sortno＝図鑑番号。已與獨立來源的公開図鑑資料交叉驗證（sortno 1~10
                // ＝長門/陸奥/伊勢/日向/雪風/赤城/加賀/蒼龍/飛龍/島風，與 samples/
                // ship-debut-dates.json 的排列完全一致）。0/缺 = 不在図鑑（深海棲艦等）。
                sortno: s.api_sortno,
                // api_sort_id：艦船選択依等級排序時，同等級依此值升冪（samples/
                // start2-master.json 核對：金剛改二丙 1017 < 比叡改二丙 1027 < … < 長門改二 1096，
                // 與遊戲畫面次序一致）。0／缺視為不可考。
                sortId: Number(s.api_sort_id) > 0 ? Number(s.api_sort_id) : undefined,
                ...(s.api_yomi === 'elite' || s.api_yomi === 'flagship' ? { enemyTier: s.api_yomi } : {}),
                taik0: Number(s.api_taik?.[0]) || 0,
                // samples/slot_to_port.json 427 艘（含結婚艦）皆符合
                // api_lucky[0]＝api_luck[0]＋api_kyouka[4]、api_lucky[1]＝api_luck[1]，
                // 故運的改修總量＝api_luck[1]−api_luck[0]（同 ElectronicObserver
                // ElectronicObserver/Data/ShipData.cs LuckRemain）。
                luck0: Number(s.api_luck?.[0]) || 0,
                luckMax: Number(s.api_luck?.[1]) || 0,
                luckMod: (Number(s.api_luck?.[1]) || 0) - (Number(s.api_luck?.[0]) || 0),
                taikMax: Number(s.api_taik?.[1]) || 0,
            });
            // api_aftershipid 是**字串**（真封包實證，例 睦月 '254'），'0' 代表無後續改造。
            // 當 number 比對會靜默失效，務必先 Number() 解析。
            const after = Number(s.api_aftershipid ?? 0);
            if (Number.isSafeInteger(after) && after > 0) {
                const preds = this.remodelPrev.get(after);
                if (preds) preds.push(s.api_id); else this.remodelPrev.set(after, [s.api_id]);
            }
        }
        // 改造 → 基礎形態的直接對應（主要解法，見 upgradeOriginal 宣告處說明）
        this.upgradeOriginal.clear();
        this.remodelItems.clear();
        for (const u of api.api_mst_shipupgrade ?? []) {
            const id = u?.api_id, base = u?.api_original_ship_id;
            if (Number.isSafeInteger(id) && Number.isSafeInteger(base) && id > 0 && base > 0
                && !this.upgradeOriginal.has(id)) this.upgradeOriginal.set(id, base);
            // 同一個改造後形態可有多個來源（可逆改裝），故以「改造前」為鍵；只收與
            // api_aftershipid 對得上的列，對不上的不猜。
            const from = Number(u?.api_current_ship_id);
            if (from > 0 && this.master.get(from)?.afterShipId === id) {
                this.remodelItems.set(from, {
                    blueprint: Number(u.api_drawing_count) || 0,
                    catapult: Number(u.api_catapult_count) || 0,
                    report: Number(u.api_report_count) || 0,
                    aviationMat: Number(u.api_aviation_mat_count) || 0,
                    armsMat: Number(u.api_arms_mat_count) || 0,
                    tech: Number(u.api_tech_count) || 0,
                    boiler: Number(u.api_boiler_count) || 0,
                });
            }
        }
        for (const g of api.api_mst_slotitem ?? []) {
            this.masterGears.set(g.api_id, {
                name: g.api_name, icon: g.api_type?.[3] ?? 0,
                cat: g.api_type?.[2] ?? 0, aa: g.api_tyku ?? 0, los: g.api_saku ?? 0,
                distance: g.api_distance ?? 0, sortNo: g.api_sortno ?? 0,
                stats: {
                    houg: g.api_houg ?? 0, houm: g.api_houm ?? 0, leng: g.api_leng ?? 0,
                    luck: g.api_luck ?? 0, houk: g.api_houk ?? 0, baku: g.api_baku ?? 0,
                    raig: g.api_raig ?? 0, saku: g.api_saku ?? 0, tais: g.api_tais ?? 0,
                    tyku: g.api_tyku ?? 0, souk: g.api_souk ?? 0,
                },
            });
            if (CONSUMABLE_NAMES.has(g.api_name)) this.consumableGearIds.add(g.api_id);
        }
        for (const item of api.api_mst_useitem ?? []) {
            const id = GameState.positiveId(item?.api_id);
            if (id != null && typeof item?.api_name === 'string' && item.api_name.length > 0)
                this.masterUseItems.set(id, item.api_name);
        }
        // 補強增設三張表（見宣告處的欄位說明）。任一缺席就維持空集合，呼叫端需可降級。
        this.exSlotTypes = new Set(
            (Array.isArray(api.api_mst_equip_exslot) ? api.api_mst_equip_exslot : []).map(Number));
        this.exSlotItemShips.clear();
        const exShip = api.api_mst_equip_exslot_ship;
        if (exShip && typeof exShip === 'object') {
            for (const [itemId, entry] of Object.entries<any>(exShip)) {
                this.exSlotItemShips.set(Number(itemId), {
                    // 三個欄位皆可能是 null（＝不以這種方式指定）；只收值為 1 的 key。
                    shipIds: new Set(Object.keys(entry?.api_ship_ids ?? {}).map(Number)),
                    stypes: new Set(Object.keys(entry?.api_stypes ?? {}).map(Number)),
                    ctypes: new Set(Object.keys(entry?.api_ctypes ?? {}).map(Number)),
                    reqLevel: entry?.api_req_level ?? 0,
                });
            }
        }
        this.exSlotLimit.clear();
        const exLimit = api.api_mst_equip_limit_exslot;
        if (exLimit && typeof exLimit === 'object') {
            for (const [mstId, types] of Object.entries<any>(exLimit)) {
                if (Array.isArray(types)) this.exSlotLimit.set(Number(mstId), new Set(types.map(Number)));
            }
        }
        for (const m of api.api_mst_maparea ?? []) {
            this.masterMapAreas.set(m.api_id, m.api_name);
        }
        // 活動結束後該活動的海域會從 master 消失，故每次 start2 全量重建（不 merge）。
        this.masterMapInfo.clear();
        for (const m of api.api_mst_mapinfo ?? []) {
            if (!m?.api_id) continue;
            this.masterMapInfo.set(m.api_id, {
                area: m.api_maparea_id ?? 0, no: m.api_no ?? 0,
                name: m.api_name ?? '', opetext: m.api_opetext ?? '',
            });
        }
        // 裝備類別名（「裝備全覽」的種類標示與圖示篩選架的標籤用）。
        this.masterEquipTypes.clear();
        for (const e of api.api_mst_slotitem_equiptype ?? []) {
            if (e?.api_id != null) this.masterEquipTypes.set(Number(e.api_id), String(e.api_name ?? ''));
        }
        // 可裝備類別。api_equip_type 是 { 類別id: 0|1 } 的物件（key 為字串），取值 1 者。
        this.stypeEquip.clear();
        for (const s of api.api_mst_stype ?? []) {
            const et = s?.api_equip_type;
            if (!et || typeof et !== 'object') continue;
            this.stypeEquip.set(s.api_id, new Set(
                Object.entries(et).filter(([, v]) => v === 1).map(([k]) => Number(k))));
        }
        // 逐艦例外。key 為艦 master id（字串），值 { api_equip_type: { 類別id: null|number[] } }。
        // **這裡刻意忽略 null / [ids] 的差別**：null＝該類別全可裝、[ids]＝僅限特定裝備。
        // 目前唯一的消費者是「這艘艦能不能裝這個類別」的篩選，兩者答案都是「能」；
        // 真封包實測 type 24（上陸用舟艇）全部是 null，尚無需要區分的實例。
        this.shipEquipOverride.clear();
        const equipShip = api.api_mst_equip_ship;
        if (equipShip && typeof equipShip === 'object') {
            for (const [mstId, entry] of Object.entries<any>(equipShip)) {
                const et = entry?.api_equip_type;
                if (!et || typeof et !== 'object') continue;
                this.shipEquipOverride.set(Number(mstId), new Set(Object.keys(et).map(Number)));
            }
        }
        // api_reset_type === 1 為每月只能通關一次的月常遠征（遠征組合建議不把它們放進每小時收益排序）。
        // 依 KC3Kai src/pages/devtools/themes/natsuiro/natsuiro.js（遠征規劃以 api_reset_type == 1 標 "(M)"
        // 並接每月重置時間）與 ElectronicObserver ElectronicObserver/Data/MissionData.cs（ResetType => api_reset_type，
        // 註解「進捗リセットタイミング」）交叉比對；samples/start2-master.json 中值為 1 的有 16 條
        // （42、43、44、46、A4–A6、B2–B6、D2、D3、E1、E2）。
        for (const m of api.api_mst_mission ?? [])
            this.masterMissions.set(m.api_id, {
                dispNo: m.api_disp_no, name: m.api_name,
                maparea: m.api_maparea_id ?? 0, time: m.api_time ?? 0,
                deckNum: m.api_deck_num ?? 0,
                resetType: m.api_reset_type ?? 0,
                damageType: Number(m.api_damage_type) || 0,
                winItems: [m.api_win_item1, m.api_win_item2].map(item =>
                    (Array.isArray(item) ? [Number(item[0]) || 0, Number(item[1]) || 0] : [0, 0]) as [number, number]),
                use: [Number(m.api_use_fuel) || 0, Number(m.api_use_bull) || 0],
            });
    }

    private onGetMemberRequireInfo(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        const list = api.api_slot_item ?? api;
        // 整批刷新＝所有格的熟練度都回到封包事實。**不可在 api_port/port 歸零**：
        // 回港封包根本不帶裝備資料，歸在那裡等於謊稱已校正（見 alvStaleGears）。
        // ingestSlotItems 只有整批形狀完整時才會清 map，並同時清掉整批過時標記。
        this.ingestSlotItems(list, true);
        if (path === 'api_get_member/require_info') this.observeUseItems(api.api_useitem ?? []);
        // 登入必送的 require_info 也帶 api_kdock（KC3/poi 一登入就能顯示建造渠的資料源）。
        // 防禦性讀取：欄位存在才覆蓋，避免 slot_item 端點（無此欄位）誤清空。
        if (Array.isArray(api.api_kdock)) this.kdockData = api.api_kdock;
    }

    private onGetMemberShipDeck(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // KC3Kai／EO：ship3 的 `api_slot_data`＝**未裝備清單（等同 unsetslot）**，不是
        // 裝備實例＋alv。熟練度刷新只靠 require_info／slot_item。這裡只合併船／艦隊。
        // 要求每筆帶 api_ship_id，才不把「只有 api_id」的局部物件寫入狀態；
        // ingestShips 會保留封包未送出的 api_slot／其他欄位，明確送出的欄位則照原值更新。
        // ship2 的 decks 在我們的 api_data 邊界外（KC3Kai 讀 response.api_data_deck），
        // 本管線拿不到就略過，等 port／ship3 校正。
        this.clearBattleHpDelta();
        if (path === 'api_get_member/ship2') {
            this.ingestShips(api, { requireMaster: true });
        } else {
            this.ingestShips(api?.api_ship_data, { requireMaster: true });
            this.mergeDeckData(api?.api_deck_data);
        }
    }

    private onGetMemberNdock(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 入渠渠位快照（samples/ndock-in-dock.json：4 渠陣列，與 api_port/port 的 api_ndock 同形）。
        // 原在渠內的艦離開渠位時，先以原 api_complete_time（上限 ts）記下補到 40 的時刻並補滿 HP，
        // 再覆蓋 ndockData，否則 inDock／dockCompleteAt 一清掉就會弄丟「完成時補到 40」這一段。
        if (!Array.isArray(api) || !api.every((d: any) => d && typeof d === 'object'
            && Number.isInteger(d.api_id) && d.api_id > 0 && Number.isInteger(d.api_state))) return;
        const stillInDock = new Set<number>();
        for (const d of api) {
            const shipId = Number(d.api_ship_id);
            if (d.api_state > 0 && shipId > 0) stillInDock.add(shipId);
        }
        for (const prev of this.ndockData) {
            const shipId = Number(prev?.api_ship_id);
            if (!(Number(prev?.api_state) > 0) || !(shipId > 0) || stillInDock.has(shipId)) continue;
            const prevCompleteAt = Number(prev?.api_complete_time);
            let floorAt = Number.isFinite(prevCompleteAt) && prevCompleteAt > 0 ? Math.min(prevCompleteAt, ts) : ts;
            if (this.portAt !== undefined && floorAt <= this.portAt && ts > this.portAt) floorAt = this.portAt + 1;
            this.completeShipRepair(shipId, floorAt, false);
        }
        this.ndockData = api;
    }

    private onGetMemberKdock(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 建造渠狀態：api_port/port 只帶解鎖數（api_count_kdock），不含每個渠的即時狀態。
        // 這個端點是「動作觸發」而非「進畫面觸發」——已實測：單純進工廠/點建造分頁不會送，
        // 只有實際送出建造（api_req_kousyou/createship）或領取完成船艦（.../getship）
        // 才會順便拉一次。登入時的初始狀態則來自 require_info 的 api_kdock（見上分支）。
        // state 已用真實封包驗證：-1=未解鎖/2=建造中/3=完成待領取。
        //
        // 新建造單偵測（已用 samples/build_1.json、build_2.json 驗證）：每個渠物件帶
        // api_item1~api_item5（真實投入的燃彈鋼鋁＋開發資材，見 BuildStartView 註解）。
        // 拿新舊快照比對，「created_ship_id 換成沒見過的值」即為一筆新送出的建造——
        // 比猜 createship 的 req 可靠。判斷式刻意不要求 api_state===2：用高速建造材
        // （createship_speedchange，不觸發 kdock 重拉）完工的渠，若 SW 剛好在它還是
        // state 2 時重啟、沒能親眼看到那個瞬間，下次看到時已經是 state 3——只認
        // created_ship_id 是否為「這個渠上沒見過的新值」，兩種 state 都算，才不會漏記
        // （已用 build_1.json 的 dock1＝已高速完工/state 3/ship 56 驗證此案例，
        // 且不會對「同一艘船從 state 2 進展到 3」的正常流程重複觸發，因為 created_ship_id
        // 沒變）。newBuilds 每次先清空再視偵測結果推入，避免 getship 觸發的 kdock 刷新
        // （無新建造）誤用上一筆殘留值（EventProjector 依 newBuilds 是否非空
        // 判斷要不要歸檔；用陣列而非單一值，見 newBuilds 欄位註解的邊界情況）。
        this.newBuilds = [];
        const prevById = new Map(this.kdockData.map((k: any) => [k.api_id, k]));
        for (const d of api as any[]) {
            const prev = prevById.get(d.api_id);
            const isNewBuild = (d.api_state === 2 || d.api_state === 3) && d.api_created_ship_id > 0
                && (!prev || prev.api_created_ship_id !== d.api_created_ship_id);
            if (!isNewBuild) continue;
            const used = [d.api_item1, d.api_item2, d.api_item3, d.api_item4, 0, 0, d.api_item5, 0]
                .map((v: any) => Number(v) || 0);
            used.forEach((v, i) => {
                if (v > 0 && typeof this.materials[i] === 'number')
                    this.materials[i] = Math.max(0, this.materials[i] - v);
            });
            this.newBuilds.push({ kdockId: d.api_id, shipMst: d.api_created_ship_id, secretary: this.secretaryMst(), used });
            this.bumpQuestProgress('build');
            this.countQuestFactory({ event: 'create_ship', amount: 1 }, ts);
        }
        this.kdockData = api;
    }

    private onReqKousyouCreateshipSpeedchange(path: string, api: any, req: Record<string, string>, ts: number) {
        // 高速建造材：response 不帶任何資料，只能靠 req.api_kdock_id（已用真實封包驗證）
        // 找到對應渠，直接標記為完成待領取（state 3, complete_time 0）。領取仍走 getship 分支。
        // 消耗顆數：普通1／大型10（LARGE_BUILD_MIN 判定，使用者提供之遊戲設定，見常數註解），
        // 用該渠自己的 api_item1-4（送出建造當下的真實投入量，此刻尚未被清空）判斷。
        // 每次先清空 lastSpeedup，避免 kdockData 缺該渠時殘留上一筆加速被重覆歸檔。
        this.lastSpeedup = null;
        const dock = this.kdockData.find((k: any) => k.api_id === Number(req.api_kdock_id));
        if (dock && dock.api_created_ship_id > 0) {
            const large = LARGE_BUILD_MIN.every((min, i) => (Number(dock[`api_item${i + 1}`]) || 0) >= min);
            const qty = large ? 10 : 1;
            // 餘額未知時不動，不把「不可考」寫成 0（同 useBucket）。
            if (typeof this.materials[4] === 'number') this.materials[4] = Math.max(0, this.materials[4] - qty);
            this.lastSpeedup = { kdockId: dock.api_id, shipMst: dock.api_created_ship_id, qty, secretary: this.secretaryMst() };
            dock.api_state = 3;
            dock.api_complete_time = 0;
        }
    }

    private onReqKousyouCreateitem(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 裝備開發。已用真實封包驗證（samples/kousyou_1.json 單發失敗、
        // kousyou_2.json 三發連續）：api_get_items 恆為陣列（每項
        // {api_id, api_slotitem_id}，失敗時 api_id=-1/api_slotitem_id=-1）、
        // api_material 為 8 項純數字餘額（見 DevelopView 註解）。
        const items: any[] = Array.isArray(api?.api_get_items) ? api.api_get_items : [];
        const results: { mst: number }[] = [];
        for (const it of items) {
            const mst = Number(it?.api_slotitem_id ?? -1);
            this.upsertSlotItem(it);
            results.push({ mst: mst > 0 ? mst : -1 });
        }
        const diffUsed = this.updateMaterials(api?.api_material);
        // 優先讀請求的單次配方 api_item1~4 × 試行次數（KC3Kai Kcsapi.js、ElectronicObserver
        // DevelopmentData.cs 交叉確認），避免改造、入渠或自然回復等前置餘額變動混入開發消耗。
        // 開發資材只在成功時消耗 1 顆、失敗不消耗（wikiwiki「開発」、KC3Kai Kcsapi.js）。
        const recipe = [
            GameState.nonNegativeIntOrNull(req?.api_item1),
            GameState.nonNegativeIntOrNull(req?.api_item2),
            GameState.nonNegativeIntOrNull(req?.api_item3),
            GameState.nonNegativeIntOrNull(req?.api_item4),
        ];
        const trials = results.length;
        const successCount = results.filter(r => r.mst > 0).length;
        const used = recipe.every((v): v is number => v !== null)
            ? [recipe[0] * trials, recipe[1] * trials, recipe[2] * trials, recipe[3] * trials, 0, 0, successCount, 0]
            : [diffUsed[0], diffUsed[1], diffUsed[2], diffUsed[3], 0, 0, successCount, 0];
        this.lastDevelop = { results, secretary: this.secretaryMst(), used };
        // 開發任務常註明「失敗もOK」，故不論成敗都算；三連開發算 3 次（poi quests-cross-slice.ts
        // 以 api_get_items 件數計、KC3Kai Kcsapi.js 逐件累加，兩者一致）。
        this.bumpQuestProgress('development', results.length);
        this.countQuestFactory({ event: 'create_item', amount: results.length }, ts);
    }

    private onReqKousyouRemodelSlotlist(api: any) {
        // 改修工廠選單：記錄各配方的燃／彈／鋼／鋁消耗（KC3Kai Kcsapi.js、
        // ElectronicObserver apilist.txt 交叉確認），供 remodel_slot 直接取用。
        if (!Array.isArray(api)) return;
        for (const entry of api) {
            const id = GameState.positiveId(entry?.api_id);
            const fuel = GameState.nonNegativeIntOrNull(entry?.api_req_fuel);
            const bull = GameState.nonNegativeIntOrNull(entry?.api_req_bull);
            const steel = GameState.nonNegativeIntOrNull(entry?.api_req_steel);
            const bauxite = GameState.nonNegativeIntOrNull(entry?.api_req_bauxite);
            if (id !== null && fuel !== null && bull !== null && steel !== null && bauxite !== null) {
                this.remodelRecipeBasics.set(String(id), [fuel, bull, steel, bauxite]);
            }
        }
        // api_max_level：配方的改修上限星數，-1＝無上限。KC3Kai
        // src/pages/devtools/themes/natsuiro/natsuiro.js（改修選單以 `api_max_level > -1` 改顯示上限星數）。
        // api_slot_id 是裝備 master id（ElectronicObserver apilist.txt「改修できる装備のID」）。
        // 同一份選單裡的裝備先清掉舊值再彙整，未出現的裝備保留先前所見。
        const seen = new Map<number, number>();
        for (const entry of api) {
            const gearMst = GameState.positiveId(entry?.api_slot_id);
            const cap = entry?.api_max_level;
            if (gearMst === null || !Number.isInteger(cap)) continue;
            const level = cap >= 0 ? Math.min(cap as number, 10) : 10;
            seen.set(gearMst, Math.max(seen.get(gearMst) ?? 0, level));
        }
        for (const [gearMst, cap] of seen) this.remodelMaxLevels.set(gearMst, cap);
    }

    /** 改修選單見過的改修上限星數（無上限為 10）；還沒見過為 null。 */
    remodelMaxLevel(gearMst: number): number | null {
        return this.remodelMaxLevels.get(gearMst) ?? null;
    }

    private onReqKousyouRemodelSlotlistDetail(api: any, req: Record<string, string>) {
        // 改修確認畫面：記錄該配方＋裝備的開發資材與改修資材消耗（一般與確実化，
        // KC3Kai Kcsapi.js、ElectronicObserver apilist.txt 交叉確認）。
        const recipeId = req.api_id;
        const slotId = req.api_slot_id;
        const reqBuildkit = GameState.nonNegativeIntOrNull(api?.api_req_buildkit);
        const reqRemodelkit = GameState.nonNegativeIntOrNull(api?.api_req_remodelkit);
        const certainBuildkit = GameState.nonNegativeIntOrNull(api?.api_certain_buildkit);
        const certainRemodelkit = GameState.nonNegativeIntOrNull(api?.api_certain_remodelkit);
        this.pendingRemodelCost = recipeId && slotId
            && reqBuildkit !== null && reqRemodelkit !== null
            && certainBuildkit !== null && certainRemodelkit !== null
            ? { recipeId, slotId, reqBuildkit, reqRemodelkit, certainBuildkit, certainRemodelkit }
            : null;
    }

    private onReqMemberItemuse(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 道具兌換（活動道具換裝備等）。兌換得到的裝備放在 api_getitem[].api_slotitem，
        // 之後不會再重送 api_get_member/slot_item，不加入就要等下次登入才看得到。
        // 只依回應帶的實例資料新增，不論是哪一件裝備；道具消耗量每年不同，不在此推算，
        // 數量等遊戲重送 api_get_member/useitem。作法與 KC3Kai Kcsapi.js 的
        // api_req_member/itemuse、poi equips.ts 一致；欄位見 poi kcsapi 型別
        // APIReqMemberItemuseResponse。本專案尚無該回應的真封包樣本。
        const rewards = Array.isArray(api?.api_getitem) ? api.api_getitem : [api?.api_getitem];
        for (const reward of rewards) {
            const gear = reward?.api_slotitem;
            for (const record of Array.isArray(gear) ? gear : [gear]) {
                if (record && typeof record === 'object') this.upsertSlotItem(record);
            }
        }
    }

    private onReqKousyouRemodelSlot(path: string, api: any, req: Record<string, string>, ts: number) {
        // 改修（明石の改修工廠）。已用真實封包驗證（見 state.ts 開頭註解，含成功／
        // 確実化／失敗三案例）：req.api_slot_id=對象裝備實例、req.api_certain_flag=
        // 確実化；回應失敗時 api_after_slot 整個不存在（undefined），api_use_slot_id
        // 仍會出現（飼料無論成敗都被消耗）——以下 optional chaining／回退鏈天然覆蓋兩案例。
        const before = this.slotItems.get(Number(req.api_slot_id ?? 0));
        const levelBefore = before?.level ?? 0;
        const after = api?.api_after_slot;
        const afterId = this.upsertSlotItem(after);
        const afterItem = afterId == null ? undefined : this.slotItems.get(afterId);
        for (const cid of api?.api_use_slot_id ?? []) {
            const id = GameState.positiveId(cid);
            if (id != null) this.slotItems.delete(id);
        }
        const diffUsed = this.updateMaterials(api?.api_after_material);
        const pendingCost = this.pendingRemodelCost;
        this.pendingRemodelCost = null;
        const certain = req.api_certain_flag === '1';
        const basics = req.api_id ? this.remodelRecipeBasics.get(req.api_id) : undefined;
        const used = basics && pendingCost && pendingCost.recipeId === req.api_id && pendingCost.slotId === req.api_slot_id
            ? [
                basics[0], basics[1], basics[2], basics[3], 0, 0,
                certain ? pendingCost.certainBuildkit : pendingCost.reqBuildkit,
                certain ? pendingCost.certainRemodelkit : pendingCost.reqRemodelkit,
            ]
            : [diffUsed[0], diffUsed[1], diffUsed[2], diffUsed[3], 0, 0, diffUsed[6], diffUsed[7]];
        const remodelSuccess = Number(api?.api_remodel_flag ?? 0) === 1;
        this.lastImprove = {
            gearMst: afterItem?.mst ?? before?.mst ?? 0,
            levelBefore,
            levelAfter: afterItem?.level ?? levelBefore,
            success: remodelSuccess,
            certain,
            secretary: this.secretaryMst(),
            used,
        };
        // 條件表的改修子目標不論成敗都算（poi quests-cross-slice.ts 與 KC3Kai Kcsapi.js 對 619／1166／1167
        // 皆不看 api_remodel_flag）；remodel 僅供文字推算的「改修 N 回」任務。
        this.bumpQuestProgress('remodelAttempt');
        if (remodelSuccess) this.bumpQuestProgress('remodel');
        this.countQuestFactory({ event: 'remodel_item', amount: 1 }, ts);
    }

    private onGetMemberQuestlist(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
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

    private onReqQuestClearitemget(path: string, api: any, req: Record<string, string>, ts: number) {
        // 達成後領取獎勵（clearitemget）或放棄任務（stop）：該任務即從清單消失。
        // 即時刪除；完整 tab 的下一次 questlist 也會以缺席同步清掉（見上方）。
        // 獎勵欄只在它真的帶「實例 api_id＋master api_slotitem_id」時才寫入。舊格式／
        // 未驗證的 api_bounus.api_id 可能只是 master id，不能拿它當裝備實例鍵；保留原始
        // 事件，等待後續 slot_item 或局部快照補齊，避免把兩件後期裝備誤合併成假實例。
        this.ingestSlotItems(api?.api_slot_data);
        this.ingestSlotItems(api?.api_slotitem);
        this.ingestSlotItems(api?.api_slot_item);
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

    // 會讓 cond 出現自然回復以外增減的操作：記下涉及的艦，下次母港不拿它們推估相位。
    private noteCondTouch(path: string, req: Record<string, string> | undefined) {
        const deckShips = (deckId: unknown) => {
            const deck = this.decks[Number(deckId) - 1];
            for (const id of deck?.api_ship ?? []) if (id > 0) this.condTouched.add(id);
        };
        if (path === 'api_req_map/start' || path === 'api_req_practice/battle' || path === 'api_req_mission/start'
            || path === 'api_req_member/itemuse_cond') {
            deckShips(req?.api_deck_id);
            if (path === 'api_req_map/start' && this.combinedFlag > 0 && req?.api_deck_id === '1') deckShips(2);
        } else if (path === 'api_req_nyukyo/start') {
            const id = Number(req?.api_ship_id);
            if (id > 0) this.condTouched.add(id);
        } else if (path === 'api_req_kaisou/remodeling') {
            const id = Number(req?.api_id);
            if (id > 0) this.condTouched.add(id);
        }
    }

    // 母港封包當下不能拿來推估相位的艦：入渠中（可能完成補值）、遠征中，以及 1、2 號位有野埼的艦隊（給糧）。
    private static condUnreliableShips(api: any): Set<number> {
        const out = new Set<number>();
        const mstById = new Map<number, number>((api.api_ship as any[]).map(s => [s?.api_id, s?.api_ship_id]));
        for (const dock of Array.isArray(api.api_ndock) ? api.api_ndock : []) {
            if (dock?.api_state > 0 && dock.api_ship_id > 0) out.add(dock.api_ship_id);
        }
        for (const deck of api.api_deck_port as any[]) {
            const ids: number[] = (deck?.api_ship ?? []).filter((id: number) => id > 0);
            const nosaki = ids.slice(0, 2).some(id => NOSAKI_MST.includes(mstById.get(id) ?? 0));
            if (deck?.api_mission?.[0] > 0 || nosaki) for (const id of ids) out.add(id);
        }
        return out;
    }

    // 以上次母港到這次母港之間的 cond 變化縮小回復相位範圍。只用兩次都未滿 49、期間沒被其他操作
    // 動過的艦；任一艘的增量不是 3 的倍數、或各艦回復次數不一致，表示有沒追蹤到的因素，整次不採用。
    private observeCondPhase(api: any, ts: number) {
        const p1 = this.portAt;
        // 相隔超過 1 小時的兩次母港沒有資訊（cond 0 回到 49 只要 51 分），多半跨了登入或中間事件已裁剪，不用。
        if (p1 === undefined || !(ts > p1) || ts - p1 > 60 * 60_000) return;
        const excluded = new Set([...this.condTouched, ...this.bucketDockAtByShip.keys(),
            ...this.condUnreliableAtLastPort, ...GameState.condUnreliableShips(api)]);
        let ticks: number | undefined;
        for (const s of api.api_ship as any[]) {
            const before = this.condAtLastPort.get(s?.api_id);
            const after = Number(s?.api_cond);
            if (before === undefined || excluded.has(s.api_id) || !(before < COND_NATURAL_CAP)
                || !Number.isInteger(after) || !(after < COND_NATURAL_CAP)) continue;
            const gain = after - before;
            if (gain < 0 || gain % COND_STEP_GAIN !== 0) return;
            if (ticks !== undefined && ticks !== gain / COND_STEP_GAIN) return;
            ticks = gain / COND_STEP_GAIN;
        }
        if (ticks === undefined) return;
        const constraint = condPhaseConstraint(p1, ts, ticks);
        if (constraint) this.condPhase = narrowCondPhase(this.condPhase, constraint);
    }

    private onPortPort(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 缺艦娘或艦隊陣列的畸形封包不得先清空現有狀態。
        if (!Array.isArray(api?.api_ship) || !Array.isArray(api?.api_deck_port)) return;
        this.observeCondPhase(api, ts);
        this.condAtLastPort = new Map((api.api_ship as any[])
            .filter(s => Number.isInteger(s?.api_id) && Number.isInteger(s?.api_cond))
            .map(s => [s.api_id as number, s.api_cond as number]));
        this.condUnreliableAtLastPort = GameState.condUnreliableShips(api);
        this.condTouched.clear();
        const previousPortAt = this.portAt;
        const repairTargetHp = this.repairTargetHp();
        this.portAt = ts;
        this.bucketDockAtByShip.clear();
        this.ships.clear();
        this.ingestShips(api.api_ship);
        this.decks = api.api_deck_port;
        // 遠征中的艦隊：記錄其 mission id 為該艦隊「上次遠征」（回港後 api_mission 歸零，故在此捕捉）
        this.decks.forEach((d: any, i: number) => {
            const mid = d.api_mission?.[1] ?? 0;
            if (mid > 0) this.lastMissionByDeck.set(i, mid);
        });
        this.pendingConsumption = [];
        this.pendingPlaneLoss = [];
        this.ndockData = api.api_ndock;
        this.kdockCap = api.api_count_kdock ?? this.kdockCap;
        this.materials = (api.api_material ?? []).map((m: any) => m.api_value);
        this.maxChara = api.api_basic?.api_max_chara ?? this.maxChara;
        this.maxSlotitem = api.api_basic?.api_max_slotitem ?? this.maxSlotitem;
        this.nickname = api.api_basic?.api_nickname ?? this.nickname;
        this.hqLv = api.api_basic?.api_level ?? this.hqLv;
        this.furnitureCoins = GameState.nonNegativeIntOrNull(api.api_basic?.api_fcoin) ?? this.furnitureCoins;
        this.combinedFlag = api.api_combined_flag ?? 0;
        this.currentSortieFleetId = 0;
        this.battleInfo = null;
        this.sortieInfo = null;
        this.sortieDropBases.clear();
        this.practiceBattle = null;
        this.practiceRealHp = null;
        this.clearBattleHpDelta();
        this.lastDayBattle = null;
        this.lastDayDamecons = null;
        this.battleMissingDayStart = false;
        // 回港＝出擊結束，退避狀態隨之解除（退避艦本來就已經先回到母港）。
        this.escapedShipIds.clear();
        this.pendingEscape = null;
        this.goddessRestored.clear();
        this.damaconUsed.clear();
        // 母港封包帶的是搭載數實數（api_onslot，上面 api_ship 已整批覆蓋），
        // 途中的估算到此校正完畢，估算標記隨之解除。
        this.planeLossEstimated.clear();
        // 熟練度也在「回港這一刻」結算（全滅→歸零／部分損耗→標過時）。必須排在
        // api_ship 已寫入 this.ships 之後，比較的才是帰投時的實數。
        this.settlePlaneProficiency();
        // 泊地修理計時器在「進入母港畫面」這一刻結算：已跑滿 20 分即在此刻重置；未滿不重置
        // （wiki 明載 20 分未到就查看母港，計數繼續）。錨點不可考時，兩次進港相隔 ≥20 分即在後一次確定。
        // 推算的錨點未滿 20 分、範圍內的艦 HP 卻回升，表示遊戲其實已結算：以此刻校正（KancolleSniffer、
        // ElectronicObserver 同樣以回復偵測重置）。
        this.sortieAwayDecks.clear();
        const repaired = [...repairTargetHp].some(([id, hp]) => (this.ships.get(id)?.api_nowhp ?? 0) > hp);
        if (this.repairAnchor === undefined) {
            if (repaired || (previousPortAt !== undefined && ts - previousPortAt >= REPAIR_INTERVAL_MS)) this.repairAnchor = ts;
        } else if (repaired || ts - this.repairAnchor >= REPAIR_INTERVAL_MS) {
            this.repairAnchor = ts;
        }
        // 給糧計時器全域共用、出門與否都在跑：滿 15 分即在此刻結算並重置。錨點不可考時，
        // 真正的錨點不晚於上次觀測到的進港，故兩次進港相隔 ≥15 分就能確定此刻重置。
        // 錨點已知時，士氣條件落空會保留錨點（見 moraleHeld）。
        if (this.moraleAnchor === undefined) {
            if (previousPortAt !== undefined && ts - previousPortAt >= MORALE_INTERVAL_MS) this.moraleAnchor = ts;
        } else if (ts - this.moraleAnchor >= MORALE_INTERVAL_MS) {
            if (this.moraleSettlement() === 'held') this.moraleHeld = true;
            else { this.moraleAnchor = ts; this.moraleHeld = false; }
        }
    }

    private onReqMapSelectEventmapRank(path: string, api: any, req: Record<string, string>, ts: number) {
        const area = Number(req.api_maparea_id);
        const mapNo = Number(req.api_map_no);
        const rank = Number(req.api_rank);
        const maphp = api?.api_maphp;
        const nowHp = Number(maphp?.api_now_maphp);
        const maxHp = Number(maphp?.api_max_maphp);
        const gaugeType = Number(maphp?.api_gauge_type);
        if (Number.isSafeInteger(area) && area > 0
            && Number.isSafeInteger(mapNo) && mapNo > 0
            && Number.isSafeInteger(rank) && rank > 0
            && Number.isSafeInteger(nowHp) && nowHp >= 0
            && Number.isSafeInteger(maxHp) && maxHp > 0) {
            const mapId = area * 10 + mapNo;
            const previous = this.mapGauges.get(mapId);
            const gaugeNum = rawGaugeNum(maphp?.api_gauge_num)
                ?? rawGaugeNum(maphp?.api_eventmap?.api_gauge_num)
                ?? previous?.gaugeNum;
            const nextGaugeType = Number.isSafeInteger(gaugeType) && gaugeType >= 0
                ? gaugeType : (previous?.gaugeType ?? 0);
            // 斬殺線依難度／血條而異；切換到另一條血條時只切換目前快取，
            // 其他 gauge 的 baseHp 證據仍保留。
            if (previous && (previous.selectedRank !== rank
                || previous.gaugeType !== nextGaugeType
                || previous.gaugeNum !== gaugeNum)) this.clearMapBossHp(mapId);
            this.setServerMapGauge(mapId, {
                cleared: previous?.cleared ?? false,
                gaugeType: nextGaugeType,
                defeatCount: previous?.defeatCount ?? 0,
                requiredDefeatCount: previous?.requiredDefeatCount ?? 0,
                nowHp,
                maxHp,
                selectedRank: rank,
                ...(gaugeNum === undefined ? {} : { gaugeNum }),
            });
            this.syncMapBossHp(mapId);
        }
    }

    private onReqMapStart(path: string, api: any, req: Record<string, string>, ts: number) {
        this.currentSortieFleetId = Number(req.api_deck_id) - 1;
        // 出擊中：不在母港，給糧不結算（見 sortieAwayDecks）；泊地修理計時照跑（見 repairAnchor）。
        this.markFleetAway(this.currentSortieFleetId);
        if (this.combinedFlag > 0 && this.currentSortieFleetId === 0) this.markFleetAway(1);
        this.battleInfo = null;
        this.sortieDropBases.clear();
        this.practiceBattle = null;
        this.practiceRealHp = null;
        this.clearBattleHpDelta();
        this.lastDayBattle = null;
        this.lastDayDamecons = null;
        this.battleMissingDayStart = false;
        this.pendingConsumption = [];
        this.pendingPlaneLoss = [];
        this.damaconUsed.clear();
        this.goddessRestored.clear();
        this.escapedShipIds.clear();
        this.pendingEscape = null;
        this.planeLossEstimated.clear();
        // 熟練度是回港時依「出撃時 vs 帰投時の残数」結算的，故出擊當下要先拍一份
        // 搭載數實數留著比（見 settlePlaneProficiency）。
        this.snapshotSortieOnslot();
        this.sortieFleetMasters = this.deckMasters(this.currentSortieFleetId);
        this.sortieFleetDeckIdx = this.currentSortieFleetId;
        this.sortieFleetMismatch = false;
        this.bossEntryTaiha = null;
        const startNode = sortieNodeOf(api);
        const bossCellNo = Number(api?.api_bosscell_no);
        this.sortieInfo = {
            mapArea: api.api_maparea_id,
            mapNo: api.api_mapinfo_no,
            nodes: [startNode],
            ...(Number.isSafeInteger(bossCellNo) && bossCellNo > 0 ? { bossCellNo } : {}),
        };
        const eventmap = api?.api_eventmap;
        const nowHp = Number(eventmap?.api_now_maphp);
        const maxHp = Number(eventmap?.api_max_maphp);
        if (Number.isSafeInteger(nowHp) && nowHp >= 0
            && Number.isSafeInteger(maxHp) && maxHp > 0) {
            const mapId = api.api_maparea_id * 10 + api.api_mapinfo_no;
            const previous = this.mapGauges.get(mapId);
            const gaugeNum = rawGaugeNum(api?.api_gauge_num)
                ?? rawGaugeNum(eventmap?.api_gauge_num)
                ?? previous?.gaugeNum;
            const eventmapGaugeType = Number(eventmap?.api_gauge_type ?? api?.api_gauge_type);
            const gaugeType = Number.isSafeInteger(eventmapGaugeType) && eventmapGaugeType >= 0
                ? eventmapGaugeType : previous?.gaugeType ?? 0;
            const selectedRank = positiveRank(eventmap?.api_selected_rank)
                ?? positiveRank(api?.api_selected_rank)
                ?? previous?.selectedRank ?? 0;
            const fullGaugeReset = !!previous && previous.nowHp < previous.maxHp && nowHp === maxHp;
            if (previous && (previous.selectedRank !== selectedRank
                || previous.gaugeType !== gaugeType
                || previous.gaugeNum !== gaugeNum || fullGaugeReset)) {
                this.clearMapBossHp(mapId, fullGaugeReset && previous.gaugeNum === gaugeNum);
            }
            this.sortieInfo.gaugeAtStart = {
                type: gaugeType,
                now: nowHp,
                max: maxHp,
                ...(gaugeNum === undefined ? {} : { gaugeNum }),
            };
            this.setServerMapGauge(mapId, {
                cleared: previous?.cleared ?? false,
                gaugeType,
                defeatCount: previous?.defeatCount ?? 0,
                requiredDefeatCount: previous?.requiredDefeatCount ?? 0,
                nowHp,
                maxHp,
                selectedRank,
                ...(gaugeNum === undefined ? {} : { gaugeNum }),
            });
            this.syncMapBossHp(mapId);
        }
        this.noteBossEntry(startNode);
        this.applyMaelstromIfAny(api, startNode.id);
        this.bumpQuestProgress('sortie');
        this.countQuestSally(ts);
    }

    private onReqMapNext(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        this.clearBattleHpDelta();
        // 駛入下一點：前一戰已結算完畢，面板改顯示這一點的遭遇預覽，不留前戰畫面。
        this.battleInfo = null;
        if (this.sortieInfo) {
            const node = sortieNodeOf(api);
            this.sortieInfo.nodes.push(node);
            const bossCellNo = Number(api?.api_bosscell_no);
            if (Number.isSafeInteger(bossCellNo) && bossCellNo > 0) {
                this.sortieInfo.bossCellNo = bossCellNo;
            }
            const mapId = this.sortieInfo.mapArea * 10 + this.sortieInfo.mapNo;
            // 終點節點（api_next == 0）帶 api_eventmap 時直接以伺服器值更新記憶體 mapGauges，
            // 不寫 SortieLogRow：同時涵蓋運輸終點（KC3Kai src/library/objects/Node.js）與往 Boss 點
            // 帶戰前量表的情況（見 samples/base-air-raid-3.json：api_event_id=5、api_next=0、840/4840）。
            const eventmap = api?.api_eventmap;
            if (parsePacketInt(api?.api_next, 0) === 0 && eventmap && typeof eventmap === 'object') {
                const previous = this.mapGauges.get(mapId);
                const nowHp = parsePacketInt(eventmap.api_now_maphp, 0);
                const maxHp = parsePacketInt(eventmap.api_max_maphp, 1) ?? previous?.maxHp;
                if (nowHp !== undefined && maxHp !== undefined && maxHp > 0) {
                    const gaugeNum = rawGaugeNum(api?.api_gauge_num)
                        ?? rawGaugeNum(eventmap?.api_gauge_num)
                        ?? previous?.gaugeNum;
                    const eventmapGaugeType = parsePacketInt(eventmap?.api_gauge_type ?? api?.api_gauge_type, 0);
                    const gaugeType = eventmapGaugeType ?? previous?.gaugeType ?? 0;
                    const selectedRank = positiveRank(eventmap?.api_selected_rank)
                        ?? positiveRank(api?.api_selected_rank)
                        ?? previous?.selectedRank ?? 0;
                    this.setServerMapGauge(mapId, {
                        cleared: previous?.cleared ?? false,
                        gaugeType,
                        defeatCount: previous?.defeatCount ?? 0,
                        requiredDefeatCount: previous?.requiredDefeatCount ?? 0,
                        nowHp,
                        maxHp,
                        selectedRank,
                        ...(gaugeNum === undefined ? {} : { gaugeNum }),
                    });
                }
            }
            // 無 Boss 戰的 EO 終點（如 1-6 抵達母港格）：api_get_eo_rate 解析為正整數即代表本趟擊破整圖
            // （KancolleSniffer KancolleSniffer/Model/ExMapInfo.cs InspectMapNext()；並與 KC3Kai
            // src/library/objects/Node.js defineAsBounty、ElectronicObserver ElectronicObserver/Data/CompassData.cs
            // 的 1-6 終點讀法交叉比對）。
            // 與 battleresult 的 api_get_exmap_rate 相同，將既有量表標為整圖已通關（source: 'server'）。
            const eoRate = parsePacketInt(api?.api_get_eo_rate, 1);
            if (eoRate !== undefined) {
                const current = this.mapGauges.get(mapId);
                if (current && (!current.cleared || current.source !== 'server')) {
                    this.mapGauges.set(mapId, { ...current, cleared: true, source: 'server' });
                }
            }
            // 血量此刻＝上一個節點戰鬥寫回後的值（戰鬥封包就即時寫回，見 applyEvent
            // 的戰鬥分支），故這裡量到的正是「踏進這個節點時」的狀態。
            this.noteBossEntry(node);
            this.applyMaelstromIfAny(api, node.id);
            this.judgeQuestReach(this.sortieInfo, node, ts);
        }
    }

    private onReqHenseiChange(path: string, api: any, req: Record<string, string>, ts: number) {
        const deck = this.decks[Number(req.api_id) - 1];
        if (!deck || !Array.isArray(deck.api_ship)) return;
        const deckIdx = Number(req.api_id) - 1;
        const idx = Number(req.api_ship_idx);
        const newId = Number(req.api_ship_id);
        if (newId === -2) {
            // 隨伴艦一括解除：遊戲內部**不算**編成調整，泊地修理計時器不重置
            // （使用者實測的既知 bug feature，見 repairAnchor 註解）。
            deck.api_ship = deck.api_ship.map((v: number, i: number) => (i === 0 ? v : -1));
            return;
        }
        if (!Number.isInteger(idx) || idx < 0 || idx >= deck.api_ship.length) return;
        const oldId = deck.api_ship[idx];
        if (newId > 0) {
            for (const d of this.decks) {
                const j = d.api_ship.indexOf(newId);
                if (j >= 0) {
                    d.api_ship[j] = oldId;
                    // 換上來的艦若位於別隊，那一隊的成員也被改動了 → 一併重置。
                    // 目標格若是空的，來源格會變成 -1，必須立刻補位，否則來源艦隊也會留洞。
                    if (d !== deck) {
                        this.compactDeckShips(d);
                        this.resetRepairIfRepairShipFlagship(this.decks.indexOf(d), ts);
                        this.resetMoraleIfNosakiFront(this.decks.indexOf(d), ts);
                    }
                }
            }
        }
        // 寫入指定格後一律補位：移除（-1）會把後面的艦往前擠；點到空格加入時
        // req.api_ship_idx 只是點擊格、不是最終落點（與裝備 slotset 空格補位同一類行為）。
        deck.api_ship[idx] = newId;
        this.compactDeckShips(deck);
        this.resetRepairIfRepairShipFlagship(deckIdx, ts);
        this.resetMoraleIfNosakiFront(deckIdx, ts);
    }

    private onReqKousyouDestroyship(path: string, api: any, req: Record<string, string>, ts: number) {
        // 解体（工廠端點，api_ship_id 可為逗號分隔多艘）：面板即時反映艦娘數／裝備數／編成。
        // 端點與 api_slot_dest_flag（0=保管、1=廃棄）依 KC3Kai src/library/modules/Kcsapi.js
        // 與 ElectronicObserver Other/Information/apilist.txt 交叉比對。
        const ids = (req.api_ship_id ?? '').split(',').map(Number).filter(n => n > 0);
        this.removeShips(ids, req.api_slot_dest_flag === '1', ts);
        // 解体艦娘任務（見 quest-progress.ts QUEST_ID_OVERRIDES，例：任務609「軍縮条約対応！」）：
        // 一次請求可逗號分隔解體多艘，逐艘計數（非逐次請求計數）。
        if (ids.length > 0) {
            this.bumpQuestProgress('shipScrap', ids.length);
            this.countQuestFactory({ event: 'destroy_ship', amount: ids.length }, ts);
        }
    }

    private onReqKousyouDestroyitem2(path: string, api: any, req: Record<string, string>, ts: number) {
        // 装備廃棄：即時に装備数へ反映
        const gearIds = (req.api_slotitem_ids ?? '').split(',').map(Number).filter(n => n > 0);
        // 類別／裝備限定的廢棄任務要在刪除前查 master；倉庫裡查不到的件記為 -1，只會少算。
        const gears = gearIds.map(gid => {
            const mst = this.slotItems.get(gid)?.mst;
            const type = mst === undefined ? undefined : this.masterGears.get(mst)?.cat;
            return { id: mst ?? -1, type: type || -1 };
        });
        for (const gid of gearIds) this.slotItems.delete(gid);
        // 任務613「資源の再利用」等「廃棄 N 回」以請求次數計，不論一次廢棄幾件
        // （poi 條件表的 times、KC3Kai Kcsapi.js 對 613 每次請求 +1，兩者一致）。
        if (gearIds.length > 0) {
            this.bumpQuestProgress('gearScrap');
            this.countQuestFactory({ event: 'destory_item', amount: 1, gears }, ts);
        }
    }

    private onReqKaisouPowerup(path: string, api: any, req: Record<string, string>, ts: number) {
        // 近代化改修：餌艦(api_id_items)消滅・強化先(api_ship)更新
        this.ingestShips(api?.api_ship);
        // api_slot_dest_flag=1 時餌艦裝備隨艦廢棄，0 時卸下留在倉庫。回應與之後的 port 都不帶
        // 裝備清單，漏刪會讓裝備數一直偏高到下次 require_info／slot_item。
        // 旗標語意依 KC3Kai src/library/modules/Kcsapi.js、
        // poi views/redux/middlewares/equips-cross-slice.ts、ElectronicObserver
        // Observer/kcsapi/api_req_kaisou/powerup.cs 交叉比對（三者皆以非 0 為廢棄）。
        const feeders = (req.api_id_items ?? '').split(',').map(Number).filter(n => n > 0);
        // 素材艦種限定的任務（714〜719 等）要在移除餌艦前查艦種。
        const materialTypes = feeders
            .map(id => this.master.get(Number(this.ships.get(id)?.api_ship_id))?.stype)
            .filter((type): type is number => typeof type === 'number' && type > 0);
        this.removeShips(feeders, req.api_slot_dest_flag === '1', ts);
        // 任務只算 api_powerup_flag 為 1 的成功改修（poi quests-cross-slice.ts 與 KC3Kai Kcsapi.js 一致；
        // 本專案尚無失敗樣本）。
        if (Number(api?.api_powerup_flag) === 1) {
            this.bumpQuestProgress('modernization');
            this.countQuestFactory({ event: 'remodel_ship', amount: 1, materialTypes }, ts);
        }
    }

    private onReqKaisouSlotExchangeIndex(path: string, api: any, req: Record<string, string>, ts: number) {
        // 拖曳交換同艦兩個已裝備槽位（制空／艦載機換位的主要觸發路徑）。**已用真封包
        // 驗證**（samples/slot-exchange-index.json，三筆，含互為逆操作的一組
        // src/dst_idx=3/0 與 0/3）：請求為 api_id/api_src_idx/api_dst_idx（0-based，
        // 與 slotset 的 api_slot_idx 同慣例），回應的 api_ship_data 是**完整艦快照**
        // （與 api_port/port 單艦記錄同形，含 api_slot／api_onslot／hp／燃彈／cond／
        // 各項素質／api_sally_area 等），不是局部物件，故直接整艦 ingestShips 覆蓋，
        // 不必也不該手動拼湊挑選欄位。api_id 需與請求一致才採信，避免格式異常時
        // 誤植出一艘幽靈艦。
        const shipData = api?.api_ship_data;
        if (shipData && typeof shipData === 'object'
            && GameState.positiveId(shipData.api_id) === GameState.positiveId(req.api_id)) {
            this.ingestShips([shipData]);
        }
    }

    private onReqKaisouSlotset(path: string, api: any, req: Record<string, string>, ts: number) {
        // 一般裝備欄（0-3 番）。已用真實封包排除補強增設走這條的假設——現行版本
        // 補強增設是獨立端點 api_req_kaisou/slotset_ex（見下），這裡恆定收到有效 idx。
        const s = this.ships.get(Number(req.api_id));
        if (s) {
            const idx = GameState.slotIndex(req.api_slot_idx);
            const itemId = Number(req.api_item_id);   // -1 = 卸下
            if (idx != null && (itemId === -1 || GameState.positiveId(itemId) !== null) && Array.isArray(s.api_slot)
                && idx < s.api_slot.length) {
                const slots = [...s.api_slot];
                // 裝備到「目前是空格」的槽位時，遊戲會自動塞進當下第一個空槽，
                // req.api_slot_idx 只是使用者點擊當下的格位、不是最終落點——已用真封包
                // 驗證（samples/equip_slot.json + slot_to_port.json：全空裝艦點第三格
                // [idx=2]，回港快照證實實際落在 index 0）。換裝／替換既有裝備（目標格
                // 本身已有東西，非空格）不涉及遞補，idx 才是真正目標格，維持直接寫入。
                // 若 itemId 已在同一艘艦的另一格，則是同艦換位／拖曳的另一種請求形態，
                // 必須把來源格清成目標格原值，不能只寫目標格造成同一顆裝備被重複引用。
                const sourceIdx = itemId > 0
                    ? slots.findIndex(v => Number(v) === itemId) : -1;
                if (sourceIdx >= 0 && sourceIdx !== idx) {
                    const patch = { api_id: s.api_id, api_slot: slots,
                        api_onslot: Array.isArray(s.api_onslot) ? [...s.api_onslot] : s.api_onslot };
                    this.swapShipSlots(patch, sourceIdx, idx);
                    this.ingestShips(patch);
                    return;
                } else if (itemId > 0 && Number(slots[idx]) <= 0) {
                    const emptyIdx = slots.findIndex(v => Number(v) <= 0);
                    if (emptyIdx >= 0) slots[emptyIdx] = itemId;
                } else {
                    slots[idx] = itemId;
                }
                this.ingestShips({ api_id: s.api_id, api_slot: slots });
            }
        }
        // 現有真封包樣本的回應只有裸 api_result；請求投影已涵蓋已驗證的動作結果。
        // 不讀取未驗證的假想回應欄位，避免局部物件覆蓋完整艦船或裝備狀態。
    }

    private onReqMissionResult(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 遠征成功／大成功判定：api_clear_result（0=失敗、≥1=成功），與
        // EventProjector.archiveExpedition 讀取的是同一個已驗證欄位。提早回航
        // （return_instruction）不會走這個端點、故不會被誤算成一次成功。
        // 部分任務限定特定遠征任務 id（例：410/411限定「東京急行」系，見 quest-progress.ts
        // QUEST_ID_OVERRIDES）——missionId 與 EventProjector.archiveExpedition 同一支
        // lastMissionByDeck 查表（req.api_deck_id 兩者皆有，已用真實封包驗證）。
        if (Number(api?.api_clear_result ?? 0) >= 1) {
            const deckId = Number(req?.api_deck_id ?? 0);
            const missionId = this.lastMissionByDeck.get(deckId - 1);
            this.bumpQuestProgress('expedition', 1, { missionId });
            this.judgeQuestMission(missionId, ts);
        }
    }

    private onReqNyukyoStart(path: string, api: any, req: Record<string, string>, ts: number) {
        // 入渠任務以實際送出的入渠請求計數；高速修復同樣走此端點，仍保留原始
        // 動作事實，不從本機猜測遊戲是否因修理時間而另作判斷。
        this.bumpQuestProgress('dock');
        this.countQuestFactory({ event: 'repair', amount: 1 }, ts);
        // nyukyo/start 的回應本身不含修理時間；修復到全快所需的毫秒數
        // 記在艦船物件上（api_ship[].api_ndock_time）。用它算完成時刻，
        // 面板即可即時顯示入渠倒數，不必回母港。
        const shipId = Number(req.api_ship_id);
        const ship = this.ships.get(shipId);
        if (req.api_highspeed === '1') {
            // 高速修復（バケツ）：即時全快、不占入渠槽，cond 未滿 40 在此刻補到 40。
            this.useBucket();
            this.completeShipRepair(shipId, ts, true);
        } else {
            const idx = Number(req.api_ndock_id) - 1;
            const dock = this.ndockData[idx];
            if (dock) {
                dock.api_state = 1;
                dock.api_ship_id = shipId;
                // 使用 reducer 收到的事件時間：歷史重播／SW 恢復時必須以原始 event.ts
                // 計算，不能把完成時刻錯誤延到重播當下。未傳 ts 的 live 呼叫仍由
                // applyEvent 的預設值 Date.now() 維持既有行為。
                dock.api_complete_time = ts + Number(ship?.api_ndock_time ?? 0);
            }
        }
    }

    private onReqHokyuCharge(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 補給任務（例：「艦隊酒保祭り！受注中」的補給15回）每次 charge 請求
        // 算一次，不以實際補了幾艘或補了多少資源猜測次數。
        this.bumpQuestProgress('supply');
        this.countQuestFactory({ event: 'supply', amount: 1 }, ts);
        // 補給：即時更新艦船燃料/彈藥/艦載機，讓面板不必回母港就反應
        for (const s of api.api_ship ?? []) {
            const ship = this.ships.get(s.api_id);
            if (!ship) continue;
            ship.api_fuel = s.api_fuel;
            ship.api_bull = s.api_bull;
            if (s.api_onslot) ship.api_onslot = s.api_onslot;
        }
        // charge 回應的 api_material 只含前 4 項（燃/弾/鋼/ボ），
        // 直接覆蓋整個陣列會把桶/開/ネジ（index 5,6,7）抹成 undefined。
        // 故只就地更新回傳到的索引，其餘資材沿用母港封包的值。
        // （元素可能是數字或 {api_value} 物件，兩者都相容）
        if (Array.isArray(api.api_material)) {
            api.api_material.forEach((m: any, i: number) => {
                this.materials[i] = typeof m === 'number' ? m : m.api_value;
            });
        }
    }

    private onReqNyukyoSpeedchange(path: string, api: any, req: Record<string, string>, ts: number) {
        // 入渠途中用高速修復材：當下完成。回應不帶資料，請求的 api_ndock_id 是 1 起算的入渠槽編號
        // （無本專案樣本；依 KC3Kai src/library/modules/Kcsapi.js 與 ElectronicObserver
        // Observer/kcsapi/api_req_nyukyo/speedchange.cs、Data/DockData.cs 的解析交叉比對）。
        // 找不到該槽或槽內沒有艦時不動作，等母港封包校正。
        const dockId = Number(req.api_ndock_id);
        if (dockId > 0) this.useBucket();
        const dock = this.ndockData.find((d: any) => Number(d?.api_id) === dockId);
        const shipId = Number(dock?.api_ship_id);
        if (dock && dock.api_state === 1 && shipId > 0) {
            this.completeShipRepair(shipId, ts, true);
            dock.api_state = 0;
            dock.api_ship_id = 0;
            dock.api_complete_time = 0;
        }
        // ── 基地航空隊 ──────────────────────────────
    }

    private onGetMemberBaseAirCorps(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        this.airBases.clear();
        this.airBaseCondAsOf.clear();
        this.airBaseCondMinRate.clear();
        if (Array.isArray(api)) {
            for (const ab of api) {
                const key = airBaseKey({ areaId: ab.api_area_id, rid: ab.api_rid });
                this.airBases.set(key, ab);
                this.markAirBaseCondObserved(key, ts);
            }
        }
    }

    private onGetMemberMapinfo(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        if (api?.api_air_base && Array.isArray(api.api_air_base)) {
            for (const ab of api.api_air_base) {
                const key = airBaseKey({ areaId: ab.api_area_id, rid: ab.api_rid });
                this.airBases.set(key, ab);
                this.markAirBaseCondObserved(key, ts);
            }
        }
        // 基地整備為「海域」層級，不在 api_air_base 個別航空隊物件上。資料缺席時保留
        // 既有觀測值：mapinfo 的完整性尚未有本專案真封包佐證，不能把缺席誤作 Lv.0。
        if (Array.isArray(api?.api_air_base_expanded_info)) {
            for (const info of api.api_air_base_expanded_info) {
                const areaId = Number(info?.api_area_id);
                const level = Number(info?.api_maintenance_level);
                if (Number.isSafeInteger(areaId) && areaId > 0
                    && Number.isSafeInteger(level) && level >= 0) {
                    this.airBaseMaintenanceLevels.set(areaId, level);
                }
            }
        }
        // 關卡進度：已用真實封包驗證（見 MapGaugeView 註解、samples/6-5-mapinfo.json）。
        const mapList = api?.api_map_info;
        if (Array.isArray(mapList)) {
            for (const m of mapList) {
                if (!m?.api_id) continue;
                const ev = m.api_eventmap;
                const previous = this.mapGauges.get(m.api_id);
                // mapinfo 不是固定欄位集合：活動圖在部分更新／已攻略狀態可能省略
                // api_selected_rank。欄位缺席不代表未選難度，必須保留上一筆已驗證值；
                // 只有封包明示 0 才清成「未選」。
                const hasSelectedRank = !!ev && typeof ev === 'object'
                    && Object.prototype.hasOwnProperty.call(ev, 'api_selected_rank');
                const selectedRank = positiveRank(ev?.api_selected_rank)
                    ?? (hasSelectedRank ? 0 : previous?.selectedRank ?? 0);
                const gaugeNum = rawGaugeNum(m?.api_gauge_num)
                    ?? rawGaugeNum(ev?.api_gauge_num)
                    ?? previous?.gaugeNum;
                const gaugeTypeValue = Number(m.api_gauge_type);
                const gaugeType = Number.isSafeInteger(gaugeTypeValue) && gaugeTypeValue >= 0
                    ? gaugeTypeValue : previous?.gaugeType ?? 0;
                const hasCleared = Object.prototype.hasOwnProperty.call(m, 'api_cleared');
                const cleared = hasCleared
                    ? (m.api_cleared === '1' || m.api_cleared === 1)
                    : (previous?.cleared ?? false);
                const nowValue = Number(ev?.api_now_maphp);
                const maxValue = Number(ev?.api_max_maphp);
                const nowHp = Number.isSafeInteger(nowValue) && nowValue >= 0
                    ? nowValue : previous?.nowHp ?? 0;
                const maxHp = Number.isSafeInteger(maxValue) && maxValue > 0
                    ? maxValue : previous?.maxHp ?? 0;
                // mapinfo 可能在換難度／血條後先於出擊到達；只切換目前快取。
                // `api_gauge_num` 只當血條身分鍵，不解讀其數字。
                const fullGaugeReset = !!previous && previous.nowHp < previous.maxHp
                    && maxHp > 0 && nowHp === maxHp;
                const identityChanged = !!previous && (previous.selectedRank !== selectedRank
                    || previous.gaugeType !== gaugeType
                    || previous.gaugeNum !== gaugeNum
                    || (previous.cleared && !cleared));
                if (identityChanged || fullGaugeReset) {
                    this.clearMapBossHp(m.api_id, fullGaugeReset && !identityChanged
                        && previous?.gaugeNum === gaugeNum);
                }
                this.setServerMapGauge(m.api_id, {
                    cleared,
                    gaugeType,
                    defeatCount: m.api_defeat_count ?? 0,
                    requiredDefeatCount: m.api_required_defeat_count ?? 0,
                    nowHp,
                    maxHp,
                    selectedRank,
                    ...(gaugeNum === undefined ? {} : { gaugeNum }),
                });
                this.syncMapBossHp(m.api_id);
            }
        }
    }

    private onReqAirCorpsSetPlane(path: string, api: any, req: Record<string, string>, ts: number) {
        // api 回應包含更新後的 api_plane_info + api_distance
        const keys = this.resolveAirBaseKeys(req);
        const key = keys.length === 1 ? keys[0]!.key : undefined;
        const ab = key ? this.airBases.get(key) : undefined;
        if (ab && key && api) {
            if (api.api_plane_info) {
                ab.api_plane_info = mergeSquadrons(ab.api_plane_info, api.api_plane_info);
                this.markAirBaseCondObserved(key, ts);
            }
            if (api.api_distance) ab.api_distance = api.api_distance;
        } else {
            // 同 supply 分支：解不出唯一基地（api_base_id 逗號分隔、或 api_area_id 缺席
            // 且 rid 撞號）時**不猜**，但一定要留下痕跡——靜默 no-op 正是 2026-08-04
            // 「面板一直顯示補給前機數」那個 bug 難查的原因，這條路徑會讓中隊配置
            // 停在變更前而 console 一片乾淨。
            console.warn('[Fleet Chronometer] 基地航空隊配置變更無法套用，面板中隊可能停在變更前',
                { req, bases: keys, hasPlaneInfo: !!api?.api_plane_info });
        }
    }

    private onReqAirCorpsSetAction(path: string, api: any, req: Record<string, string>, ts: number) {
        // set_action 可同時設定多個航空隊 (api_base_id=1,2 / api_action_kind=1,2)
        const actions = (req.api_action_kind ?? '').split(',');
        this.resolveAirBaseKeys(req).forEach(({ key, index: i }) => {
            const ab = this.airBases.get(key);
            if (!ab) return;
            ab.api_action_kind = Number(actions[i] ?? actions[0]);
            // 札一改，回復速度就變了。取「這段期間看過的最慢速度」作為推論依據
            // ——中途從休息改成出撃時，若還用現在的札回算，會把疲勞提早判定成回復。
            const prev = this.airBaseCondMinRate.get(key);
            const rate = lbasRecoveryRate(ab.api_action_kind);
            this.airBaseCondMinRate.set(key, prev == null ? rate : Math.min(prev, rate));
        });
    }

    private onReqAirCorpsSupply(path: string, api: any, req: Record<string, string>, ts: number) {
        // 補給後的機數只能從這裡更新——戰鬥封包不帶 api_count，下一次 base_air_corps／
        // mapinfo 才會校正。這裡漏掉就等於面板一直顯示補給前的機數。
        // 補給後的資材餘額（samples/air-corps-supply.json 實測：只送燃料與鋁土，
        // 那正是配置飛機會消耗的兩項）。只就地更新這兩格，其餘沿用母港封包
        // ——同 api_req_hokyu/charge 的既定寫法，絕不整批覆蓋 materials。
        // 資源紀錄（db.resources）不受影響：那條路徑只認帶完整八項的封包。
        if (Number.isFinite(api?.api_after_fuel)) this.materials[0] = api.api_after_fuel;
        if (Number.isFinite(api?.api_after_bauxite)) this.materials[3] = api.api_after_bauxite;
        const keys = this.resolveAirBaseKeys(req);
        if (keys.length === 1 && api?.api_plane_info) {
            const key = keys[0]!.key;
            const ab = this.airBases.get(key);
            if (ab) {
                ab.api_plane_info = mergeSquadrons(ab.api_plane_info, api.api_plane_info);
                this.markAirBaseCondObserved(key, ts);
            }
        } else {
            // 多個基地一次補給時，無法確定回應的 api_plane_info 各屬哪一個基地
            // （沒有樣本，squadron id 在各基地內都是 1–4，硬分會分錯）；查不到基地
            // 亦同。兩種情況都**不猜**，但要留下痕跡——靜默失敗正是這個 bug 難查的原因。
            console.warn('[Fleet Chronometer] 基地航空隊補給無法套用，面板機數可能停在補給前',
                { req, bases: keys, hasPlaneInfo: !!api?.api_plane_info });
        }
    }

    private onReqSortieBattle(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        try {
            // 遊撃部隊的戰鬥封包本身會明示 api_deck_id（本次第3艦隊七船封包實證）。
            // currentSortieFleetId 是 map/start 時的快照；面板中途開啟、歷史事件裁剪或
            // 狀態不完整時，不能讓它的預設第1艦隊把這場戰鬥的 HP 寫到錯誤艦隊。
            // 僅接受 1–4 且目前確有該編成的值，缺席仍沿用 map/start 的既有狀態。
            const battleDeckId = Number(api?.api_deck_id);
            const battleDeckIdx = battleDeckId - 1;
            if (Number.isInteger(battleDeckIdx) && battleDeckIdx >= 0
                && battleDeckIdx < this.decks.length && this.decks[battleDeckIdx]) {
                this.currentSortieFleetId = battleDeckIdx;
                if (!path.startsWith('api_req_practice/') && battleDeckIdx !== this.sortieFleetDeckIdx) {
                    this.sortieFleetMismatch = true;
                }
            }
            const isNightOnly = path.includes('sp_midnight');
            // `night_to_day` 是完整的「夜戰起始＋日戰收尾」封包：雖然名稱沒有
            // midnight，KC3Kai／poi 都把它當夜戰流程處理，且其中的 api_n_hougeki*
            // 不能遺失。它已自帶整場 HP，不能再和前一則白天封包重放一次。
            const isNightToDay = path.endsWith('/night_to_day') || path.endsWith('/ec_night_to_day');
            const isNight = path.includes('midnight') || isNightToDay;
            // 夜轉日的資材消耗規則沒有在本專案驗證；先維持原本將該端點視為
            // 普通日戰的消耗路徑，僅把它納入夜戰資料解析，不自行推算雙階段費用。
            const isNightContinuation = isNight && !isNightToDay;
            // 演習「挑戰次數」在晝戰當下就算一次，不必等結果——夜戰接續是同一場
            // 演習的延續，不會重複觸發 api_req_practice/battle。
            if (path === 'api_req_practice/battle') {
                this.bumpQuestProgress('practiceAttempt');
                // 打完當輪最後一場通常不會再開清單；開戰即扣一場，下一份清單到達時以清單為準。
                // 對手以敵旗艦對清單的 api_enemy_flag_ship：演習夜戰樣本 api_ship_ke[0]＝369 對清單對手 1，
                // 結算樣本 api_ship_id[0] 亦對得上（samples/README.md）。同旗艦有兩位未交戰對手時不猜。
                const flagship = Array.isArray(api?.api_ship_ke) ? Number(api.api_ship_ke[0]) : NaN;
                const candidates = (this.practiceList?.opponents ?? [])
                    .map((o, i) => ({ o, i }))
                    .filter(({ o }) => o.flagship === flagship && o.state === 0 && !o.fought);
                const opponent = candidates.length === 1 ? candidates[0].i : null;
                if (this.practiceList) {
                    if (opponent === null) this.practiceList.battlesSince++;
                    else this.practiceList.opponents[opponent].fought = true;
                }
                this.practiceBattle = { opponent };
                const practiceDeck = [Number(api?.api_deck_id), Number(req?.api_deck_id)]
                    .find(id => Number.isInteger(id) && id >= 1 && id <= this.decks.length && this.decks[id - 1]);
                this.practiceFleetDeck = practiceDeck ?? null;
                this.practiceFleetMasters = practiceDeck === undefined ? null
                    : this.deckMasters(practiceDeck - 1);
                // 回應缺 api_deck_id 時，血量寫回也要跟著 req 的艦隊，不能落到第 1 艦隊。
                if (practiceDeck !== undefined) this.currentSortieFleetId = practiceDeck - 1;
                // 下面的 applyBattleHp 會把演習血量寫進 this.ships；先記下實際血量。
                this.practiceRealHp = new Map();
                for (const id of practiceDeck === undefined ? [] : this.decks[practiceDeck - 1].api_ship ?? []) {
                    const ship = this.ships.get(id);
                    if (id > 0 && ship) this.practiceRealHp.set(id, Number(ship.api_nowhp));
                }
            }

            // 演習不發動損管（不會轟沈）：不把損管交給解析器，也就不會誤標女神回復或已消耗。
            const playerDamecons = path.startsWith('api_req_practice/')
                ? { main: [], escort: [] }
                : this.getPlayerDamecons(api);
            // 退避艦的位置旗標（與 damecons 同序）：已退避者不列入大破警告與 rank。
            const escaped = this.getEscapedFlags(api);
            // 夜戰裝備是否發動需要出擊當下的 master id；只把目前出擊的主／隨伴
            // 位置送進純解析器，不能用 `fleets()` 的顯示 view 反推槽位。
            const gearRows = (deck: any): number[][] => (deck?.api_ship ?? [])
                .filter((id: number) => id > 0)
                .map((id: number) => {
                    const ship = this.ships.get(id);
                    const slots = [...(ship?.api_slot ?? []), ship?.api_slot_ex > 0 ? ship.api_slot_ex : -1];
                    return slots.map((slotId: number) => this.slotItems.get(slotId)?.mst ?? 0)
                        .filter((mst: number) => mst > 0);
                });
            const aaciShipRows = (deck: any): ({ id: number; masterId?: number } | null)[] =>
                (deck?.api_ship ?? []).map((id: number) => {
                    if (!(id > 0)) return null;
                    const ship = this.ships.get(id);
                    return {
                        id,
                        ...(ship?.api_ship_id > 0 ? { masterId: ship.api_ship_id } : {}),
                    };
                });
            const isAirRaid = path.includes('ld_airbattle') || path.includes('ld_shooting');
            const opts = {
                airRaid: isAirRaid,
                escapedMain: escaped.main,
                escapedEscort: escaped.escort,
                playerGearIds: {
                    main: gearRows(this.decks[this.currentSortieFleetId]),
                    escort: GameState.hasEscortFleet(api) && this.currentSortieFleetId === 0
                        ? gearRows(this.decks[1]) : [],
                },
                playerAaciShips: {
                    main: aaciShipRows(this.decks[this.currentSortieFleetId]),
                    escort: GameState.hasEscortFleet(api) && this.currentSortieFleetId === 0
                        ? aaciShipRows(this.decks[1]) : [],
                },
            };

            // 實際餵給 analyzeBattle 的損管狀態。**必須與 apiList 的第一包同一時刻**：
            // 夜戰接續是把晝戰整場重放一次，用當下重算的 playerDamecons 會讓晝戰已觸發
            // 損管的艦在重放時無損管可用 → 誤報轟沈（見 lastDayDamecons 宣告處）。
            let usedDamecons = playerDamecons;
            const previousBattleInfo = this.battleInfo;
            let analyzedPackets: any[] = [api];
            // Record daytime battle data for MVP prediction if needed
            if (isNightToDay) {
                this.battleSeq++;
                this.battleMissingDayStart = false;
                analyzedPackets = [api];
                this.battleInfo = analyzeBattle(analyzedPackets, usedDamecons, opts);
                // 夜轉日已是一個完整節點；不要把它留成下一則夜戰的白天基準。
                this.lastDayBattle = null;
                this.lastDayDamecons = null;
            } else if (!isNight) {
                this.battleSeq++;
                this.battleMissingDayStart = false;
                this.lastDayBattle = api;
                this.lastDayDamecons = playerDamecons;
                analyzedPackets = [api];
                this.battleInfo = analyzeBattle(analyzedPackets, usedDamecons, opts);
            } else if (this.lastDayBattle && isNight && !isNightOnly) {
                this.battleMissingDayStart = false;
                usedDamecons = this.lastDayDamecons ?? playerDamecons;
                analyzedPackets = [this.lastDayBattle, api];
                this.battleInfo = analyzeBattle(analyzedPackets, usedDamecons, opts);
            } else {
                this.battleSeq++;
                // 開幕夜戰點（sp_midnight）自帶整場起點；只有缺少晝戰的夜戰接續包才標記缺起點。
                this.battleMissingDayStart = !isNightOnly;
                analyzedPackets = [api];
                this.battleInfo = analyzeBattle(analyzedPackets, usedDamecons, opts);
            }
            if (this.battleInfo && isNight) {
                // 端點名稱本身已證實夜戰流程開始；即使該包沒有重送
                // api_midnight_flag／夜戰效果欄位，入口圖示仍須保留，並把白天上下文
                // 交給合併器補回，不讓 gauge／重播起點造成「陣形 ?」或整列消失。
                this.battleInfo = {
                    ...mergeNightBattleContext(this.battleInfo, isNightOnly ? null : previousBattleInfo, analyzedPackets, true),
                    midnightFlag: true,
                };
            }
            // 把戰鬥模擬後的 HP 寫回 this.ships，讓編成面板即時反映受損
            if (this.battleInfo?.resultFleets) {
                this.applyBattleHp(this.battleInfo.resultFleets);
                this.recordBattleHpDelta(api, isNightToDay ? 'nightToDay' : isNight ? 'night' : 'day');
                // 比對基準同樣要用餵進去的那一份（Set 皆為冪等，夜戰重放時重複標記同一艘
                // 不會有副作用）。
                this.markDameconConsumed(usedDamecons, this.battleInfo.resultFleets);
            }
            // 艦載機戰損（估算）：只累積、不當場寫回——戰鬥中要看的是這一場交戰時的
            // 制空值，結算才一併扣（見 pendingPlaneLoss／queuePlaneLoss）。
            this.queuePlaneLoss(api);
            // ── 依節點類型套用燃彈消耗率（日wiki「資材」頁實測值，2024/03 版）──
            // 每戰獨立計算、切捨（0<x<1 時進位為 1）；夜戰彈藥 = 晝彈×1.5 切り上げ。
            // 活動特殊點（PT 4/8・對潛空襲 12/6）無法純靠 path 區分，按普通處理；回港校正。
            let fuelRate: number, bullRate: number;
            let nightAmmoBoost = false;
            const map = this.sortieInfo;
            const atBoss = map ? isBossNode(map.nodes[map.nodes.length - 1]) : false;
            if (path.includes('ld_airbattle')) {
                // 空襲戰（單向）：6-4/6-5 = 4/8；其他（5-2/7-2/活動圖）= 6/4
                const is64or65 = map?.mapArea === 6 && (map.mapNo === 4 || map.mapNo === 5);
                fuelRate = is64or65 ? 0.04 : 0.06;
                bullRate = is64or65 ? 0.08 : 0.04;
            } else if (path.includes('ld_shooting')) {
                // 雷達射擊點（單艦隊／連合艦隊皆同，日wiki「資材」頁）：燃料 4%／彈藥 0%
                fuelRate = 0.04; bullRate = 0;
            } else if (path.includes('airbattle')) {       // 航空戰（雙向）
                fuelRate = 0.20; bullRate = 0.20;
            } else if (isNightOnly) {                      // 開幕夜戰點
                fuelRate = 0.10; bullRate = 0.10;
            } else if (isNightContinuation) {
                // 夜戰接續：燃料不追加；彈藥補到 ceil(晝彈×1.5)（差額在 applyConsumption 算）
                fuelRate = 0; bullRate = 0; nightAmmoBoost = true;
            } else {                                       // 普通水上晝戰
                fuelRate = 0.20; bullRate = 0.20;
                // 反潛點（敵主隊全為潛水艦）→ 8/0。
                // 例外仍 20/20：Boss 節點、4-1 D/4-3 C（wiki 明載的道中潛水例外）
                const eIds = this.battleInfo?.enemyIds ?? [];
                const allSubs = eIds.length > 0 && eIds.every(id => {
                    const st = this.master.get(id)?.stype ?? 0;
                    return st === 13 || st === 14;
                });
                const aswException = atBoss || (map?.mapArea === 4 && (map.mapNo === 1 || map.mapNo === 3));
                if (allSubs && !aswException) { fuelRate = 0.08; bullRate = 0; }
            }
            // 燃彈消耗延後到結算（battleresult）才寫回：出擊途中面板顯示的油彈維持戰前值，
            // 與遊戲戰鬥畫面一致（油彈餘量會影響戰鬥傷害，過早顯示會誤導）。此處只記錄待套用費率。
            this.pendingConsumption.push({ fuelRate, bullRate, nightAmmoBoost, hasEscort: GameState.hasEscortFleet(api) });
            // 只有目前 gauge 的目標 Boss 節點可更新 baseHp。破甲路線回打舊階段 Boss
            // 時 api_event_id 仍是 5；若只用 atBoss，舊 Boss HP 會污染現行斬殺線。
            const currentNode = map?.nodes[map.nodes.length - 1];
            const atGaugeBoss = isGaugeBossNode(currentNode, map?.bossCellNo, (map?.mapArea ?? 0) >= 10);
            if (atGaugeBoss && map) {
                const bossHp = this.battleInfo?.resultFleets?.enemyMain?.[0]?.maxHp ?? 0;
                this.observeMapBossHp(map.mapArea, map.mapNo, bossHp);
            }
        } catch (e) {
            console.error("BattlePrediction Error", e);
        }
    }

    private onReqSortieBattleresult(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        const map = this.sortieInfo;
        const mapId = map ? map.mapArea * 10 + map.mapNo : null;
        const currentNode = map?.nodes[map.nodes.length - 1];
        const atGaugeBoss = isGaugeBossNode(currentNode, map?.bossCellNo, (map?.mapArea ?? 0) >= 10);
        const preBattleGauge = mapId !== null ? this.mapGauges.get(mapId) : undefined;
        const gaugeFields = parseBattleResultGaugeFields(api);
        const flagship = atGaugeBoss && this.battleInfo
            ? extractFlagshipOutcome(this.battleInfo.resultFleets, { missingDayStart: this.battleMissingDayStart })
            : {};
        const gaugeAtStart = atGaugeBoss ? map?.gaugeAtStart : undefined;

        if (this.battleInfo) {
            this.battleInfo.hasResult = true;
            this.battleInfo.drop = api.api_get_ship ? localizeShip(api.api_get_ship.api_ship_id, api.api_get_ship.api_ship_name) : null;
            // 是否為「打撈當下鎮守府沒有的船」：拆解、餵掉或轟沈後再撈到也算新船。
            // **在這裡判定而不是留給面板**：新船要等 api_port/port 才會進 this.ships，
            // 回港後再問就永遠答「已持有」。出擊紀錄照抄這個結論（SortieLogRow.dropNew）。
            const dropMst = api.api_get_ship ? Number(api.api_get_ship.api_ship_id) : undefined;
            const dropBase = this.baseShipId(dropMst);
            this.battleInfo.dropIsNew = api.api_get_ship
                ? !this.ownsShip(dropMst) && !(dropBase != null && this.sortieDropBases.has(dropBase))
                : false;
            if (dropBase != null) this.sortieDropBases.add(dropBase);
            this.battleInfo.useItemDrops = battleResultUseItemDrops(api);
            if (api.api_win_rank) this.battleInfo.rank = api.api_win_rank;

            // 先用戰前量表完成斬殺判定並寫入 battleInfo，之後才更新 mapGauges，
            // 確保擊破數式等條件不讀到戰後值，且 EventProjector 照抄即可。
            if (flagship.flagshipSunk !== undefined) this.battleInfo.flagshipSunk = flagship.flagshipSunk;
            if (flagship.flagshipDamage !== undefined) this.battleInfo.flagshipDamage = flagship.flagshipDamage;
            if (gaugeAtStart) this.battleInfo.gaugeAtStart = { ...gaugeAtStart };
            if (gaugeFields.exmapRate !== undefined) this.battleInfo.exmapRate = gaugeFields.exmapRate;
            if (gaugeFields.firstClear !== undefined) this.battleInfo.firstClear = gaugeFields.firstClear;
            if (gaugeFields.landing) this.battleInfo.landing = { ...gaugeFields.landing };
            if (evaluateBattleGaugeClear({
                gauge: preBattleGauge,
                atGaugeBoss,
                gaugeAtStart,
                flagshipSunk: flagship.flagshipSunk,
                flagshipDamage: flagship.flagshipDamage,
                exmapRate: gaugeFields.exmapRate,
                landing: gaugeFields.landing,
            })) {
                this.battleInfo.cleared = true;
                this.battleInfo.clearedBy = 'battle';
            }
        }
        if (mapId !== null && preBattleGauge) {
            const postBattleGauge = computePostBattleGauge(preBattleGauge, {
                atGaugeBoss,
                gaugeAtStart,
                flagshipSunk: flagship.flagshipSunk,
                flagshipDamage: flagship.flagshipDamage,
                exmapRate: gaugeFields.exmapRate,
                landing: gaugeFields.landing,
            });
            if (postBattleGauge && postBattleGauge !== preBattleGauge) {
                this.mapGauges.set(mapId, postBattleGauge);
            }
        }
        // 出擊戰鬥任務（見 quest-progress.ts QUEST_ID_OVERRIDES）。多數任務任意海域/節點
        // 皆可（201/210/216 等），少數限定海域＋boss＋rank 門檻（226/229/241/242/243/
        // 261/265）——這批的過濾條件存在 questProgress 各自的 area/bossOnly/minRank
        // 欄位，bumpQuestProgress() 內部判斷，這裡只需照實提供這次結算的上下文。
        // battleEngage 不論勝敗、每次結算就算一次（例：任務210「10回邀撃」）；
        // battleWin 只在 rank 達到門檻（預設 S/A/B，個別任務可能收窄到 A 或 S）才算。
        const battleCtx = {
            area: mapId ?? undefined,
            boss: map ? isBossNode(currentNode) : false,
            rank: api?.api_win_rank,
        };
        this.judgeQuestBattle(map, api?.api_win_rank, ts);
        this.bumpQuestProgress('battleEngage', 1, battleCtx);
        this.bumpQuestProgress('battleWin', 1, battleCtx);
        // 結算畫面（顯示 rank+掉落）才一併套用本節點各戰累積的燃彈消耗，寫回 this.ships。
        for (const c of this.pendingConsumption) this.applyConsumption(c.fuelRate, c.bullRate, c.nightAmmoBoost, c.hasEscort);
        this.pendingConsumption = [];
        // 艦載機戰損同樣延到結算才寫回，理由與燃彈相同（見 pendingPlaneLoss）。
        // 逐段套用：分攤按各格當下搭載數的比例算，一段一段來才與實際順序一致。
        for (const lost of this.pendingPlaneLoss) this.spreadPlaneLoss(lost);
        this.pendingPlaneLoss = [];
        // 応急修理女神：HP 全快（battle.ts 已寫回）＋燃彈全快。放在消耗之後才不會被
        // 這一節點的燃彈消耗再扣一次。
        this.restoreGoddessSupply();
        // 退避位置：結算畫面先給選項，玩家按 goback_port 才算數（見 parseEscapeIdx）。
        this.pendingEscape = GameState.parseEscapeIdx(api?.api_escape);
    }

    private onGobackPort(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        this.clearBattleHpDelta();
        // 艦隊司令部施設的退避（KC3Kai 同：取各陣列 [0]）。解不出就不標。
        for (const at of this.pendingEscape ? this.resolveEscape(this.pendingEscape) : []) {
            this.escapedShipIds.add(at.id);
            // 同步標記戰鬥檢視上的同一格，讓下面的大破警告重算看得到這艘已離隊。
            // 隊別與隊內索引直接沿用 shipAtSortiePos 解出來的結果（不在這裡重推一次
            // 連合／索引規則），且只處理它解得出 id 的位置，兩邊不會各自漂移。
            const views = at.escort
                ? this.battleInfo?.resultFleets?.playerEscort
                : this.battleInfo?.resultFleets?.playerMain;
            const view = views?.[at.index];
            if (view) view.escaped = true;
            // 退避的代價（大破艦與護衛艦皆同，使用者提供之遊戲設定、非封包驗證）：
            // 燃料歸 0、cond 一律變成 22（不論退避前是多少）。回港時另有 cond-15
            // ＝合計 7，那一段由 api_port/port 的實數覆蓋，此處不模擬。
            const s = this.ships.get(at.id);
            if (s) { s.api_fuel = 0; s.api_cond = 22; }
        }
        this.pendingEscape = null;
        // **退避後按剩下的船重算大破警告**：退避的意義就是「讓剩下的船繼續進擊」，
        // 退掉唯一那艘大破艦之後還掛著警告，等於叫玩家別做他剛剛才做完的事。
        // 這裡沒有新的戰鬥封包會觸發重算，故必須在這條路徑自己算一次。
        if (this.battleInfo?.resultFleets) {
            Object.assign(this.battleInfo, taihaFlags(this.battleInfo.resultFleets));
        }
    }

    private onReqPracticeBattleResult(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 演習結果端點：路徑名稱依社群工具（poi/KC3Kai）慣例推定，本專案尚無真封包樣本
        // 驗證（見 AGENTS.md 硬約束 8）。rank S/A/B 判定「勝利」同樣是社群慣例、非本專案
        // 逐一驗證過的封包事實——只用於「演習N回勝利」這類任務的粗略計數，不影響戰鬥
        // 預測主邏輯，錯了也只會讓進度多算/少算一次，不會誤導大破等安全相關判斷。
        if (this.battleInfo) {
            this.battleInfo.hasResult = true;
            if (api?.api_win_rank) this.battleInfo.rank = api.api_win_rank;
        }
        const practiceOpponent = this.practiceBattle?.opponent;
        if (practiceOpponent != null && this.practiceList && typeof api?.api_win_rank === 'string') {
            this.practiceList.opponents[practiceOpponent].localRank = api.api_win_rank;
        }
        if (['S', 'A', 'B'].includes(api?.api_win_rank)) this.bumpQuestProgress('practiceWin');
        this.judgeQuestPractice(api?.api_win_rank, ts);
        this.practiceFleetMasters = null;
        this.practiceFleetDeck = null;
        // 演習不消耗實際燃彈（遊戲機制），故不呼叫 applyConsumption；但演習戰鬥分支
        // 一樣會把費率 push 進 pendingConsumption（與正式出擊共用同一段計算），這裡若不清空
        // 就會在陣列裡留下不會被套用的殘留項——目前僅因 api_req_map/start 無條件重置才不
        // 會誤扣，但那個防護不屬於這段程式碼本身保證，故仍在此明確清空。
        this.pendingConsumption = [];
        // 演習同樣不消耗艦載機，累積的損失一併丟棄（理由同上）。
        this.pendingPlaneLoss = [];
    }

    // 幫所有「正在追蹤且種類相符」的任務進度 +1（封頂於 target，避免超額顯示）。
    // 一次動作可能同時符合多個任務（例：同天有兩個「遠征N回」任務），故一律全數命中。
    // ctx 帶這次動作的上下文（海域/boss/rank/遠征任務id），只有任務本身設定了對應過濾條件
    // （area/bossOnly/minRank/missionIds）才會用來篩選；沒設定的任務維持無條件累加，行為
    // 與擴充過濾條件前完全相同。
    private bumpQuestProgress(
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

    /**
     * 任務條件的艦娘比對集合：自身＋所有改造前身（api_aftershipid 反向圖與 api_mst_shipupgrade）。
     * 條件表的 id 表示「此改造階段以後」，艦隊中的艦只要集合含該 id 就算。可逆改裝會成環，故用走訪。
     */
    shipCountsAs(masterId: number): number[] {
        const cached = this.shipCountsAsCache.get(masterId);
        if (cached) return cached;
        const seen = new Set<number>([masterId]);
        const stack = [masterId];
        while (stack.length) {
            const cur = stack.pop()!;
            const preds = [...(this.remodelPrev.get(cur) ?? []), ...(this.upgradeOriginal.has(cur) ? [this.upgradeOriginal.get(cur)!] : [])];
            for (const p of preds) {
                if (seen.has(p)) continue;
                seen.add(p);
                stack.push(p);
            }
        }
        const result = [...seen];
        this.shipCountsAsCache.set(masterId, result);
        return result;
    }

    /** 艦隊（0 起算）目前編成的 master id，依編成順序。無任何已佔用槽位或任一槽位查不到有效艦娘資料時為 null。 */
    private deckMasters(deckIdx: number): number[] | null {
        const occupied = ((this.decks[deckIdx]?.api_ship ?? []) as number[]).filter(id => id > 0);
        if (!occupied.length) return null;
        const masters: number[] = [];
        for (const id of occupied) {
            const mst = Number(this.ships.get(id)?.api_ship_id);
            if (!Number.isSafeInteger(mst) || mst <= 0) return null;
            masters.push(mst);
        }
        return masters;
    }

    /** 任務判定用的出擊艦隊；沒有出擊編成或戰鬥封包的艦隊與出擊時不同時為 null（艦隊不可考）。 */
    private questSortieFleet(): number[] | null {
        return this.sortieFleetMismatch || !this.sortieFleetMasters?.length ? null : this.sortieFleetMasters;
    }

    private fleetFacts(masters: readonly number[], deck?: number | null): FleetFacts {
        return {
            countsAs: masters.map(id => this.shipCountsAs(id)),
            stype: masters.map(id => this.master.get(id)?.stype ?? -1),
            ctype: masters.map(id => this.master.get(id)?.ctype ?? -1),
            ...(deck !== undefined ? { deck } : {}),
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
        // 裝備準備類：計數已滿而伺服器未達成是正常的（尚待裝備、持有條件或伺服器確認），
        // 採獨立 pendingPrep 狀態：不判多算，亦不構成 isVerified() 的驗證證據。
        const prepExtra = this.questPrepHasExtra(no);
        record.server.push({
            ts, flag, done,
            local: local?.count ?? null,
            target: local?.target ?? null,
            status: !local ? null
                : prepExtra && !done && local.count >= local.target ? 'pendingPrep'
                    : compareWithServer(local.count, local.target, flag, done, local.single && !prepExtra, no),
        });
        if (record.server.length > QUEST_SERVER_CAP) record.server.splice(0, record.server.length - QUEST_SERVER_CAP);
    }

    /** 文字級規則：只在沒有條件表與 questProgress 時才從說明文字抽，且需帶「出撃」。 */
    private questTextRule(no: number, record: QuestTrackRecord): TextRule | null {
        if (record.textRule !== undefined) return record.textRule;
        if (this.questGoal(no) || this.questProgress.has(no) || !record.detail.includes('出撃') || !this.master.size) return null;
        const mapNames = new Map<string, string>();
        for (const info of this.masterMapInfo.values()) {
            if (info.area > 0 && info.area < 10 && info.no > 0) mapNames.set(`${info.area}-${info.no}`, info.name);
        }
        const shipIdsByName = new Map<string, number[]>();
        for (const [id, ship] of this.master) {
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
    private countQuestSally(ts: number): void {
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
    private judgeQuestReach(map: SortieInfoView, node: SortieNode, ts: number): void {
        const maparea = map.mapArea * 10 + map.mapNo;
        const mapKey = `${map.mapArea}-${map.mapNo}`;
        const masters = this.questSortieFleet();
        const deck = this.sortieFleetDeckIdx >= 0 ? this.sortieFleetDeckIdx + 1 : null;
        const fleet = masters ? this.fleetFacts(masters, deck) : null;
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
    private judgeQuestPractice(rank: string | undefined, ts: number): void {
        const fleet = this.practiceFleetMasters?.length
            ? this.fleetFacts(this.practiceFleetMasters, this.practiceFleetDeck) : null;
        for (const [no, record] of this.questTracking) {
            if (this.quests.get(no)?.done) continue;
            const def = this.activeGoal(no, record, ts);
            if (!def) continue;
            const result = judgePracticeGoals(def, record.goalCounts!, rank, fleet);
            if (!result) continue;
            this.addGoalCounts(def, record, result.counted.map(index => [index, 1] as [number, number]));
            this.pushJudgement(record, {
                ts, map: '', nodeLetter: null, boss: false, rank: rank ?? '',
                flagship: this.practiceFleetMasters?.[0] ?? null, counted: result.counted.length > 0,
                practice: true, reason: result.reason,
            });
        }
    }

    /** 工廠、補給入渠與近代化改修：只累加條件表的對應子目標，不記判定紀錄（沒有海域與評價可對照）。 */
    private countQuestFactory(facts: FactoryFacts, ts: number): void {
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

    private prepFleet(deckIdx: number): PrepFleet {
        const ships = ((this.decks[deckIdx]?.api_ship ?? []) as number[])
            .filter(id => id > 0).map(id => this.ships.get(id)).filter((ship): ship is any => !!ship);
        const masters = ships.map(ship => Number(ship.api_ship_id));
        return {
            countsAs: masters.map(id => this.shipCountsAs(id)),
            stype: masters.map(id => this.master.get(id)?.stype ?? -1),
            ctype: masters.map(id => this.master.get(id)?.ctype ?? -1),
            lv: ships.map(ship => Number(ship.api_lv) || 0),
            soku: ships.map(ship => Number(ship.api_soku) || 0),
        };
    }

    /** 任務達成條件用的目前鎮守府狀態。未裝備＝不在任何艦上、也不在基地航空隊。 */
    private prepFacts(): PrepFacts {
        const equipped = new Set<number>();
        for (const ship of this.ships.values()) {
            for (const id of [...(ship.api_slot ?? []), ship.api_slot_ex]) if (Number(id) > 0) equipped.add(Number(id));
        }
        for (const base of this.airBases.values()) {
            for (const plane of base?.api_plane_info ?? []) if (Number(plane?.api_slotid) > 0) equipped.add(Number(plane.api_slotid));
        }
        const flagship = this.ships.get(Number(this.decks[0]?.api_ship?.[0]));
        const exId = Number(flagship?.api_slot_ex);
        const exItem = exId > 0 ? this.slotItems.get(exId) : undefined;
        const secretaryExSlot: PrepFacts['secretaryExSlot'] = !(exId > 0) ? null
            : exItem ? { mst: exItem.mst, level: exItem.level, alv: exItem.alv, locked: exItem.locked } : 'unknown';
        return {
            fleets: [0, 1, 2, 3].map(index => this.prepFleet(index)),
            secretarySlots: ((flagship?.api_slot ?? []) as number[]).map(id => {
                const item = Number(id) > 0 ? this.slotItems.get(Number(id)) : undefined;
                return item ? { mst: item.mst, level: item.level, alv: item.alv, locked: item.locked } : null;
            }),
            secretaryExSlot,
            freeGears: this.slotItemInventoryKnown
                ? [...this.slotItems].filter(([id]) => !equipped.has(id)).map(([, item]) => ({ mst: item.mst, level: item.level, alv: item.alv, locked: item.locked }))
                : null,
            materials: this.materials.length >= 8 ? this.materials : null,
            useItems: this.useItemCounts,
            furnitureCoins: this.furnitureCoins,
            mapCleared: id => this.mapGauges.get(id)?.cleared ?? null,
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
                if (['flag', 'second', 'ships'].includes(check.kind)) ships[id] ??= localizeShip(id, this.master.get(id)?.name);
                else if (['flagClass', 'classes', 'classesMax'].includes(check.kind)) classes[id] ??= this.classRepresentative(id);
                else if (check.kind === 'slot' || check.kind === 'hold') gears[id] ??= localizeGear(id, this.masterGears.get(id)?.name);
            }
        }
        return { kind: prep.kind, ready, fleet: result.fleet, anyFleet: prep.fleet === 'any', gate: !!prep.gate, checks: result.checks, names: { ships, classes, gears } };
    }

    /** 該艦級中図鑑番号最小的艦娘（id < 1500 為艦娘，其餘為深海）。 */
    private classRepresentativeEntry(ctype: number): [number, number] | null {
        if (!ctype || ctype <= 0) return null;
        let best: [number, number] | null = null;
        for (const [id, ship] of this.master) {
            if (id >= 1500 || ship.ctype !== ctype || !(ship.sortno! > 0)) continue;
            if (!best || ship.sortno! < best[1]) best = [id, ship.sortno!];
        }
        return best;
    }

    /** 艦級的代表艦名（未收錄艦型的顯示退路與任務艦型條件共用）。 */
    classRepresentative(ctype: number): string {
        const best = this.classRepresentativeEntry(ctype);
        return best ? localizeShip(best[0], this.master.get(best[0])?.name) : `#${ctype}`;
    }

    /** 艦級代表艦的 master id（艦型搜尋用它的三語名稱與讀音；不可考為 null）。 */
    classRepresentativeId(ctype: number): number | null {
        return this.classRepresentativeEntry(ctype)?.[0] ?? null;
    }

    /** 艦級中最小図鑑番号（供三語一致的艦型排序使用；不可考為 null）。 */
    classMinBookNo(ctype: number): number | null {
        return this.classRepresentativeEntry(ctype)?.[1] ?? null;
    }

    /** 遠征成功：只看條件表的遠征子目標；不相關的遠征不記錄。 */
    private judgeQuestMission(missionId: number | undefined, ts: number): void {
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
        const info = this.battleInfo;
        const fleets = info?.resultFleets;
        if (!info || !fleets) return [];
        const pairs: [number | undefined, { hp: number } | undefined][] = [
            ...fleets.enemyMain.map((ship, index) => [info.enemyIds?.[index], ship] as [number | undefined, { hp: number }]),
            ...fleets.enemyEscort.map((ship, index) => [info.enemyIdsEscort?.[index], ship] as [number | undefined, { hp: number }]),
        ];
        return pairs.flatMap(([id, ship]) => id && ship && ship.hp <= 0 ? [this.master.get(id)?.stype ?? -1] : []);
    }

    /**
     * 戰鬥結算：條件表、questProgress 的戰鬥類目標或文字級規則各自記錄判定。
     * 沒有出擊資訊（map/start 已被裁剪）時海域與節點不可考：不限海域的子目標照常計入，限定者不計。
     */
    private judgeQuestBattle(map: SortieInfoView | null, rank: string | undefined, ts: number): void {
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
        const sortieDeck = this.sortieFleetDeckIdx >= 0 ? this.sortieFleetDeckIdx + 1 : null;
        const fleet = masters ? this.fleetFacts(masters, sortieDeck) : null;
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
                missions: sub.missionId ? sub.missionId.map(id => ({ id, name: this.masterMissions.get(id)?.name ?? `#${id}`, dispNo: this.masterMissions.get(id)?.dispNo ?? String(id) })) : null,
                ...(sub.slotitemType2 ? { gearTypes: sub.slotitemType2.map(id => localizeEquipmentType(id, this.masterEquipTypes.get(id) || `#${id}`)) } : {}),
                ...(sub.slotitemId ? { gears: sub.slotitemId.map(id => localizeGear(id, this.masterGears.get(id)?.name ?? `#${id}`)) } : {}),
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
        const masters = def ? this.deckMasters(0) : null;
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
                ships[id] ??= localizeShip(id, this.master.get(id)?.name);
            }
        }
        const classes: Record<number, string> = {};
        for (const check of allChecks) {
            if (!check.kind.endsWith('class')) continue;
            for (const ctype of check.ids) classes[ctype] = this.classRepresentative(ctype);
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
        const fleet = this.fleetFacts(masters, 1);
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
            shipNames[id] ??= localizeShip(id, this.master.get(id)?.name);
        }
        const missionNames: Record<number, string> = {};
        for (const item of record.judgements) {
            if (item.mission !== undefined) missionNames[item.mission] = this.masterMissions.get(item.mission)?.name ?? `#${item.mission}`;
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

    // 以回應帶的資材陣列更新庫存，回傳每項消耗差分（正值）。元素可能是數字或
    // {api_value} 物件（與 hokyu/charge 分支同容錯）；未帶該索引的項目沿用現值、差分記 0。
    // 資材尚未播種（未回過母港）時差分全 0，呼叫端自行以 req 配方補正。
    // 入渠用掉 1 個高速修復材。兩支入渠端點的回應都不帶餘額，下次母港封包才會校正；先扣，面板才不會
    // 停在用桶前的數字（KC3Kai src/library/modules/Kcsapi.js、ElectronicObserver
    // Observer/kcsapi/api_req_nyukyo/start.cs／speedchange.cs 都是當場扣 1）。餘額未知時不動。
    private useBucket() {
        if (typeof this.materials[5] === 'number') this.materials[5] = Math.max(0, this.materials[5] - 1);
    }

    private updateMaterials(list: any): number[] {
        const used = new Array(8).fill(0);
        if (!Array.isArray(list)) return used;
        list.forEach((m: any, i: number) => {
            const v = typeof m === 'number' ? m : m?.api_value;
            if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return;
            const idx = typeof m === 'object' && m !== null
                && Number.isInteger(m.api_id) && m.api_id >= 1 && m.api_id <= 8
                ? m.api_id - 1
                : i;
            if (idx < 0 || idx >= 8) return;
            const prev = this.materials[idx];
            if (typeof prev === 'number' && prev > v) used[idx] = prev - v;
            this.materials[idx] = v;
        });
        return used;
    }

    // 秘書艦（第一艦隊旗艦）master id：開發/建造/改修結果受其影響，工廠紀錄一併保存。
    private secretaryMst(): number {
        const sid = this.decks[0]?.api_ship?.[0];
        return sid > 0 ? this.ships.get(sid)?.api_ship_id ?? 0 : 0;
    }

    // 裝備 master id → 圖示 id（api_type[3]）。工廠分頁渲染開發結果/改修對象 chip 用
    // （gearOf 只吃裝備實例 id，開發失敗等情境沒有實例可查）。
    gearIconId(mst: number): number {
        return this.masterGears.get(mst)?.icon ?? 0;
    }

    /** 裝備 master id → 類別 id（api_type[2]）。 */
    gearCatId(mst: number): number {
        return this.masterGears.get(mst)?.cat ?? 0;
    }

    /** 裝備 master id → 圖鑑順序（api_sortno）。 */
    gearSortNo(mst: number): number {
        return this.masterGears.get(mst)?.sortNo ?? 0;
    }

    /** 裝備類別 id（api_type[2]）→ 當地語系裝備類別名稱。 */
    gearCatName(catId: number): string {
        return localizeEquipmentType(catId, this.masterEquipTypes.get(catId) ?? '');
    }

    // 把戰鬥模擬結果的 HP 寫回 this.ships（api_nowhp），供編成面板即時顯示受損。
    // resultFleets 的順序與出擊 deck 中「存在艦（id>0）」的順序一致。
    private applyBattleHp(f: BattleFleetView) {
        const write = (deck: any, ships: BattleShipView[]) => {
            if (!deck) return;
            const ids = deck.api_ship.filter((id: number) => id > 0);
            ids.forEach((id: number, i: number) => {
                // 退避艦已離開艦隊，血量停在退避當下——戰鬥封包若仍帶著它的位置，
                // 那個值不該覆蓋回來（位置本身仍要保留，否則整排索引會錯位）。
                if (this.escapedShipIds.has(id)) return;
                const s = this.ships.get(id);
                const bs = ships[i];
                if (s && bs) s.api_nowhp = Math.max(0, bs.hp);
            });
        };
        write(this.decks[this.currentSortieFleetId], f.playerMain);
        // 連合艦隊（出擊第1艦隊時）隨伴為第2艦隊。非連合出擊時封包沒有 *_combined 血量，
        // analyzeBattle 的 playerEscort 會是空陣列、write 自然不寫入任何一艘——
        // 這是第2艦隊不被誤動的保證，改動 playerEscort 語意前先看 hasEscortFleet 的說明。
        if (this.currentSortieFleetId === 0 && this.decks[1]) write(this.decks[1], f.playerEscort);
    }

    private clearBattleHpDelta() {
        this.battleHpStart.clear();
        this.battleHpPhase = null;
    }

    // 記錄本階段戰鬥開打時的起點 HP（取當下這一包封包本身的 api_f_nowhps／api_f_nowhps_combined）。
    // 夜戰接續一律先清空再覆寫，使晝戰受傷但夜戰未再被打的艦（含連合主隊，見 samples/61-3.json）
    // 自動解除扣血顯示；退避艦與扣血量 ≤ 0（含女神回復到起點以上）皆不記錄。
    private recordBattleHpDelta(api: any, phase: BattleHpPhase) {
        this.battleHpStart.clear();
        this.battleHpPhase = phase;
        const collect = (deck: any, nowhps: unknown) => {
            if (!deck || !Array.isArray(nowhps)) return;
            const ids = (deck.api_ship ?? []).filter((id: number) => id > 0);
            ids.forEach((id: number, i: number) => {
                if (this.escapedShipIds.has(id)) return;
                const startHp = Number(nowhps[i]);
                const ship = this.ships.get(id);
                const nowHp = ship ? Number(ship.api_nowhp) : NaN;
                if (Number.isFinite(startHp) && Number.isFinite(nowHp) && startHp > nowHp) {
                    this.battleHpStart.set(id, startHp);
                }
            });
        };
        collect(this.decks[this.currentSortieFleetId], api?.api_f_nowhps);
        if (this.currentSortieFleetId === 0 && this.decks[1] && GameState.hasEscortFleet(api)) {
            collect(this.decks[1], api?.api_f_nowhps_combined);
        }
        if (this.battleHpStart.size === 0) this.battleHpPhase = null;
    }

    /**
     * 出擊途中的艦載機戰損（**估算**，與燃彈估算同一個模式：途中封包不給實數 → 估算 →
     * 回港 `api_port/port` 以實數校正）。
     *
     * 為什麼只能估算（**封包契約的資訊限制**）：
     * wikiwiki「航空戰」明載制空戰損失是**逐格獨立亂數**——
     * `⌊｛搭載數 ×[A + 制空常數/4]｝/10⌋`（A＝0～制空常數/3 的亂數；確保時常數＝1），
     * 對空砲火段亦為逐攻擊機格的獨立判定（艦戰不受對空砲火）。遊戲先各自擲完再加總，
     * 戰鬥封包只吐整場合計（`api_stage1/2.api_f_lostcount`），**沒有任何逐格殘量欄位**
     * （已逐一檢查 samples/ 的 6-5 ec_battle 與 61-3／61-4／61-5）。因此「從合計反推
     * 哪一格掉幾架」資訊論上無解——不是樣本不夠，是封包根本沒帶那個資訊。重跑 wiki
     * 公式也救不了：要重現每一格的亂數與敵方對空分配，被動觀測做不到，且結果還會與
     * 封包已給定的合計打架。
     *
     * 分攤規則（與燃彈估算同層）：按各格**目前搭載數**的比例攤到參戰的艦載機格
     * （AIR_COMBAT_CATS），大數餘額法補足零頭，使**合計必定等於封包給的損失數**；單格
     * 不會扣成負數，扣不下的餘額順延給其他格。偵察機／對潛機不參戰故不分攤。已退避艦
     * 不分攤（已離開艦隊）。回港 `api_port/port` 以實數校正。
     *
     * `api_plane_from`（哪些艦放了飛機）刻意不使用：它的索引基準（連合艦隊時主隊／隨伴
     * 怎麼編號）沒有真封包佐證，讀錯會把損失整批攤到錯的艦上——寧可攤得平一點，也不要
     * 建立在沒驗證過的欄位語意上（見 AGENTS.md 硬約束 8）。
     */
    private queuePlaneLoss(api: any) {
        // 噴式強襲／航空戰／二巡航空戰各自結算。夜戰封包沒有這些欄位，故夜戰接續把
        // 晝戰重放給 analyzeBattle 時也不會重複扣（本方法只吃當下這一則封包）。
        for (const key of ['api_injection_kouku', 'api_kouku', 'api_kouku2']) {
            const ph = api?.[key];
            if (!ph) continue;
            const lost = Math.max(0, Math.floor(Number(ph.api_stage1?.api_f_lostcount) || 0))
                + Math.max(0, Math.floor(Number(ph.api_stage2?.api_f_lostcount) || 0));
            // **不當場扣**：扣了會讓編成的制空在交戰途中就往下掉，但戰鬥中要看的正是
            // 「這一場打的時候制空是多少」。與燃彈同一個 pattern（見 pendingConsumption）
            // ——戰鬥封包只累積，結算（battleresult）才一次寫回。逐段分開存而不先加總：
            // 分攤是按各格當下的搭載數比例算的，一段一段套才與實際發生順序一致。
            if (lost > 0) this.pendingPlaneLoss.push(lost);
        }
    }

    /** queuePlaneLoss 的分攤本體：把 `total` 架損失攤到出擊艦隊的參戰艦載機格上。 */
    private spreadPlaneLoss(total: number) {
        // 出擊的那一隊（連合時加上隨伴第2艦隊，基準同 applyConsumption）。
        const decks = [this.decks[this.currentSortieFleetId]];
        if (this.combinedFlag > 0 && this.currentSortieFleetId === 0 && this.decks[1]) decks.push(this.decks[1]);
        const slots: { ship: any; idx: number; gid: number; count: number }[] = [];
        for (const deck of decks) {
            for (const sid of deck?.api_ship ?? []) {
                if (sid <= 0 || this.escapedShipIds.has(sid)) continue;
                const s = this.ships.get(sid);
                if (!s || !Array.isArray(s.api_onslot)) continue;
                (s.api_slot ?? []).forEach((gid: number, idx: number) => {
                    const count = Number(s.api_onslot[idx]) || 0;
                    if (gid <= 0 || count <= 0) return;
                    const cat = this.masterGears.get(this.slotItems.get(gid)?.mst ?? -1)?.cat ?? 0;
                    if (AIR_COMBAT_CATS.has(cat)) slots.push({ ship: s, idx, gid, count });
                });
            }
        }
        const pool = slots.reduce((n, sl) => n + sl.count, 0);
        if (!pool) {
            console.warn('[Fleet Chronometer] 找不到可分攤艦載機損失的參戰搭載格', { total, pool });
            return;
        }
        if (total > pool) {
            // 物理上不可能從目前可辨識的參戰格扣掉更多飛機；這代表機種集合、裝備快照或
            // 封包理解至少有一項不完整。最多只能歸零可辨識的格，必須明確留下診斷訊號，
            // 不可靜默宣稱已完整分攤封包合計。
            console.warn('[Fleet Chronometer] 艦載機損失超過可辨識的參戰搭載數', { total, pool });
        }
        // 大數餘額法：先按比例切捨分配，剩下的零頭依小數部分由大到小補一架。
        const share = slots.map(sl => (sl.count * total) / pool);
        const alloc = share.map(v => Math.floor(v));
        const order = share
            .map((v, i) => ({ i, frac: v - Math.floor(v) }))
            .sort((a, b) => b.frac - a.frac);
        let rest = Math.min(total, pool) - alloc.reduce((n, v) => n + v, 0);
        for (const { i } of order) {
            if (rest <= 0) break;
            alloc[i]++; rest--;
        }
        // 單格扣不下的部分順延給還有機的格子，確保合計仍等於封包的損失數。
        let carry = 0;
        slots.forEach((sl, i) => {
            const take = Math.min(sl.count, alloc[i]);
            carry += alloc[i] - take;
            sl.count -= take;
        });
        for (const sl of slots) {
            if (carry <= 0) break;
            const take = Math.min(sl.count, carry);
            sl.count -= take; carry -= take;
        }
        for (const sl of slots) {
            sl.ship.api_onslot[sl.idx] = sl.count;
            this.planeLossEstimated.add(sl.ship.api_id);
            // ⚠️ 這裡**刻意不標熟練度過時**：熟練度是回港那一刻才依「出撃時 vs 帰投時的
            // 残数」結算的（見 sortieStartOnslot），出擊途中手上的 alv 仍是對的。在這裡標
            // 會讓整趟出擊都掛著一個當下並不成立的警示。標記時機在 settlePlaneProficiency()。
        }
    }

    /**
     * 回港時結算艦載機熟練度（日wiki「艦載機熟練度」）。**必須在母港封包已寫入
     * `this.ships` 之後呼叫**——比的是同一格的「出撃時の残数 vs 帰投時の残数」。
     *
     * 兩種結果，語意完全不同：
     *   ・**全滅（帰投時 0 架）→ 熟練度歸零（帯なし）**。wiki 明載的絕對規則，且兩端的
     *     搭載數都是母港封包實數，故這是**確定值不是估算**：直接把 alv 寫成 0，並解除
     *     該格的過時標記。
     *   ・**部分損耗 → 依「残数比率」下降，但 wiki 沒給下降量的數字**（只說常時發生、
     *     即使制空確保也約有 3.5% 損耗）。故只標過時、不推算，等遊戲下次送裝備資料校正。
     * 沒損耗的格子完全不動——連標記都不加。
     */
    private settlePlaneProficiency() {
        const afterByGear = this.onslotByGear();
        for (const [gid, before] of this.sortieStartOnslot) {
            if (!(before > 0)) continue;
            const after = afterByGear.get(gid) ?? null;
            if (after === null || after >= before) continue;   // 查不到或沒少 → 不動
            if (after === 0) {
                const it = this.slotItems.get(gid);
                if (it) it.alv = 0;                 // 全滅＝帯なし（確定值）
                this.alvStaleGears.delete(gid);
            } else {
                this.alvStaleGears.add(gid);        // 部分損耗：降了多少不可考
            }
        }
        this.sortieStartOnslot.clear();
    }

    /**
     * 每顆裝備實例現在裝在哪一格、還剩幾架（一次掃完所有艦，免得逐顆裝備各掃一遍）。
     * 找不到（已卸下／解體）的不在表內，呼叫端視為 null，不猜 0；同一顆裝備出現在多處時
     * 以先掃到的艦、該艦最前面的格為準。
     */
    private onslotByGear(): Map<number, number | null> {
        const out = new Map<number, number | null>();
        for (const s of this.ships.values()) {
            const slots = s.api_slot ?? [];
            for (let idx = 0; idx < slots.length; idx++) {
                const gid = slots[idx];
                if (out.has(gid)) continue;
                if (!Array.isArray(s.api_onslot) || idx >= s.api_onslot.length) { out.set(gid, null); continue; }
                const count = Number(s.api_onslot[idx]);
                out.set(gid, Number.isSafeInteger(count) && count >= 0 ? count : null);
            }
        }
        return out;
    }

    /** 出擊當下拍下各艦載機格的搭載數（母港封包實數，尚未被 spreadPlaneLoss 的估算動過）。 */
    private snapshotSortieOnslot() {
        this.sortieStartOnslot.clear();
        for (const s of this.ships.values()) {
            (s.api_slot ?? []).forEach((gid: number, idx: number) => {
                if (gid <= 0) return;
                const cat = this.masterGears.get(this.slotItems.get(gid)?.mst ?? -1)?.cat ?? 0;
                if (!AIRCRAFT_CATS.has(cat)) return;
                this.sortieStartOnslot.set(gid, Number(s.api_onslot?.[idx]) || 0);
            });
        }
    }

    // 戰前 damecon>0、戰後 battle.ts 回報變 0 ⇒ 本場觸發並消耗（battle.ts 的 takeDamage 只在
    // 觸發時才把 s.damecon 歸零，未觸發則整場維持原值不變，故這個比對可靠）。記下後
    // getDamecon() 下個節點才不會誤把同一顆道具當成還沒用過（見欄位宣告處的說明）。
    private markDameconConsumed(pre: { main: number[]; escort: number[] }, f: BattleFleetView) {
        const mark = (deck: any, preArr: number[], post: (BattleShipView | null)[]) => {
            if (!deck) return;
            const ids = deck.api_ship.filter((id: number) => id > 0);
            ids.forEach((id: number, i: number) => {
                if (!((preArr[i] ?? 0) > 0 && post[i] && post[i]!.damecon === 0)) return;
                this.damaconUsed.add(id);
                // 女神（種別2）另需補回燃彈，但要等本節點的燃彈消耗套用完才補（見 restoreGoddessSupply）
                if (preArr[i] === 2) this.goddessRestored.add(id);
            });
        };
        mark(this.decks[this.currentSortieFleetId], pre.main, f.playerMain);
        if (this.currentSortieFleetId === 0 && this.decks[1]) mark(this.decks[1], pre.escort, f.playerEscort);
    }

    // 估算出擊途中的燃彈消耗（遊戲封包不帶途中燃彈實數）。費率由呼叫端依節點類型指定，
    // 規則依日wiki「資材」頁（可用其艦種消費一覽表反推驗證）：
    //   ・每戰獨立計算，端數切捨；但 0<x<1 時進位為 1（最低消費 1）
    //   ・夜戰接續（nightAmmoBoost）：彈藥總量 = ceil(晝戰彈 × 1.5)，此處補扣差額。
    //     例：睦月型彈max15 → 晝3、夜戰込み ceil(4.5)=5、夜追加 2（非 floor(max×10%)=1）
    //   ・結婚艦 −15% 是母港補給成本折扣，不影響出擊中油量計下降，故不套用
    // 回母港 api_port/port 會以實數覆蓋校正。
    private applyConsumption(fuelRate: number, bullRate: number, nightAmmoBoost = false, hasEscort = false) {
        // 單戰消費：切捨、最低 1
        const cost = (max: number, rate: number) => {
            if (max <= 0 || rate <= 0) return 0;
            const x = max * rate;
            return x < 1 ? 1 : Math.floor(x);
        };
        const consumeDeck = (deck: any) => {
            if (!deck) return;
            for (const id of deck.api_ship) {
                if (id <= 0) continue;
                // 退避艦已先行回港，不再跟著消耗燃彈
                if (this.escapedShipIds.has(id)) continue;
                const s = this.ships.get(id);
                if (!s) continue;
                const m = this.master.get(s.api_ship_id);
                const fuelCost = cost(m?.fuelMax ?? 0, fuelRate);
                let bullCost = cost(m?.bullMax ?? 0, bullRate);
                if (nightAmmoBoost) {
                    const day = cost(m?.bullMax ?? 0, 0.2);
                    bullCost += Math.ceil(day * 1.5) - day;
                }
                s.api_fuel = Math.max(0, (s.api_fuel ?? 0) - fuelCost);
                s.api_bull = Math.max(0, (s.api_bull ?? 0) - bullCost);
            }
        };
        consumeDeck(this.decks[this.currentSortieFleetId]);
        // 隨伴（第2）艦隊只在該場戰鬥封包確實帶 *_combined 血量時才一起消耗（見 hasEscortFleet）。
        if (hasEscort && this.currentSortieFleetId === 0 && this.decks[1]) consumeDeck(this.decks[1]);
    }

    /**
     * 渦潮：`api_happening` 出現時依 KC3Kai 查表＋電探減輕逐艦扣燃／彈。
     * 表外節點不猜、不扣（與 KC3Kai 相同）。連合 A／B 各隊分開計電探同樣擱置。
     */
    private applyMaelstromIfAny(api: any, edgeId: number): void {
        const happening = readMaelstromHappening(api);
        if (!happening || !this.sortieInfo) return;
        const { mapArea, mapNo } = this.sortieInfo;
        const decks = [this.decks[this.currentSortieFleetId]];
        if (this.combinedFlag > 0 && this.currentSortieFleetId === 0 && this.decks[1]) {
            decks.push(this.decks[1]);
        }
        const snaps: MaelstromShipSnap[] = [];
        for (const deck of decks) {
            for (const sid of deck?.api_ship ?? []) {
                if (!(sid > 0)) continue;
                const s = this.ships.get(sid);
                if (!s) continue;
                const hasRadar = (s.api_slot ?? []).some((gid: number) => {
                    if (!(gid > 0)) return false;
                    const cat = this.masterGears.get(this.slotItems.get(gid)?.mst ?? -1)?.cat ?? 0;
                    return MAELSTROM_RADAR_CATS.has(cat);
                });
                snaps.push({
                    id: sid,
                    fuel: Math.max(0, Math.floor(Number(s.api_fuel) || 0)),
                    ammo: Math.max(0, Math.floor(Number(s.api_bull) || 0)),
                    hasRadar,
                    escaped: this.escapedShipIds.has(sid),
                });
            }
        }
        const planned = planMaelstromLosses(mapArea, mapNo, edgeId, happening, snaps);
        if (!planned.def || planned.losses.size === 0) return;
        for (const [id, loss] of planned.losses) {
            const s = this.ships.get(id);
            if (!s) continue;
            if (planned.rsc === 'fuel') {
                s.api_fuel = Math.max(0, Math.floor(Number(s.api_fuel) || 0) - loss);
            } else {
                s.api_bull = Math.max(0, Math.floor(Number(s.api_bull) || 0) - loss);
            }
        }
    }

    /**
     * 結算封包的 api_escape → 實際要退的位置（1-based）。
     * inspired by KC3Kai：陣列可能列多艘候補，**只取 [0]**；沒有 escape 就不標。
     */
    private static parseEscapeIdx(escape: any): { escape: number; tow: number | null } | null {
        if (!escape || typeof escape !== 'object') return null;
        const first = (v: unknown): number | null => {
            const n = Number(Array.isArray(v) ? v[0] : undefined);
            return Number.isSafeInteger(n) && n >= 1 && n <= 12 ? n : null;
        };
        const escapePos = first(escape.api_escape_idx);
        if (escapePos == null) return null;
        return { escape: escapePos, tow: first(escape.api_tow_idx) };
    }

    /**
     * 這艘能不能當護衛退避的曳航艦（使用者提供之遊戲設定）：駆逐艦、未退避、**損傷未達
     * 小破**（殘 HP > 最大值的 75%）。⚠️ 門檻是「未達小破」不是「滿血」——かすり傷照樣
     * 拖得動；用滿血判定會謊報「沒有退避選項」。呼叫端已負責排除第2艦隊旗艦（位置條件）。
     * 僅供 `retreatAvailability()` 預告用；實際 goback_port 標記走封包 [0]（見 resolveEscape）。
     */
    private canTowEscort(id: number): boolean {
        if (this.escapedShipIds.has(id)) return false;
        const s = this.ships.get(id);
        if (!s) return false;
        if (this.master.get(s.api_ship_id)?.stype !== 2) return false;   // 駆逐艦
        const hp = Number(s.api_nowhp), maxHp = Number(s.api_maxhp);
        return hp > 0 && maxHp > 0 && hp * 4 > maxHp * 3;
    }

    /**
     * 位置 → 這次實際退避的艦（最多兩艘）。inspired by KC3Kai：只認 parseEscapeIdx 留下的
     * 各 [0]；單艦隊不採 tow（護衛退避只屬連合）。旗艦哨兵解不出則整筆不標。
     */
    private resolveEscape(pending: { escape: number; tow: number | null }): EscapeSlot[] {
        const escapee = this.shipAtSortiePos(pending.escape);
        if (!escapee) return [];
        const combined = this.combinedFlag > 0 && this.currentSortieFleetId === 0;
        if (!combined || pending.tow == null) return [escapee];
        const tow = this.shipAtSortiePos(pending.tow);
        if (!tow || tow.id === escapee.id) return [escapee];
        return [escapee, tow];
    }

    // 退避位置（1-based）→ 艦實例 id。連合艦隊出擊時 1-6＝主隊、7-12＝隨伴（第2艦隊）；
    // 非連合出擊（含七艘的遊撃部隊）則整段落在出擊那一隊，7 就是第七艘。
    //
    // **連同解出的「哪一隊、隊內第幾格」一起回傳**：呼叫端（goback_port）還要拿同一個
    // 位置去標記戰鬥檢視上的那一格，若讓它自己再推一次連合／索引規則，日後這條規則一改
    // 就會有一邊沒跟上，變成 escapedShipIds 與 battleInfo 標到不同艘船。
    private shipAtSortiePos(pos: number): EscapeSlot | null {
        const combined = this.combinedFlag > 0 && this.currentSortieFleetId === 0;
        // 兩隊的旗艦都不可能退避（大破艦、護衛艦皆然）。這同時是索引基準的哨兵：
        // 真的解到旗艦位置就代表我們對 api_escape_idx 的基準推定錯了，此時**寧可不標**
        // （警告維持原樣）也不要標錯船。
        if (pos === 1 || (combined && pos === 7)) return null;
        const escort = combined && pos > 6;
        const index = escort ? pos - 7 : pos - 1;
        const deck = this.decks[escort ? 1 : this.currentSortieFleetId];
        const ids = (deck?.api_ship ?? []).filter((id: number) => id > 0);
        const id = ids[index];
        return id > 0 ? { id, escort, index } : null;
    }

    // 退避旗標陣列（與 getPlayerDamecons 同序：各艦隊「存在艦」的 0-based 位置）。
    private getEscapedFlags(api: any): { main: boolean[]; escort: boolean[] } {
        if (this.escapedShipIds.size === 0) return { main: [], escort: [] };
        const flags = (deck: any): boolean[] => (deck?.api_ship ?? [])
            .filter((id: number) => id > 0)
            .map((id: number) => this.escapedShipIds.has(id));
        return {
            main: flags(this.decks[this.currentSortieFleetId]),
            escort: GameState.hasEscortFleet(api) && this.currentSortieFleetId === 0
                ? flags(this.decks[1]) : [],
        };
    }

    /**
     * 抵達某節點時，若它是 Boss（依 `isBossNode` 的封包事實）就把當下的大破狀態拍進
     * `bossEntryTaiha`。同一次出擊只拍第一次抵達（`!== null` 即跳過）——重複抵達
     * boss 節點在機制上不會發生，但夜戰接續等封包不該把已拍好的快照覆蓋掉。
     */
    private noteBossEntry(node: SortieNode) {
        if (!isBossNode(node) || this.bossEntryTaiha !== null) return;
        this.bossEntryTaiha = this.sortieFleetHasTaiha();
    }

    /**
     * 出擊中的艦隊（含連合隨伴）現在有沒有大破艦。
     *
     * 這裡用的是**最素的大破定義**：殘 HP > 0 且 ≤ 最大值的 25%、且未退避。刻意不比照
     * `analyzeBattle` 的 `isTaiha`（那支還排除主隊旗艦、隨伴旗艦與帶損管者，因為它回答
     * 的是「進擊會不會被轟沈」）——本方法回答的是「進 boss 之前身上有沒有傷」，旗艦大破
     * 同樣算，那也是玩家帶傷進來的證據。
     */
    private sortieFleetHasTaiha(): boolean {
        const decks = [this.decks[this.currentSortieFleetId]];
        // 連合艦隊出擊時第2艦隊一起進去；判定基準同 applyConsumption（旗艦隊必須是第1隊）。
        if (this.combinedFlag > 0 && this.currentSortieFleetId === 0 && this.decks[1]) decks.push(this.decks[1]);
        for (const deck of decks) {
            for (const sid of deck?.api_ship ?? []) {
                if (sid <= 0 || this.escapedShipIds.has(sid)) continue;
                const s = this.ships.get(sid);
                if (!s) continue;
                const hp = Number(s.api_nowhp), maxHp = Number(s.api_maxhp);
                if (hp > 0 && maxHp > 0 && hp * 4 <= maxHp) return true;
            }
        }
        return false;
    }

    // 応急修理女神發動後燃彈全快。呼叫時機見 battleresult 分支（消耗套用之後）。
    private restoreGoddessSupply() {
        for (const id of this.goddessRestored) {
            const s = this.ships.get(id);
            const m = s && this.master.get(s.api_ship_id);
            if (!s || !m) continue;
            s.api_fuel = m.fuelMax;
            s.api_bull = m.bullMax;
        }
        this.goddessRestored.clear();
    }

    private getPlayerDamecons(api: any) {
        const damecons: { main: number[], escort: number[] } = { main: [], escort: [] };

        // Main fleet
        const mainDeck = this.decks[this.currentSortieFleetId];
        if (mainDeck) {
            for (const sid of mainDeck.api_ship) {
                if (sid <= 0) continue;
                damecons.main.push(this.getDamecon(sid));
            }
        }

        // 隨伴艦隊：同 applyConsumption，以封包是否帶 *_combined 為準（見 hasEscortFleet）
        if (GameState.hasEscortFleet(api) && this.currentSortieFleetId === 0 && this.decks[1]) {
            for (const sid of this.decks[1].api_ship) {
                if (sid <= 0) continue;
                damecons.escort.push(this.getDamecon(sid));
            }
        }
        
        return damecons;
    }

    private getDamecon(shipId: number): number {
        if (this.damaconUsed.has(shipId)) return 0;
        const s = this.ships.get(shipId);
        if (!s) return 0;
        const slots = [...(s.api_slot ?? []), s.api_slot_ex > 0 ? s.api_slot_ex : -1];
        for (const instId of slots) {
            if (instId <= 0) continue;
            const it = this.slotItems.get(instId);
            if (it && it.mst === 42) return 1;
            if (it && it.mst === 43) return 2;
        }
        return 0;
    }

    // 改造形態 → 基礎形態的 master id 反解。改造形態（改／改二／改三／艦種轉換）沿用基礎
    // 形態的官方登場日，故查 SHIP_DEBUT 前一律先過這裡（見 utils/ship-debut-data.ts）。
    //
    // 兩段式：先查 api_mst_shipupgrade 的直接對應（主要、O(1)），查無再沿 api_aftershipid
    // 的反向圖往回走（備援）。反向走法是**帶 visited 的圖搜尋而非單鏈**，因為可逆轉換改裝
    // 會形成環（Glorious改 戦艦 740 ⇄ 正規空母 741）：單鏈會困在環裡繞到上限後回傳錯誤答案。
    // 走完取「無任何前身」的根；若有多個根，取図鑑番号最小者（＝最原始形態）。
    // 實測（samples/start2-master.json）：本法對全部 862 個有図鑑番号的形態皆解得出，
    // 且 Glorious 四形態（1022/1027/740/741）一致解到 1022（No.612）。
    baseShipId(masterId: number | undefined): number | null {
        if (!Number.isSafeInteger(masterId as number) || (masterId as number) <= 0) return null;
        const start = masterId as number;
        const cached = this.baseShipIdCache.get(start);
        if (cached !== undefined) return cached;
        const resolved = this.resolveBaseShipId(start);
        this.baseShipIdCache.set(start, resolved);
        return resolved;
    }

    /** baseShipId() 的實作本體（未快取）。輸入已驗證為正整數 master id。 */
    private resolveBaseShipId(start: number): number | null {
        const direct = this.upgradeOriginal.get(start);
        if (direct) return direct;

        const seen = new Set<number>([start]);
        const stack = [start];
        const roots: number[] = [];
        while (stack.length) {
            const cur = stack.pop()!;
            const preds = this.remodelPrev.get(cur);
            if (!preds?.length) { roots.push(cur); continue; }
            for (const p of preds) {
                if (seen.has(p)) continue;
                seen.add(p);
                stack.push(p);
            }
        }
        if (!roots.length) return start;
        return roots.reduce((best, r) => {
            const rn = this.master.get(r)?.sortno ?? Number.MAX_SAFE_INTEGER;
            const bn = this.master.get(best)?.sortno ?? Number.MAX_SAFE_INTEGER;
            return rn < bn || (rn === bn && r < best) ? r : best;
        });
    }

    /**
     * 名冊裡是否已經有這艘船，以**基礎形態**比對——手上是「吹雪改二」時打撈到「吹雪」
     * 算已持有（同 baseShipId 的圖鑑視角）。master 未載入時 baseShipId 會退化成回傳
     * 自己，此時等同精確 master id 比對，仍是誠實的保守答案。
     *
     * ⚠️ **要在 battleresult 當下呼叫才有意義**：這一場打撈到的新船要等
     * `api_port/port` 才會進 `this.ships`，故此刻的名冊正好是「打撈之前」的狀態。
     */
    ownsShip(masterId: number | undefined): boolean {
        const base = this.baseShipId(masterId);
        if (base == null) return false;
        for (const s of this.ships.values()) {
            if (this.baseShipId(s.api_ship_id) === base) return true;
        }
        return false;
    }

    // 図鑑番号（api_sortno）。0/缺＝不在図鑑（深海棲艦、佔位條目等）→ 回 null。
    pictureBookNo(masterId: number | undefined): number | null {
        const no = masterId == null ? undefined : this.master.get(masterId)?.sortno;
        return Number.isSafeInteger(no as number) && (no as number) > 0 ? (no as number) : null;
    }

    // 名稱本地化的唯一入口：master id → 目前顯示語言的譯名，缺譯回退封包日文原名。
    // 譯名資料由 utils/gamedata-names.ts 產生，透過 gamedata-i18n.ts 的查表函式使用；
    // 面板亦一律透過這兩個方法取名（含敵艦名），確保翻譯只有一個掛鉤點。
    shipName(masterId: number | undefined): string {
        return localizeShip(masterId, masterId == null ? undefined : this.master.get(masterId)?.name);
    }
    /** 深海棲艦的階級（elite／flagship）；一般艦或未載入時為空字串。 */
    enemyTier(masterId: number | undefined): '' | 'elite' | 'flagship' {
        return (masterId == null ? undefined : this.master.get(masterId)?.enemyTier) ?? '';
    }
    /** 艦種 id（api_stype）；master 未載入時為 0。 */
    shipStype(masterId: number | undefined): number {
        return (masterId == null ? undefined : this.master.get(masterId)?.stype) ?? 0;
    }
    /** 艦種徽章文字（與編成艦列同一套）；master 未載入時為空字串。 */
    shipStypeLabel(masterId: number | undefined): string {
        const stype = masterId == null ? undefined : this.master.get(masterId)?.stype;
        return stype ? stypeName(stype) : '';
    }
    gearName(mstId: number | undefined): string {
        return localizeGear(mstId, mstId == null ? undefined : this.masterGears.get(mstId)?.name);
    }
    // 封包原始日文艦名（不經譯表）。顯示一律走 shipName()，這支只給「hover 看原名」這種
    // 對照用途；master 未載入時回退譯名解析結果，不回空字串。
    shipNameJa(masterId: number | undefined): string {
        return (masterId == null ? undefined : this.master.get(masterId)?.name) || this.shipName(masterId);
    }
    // 封包原始日文裝備名（不經譯表）。顯示一律走 gearName()，這支只給「hover 看原名」
    // 這類對照用途；master 未載入時回退譯名解析結果，不回空字串。
    gearNameJa(mstId: number | undefined): string {
        return (mstId == null ? undefined : this.masterGears.get(mstId)?.name) || this.gearName(mstId);
    }

    /** 以數字鍵查找裝備實例；部分編成端點會把 api_slot 的 ID 序列化成字串。 */
    private slotItemOf(instId: unknown): { mst: number; level: number; alv: number } | undefined {
        const id = GameState.positiveId(instId);
        return id == null ? undefined : this.slotItems.get(id);
    }

    private gearOf(instId: unknown): GearView | null {
        const it = this.slotItemOf(instId);
        if (!it) return null;
        const m = this.masterGears.get(it.mst);
        const icon = GEAR_ICON[m?.icon ?? 0] ?? { s: '装', c: 'c-etc' };
        // icon＝api_type[3] 原始 id，面板以此組 /icons/equipment/<id>.png；short/cat 為圖示載入失敗時的文字退路。
        return { mst: it.mst, name: localizeGear(it.mst, m?.name), short: icon.s, cat: icon.c, type: m?.cat ?? 0, asw: m?.stats.tais ?? 0, icon: m?.icon ?? 0, level: it.level, alv: it.alv };
    }

    private fleetName(d: any, i: number) {
        return (d.api_name && d.api_name !== '-') ? d.api_name : t('fleet.default', { n: i + 1 });
    }

    counts() {
        const gears = [...this.slotItems.values()].filter(it => !this.consumableGearIds.has(it.mst)).length;
        return {
            ships: this.ships.size, maxShips: this.maxChara,
            // 遊戲畫面上的裝備上限一律比 api_max_slotitem 多 3（KC3Kai #1860 同樣補 +3）；
            // 艦娘上限則直接使用 api_max_chara。尚未收到上限時維持 0，交給 UI 顯示「?」。
            gears, maxGears: this.maxSlotitem > 0 ? this.maxSlotitem + 3 : 0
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

    /** 最近一次演習對手清單；尚未觀測到時為 null。 */
    practiceList_(): { opponents: readonly PracticeOpponentView[]; createKind: number | null; ts: number; battlesSince: number } | null {
        return this.practiceList && { ...this.practiceList, opponents: this.practiceList.opponents.map(o => ({ ...o })) };
    }

    /** 進行中的演習戰鬥；不在演習時為 null。opponent 是 practiceList_() 的索引，對不上對手時為 null。 */
    practiceBattle_(): { opponent: number | null } | null {
        return this.practiceBattle && { ...this.practiceBattle };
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

    // ── 遠征需求檢查 ──────────────────────────────
    // 遠征カタログ(選択メニュー用):海域→表示番号順
    expedCatalog(): { id: number; dispNo: string; name: string; maparea: number; time: number }[] {
        return [...this.masterMissions.entries()]
            .map(([id, m]) => ({ id, dispNo: m.dispNo, name: m.name, maparea: m.maparea, time: m.time }))
            .sort((a, b) => a.maparea - b.maparea ||
                a.dispNo.localeCompare(b.dispNo, 'ja', { numeric: true }));
    }

    // 該艦隊上次執行的遠征 master mission id（無紀錄回 null）。遠征分頁切艦隊時用來預設選中。
    lastMissionForDeck(deckIdx: number): number | null {
        return this.lastMissionByDeck.get(deckIdx) ?? null;
    }

    private expeditionGearIds(ship: any): ReadonlySet<number> {
        return new Set([...(ship.api_slot ?? []), ship.api_slot_ex].map(Number).filter(id => id > 0));
    }

    private expeditionStatTotal(ships: any[], field: ExpeditionShipStat, gearStat: keyof GearStats) {
        let total = 0, estimated = false;
        for (const ship of ships) {
            let value = ship[field]?.[0];
            if (!Number.isFinite(value)) return null;
            const baseline = this.expeditionStatSlots.get(ship)?.[field];
            if (baseline) {
                const current = this.expeditionGearIds(ship);
                for (const id of new Set([...baseline, ...current])) {
                    const wasEquipped = baseline.has(id);
                    if (wasEquipped === current.has(id)) continue;
                    const mst = this.slotItems.get(id)?.mst;
                    const stat = mst === undefined ? undefined : this.masterGears.get(mst)?.stats[gearStat];
                    if (stat === undefined) return null;
                    value += wasEquipped ? -stat : stat;
                    estimated = true;
                }
            }
            total += Math.max(0, value);
        }
        return { total, estimated };
    }

    expedCheck(deckIdx: number, expedId: number): {
        rows: ExpedCheckRow[]; gsRows: ExpedCheckRow[]; known: boolean; time: number;
        rewards: {
            normal: { fuel: number; bullet: number; steel: number; alum: number };
            great: { fuel: number; bullet: number; steel: number; alum: number };
            items: { name: string; fullName: string; max: number; guaranteed: boolean }[];
            /** 是否套用了大発動艇系裝備加成（面板據此決定資源數字要不要變色標示）。 */
            bonusActive: boolean;
            /** false＝出擊條件已知，但 fuel/bullet/steel/alum 尚無可信來源（面板須改顯示
             * 「尚未收錄」而非把佔位 0 當真的數字）。`items` 不受影響，一律是封包事實。 */
            amountsVerified: boolean;
        } | null;
        greatSuccess: { rate: number; note: string } | null;
    } {
        const rows: ExpedCheckRow[] = [];       // 成功条件のみ
        const gsRows: ExpedCheckRow[] = [];     // 大成功に関わる追加条件のみ
        const deck = this.decks[deckIdx];
        const mst = this.masterMissions.get(expedId);
        if (!deck || !mst) return { rows, gsRows, known: false, time: 0, rewards: null, greatSuccess: null };

        const ships = deck.api_ship
            .filter((id: number) => id > 0)
            .map((id: number) => this.ships.get(id))
            .filter(Boolean);
        const stypeOf = (s: any) => this.master.get(s.api_ship_id)?.stype ?? 0;
        const flag = ships[0];

        if (flag) rows.push({ label: t('exped.reqFlagshipNotTaiha'), ok: flag.api_nowhp * 4 > flag.api_maxhp });
        rows.push({
            label: t('exped.reqFullSupply'),
            ok: ships.length > 0 && ships.every((s: any) => {
                const m = this.master.get(s.api_ship_id);
                return s.api_fuel >= (m?.fuelMax ?? 0) && s.api_bull >= (m?.bullMax ?? 0);
            }),
        });

        // ── 大成功率(社群実測による推定式。公式仕様ではない)──
        const sparkleCount = ships.filter((s: any) => s.api_cond >= 50).length;  // 戰意高昂(キラキラ)＝cond≥50
        const flagshipLv = flag?.api_lv ?? 0;
        // 艦隊が積んでいるドラム缶（総数・搭載艦数）。大成功率と成功条件の両方で使う。
        let drumsCarried = 0, drumCarriers = 0;
        for (const s of ships) {
            const c = (s.api_slot ?? []).filter((gid: number) => this.slotItems.get(gid)?.mst === DRUM_MST_ID).length;
            drumsCarried += c;
            if (c > 0) drumCarriers++;
        }

        const data = EXPEDITION_DATA.find(e => e.id === expedId);
        const needCount = data?.ship_count || mst.deckNum || 0;
        if (needCount) rows.push({ label: t('exped.reqShipCount', { n: needCount }), ok: ships.length >= needCount, cur: t('unit.ships', { n: ships.length }) });

        // 大成功率は遠征タイプで判定式が異なる（日wiki「遠征」大成功節）。GS_DRUM/GS_FORMULA/既定 の3分岐。
        // dispNo（実際の遠征表示番号文字列）でキー化——api_id は特にイベント遠征で不定なため。
        const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
        let greatSuccess: { rate: number; note: string };
        const drumCfg = GS_DRUM[mst.dispNo];
        if (drumCfg) {
            // Model B（ドラム缶型）：5 + 15×キラ + 35×満載度。満載度は桶数を n1→n2 で 0→1、
            // かつ桶搭載艦が規定数(ships)以上のときのみ加算（1隻に山積みで満載扱いにさせない）。
            const carriersOk = drumCarriers >= drumCfg.ships;
            const fill = carriersOk && drumCfg.n2 > drumCfg.n1
                ? clamp01((drumsCarried - drumCfg.n1) / (drumCfg.n2 - drumCfg.n1)) : 0;
            const rate = Math.max(0, Math.min(100, Math.floor(5 + 15 * Math.min(sparkleCount, 6) + 35 * fill)));
            greatSuccess = { rate, note: t('exped.gsNoteDrum', { sparkle: sparkleCount, drums: drumsCarried, max: drumCfg.n2, carriers: drumCarriers, need: drumCfg.ships }) };
            // 大成功の目標（満載＋搭載艦数）を追加条件として提示
            gsRows.push({
                label: t('exped.reqDrumGS', { n2: drumCfg.n2, ships: drumCfg.ships }),
                ok: drumsCarried >= drumCfg.n2 && carriersOk,
                cur: `${t('unit.drums', { n: drumsCarried })}/${t('unit.ships', { n: drumCarriers })}`,
            });
        } else if (GS_FORMULA.has(mst.dispNo)) {
            // Model C（旗艦Lv式）：16 + 15×キラ + (√旗艦Lv + 旗艦Lv/10)。キラ0でも大成功しうる遠征。
            const rate = Math.max(0, Math.min(100, Math.floor(
                16 + 15 * sparkleCount + Math.sqrt(flagshipLv) + flagshipLv / 10
            )));
            greatSuccess = { rate, note: t('exped.gsNoteFlagshipLv', { sparkle: sparkleCount, lv: flagshipLv }) };
        } else {
            // Model A（通常キラキラ式）：在籍全艦がキラキラでなければ大成功せず。全艦キラ時 6隻100/5隻95/4隻以下80。
            const present = ships.length;
            const allSparkled = present > 0 && sparkleCount === present;
            const rate = !allSparkled ? 0 : present >= 6 ? 100 : present >= 5 ? 95 : 80;
            greatSuccess = {
                rate,
                note: allSparkled ? t('exped.gsNoteAllSparkled', { n: present }) : t('exped.gsNoteNeedSparkle', { cur: sparkleCount, total: present }),
            };
        }

        if (!data) return { rows, gsRows, known: false, time: mst.time, rewards: null, greatSuccess };

        if (data.flagship_lv)
            rows.push({ label: t('exped.reqFlagshipLv', { n: data.flagship_lv }), ok: flagshipLv >= data.flagship_lv, cur: `Lv${flagshipLv}` });
        if (data.fleet_lv) {
            const tot = ships.reduce((a: number, s: any) => a + (s.api_lv ?? 0), 0);
            rows.push({ label: t('exped.reqFleetLv', { n: data.fleet_lv }), ok: tot >= data.fleet_lv, cur: `${tot}` });
        }
        if (data.flagship_shiptype)
            rows.push({
                label: t('exped.reqFlagshipType', { type: stypeName(data.flagship_shiptype) }),
                ok: flag ? stypeOf(flag) === data.flagship_shiptype : false,
                cur: flag ? stypeName(stypeOf(flag)) : t('common.empty'),
            });
        for (const rq of data.required_shiptypes ?? []) {
            const n = ships.filter((s: any) => rq.shiptype.includes(stypeOf(s))).length;
            rows.push({
                label: t('exped.reqShipTypesCount', { types: rq.shiptype.map(stypeName).join('/'), n: rq.count }),
                ok: n >= rq.count, cur: t('unit.ships', { n }),
            });
        }
        if (data.drum_count || data.drum_ship_count) {
            if (data.drum_count) rows.push({ label: t('exped.reqDrumCount', { n: data.drum_count }), ok: drumsCarried >= data.drum_count, cur: t('unit.drums', { n: drumsCarried }) });
            if (data.drum_ship_count) rows.push({ label: t('exped.reqDrumShipCount', { n: data.drum_ship_count }), ok: drumCarriers >= data.drum_ship_count, cur: t('unit.ships', { n: drumCarriers }) });
        }
        const ex = data.required_extra;
        if (ex) {
            for (const [key, field, gearStat, label] of EXPEDITION_STAT_FIELDS) {
                const need = ex[key];
                if (!need) continue;
                const result = this.expeditionStatTotal(ships, field, gearStat);
                rows.push({
                    label: t(label, { n: need }),
                    ok: result ? result.total >= need : null,
                    cur: result ? `${result.estimated ? '~' : ''}${result.total}` : '—',
                    note: result?.estimated ? t('exped.statEstimated') : result === null ? t('exped.statUnknown') : undefined,
                });
            }
        }

        // itemtype 1–6 是 poi 資料（2015–2018 年凍結快照）自訂的內部編號，1–3 恰好與目前
        // 封包 api_win_item 的原始值相同（2026-08-03 用 wikiwiki.jp/kancolle/遠征 逐筆核對
        // 確認：1＝高速修復材、2＝高速建造材），但
        // 4/5/6（家具箱小/中/大）在封包裡目前已改用 10/11/12，只有 poi 舊資料仍用 4/5/6，
        // 故兩組數字並存、不可合併。7/11/12/59 是新增遠征（id 41 起）直接取用封包原始值，
        // 其中改修資材撞上舊編號 4（家具箱小），改配 7 這個新編號避免衝突。
        const rewardNames: Record<number, string> = {
            1: '高速修復材', 2: '高速建造材', 3: '開発資材',
            4: '家具箱(小)', 5: '家具箱(中)', 6: '家具箱(大)',
            7: '改修資材', 10: '家具箱(小)', 11: '家具箱(中)', 12: '家具箱(大)',
            59: '給糧艦「伊良湖」',
        };
        const items = (data.reward_items ?? []).map((it: any, i: number, arr: any[]) => {
            const rawName = rewardNames[it.itemtype] ?? `種別${it.itemtype}`;
            return {
                name: expedItemDisplayName(it.itemtype, rawName),
                fullName: expedItemFullName(it.itemtype, rawName),
                max: it.max_number,
                guaranteed: arr.length >= 2 && i === arr.length - 1,   // 推測:複数ある場合、最後は大成功限定
            };
        });
        // 大発動艇系裝備的資源加成（社群機制轉寫，非封包驗證，見 expedition-bonus.ts）。
        const bonus = computeExpeditionBonus(collectLandingCraftGears(ships, this.slotItems));
        const rewards = {
            normal: {
                fuel: applyExpeditionBonus(data.reward_fuel, bonus),
                bullet: applyExpeditionBonus(data.reward_bullet, bonus),
                steel: applyExpeditionBonus(data.reward_steel, bonus),
                alum: applyExpeditionBonus(data.reward_alum, bonus),
            },
            great: {
                fuel: applyExpeditionBonus(data.reward_fuel, bonus, 1.5),
                bullet: applyExpeditionBonus(data.reward_bullet, bonus, 1.5),
                steel: applyExpeditionBonus(data.reward_steel, bonus, 1.5),
                alum: applyExpeditionBonus(data.reward_alum, bonus, 1.5),
            },
            items,
            bonusActive: bonus.active,
            amountsVerified: !data.rewardAmountsUnverified,
        };
        return { rows, gsRows, known: true, time: mst.time, rewards, greatSuccess };
    }

    // ── 制空・索敵 ──────────────────────────────
    private static EXP_LO = [0, 10, 25, 40, 55, 70, 85, 100];
    private static EXP_HI = [9, 24, 39, 54, 69, 84, 99, 120];
    private static BONUS_F = [0, 0, 2, 5, 9, 14, 14, 22];
    private static BONUS_SPB = [0, 0, 1, 1, 1, 3, 3, 6];

    // 以下四個艦隊合計（制空／索敵／TP／fleetSummary 的 Lv・速力）一律**排除退避艦**：
    // 退避後就是剩下的船在繼續進擊，戰力必須按剩下的船重算（見 escapedShipIds）。
    airPower(deckIdx: number): { min: number; max: number } {
        const deck = this.decks[deckIdx];
        let min = 0, max = 0;
        if (!deck) return { min, max };
        for (const sid of deck.api_ship) {
            if (this.escapedShipIds.has(sid)) continue;
            const s = this.ships.get(sid);
            if (!s) continue;
            (s.api_slot ?? []).forEach((instId: number, i: number) => {
                const onslot = s.api_onslot?.[i] ?? 0;
                if (onslot <= 0 || instId <= 0) return;
                const it = this.slotItems.get(instId);
                const g = it && this.masterGears.get(it.mst);
                if (!it || !g) return;
                const t = g.cat;
                // 艦上機（艦戦6／艦爆7／艦攻8）・水上機（水戦45／水爆11）・噴式機（56/57）
                // 才參與制空。局戦(48) 併在 AIR_TB_FIGHTER 裡一起判——它裝不上艦，實務上
                // 不會命中，但共用同一個集合可確保艦上／基地兩支的戰鬥機定義不會各自漂移。
                const isDB = t === 7, isSPB = t === AIR_TB_SEAPLANE_BOMBER;
                if (!(AIR_TB_FIGHTER.has(t) || isDB || t === 8 || isSPB || t === 56 || t === 57)) return;
                const aa = g.aa + (AIR_IMP_FIGHTER.has(t) ? 0.2 * it.level : isDB ? 0.25 * it.level : 0);
                const alv = Math.min(7, it.alv);
                // 機種類型加成：戰鬥機系查 BONUS_F、水爆查 BONUS_SPB，其餘（含噴式機）為 0。
                // 下面的 √(内部熟練度/10) 則是**所有機種都有**，故噴式機仍非全無加成。
                const tb = AIR_TB_FIGHTER.has(t) ? GameState.BONUS_F[alv]
                    : isSPB ? GameState.BONUS_SPB[alv] : 0;
                const base = aa * Math.sqrt(onslot) + tb;
                min += Math.floor(base + Math.sqrt(GameState.EXP_LO[alv] / 10));
                max += Math.floor(base + Math.sqrt(GameState.EXP_HI[alv] / 10));
            });
        }
        return { min, max };
    }

    /**
     * 這一隊有沒有「熟練度可能已過時」的艦載機格（見 alvStaleGears）。退避艦不算
     * ——牠已經離隊，不計入這一隊的制空，過不過時都不影響顯示的數字。
     */
    private deckAlvStale(deckIdx: number): boolean {
        if (this.alvStaleGears.size === 0) return false;
        for (const sid of this.decks[deckIdx]?.api_ship ?? []) {
            if (sid <= 0 || this.escapedShipIds.has(sid)) continue;
            const s = this.ships.get(sid);
            if (s?.api_slot?.some((gid: number) => this.alvStaleGears.has(gid))) return true;
        }
        return false;
    }

    f33(deckIdx: number, cn = 1): number {
        const deck = this.decks[deckIdx];
        if (!deck) return 0;
        let equipTerm = 0, shipTerm = 0, n = 0;
        for (const sid of deck.api_ship) {
            if (this.escapedShipIds.has(sid)) continue;   // 退避艦不計，艦數修正 2×(6-n) 也跟著變
            const s = this.ships.get(sid);
            if (!s) continue;
            n++;
            let equipLos = 0;
            const slots = [...(s.api_slot ?? []), s.api_slot_ex > 0 ? s.api_slot_ex : -1];
            for (const instId of slots) {
                if (instId <= 0) continue;
                const it = this.slotItems.get(instId);
                const g = it && this.masterGears.get(it.mst);
                if (!it || !g) continue;
                equipLos += g.los;
                const t = g.cat;
                const mult = t === 8 ? 0.8 : t === 9 ? 1.0 : t === 10 ? 1.2 : t === 11 ? 1.1 : 0.6;
                const imp = t === 10 ? 1.2 * Math.sqrt(it.level)
                    : (t === 12 || t === 13) ? 1.25 * Math.sqrt(it.level) : 0;
                equipTerm += mult * (g.los + imp);
            }
            shipTerm += Math.sqrt(Math.max(0, (s.api_sakuteki?.[0] ?? 0) - equipLos));
        }
        if (n === 0) return 0;
        const v = cn * equipTerm + shipTerm - Math.ceil(0.4 * this.hqLv) + 2 * (6 - n);
        return Math.round(v * 100) / 100;
    }

    // ── 輸送量(TP) ──────────────────────────────
    // 公開輸送作戰表：基本TP = Σ艦種別 + Σ裝備。此為 S勝利基準值（皆整數），
    // 最終TP = floor(基本TP × rank倍率[S1.0/A0.7/B0.4]，C以下揚陸失敗)。
    private static TP_BY_STYPE: Record<number, number> = {
        2: 5,   // 駆逐艦
        3: 2,   // 軽巡洋艦
        6: 4,   // 航空巡洋艦
        10: 7,  // (改装)航空戦艦
        16: 9,  // 水上機母艦
        17: 12, // 揚陸艦
        20: 7,  // 潜水母艦
        21: 6,  // 練習巡洋艦
        22: 15, // 補給艦
        // 未列艦種（雷巡、重巡、輕空母、戰艦、正空、潛水艦、工作艦、海防艦等）→ 0
    };
    // 裝備類別預設 TP（api_mst_slotitem_equiptype id），提供未知新裝備同類別備援。
    private static TP_BY_GEAR_CAT: Record<number, number> = {
        24: 8, // 上陸用舟艇
        30: 5, // 簡易輸送部材
        46: 2, // 特型内火艇
        43: 1, // 戦闘糧食
    };
    // 裝備 master id 專屬 TP（含陸戰部隊等非通用類別之裝備與全部大發/內火艇/糧食等明細表）。
    private static TP_BY_GEAR_MST: Record<number, number> = {
        // 上陸用舟艇 (8 TP)
        68: 8,    // 大発動艇
        166: 8,   // 大発動艇(八九式中戦車&陸戦隊)
        193: 8,   // 特大発動艇
        230: 8,   // 特大発動艇+戦車第11連隊
        355: 8,   // M4A1 DD
        408: 8,   // 装甲艇(AB艇)
        409: 8,   // 武装大発
        436: 8,   // 大発動艇(II号戦車/北アフリカ仕様)
        449: 8,   // 特大発動艇+一式砲戦車
        482: 8,   // 特大発動艇+Ⅲ号戦車(北アフリカ仕様)
        494: 8,   // 特大発動艇+チハ
        495: 8,   // 特大発動艇+チハ改
        514: 8,   // 特大発動艇+Ⅲ号戦車J型
        576: 8,   // 大発動艇(R35&フランス兵)

        // 簡易輸送部材 (5 TP)
        75: 5,    // ドラム缶(輸送用)

        // 特型内火艇 (2 TP)
        167: 2,   // 特二式内火艇
        525: 2,   // 特四式内火艇
        526: 2,   // 特四式内火艇改

        // 戦闘糧食 (1 TP)
        145: 1,   // 戦闘糧食
        150: 1,   // 秋刀魚の缶詰
        241: 1,   // 戦闘糧食(特別なおにぎり)

        // 陸戦部隊（第百一号輸送艦專用）
        496: 5,   // 陸軍歩兵部隊
        497: 7,   // 九七式中戦車(チハ)
        498: 9,   // 九七式中戦車 新砲塔(チハ改)
        499: 14,  // 陸軍歩兵部隊+チハ改
    };
    // 特殊艦娘固有 TP 加成（未退避時生效；例如鬼怒改二自帶大發效果 +8 TP）
    private static TP_BY_SHIP_MST: Record<number, number> = {
        487: 8, // 鬼怒改二
    };

    // 出擊編成的 S勝利基本輸送量。回傳 { total, gear }（gear>0 才是輸送編成，顯示端據此判斷）。
    // 已退避艦不計（見 escapedShipIds）；轟沈艦仍計入——本專案不追蹤轟沈，且轟沈在
    // 遊戲裡本來就會直接強制返航，不存在「帶著轟沈艦繼續輸送」的情境。
    fleetTP(deckIdx: number): { total: number; gear: number } {
        const deck = this.decks[deckIdx];
        if (!deck) return { total: 0, gear: 0 };
        let shipTP = 0, gearTP = 0;
        for (const sid of deck.api_ship) {
            if (sid <= 0 || this.escapedShipIds.has(sid)) continue;
            const s = this.ships.get(sid);
            if (!s) continue;
            const stype = this.master.get(s.api_ship_id)?.stype ?? 0;
            shipTP += GameState.TP_BY_STYPE[stype] ?? 0;   // 未列 = 0

            // 艦娘固有 TP 加成（例如鬼怒改二內建大發效果 +8 TP）
            const shipBonusTP = GameState.TP_BY_SHIP_MST[s.api_ship_id] ?? 0;
            gearTP += shipBonusTP;

            const slots = [...(s.api_slot ?? []), s.api_slot_ex > 0 ? s.api_slot_ex : -1];
            for (const instId of slots) {
                if (instId <= 0) continue;
                const it = this.slotItems.get(instId);
                if (!it) continue;
                // 優先查 master id 明細表，若無則按裝備類別（cat）預設值備援
                const mstTP = GameState.TP_BY_GEAR_MST[it.mst];
                if (mstTP !== undefined) {
                    gearTP += mstTP;
                } else {
                    const cat = this.masterGears.get(it.mst)?.cat ?? 0;
                    gearTP += GameState.TP_BY_GEAR_CAT[cat] ?? 0;
                }
            }
        }
        return { total: shipTP + gearTP, gear: gearTP };
    }

    fleetSummary(deckIdx: number, cn = 1) {
        const deck = this.decks[deckIdx];
        if (!deck) return null;
        let lvSum = 0, minSoku = 20;
        for (const sid of deck.api_ship) {
            if (this.escapedShipIds.has(sid)) continue;
            const s = this.ships.get(sid);
            if (!s) continue;
            lvSum += s.api_lv ?? 0;
            minSoku = Math.min(minSoku, s.api_soku ?? 20);
        }
        // speedKey：不受介面語言影響的航速代碼，供需要以其他語言輸出的呼叫端（編成寫真標題列）使用。
        const speedKey = speedKeyOf(minSoku);
        const speed = t(`speed.${speedKey}`);
        // airStale：這一隊制空的熟練度成分可能已經過時（見 alvStaleGears）。呼叫端必須
        // 標示，不能讓偏高的舊值裝成封包事實。
        return {
            lvSum, speed, speedKey, air: this.airPower(deckIdx), airStale: this.deckAlvStale(deckIdx),
            f33: this.f33(deckIdx, cn), tp: this.fleetTP(deckIdx),
        };
    }

    // 連合檢視（面板聯合艦隊鈕）頂部總覽列用：第1+第2艦隊合計。Lv／制空／TP 為
    // 純加總（各自獨立可加）；速力取兩隊合計後最慢的一艘（連合艦隊移動速度受限於
    // 全體最慢艦，邏輯與單隊算法一致，只是範圍擴大成 12 艦）。
    // 索敵(33) 是唯一的近似值：官方連合索敵公式以 12 艦一次計算、提督等級修正
    // （-ceil(0.4×hqLv)）與艦數修正（2×(6-n)）都只套一次，不是兩個單隊公式的總和；
    // 這裡沿用「各自套單隊公式再相加」的近似（精確公式未經真封包驗證，clean-room
    // 重寫風險高），數字僅供概覽參考，不追求逐位精確。
    combinedSummary(cn = 1) {
        let lvSum = 0, minSoku = 20, airMin = 0, airMax = 0, f33 = 0, tpTotal = 0, tpGear = 0;
        for (const i of [0, 1]) {
            const deck = this.decks[i];
            if (!deck) continue;
            for (const sid of deck.api_ship) {
                if (this.escapedShipIds.has(sid)) continue;
                const s = this.ships.get(sid);
                if (!s) continue;
                lvSum += s.api_lv ?? 0;
                minSoku = Math.min(minSoku, s.api_soku ?? 20);
            }
            const air = this.airPower(i);
            airMin += air.min; airMax += air.max;
            f33 += this.f33(i, cn);
            const tp = this.fleetTP(i);
            tpTotal += tp.total; tpGear += tp.gear;
        }
        // speedKey：不受介面語言影響的航速代碼，供需要以其他語言輸出的呼叫端（編成寫真標題列）使用。
        const speedKey = speedKeyOf(minSoku);
        const speed = t(`speed.${speedKey}`);
        return {
            lvSum, speed, speedKey, air: { min: airMin, max: airMax },
            airStale: this.deckAlvStale(0) || this.deckAlvStale(1),
            f33, tp: { total: tpTotal, gear: tpGear },
        };
    }

    // ── 退避可用性（面板提示用；使用者提供之遊戲設定，非封包驗證）─────────────────
    // 三顆司令部系裝備**各自綁定一種編制，不可互換**：
    //   · 107 艦隊司令部施設      → 連合艦隊。護衛退避（大破艦＋一艘健康驅逐艦一起離場）。
    //   · 272 遊撃部隊 艦隊司令部 → 七艘編成的遊撃部隊。單艦退避。
    //   · 413 精鋭水雷戦隊 司令部 → 水雷戦隊（輕巡系旗艦帶驅逐艦等小型艦）。單艦退避。
    // 裝了不對應編制的那一顆＝沒有退避選項（例：連合艦隊帶 272 無效、單艦隊帶 107 無效）。
    // **一律只看出擊主隊旗艦那一格**——裝在其他艦上完全無效，這是最常被誤解的一條。
    private static COMMAND_FACILITY_COMBINED = 107;
    private static COMMAND_FACILITY_STRIKING = 272;
    private static COMMAND_FACILITY_TORPEDO = 413;
    // 水雷戦隊編成的艦種門檻（api_mst_stype：1 海防艦／2 駆逐艦／3 軽巡洋艦／
    // 4 重雷装巡洋艦／21 練習巡洋艦）。**使用者提供之描述「以輕巡洋艦為旗艦帶領驅逐艦等
    // 小型艇」的轉寫，非封包驗證**；雷巡／練巡是否真的算旗艦資格未逐條確認，故取「能裝
    // 得上這顆的輕巡系」這個較寬的讀法——寧可提示成立、由玩家以遊戲畫面確認，也不要
    // 因為漏列一個艦種就謊報「沒有退避選項」。
    private static TORPEDO_FLAGSHIP_STYPES = new Set([3, 4, 21]);
    private static TORPEDO_CONSORT_STYPES = new Set([1, 2, 3, 4, 21]);

    private flagshipHasGear(deckIdx: number, mstIds: number[]): boolean {
        const flagshipId = (this.decks[deckIdx]?.api_ship ?? []).find((id: number) => id > 0);
        const s = flagshipId > 0 ? this.ships.get(flagshipId) : null;
        if (!s) return false;
        const slots = [...(s.api_slot ?? []), s.api_slot_ex > 0 ? s.api_slot_ex : -1];
        return slots.some((instId: number) => {
            const it = instId > 0 ? this.slotItems.get(instId) : null;
            return !!it && mstIds.includes(it.mst);
        });
    }

    /** 該艦實例的艦種 id（master 未載入時 0＝不可考）。 */
    private stypeOfShip(shipId: number): number {
        const s = this.ships.get(shipId);
        return (s && this.master.get(s.api_ship_id)?.stype) ?? 0;
    }

    /**
     * 這一隊是不是「水雷戦隊」編成＝精鋭水雷戦隊 司令部(413) 的成立前提。
     * 旗艦為輕巡系、其餘皆為驅逐艦等小型艦（門檻見 TORPEDO_*_STYPES 的說明）。
     * **使用者提供之遊戲設定的轉寫，非封包驗證**，面板只當提示。
     */
    private isTorpedoSquadron(shipIds: number[]): boolean {
        if (shipIds.length < 2) return false;
        if (!GameState.TORPEDO_FLAGSHIP_STYPES.has(this.stypeOfShip(shipIds[0]))) return false;
        return shipIds.slice(1).every(id => GameState.TORPEDO_CONSORT_STYPES.has(this.stypeOfShip(id)));
    }

    /**
     * 這次出擊「大破艦有沒有退避這條路可走」，以及成立的是哪一顆司令部。
     *
     * `state`：
     * - `'none'`     沒有任何一顆司令部**在對應的編制下**成立 → 不會出現退避選項。
     * - `'ready'`    條件看起來成立。
     * - `'noEscort'` 連合艦隊限定：旗艦帶了艦隊司令部施設，但第2艦隊找不到可當護衛艦的
     *                驅逐艦 → **遊戲不會給退避選項**。這個狀態必須讓使用者看到：
     *                「沒出現護衛退避」不等於「沒有人大破」，誤會這點就會大破進擊。
     *
     * `kind`：成立的編制種類，讓呼叫端挑正確的說明文案——**連合是「護衛退避」（大破艦
     * ＋一艘健康驅逐艦一起離場），遊撃部隊／水雷戦隊是「單艦退避」（只有大破艦離場、
     * 不需要護衛艦）**，兩者的條件與後果都不同，不能共用一套說明。
     *
     * 護衛艦規則（連合限定，使用者提供之遊戲設定）：從**第2艦隊**的 2 號艦起，**依隊內
     * 順位由上到下**挑第一艘「損傷未達小破」的驅逐艦；第1艦隊的驅逐艦再健康也不能當護衛
     * 艦，第2艦隊旗艦同樣不行。⚠️ **門檻是「未達小破」不是「滿血」**——かすり傷（殘 HP
     * 高於 75%）照樣拖得動，用滿血判定會把它謊報成 `'noEscort'`（＝「沒有退避選項」），
     * 那正是最危險的誤讀方向。判定集中在 canTowEscort()（僅供本預告）；goback_port
     * 實際標記走封包各陣列 [0]（KC3Kai），不在這裡重濾。
     */
    retreatAvailability(): RetreatAvailability {
        const none: RetreatAvailability = { state: 'none', kind: null };
        const deckIdx = this.currentSortieFleetId;
        const ships = (this.decks[deckIdx]?.api_ship ?? []).filter((id: number) => id > 0);
        const combined = this.combinedFlag > 0 && deckIdx === 0;

        if (combined) {
            // 連合艦隊只認 107。272／413 在連合艦隊完全無效，故這裡不回退去看它們。
            if (!this.flagshipHasGear(deckIdx, [GameState.COMMAND_FACILITY_COMBINED])) return none;
            const escortable = (this.decks[1]?.api_ship ?? [])
                .filter((id: number) => id > 0)
                .slice(1)                                   // 第2艦隊旗艦不能當護衛艦
                .some((id: number) => this.canTowEscort(id));
            return { state: escortable ? 'ready' : 'noEscort', kind: 'combined' };
        }

        // 單艦隊：兩顆司令部各綁一種編制，**不可互換**，107 在此完全無效。
        // 兩者都是單艦退避（不需要護衛艦），故只有 ready／none 兩態，沒有 noEscort。
        // **一顆不成立要繼續看下一顆**：旗艦可能同時帶著 272＋413（例：輕巡旗艦的六艘
        // 水雷戦隊），272 因艦數不是 7 而不成立時若直接回 none，實際成立的 413 單艦退避
        // 就會被謊報成「沒有退避選項」——那正是「沒出現退避選項 ≠ 沒有人大破」的誤讀。
        // 遊撃部隊＝七艘編成。七艘這件事本身就是 272 做出來的（封包事實，見 docs/engineering/records.md
        // 「出擊紀錄的展開檢視」），故艦數即編制的判準。
        if (ships.length === 7 && this.flagshipHasGear(deckIdx, [GameState.COMMAND_FACILITY_STRIKING])) {
            return { state: 'ready', kind: 'striking' };
        }
        if (this.isTorpedoSquadron(ships) && this.flagshipHasGear(deckIdx, [GameState.COMMAND_FACILITY_TORPEDO])) {
            return { state: 'ready', kind: 'torpedo' };
        }
        return none;
    }

    fleets(): FleetView[] {
        const dockCompleteById = new Map<number, number>();
        for (const n of this.ndockData) {
            if (n.api_state > 0 && n.api_ship_id > 0) {
                const at = Number(n.api_complete_time);
                dockCompleteById.set(n.api_ship_id as number, Number.isFinite(at) && at > 0 ? at : 0);
            }
        }
        return this.decks.map((d, i) => ({
            name: this.fleetName(d, i),
            mission: d.api_mission?.[0] > 0,
            // 遠征中的工作艦不修理；出擊中修理計時照跑，回港時結算。
            repairAnchor: d.api_mission?.[0] > 0 ? null : this.repairAnchor,
            // 出門中（出擊／遠征）不在母港，給糧不會結算。
            moraleAnchor: this.sortieAwayDecks.has(i) || d.api_mission?.[0] > 0 ? null : this.moraleAnchor,
            moraleHeld: this.moraleHeld,
            condAsOf: this.portAt,
            condPhase: this.condPhase,
            ships: d.api_ship
                .filter((id: number) => id > 0)
                .flatMap((id: number): ShipView[] => {
                    const s = this.ships.get(id);
                    if (!s) return [];
                    const mst = this.master.get(s.api_ship_id);
                    // api_slot 陣列可能超出該艦真實槽數（見 master.slotNum 註解），截斷掉
                    // 超額的 padding，避免多畫出根本不存在的空槽位。
                    const rawSlots: number[] = s.api_slot ?? [];
                    const slots = mst?.slotNum != null ? rawSlots.slice(0, mst.slotNum) : rawSlots;
                    return [{
                        id,
                        name: this.shipName(s.api_ship_id),
                        nameJa: this.shipNameJa(s.api_ship_id),
                        stype: STYPE_ABBR[mst?.stype ?? 0] ?? '',
                        mst: s.api_ship_id, stypeId: mst?.stype ?? 0,
                        ctype: mst?.ctype ?? 0,
                        aswEquipmentKnown: Array.isArray(s.api_slot)
                            && slots.every(gid => gid <= 0 || (this.gearOf(gid)?.type ?? 0) > 0)
                            && (!(s.api_slot_ex > 0) || (this.gearOf(s.api_slot_ex)?.type ?? 0) > 0),
                        asw: Array.isArray(s.api_taisen) && Number.isFinite(s.api_taisen[0]) ? s.api_taisen[0] : null,
                        ndockTime: Number(s.api_ndock_time ?? 0),
                        inDock: dockCompleteById.has(id),
                        dockCompleteAt: dockCompleteById.get(id) || null,
                        condFloorAt: this.bucketDockAtByShip.get(id)?.at ?? null,
                        ...(this.bucketDockAtByShip.has(id) ? {
                            condAtPort: this.bucketDockAtByShip.get(id)!.condBefore,
                            ...(this.bucketDockAtByShip.get(id)!.bucket ? { condFloorByBucket: true } : {}),
                        } : {}),
                        escaped: this.escapedShipIds.has(id),
                        lv: s.api_lv, hp: s.api_nowhp, maxhp: s.api_maxhp, cond: s.api_cond,
                        ...(() => {
                            const startHp = this.battleHpStart.get(id);
                            return startHp !== undefined && startHp > (s.api_nowhp ?? 0) && this.battleHpPhase
                                ? { battleHpStart: startHp, battleHpPhase: this.battleHpPhase }
                                : {};
                        })(),
                        fuel: s.api_fuel ?? 0, maxFuel: mst?.fuelMax ?? 0,
                        bull: s.api_bull ?? 0, maxBull: mst?.bullMax ?? 0,
                        firepower: Array.isArray(s.api_karyoku) ? Number(s.api_karyoku[0]) || 0 : 0,
                        luck: Array.isArray(s.api_lucky) ? Number(s.api_lucky[0]) || 0 : 0,
                        gears: slots.map((gid: number, idx: number) => {
                            const gv = this.gearOf(gid);
                            // 裝備為飛機的槽才附搭載數；滿載數取 master 的 maxeq
                            // （可能 undefined，見上方註解）。出擊途中的 api_onslot 已由
                            // spreadPlaneLoss 依封包的合計損失估算調整過，故一併標 countEst。
                            if (gv) {
                                const it = this.slotItemOf(gid);
                                const mg = it && this.masterGears.get(it.mst);
                                if (mg && AIRCRAFT_CATS.has(mg.cat)) {
                                    gv.count = s.api_onslot?.[idx] ?? 0;
                                    gv.countMax = mst?.maxeq?.[idx];
                                    if (this.planeLossEstimated.has(id) && AIR_COMBAT_CATS.has(mg.cat)) gv.countEst = true;
                                }
                            }
                            return gv;
                        }),
                        // api_slot_ex：0=該艦無補強增設能力、-1=有能力但未裝備、>0=已裝備的
                        // instId。exEmpty 標出 -1 這種「有格但空」，讓面板能畫出空的打洞格
                        // （而非像現在這樣、未裝備時整格連框都不見）。
                        exGear: s.api_slot_ex > 0 ? this.gearOf(s.api_slot_ex) : null,
                        exEmpty: s.api_slot_ex === -1,
                        // 逐槽對齊：該槽是飛機槽（mst.maxeq 有值）就帶容量，跟裡面實際裝了
                        // 什麼裝備無關（真的空著／裝了非飛機裝備都要顯示），讓「未裝備艦載機
                        // 的搭載格數」恆常可見。
                        slotCapacity: slots.map((_gid: number, idx: number) => mst?.maxeq?.[idx]),
                    }];
                }),
        }));
    }

    // 全持有艦 view：overview 等唯讀介面只能讀此 API，不自行解析 raw api_ship。
    // 同 fleets()，master／slot item 缺失時以既有名稱回退與 null 裝備安全降級。
    ownedShips(): OwnedShipView[] {
        const fleetByShip = new Map<number, number>();
        this.decks.forEach((deck, index) => {
            for (const id of deck?.api_ship ?? []) {
                if (id > 0 && !fleetByShip.has(id)) fleetByShip.set(id, index + 1);
            }
        });

        return [...this.ships.entries()].map(([id, s]) => {
            const mst = this.master.get(s.api_ship_id);
            const rawSlots: number[] = Array.isArray(s.api_slot) ? s.api_slot : [];
            const slots = mst?.slotNum != null ? rawSlots.slice(0, mst.slotNum) : rawSlots;
            const baseMst = this.baseShipId(s.api_ship_id);
            const gears = slots.map(gid => this.gearOf(gid));
            const exGear = s.api_slot_ex > 0 ? this.gearOf(s.api_slot_ex) : null;
            const pair = (v: any): [number, number] =>
                Array.isArray(v) ? [Number(v[0]) || 0, Number(v[1]) || 0] : [0, 0];
            const [karyoku, karyokuMax] = pair(s.api_karyoku);
            const [raisou, raisouMax] = pair(s.api_raisou);
            const [taiku, taikuMax] = pair(s.api_taiku);
            const [soukou, soukouMax] = pair(s.api_soukou);
            const [taisen, taisenMax] = pair(s.api_taisen);
            const [kaihi, kaihiMax] = pair(s.api_kaihi);
            const [sakuteki, sakutekiMax] = pair(s.api_sakuteki);
            const [lucky, luckyMax] = pair(s.api_lucky);
            const stats: ShipStats = {
                firepower: karyoku, torpedo: raisou, aa: taiku, armor: soukou,
                asw: taisen, evasion: kaihi, los: sakuteki, luck: lucky,
            };
            // 裸素質＝顯示值減去裝備自身加成（補強增設也算一格裝備）。見 bareStats 的估算警語。
            const bareStats = { ...stats };
            for (const g of [...gears, exGear]) {
                const ms = g && this.masterGears.get(g.mst)?.stats;
                if (!ms) continue;
                bareStats.firepower -= ms.houg; bareStats.torpedo -= ms.raig;
                bareStats.aa -= ms.tyku; bareStats.armor -= ms.souk;
                bareStats.asw -= ms.tais; bareStats.evasion -= ms.houk;
                bareStats.los -= ms.saku; bareStats.luck -= ms.luck;
            }
            return {
                id,
                masterId: s.api_ship_id ?? 0,
                nameJa: this.shipNameJa(s.api_ship_id),
                aswEquipmentKnown: Array.isArray(s.api_slot)
                    && slots.every((gid, idx) => gid <= 0 || (gears[idx]?.type ?? 0) > 0)
                    && (!(s.api_slot_ex > 0) || (exGear?.type ?? 0) > 0),
                baseMst,
                bookNo: this.pictureBookNo(baseMst ?? undefined),
                sortId: mst?.sortId ?? null,
                name: this.shipName(s.api_ship_id),
                stypeId: mst?.stype ?? 0,
                stype: stypeName(mst?.stype ?? 0),
                ctype: mst?.ctype ?? 0,
                lv: s.api_lv ?? 0,
                hp: s.api_nowhp ?? 0,
                maxhp: s.api_maxhp ?? 0,
                cond: s.api_cond ?? 0,
                locked: Number(s.api_locked) === 1,
                soku: Number(s.api_soku) || 0,
                equipTypes: [...this.equipTypesOf(s.api_ship_id)],
                sallyArea: Number(s.api_sally_area) || 0,
                fleetNo: fleetByShip.get(id) ?? null,
                gears,
                exGear,
                exEmpty: s.api_slot_ex === -1,
                exp: Array.isArray(s.api_exp) ? Number(s.api_exp[0]) || 0 : 0,
                leng: Number(s.api_leng) || 0,
                fuel: s.api_fuel ?? 0, fuelMax: mst?.fuelMax ?? 0,
                bull: s.api_bull ?? 0, bullMax: mst?.bullMax ?? 0,
                stats,
                statsMax: {
                    firepower: karyokuMax, torpedo: raisouMax, aa: taikuMax, armor: soukouMax,
                    asw: taisenMax, evasion: kaihiMax, los: sakutekiMax, luck: luckyMax,
                },
                bareStats,
                kyouka: Array.isArray(s.api_kyouka) ? s.api_kyouka.map(Number) : [],
                kyoukaMax: mst?.kyoukaMax ?? [],
                modernCap: mst == null || mst.kyoukaMax.length < 4 ? [] : [
                    ...mst.kyoukaMax,
                    Math.max(mst.luckMod, 0),
                    modernHpCap(mst.taik0, mst.taikMax, (s.api_lv ?? 0) >= 100),
                    // api_taisen[1]＝結婚前的對潛上限；0 的艦（多數空母、戰艦）不能改修對潛。
                    taisenMax > 0 ? ASW_MODERN_LIMIT : 0,
                ],
                remodelDone: mst == null ? null : mst.afterShipId === 0,
                exSlotOpen: Number(s.api_slot_ex) !== 0,
                exSlotSpecials: [...this.exSlotSpecialTypes(s.api_ship_id, s.api_lv ?? 0)],
            };
        });
    }

    /**
     * 全持有裝備 view（**一列一顆實例**）。母集合是 `this.slotItems`＝裝備庫本身，
     * 故裝備中與閒置的都在裡面，不會因為某艘艦沒編成就漏掉。
     *
     * 素質一律是 master 的**基礎值、未含改修 ★ 加成**——改修加成的公式依裝備類別與
     * 戰鬥情境（晝戰／夜戰／對潛…）而異，本專案不自行推導未經封包驗證的公式
     * （AGENTS.md 硬約束 8），故只呈現遊戲直接給的數字，由 UI 標示語意。
     *
     * 持有者反查涵蓋**艦（含補強增設）與基地航空隊**兩種。基地航空隊吃的是同一批裝備
     * 實例，漏掉它會把配置在基地的陸攻整批誤報成「閒置」。
     */
    ownedGears(): OwnedGearView[] {
        const holderOf = new Map<number, GearHolderView>();
        for (const s of this.ships.values()) {
            const name = this.shipName(s.api_ship_id);
            const sub = stypeName(this.master.get(s.api_ship_id)?.stype ?? 0);
            for (const gid of (Array.isArray(s.api_slot) ? s.api_slot : [])) {
                if (gid > 0 && !holderOf.has(gid)) holderOf.set(gid, { kind: 'ship', name, sub, ex: false });
            }
            const exId = Number(s.api_slot_ex) || 0;
            if (exId > 0 && !holderOf.has(exId)) holderOf.set(exId, { kind: 'ship', name, sub, ex: true });
        }
        for (const ab of this.airBases.values()) {
            const name = ab.api_name ?? `第${ab.api_rid}航空隊`;
            for (const sq of ab.api_plane_info ?? []) {
                // state!==1 的中隊沒有配置裝備（api_slotid 也會是 0），一併擋掉。
                const gid = Number(sq?.api_slotid) || 0;
                if (sq?.api_state === 1 && gid > 0 && !holderOf.has(gid)) {
                    holderOf.set(gid, { kind: 'lbas', name, sub: '', ex: false });
                }
            }
        }

        const out: OwnedGearView[] = [];
        for (const [id, it] of this.slotItems) {
            const m = this.masterGears.get(it.mst);
            out.push({
                id,
                mst: it.mst,
                name: localizeGear(it.mst, m?.name),
                icon: m?.icon ?? 0,
                catId: m?.cat ?? 0,
                catName: localizeEquipmentType(m?.cat, this.masterEquipTypes.get(m?.cat ?? 0) ?? ''),
                sortNo: m?.sortNo ?? 0,
                consumable: this.consumableGearIds.has(it.mst),
                level: it.level,
                alv: it.alv,
                // master 未載入時給全 0，讓 UI 照樣列得出「持有幾顆」而不是整個消失。
                stats: m?.stats ?? {
                    houg: 0, houm: 0, leng: 0, luck: 0, houk: 0, baku: 0,
                    raig: 0, saku: 0, tais: 0, tyku: 0, souk: 0,
                },
                holder: holderOf.get(id) ?? null,
            });
        }
        return out;
    }

    /**
     * 指定海域區塊（maparea）底下的海域清單，依海域序號升冪。
     * 活動作戰板用它列出「這次活動有哪幾關」——資料來自 start2 的 `api_mst_mapinfo`，
     * 登入即有，不必等玩家開過海域選擇畫面。
     */
    mapsOfArea(area: number): { no: number; name: string; opetext: string }[] {
        return [...this.masterMapInfo.values()]
            .filter(m => m.area === area)
            .sort((a, b) => a.no - b.no)
            .map(({ no, name, opetext }) => ({ no, name, opetext }));
    }

    /**
     * 該艦 master 可裝備的裝備類別 id 集合（`api_mst_slotitem_equiptype` 的 id）。
     *
     * **規則已用真實完整 start2 驗證，不是推測**：`api_mst_equip_ship` 有條目就**完整覆蓋**
     * 艦種預設，不是與之疊加——以皐月改二(418)／睦月改二(434)／大潮改二(199) 逐一核對，
     * 其 key 集合恆為「駆逐艦 stype 的 17 個預設 ∪ 例外類別(24/46)」，**從不少於預設**。
     *
     * 為什麼非得用這張表：艦種層級的 `api_mst_stype[2].api_equip_type['24']` 是 **0**
     * （＝駆逐艦不能裝上陸用舟艇），但遊戲裡有 41 艘驅逐艦裝得了大發系（皐月改二、
     * 睦月改二、大潮改二…）。只看艦種會把「大發驅逐」整批誤判成不可裝。
     *
     * master 尚未載入（無 start2）時回傳空集合，呼叫端需可降級（不可把空集合當成「都不能裝」
     * 而據以過濾掉全部艦）。
     */
    equipTypesOf(mstId: number): Set<number> {
        const override = this.shipEquipOverride.get(mstId);
        if (override) return override;
        const stype = this.master.get(mstId)?.stype;
        return (stype != null ? this.stypeEquip.get(stype) : undefined) ?? new Set();
    }

    /**
     * 該艦能放進**補強增設**的「特殊」裝備類別 id 集合。
     *
     * 「特殊」指的是 `api_mst_equip_exslot`（全艦通用清單）**以外**、靠
     * `api_mst_equip_exslot_ship` 逐裝備開放給特定艦的類別——例如「精鋭水雷戦隊 司令部」
     * 只有少數水雷戰隊旗艦放得進增設。全艦通用的那批（機銃・応急修理要員…）人人都有，
     * 拿來篩選沒有鑑別度，故**刻意不含在回傳值裡**。
     *
     * 對象判定：exslot_ship 條目的 `api_ship_ids`（艦 master id）／`api_stypes`（艦種）／
     * `api_ctypes`（艦型）任一命中即可，並須滿足 `api_req_level`。回傳的是**裝備類別 id**
     * （由 slotitem master 的 api_type[2] 換算），因為 UI 篩選問的是「能不能放司令部／電探」
     * 這種類別層級的問題，不是特定某顆裝備。
     *
     * master 未載入時回傳空集合，呼叫端不可把空集合當成「確定不能裝」。
     */
    exSlotSpecialTypes(mstId: number, lv: number): Set<number> {
        const out = new Set<number>();
        const m = this.master.get(mstId);
        if (!m) return out;
        for (const [itemId, rule] of this.exSlotItemShips) {
            if (lv < rule.reqLevel) continue;
            if (!(rule.shipIds.has(mstId) || rule.stypes.has(m.stype) || rule.ctypes.has(m.ctype))) continue;
            const cat = this.masterGears.get(itemId)?.cat;
            // 已在全艦通用清單裡的類別沒有鑑別度（見上方說明），跳過。
            if (cat && !this.exSlotTypes.has(cat)) out.add(cat);
        }
        return out;
    }

    /**
     * 指定艦隊（1–4）的艦實例 id，**依編成順序**（旗艦在首），空位不含在內。
     * ShipView 刻意不帶實例 id，但「把目前艦隊帶進作戰板編成」這類功能需要它且順序有意義
     * （1、2 號位在泊地修理／野埼給糧都有特殊語意），故獨立成一個唯讀 view API，
     * 而不是讓呼叫端去解析 raw decks（見 ownedShips() 的同一條約定）。
     */
    fleetShipIds(fleetNo: number): number[] {
        const deck = this.decks[fleetNo - 1];
        return (deck?.api_ship ?? []).filter((id: number) => id > 0);
    }

    missions(): MissionView[] {
        return this.decks
            .map((d, i) => ({ d, i }))
            .filter(({ d }) => d.api_mission?.[0] > 0 && d.api_mission[2] > 0)
            .map(({ d, i }) => {
                const m = this.masterMissions.get(d.api_mission[1]);
                return {
                    // 遠征艦隊用編成組別編號（僅數字），不用自訂命名
                    fleet: `${i + 1}`,
                    missionId: Number(d.api_mission[1]) || 0,
                    dispNo: m?.dispNo ?? '?', name: m?.name ?? '?',
                    completeAt: d.api_mission[2] as number,
                };
            });
    }

    // 目前在入渠中的艦實例 id。泊地修理與野埼給糧都會跳過入渠中的艦。
    shipsInDock(): Set<number> {
        return new Set(
            this.ndockData.filter(n => n.api_state > 0 && n.api_ship_id > 0).map(n => n.api_ship_id as number),
        );
    }

    ndocks(): NdockView[] {
        return this.ndockData
            .filter(n => n.api_state > 0)
            .map(n => ({
                ship: this.shipName(this.ships.get(n.api_ship_id)?.api_ship_id),
                completeAt: n.api_complete_time as number,
            }));
    }

    ndockSlots(): NdockSlotView[] {
        return this.ndockData.map((n, i) => {
            const state = Number(n.api_state);
            const busy = state > 0 && n.api_ship_id > 0;
            const at = Number(n.api_complete_time);
            return {
                id: Number(n.api_id) || i + 1,
                state,
                ship: busy ? this.shipName(this.ships.get(n.api_ship_id)?.api_ship_id) : null,
                completeAt: busy && Number.isFinite(at) && at > 0 ? at : null,
            };
        });
    }

    // 遊戲入渠艦船選擇清單的預設「損傷順」：耐久比例由低到高；比例相同時依 api_sort_id 升冪，
    // 與其他遊戲清單的同值次序一致（開發者提供的入渠畫面截圖：滿血的金剛改二丙 1017→比叡改二丙 1027
    // →榛名改二丙 1038→霧島 1041→霧島改二丙 1047；圖鑑編號與艦實例 id 都排不出這個順序）。
    // 遠征中的艦遊戲同樣列出（蓋「遠征」章、無法選取）。sort_id 不可考的放最後，再以艦實例 id 穩定排序。
    damagedShips(): DamagedShipView[] {
        const inDock = this.shipsInDock();
        const fleetOf = new Map<number, number>();
        const expedDecks = new Set<number>();
        this.decks.forEach((d, i) => {
            if (d?.api_mission?.[0] > 0) expedDecks.add(i);
            for (const id of d?.api_ship ?? []) if (id > 0 && !fleetOf.has(id)) fleetOf.set(id, i);
        });
        const sortieDecks = new Set<number>();
        if (this.sortieInfo) {
            sortieDecks.add(this.currentSortieFleetId);
            if (this.combinedFlag > 0 && this.currentSortieFleetId === 0) sortieDecks.add(1);
        }
        const rows: (DamagedShipView & { sortId: number | undefined })[] = [];
        for (const [id, s] of this.ships) {
            // 演習中的艦用開戰前的實際血量：演習受損回港就恢復，不是入渠對象。
            const hp = this.practiceRealHp?.get(id) ?? Number(s.api_nowhp);
            const maxhp = Number(s.api_maxhp);
            if (!(maxhp > 0) || !(hp >= 0) || hp >= maxhp || inDock.has(id)) continue;
            const deck = fleetOf.get(id);
            const time = Number(s.api_ndock_time);
            rows.push({
                id,
                name: this.shipName(s.api_ship_id),
                nameJa: this.shipNameJa(s.api_ship_id),
                stypeId: this.master.get(s.api_ship_id)?.stype ?? 0,
                lv: Number(s.api_lv) || 0,
                hp, maxhp,
                fleet: deck === undefined ? null : deck + 1,
                onExpedition: deck !== undefined && expedDecks.has(deck),
                ndockTime: (deck !== undefined && sortieDecks.has(deck)) || !(time > 0) ? null : time,
                sortId: this.master.get(s.api_ship_id)?.sortId,
            });
        }
        const sortKey = (v: number | undefined) => v ?? Number.POSITIVE_INFINITY;
        return rows
            .sort((a, b) => a.hp * b.maxhp - b.hp * a.maxhp || sortKey(a.sortId) - sortKey(b.sortId) || a.id - b.id)
            .map(({ sortId: _sortId, ...row }) => row);
    }

    // 只列「建造中／完成待領取」（state 2/3）；已解鎖但空塢(0)或未解鎖(-1)不算需要關注的計時項目，
    // 與 missions()/ndocks() 只顯示進行中項目的慣例一致。
    kdocks(): KdockView[] {
        return this.kdockData
            .filter(k => k.api_state === 2 || k.api_state === 3)
            .map(k => ({
                id: k.api_id,
                state: k.api_state,
                ship: k.api_created_ship_id > 0 ? this.shipName(k.api_created_ship_id) : '?',
                completeAt: k.api_complete_time as number,
            }));
    }

    // ── 基地航空隊 ──────────────────────────────

    /**
     * 基地航空隊**出撃**制空。公式與艦上 `airPower()` 不同（wikiwiki／KC3Kai）：
     *
     *   各中隊 = ⌊(対空 + 1.5×迎撃 + 改修補正) × √搭載 + 機種熟練補正⌋
     *   合計   = ⌊Σ中隊 × 陸偵倍率⌋
     *
     * ⚠️ 以下三項都會影響基地航空隊制空，計算不可省略：
     *   1. **迎撃×1.5**（局戦/陸戦 `api_type[2]=48` 才有；`api_houk` 在這類裝備＝迎撃
     *      不是迴避）。隼II型(64戦隊) 一格就差約 +32。
     *   2. **陸偵出撃倍率**：同隊有 type 49 時依索敵 ≥9 → ×1.18、否則 ×1.15
     *      （只認陸上偵察機，艦偵／水偵不套這條；防空倍率是另一套，本函式不算防空）。
     *   3. **改修★**：陸攻 0.5√★、陸偵 0.2×★（艦戦/局戦仍是 0.2×★）。陸攻這項
     *      舊 wiki 曾寫「改修不影響制空」，但 KC3Kai 與實測對得上的是 0.5√★。
     */
    lbasAirPower(areaId: number, rid: number): { min: number; max: number } {
        const ab = this.airBases.get(airBaseKey({ areaId, rid }));
        let min = 0, max = 0;
        if (!ab) return { min, max };
        let reconModifier = 1;
        for (const sq of ab.api_plane_info ?? []) {
            if (sq.api_state !== 1 || sq.api_slotid <= 0) continue;
            const onslot = sq.api_count ?? 0;
            if (onslot <= 0) continue;
            const it = this.slotItems.get(sq.api_slotid);
            const g = it && this.masterGears.get(it.mst);
            if (!it || !g) continue;
            const t = g.cat;
            // 制空參與機種：艦戦(6)・水戦(45)・**局戦/陸戦(48)**・艦爆(7)・艦攻(8)・
            //              水爆(11)・陸攻(47)・陸偵(49)・噴式機(56/57)。
            // ⚠️ 48 是局戦／陸戦，必須納入基地航空隊制空；56/57 是噴式機，不屬於局戦／陸戦。
            const isDB = t === 7;
            const isSPB = t === AIR_TB_SEAPLANE_BOMBER;
            const isInterceptor = t === 48;   // 局戦/陸戦（迎撃欄位只在這類成立）
            const isLBA = t === 47;           // 陸攻
            const isLBR = t === 49;           // 陸偵
            if (!(AIR_TB_FIGHTER.has(t) || isDB || t === 8 || isSPB || isLBA || isLBR
                || t === 56 || t === 57)) continue;
            // 改修補正：艦戦/水戦/局戦/陸偵 +0.2★、艦爆 +0.25★、陸攻 0.5√★
            const improve = AIR_IMP_FIGHTER.has(t) || isLBR ? 0.2 * it.level
                : isDB ? 0.25 * it.level
                : isLBA ? 0.5 * Math.sqrt(it.level)
                : 0;
            // 出撃対空相當値＝対空 + 1.5×迎撃（迎撃＝局戦的 api_houk）+ 改修
            const intercept = isInterceptor ? (g.stats.houk ?? 0) : 0;
            const aa = g.aa + 1.5 * intercept + improve;
            const alv = Math.min(7, it.alv);
            const tb = AIR_TB_FIGHTER.has(t) ? GameState.BONUS_F[alv]
                : isSPB ? GameState.BONUS_SPB[alv] : 0;
            const base = aa * Math.sqrt(onslot) + tb;
            min += Math.floor(base + Math.sqrt(GameState.EXP_LO[alv] / 10));
            max += Math.floor(base + Math.sqrt(GameState.EXP_HI[alv] / 10));
            if (isLBR) {
                // 多架陸偵取最高倍率（KC3Kai fighterPowerReconModifier）
                reconModifier = Math.max(reconModifier, g.los >= 9 ? 1.18 : 1.15);
            }
        }
        return {
            min: Math.floor(min * reconModifier),
            max: Math.floor(max * reconModifier),
        };
    }

    airBases_(): AirBaseView[] {
        const result: AirBaseView[] = [];
        for (const [, ab] of this.airBases) {
            const squadrons: SquadronView[] = (ab.api_plane_info ?? []).map((sq: any) => {
                if (sq.api_state !== 1 || sq.api_slotid <= 0) {
                    return {
                        slotId: 0, state: sq.api_state ?? 2,
                        name: t('lbas.notDeployed'), short: '—', cat: 'c-etc', icon: -1, mst: 0,
                        level: 0, alv: 0,
                        count: 0, maxCount: sq.api_max_count ?? 0,
                        cond: Number.isFinite(sq.api_cond) ? sq.api_cond : null,
                    };
                }
                const it = this.slotItems.get(sq.api_slotid);
                const g = it && this.masterGears.get(it.mst);
                const icon = GEAR_ICON[g?.icon ?? 0] ?? { s: '装', c: 'c-etc' };
                return {
                    slotId: sq.api_slotid,
                    state: sq.api_state,
                    name: this.gearName(it?.mst),
                    short: icon.s, cat: icon.c, icon: g?.icon ?? 0, mst: it?.mst ?? 0,
                    level: it?.level ?? 0, alv: it?.alv ?? 0,
                    count: sq.api_count ?? 0, maxCount: sq.api_max_count ?? 0,
                    cond: Number.isFinite(sq.api_cond) ? sq.api_cond : null,
                };
            });
            const dist = ab.api_distance;
            const distance = (dist?.api_base ?? 0) + (dist?.api_bonus ?? 0);
            const airPower = this.lbasAirPower(ab.api_area_id, ab.api_rid);
            const key = airBaseKey({ areaId: ab.api_area_id, rid: ab.api_rid });
            result.push({
                areaId: ab.api_area_id, rid: ab.api_rid,
                name: ab.api_name ?? `第${ab.api_rid}航空隊`,
                actionKind: ab.api_action_kind ?? 0,
                distance,
                squadrons,
                airPower,
                condAsOf: this.airBaseCondAsOf.get(key) ?? null,
                condRate: this.airBaseCondMinRate.get(key) ?? lbasRecoveryRate(ab.api_action_kind),
            });
        }
        // 按 area_id → rid 排序
        result.sort((a, b) => a.areaId - b.areaId || a.rid - b.rid);
        return result;
    }

    /**
     * 由 `api_req_air_corps/*` 的請求參數找出要更新的基地 key。
     *
     * ⚠️ 這一族端點（set_plane／supply／set_action／change_name）**完全沒有真封包樣本**，
     * 欄位名依社群工具慣例推定，故解析一律防禦：
     *  - `api_base_id` 可能是逗號分隔的多個基地（`set_action` 已實測會這樣送，補給若有
     *    「一括補給」極可能同形）；必須逐項解析，否則無法更新對應基地的機數。
     *  - `api_area_id` 缺席時，若該 rid 在目前的 airBases 裡唯一就用那一個；不唯一不猜。
     */
    /*
     * 2026-08-04 追記（samples/air-corps-supply.json）：真封包的 supply 請求是
     * `api_area_id=62, api_base_id=1, api_squadron_id=4`——**單一基地、逐中隊**，
     * api_area_id 有送。故實務上一律走「單一 key」那條路；逗號分隔與 area 缺席的
     * 退路目前只有 set_action 用得到（那個是實測會送 `1,2`），其餘屬防禦性保留。
     */
    private resolveAirBaseKeys(req: Record<string, string>): { key: string; index: number }[] {
        const area = req.api_area_id;
        const out: { key: string; index: number }[] = [];
        // index＝該基地在 api_base_id 裡的位置：同一族請求的其他參數（如 set_action 的
        // api_action_kind）是**逐位對應**的，解不出來的位置不能讓後面的整排位移。
        String(req.api_base_id ?? '').split(',').forEach((raw, index) => {
            const rid = raw.trim();
            if (!rid) return;
            const key = airBaseKey({ areaId: area, rid });
            if (this.airBases.has(key)) { out.push({ key, index }); return; }
            // area 對不上（或沒送）時的唯一解退路
            const sameRid = [...this.airBases.keys()].filter(k => k.endsWith(`_${rid}`));
            if (sameRid.length === 1) out.push({ key: sameRid[0]!, index });
        });
        return out;
    }

    /**
     * 補給請求對應的基地裡，各中隊目前記錄的缺機數（max − count，只含缺機的中隊）。須在 reducer 套用前讀取。
     * 解不出唯一基地時回 null。機數只有 base_air_corps／mapinfo／set_plane／supply 會更新，戰鬥封包不帶，
     * 所以出擊後尚未重讀基地就補給時，記錄的缺機數可能少於實際（呼叫端不得把 0 當成「沒有損失」）。
     */
    airSupplyShortfall(req: Record<string, string>): Map<number, number> | null {
        const keys = this.resolveAirBaseKeys(req);
        const info = keys.length === 1 ? this.airBases.get(keys[0]!.key)?.api_plane_info : undefined;
        if (!Array.isArray(info)) return null;
        const shortfall = new Map<number, number>();
        for (const sq of info) {
            const missing = Number(sq?.api_max_count) - Number(sq?.api_count);
            if (Number.isFinite(missing) && missing > 0) shortfall.set(Number(sq.api_squadron_id), missing);
        }
        return shortfall;
    }

    /** 記下「這個基地的 cond 是這一刻觀測到的」，並把回復速度重設為當下的札 */
    private markAirBaseCondObserved(key: string, ts: number) {
        if (!Number.isFinite(ts)) return;
        this.airBaseCondAsOf.set(key, ts);
        this.airBaseCondMinRate.set(key, lbasRecoveryRate(this.airBases.get(key)?.api_action_kind));
    }

    actionLabel(kind: number): string {
        return kind >= 0 && kind <= 4 ? t(`ab.action.${kind}`) : t('ab.action.unknown', { n: kind });
    }

    /**
     * 基地航空隊中隊疲勞的面板狀態碼。
     *
     * **`api_cond` 是顯示碼，不是遊戲內部的 0–46 疲勞值**（0 若是原始值就會是最慘的赤，
     * 但收到全 0 的那份封包時遊戲畫面六隊全無標記）。對照（2026-08-04 以四份真封包
     * ＋實機畫面定案，同一隊 62_2 在一晚內隨著連續出撃走完 0→1→2→3）：
     *
     *   · `0` → 全滿／完全休息，無標記　`samples/mapinfo-air-base.json`（六隊 24 中隊全 0）
     *   · `1` → **輕度疲勞，但遊戲同樣不顯示標記**　`samples/mapinfo-air-base-tired.json`
     *     ＋ `samples/air-corps-supply.json`（剛出撃回來補給的中隊）。KC3Kai 會把 0 與 1
     *     畫成兩種不同表情，本專案同樣分開（1 給淡色小點，不給黃臉）。
     *   · `2` → 橙（中度疲勞）　`samples/mapinfo-air-base-exhausted.json`
     *   · `3` → 赤（重度疲勞）　`samples/mapinfo-air-base-red.json`（使用者確認「紅臉更疲勞」）
     *   · 其餘 → `unknown`，顯示原始值不猜
     *
     * ⚠️ 四段對照固定為：0/1 都無標記、2 橙、3 赤；未知值保留原始數字，不推測語意。
     */
    lbasCondState(cond: number | null): 'normal' | 'mild' | 'tired' | 'exhausted' | 'unknown' {
        if (cond == null || !Number.isFinite(cond)) return 'unknown';
        if (cond === 0) return 'normal';
        if (cond === LBAS_COND_MILD) return 'mild';
        if (cond === LBAS_COND_TIRED) return 'tired';
        if (cond === LBAS_COND_EXHAUSTED) return 'exhausted';
        return 'unknown';
    }

    /**
     * 套用「經過時間」後的疲勞狀態——**面板一律用這支，不要直接用 `lbasCondState()`**。
     *
     * `api_cond` 是觀測當下的快照；遊戲每 3 分鐘在伺服器端回復一次且不推封包，所以放著
     * 不處理會讓面板持續顯示遊戲中已消失的標記。這裡只做單向推論：
     * **連最慢的回復速度都足以到達下一段時**才降級（赤→橙→輕度），其餘原樣回傳。
     * 詳見 `utils/lbas-cond.ts`。
     */
    lbasCondStateNow(
        cond: number | null,
        base: Pick<AirBaseView, 'condAsOf' | 'condRate'>,
        now = Date.now(),
    ): ReturnType<GameState['lbasCondState']> {
        if (base.condAsOf == null) return this.lbasCondState(cond);
        // 降級是連續的（赤→橙→無標記），不是「有標記／沒標記」兩態——
        // 赤已經確定回到橙時就該畫黃臉，繼續畫紅臉同樣是過度斷言。
        return this.lbasCondState(lbasCondDowngrade(cond, base.condRate, now - base.condAsOf));
    }

    /**
     * 這個疲勞標記現在有多少把握——`certain`＝確定還在、`possiblyRecovered`＝可能已退掉
     * （面板要淡化表現、不得斷言）、`clear`＝必定已退（`lbasCondStateNow` 會直接回 normal）。
     * 本來就沒有標記或未知碼時回 null。詳見 `utils/lbas-cond.ts`。
     */
    lbasCondCertaintyNow(
        cond: number | null,
        base: Pick<AirBaseView, 'condAsOf' | 'condRate'>,
        now = Date.now(),
    ): 'certain' | 'possiblyRecovered' | 'clear' | null {
        if (base.condAsOf == null) return lbasCondCertainty(cond, base.condRate, 0);
        return lbasCondCertainty(cond, base.condRate, now - base.condAsOf);
    }

    /** 正常中隊回空字串，讓面板如遊戲本體般不額外顯示標記。 */
    lbasCondLabel(cond: number | null): string {
        return this.lbasCondLabelOf(this.lbasCondState(cond), cond);
    }

    /**
     * 依**狀態**取標籤——經過時間降級後的狀態要用這支，不能再拿原始 cond 去查
     * （赤降級成橙之後，標籤必須跟著變）。
     */
    lbasCondLabelOf(kind: ReturnType<GameState['lbasCondState']>, cond: number | null): string {
        if (kind === 'normal') return '';
        if (kind === 'mild') return t('lbas.cond.mild');
        if (kind === 'tired') return t('lbas.cond.tired');
        if (kind === 'exhausted') return t('lbas.cond.exhausted');
        return t('lbas.cond.unknown', { n: cond ?? '?' });
    }

    /** 某海域的基地整備等級；尚未收過 mapinfo 的擴充資訊時回 null（不可考）。 */
    airBaseMaintenanceLevel(areaId: number): number | null {
        return this.airBaseMaintenanceLevels.get(areaId) ?? null;
    }

    // 通常海域依介面語言查共用譯名表（utils/map-names.ts）；master 名稱與表中日文不一致
    // （遊戲改名）時退回 master 原名。活動海域只有 master 名稱。
    mapAreaName(id: number) {
        const name = this.masterMapAreas.get(id);
        const lang = getLang();
        const local = lang === 'ja' ? null : areaName(id, lang);
        if (local && (!name || AREA_NAMES[id]?.jp === name)) return local;
        if (name) return name;
        if (id === 6) return t('area.central');
        if (id === 7) return t('area.southwest');
        if (id > 10) return t('area.event');
        return t('area.generic', { n: id });
    }

    /** 寫入伺服器提供的量表值（一律取代推算）；開發版同段不符時印出差異供核對扣量規則。 */
    private setServerMapGauge(mapId: number, next: Omit<MapGaugeView, 'source'>): void {
        const previous = this.mapGauges.get(mapId);
        const serverGauge: MapGaugeView = { ...next, source: 'server' };
        this.mapGauges.set(mapId, serverGauge);
        if ((import.meta as { env?: { COMMAND?: string } }).env?.COMMAND === 'serve') {
            const diff = gaugeEstimateMismatch(previous, serverGauge);
            if (diff) {
                console.warn('[Fleet Chronometer] 量表推算與伺服器值不一致', {
                    map: `${Math.floor(mapId / 10)}-${mapId % 10}`,
                    ...diff,
                });
            }
        }
    }

    // 目前出擊海域的關卡進度（見 mapGauges 的驗證狀態註解）。無資料時回傳 null，
    // 面板端要處理「不顯示」。EO（拡張作戦）剩餘挑戰次數尚未實作——來源封包/欄位未知，
    // 待日後從待驗證清單取得樣本後補上。
    currentMapGauge(): MapGaugeView | null {
        if (!this.sortieInfo) return null;
        const id = this.sortieInfo.mapArea * 10 + this.sortieInfo.mapNo;
        return this.mapGauges.get(id) ?? null;
    }

    private mapBossHpKey(mapId: number, gauge: MapGaugeView | undefined): string {
        return `${mapId}:${gauge?.selectedRank ?? 0}:${gauge?.gaugeNum ?? '?'}`;
    }

    /** 將目前 mapinfo 所指的 gauge baseHp 載入相容快取；不碰其他 gauge 的紀錄。 */
    private syncMapBossHp(mapId: number): void {
        const stored = this.mapBossHpByGauge.get(this.mapBossHpKey(mapId, this.mapGauges.get(mapId)));
        if (stored != null && stored > 0) this.mapBossHp.set(mapId, stored);
        else this.mapBossHp.delete(mapId);
    }

    /** 清掉目前顯示用快取；`forgetGauge` 只用於封包明示同一 gauge 已重置。 */
    private clearMapBossHp(mapId: number, forgetGauge = false): void {
        if (forgetGauge) {
            this.mapBossHpByGauge.delete(this.mapBossHpKey(mapId, this.mapGauges.get(mapId)));
        }
        this.mapBossHp.delete(mapId);
    }

    /**
     * 只有同一條血條觀測到的 Boss HP 才能拿來判斷斬殺線。
     * 舊的一般圖沒有 gaugeNum，沿用目前 mapBossHp 的相容快取；活動圖有 gaugeNum 時若沒有
     * 同 gaugeNum 的實戰證據，保持不可考，不拿其他血條的 HP 猜測。
     */
    private bossHpForGauge(mapId: number, gauge: MapGaugeView): number | null {
        // 活動圖的 `gaugeNum` 是血條身分；有明示身分時不能退回舊的單一 map 快取，
        // 否則上一條血條的 Boss HP 會把新血條提前標成 Final。只有沒有 gaugeNum 的
        // 舊一般圖資料才沿用相容快取。
        const bossHp = this.mapBossHpByGauge.get(this.mapBossHpKey(mapId, gauge))
            ?? (gauge.gaugeNum === undefined ? this.mapBossHp.get(mapId) : undefined);
        if (!bossHp || bossHp <= 0) return null;
        return bossHp;
    }

    /** 累積同一 map／難度／血條有效 Boss 的 baseHp（同 Boss 取最低形態 HP）。 */
    observeMapBossHp(mapArea: number, mapNo: number, bossHp: number, gaugeNum?: number): void {
        if (!Number.isFinite(bossHp) || bossHp <= 0) return;
        const mapId = mapArea * 10 + mapNo;
        const currentGauge = this.mapGauges.get(mapId);
        const gauge: MapGaugeView | undefined = gaugeNum === undefined
            || gaugeNum === currentGauge?.gaugeNum
            ? currentGauge
            : currentGauge ? { ...currentGauge, gaugeNum } : undefined;
        const key = this.mapBossHpKey(mapId, gauge);
        const known = this.mapBossHpByGauge.get(key);
        const baseHp = known == null ? bossHp : Math.min(known, bossHp);
        this.mapBossHpByGauge.set(key, baseHp);
        if (key === this.mapBossHpKey(mapId, currentGauge)) this.mapBossHp.set(mapId, baseHp);
    }

    // 目前出擊海域的 mapId；沒在出擊時為 null。下面兩支的預設對象。
    private currentMapId(): number | null {
        return this.sortieInfo ? this.sortieInfo.mapArea * 10 + this.sortieInfo.mapNo : null;
    }

    // 「尚未攻略的 boss 撃破型量表」清單（mapId 由小到大）。**不需要正在出擊**——量表值
    // 來自 api_get_member/mapinfo（點開出擊海域選單就送來），斬殺線來自本機出擊紀錄，
    // 兩者在母港都已到齊。面板據此在未出擊時也能顯示各活動海域的攻略進度。
    // maxHp=9999＝尚未選擇難度的佔位值，不是真實滿血，一律排除。
    unclearedHpGaugeMaps(): { mapId: number; mapArea: number; mapNo: number; gauge: MapGaugeView }[] {
        const out: { mapId: number; mapArea: number; mapNo: number; gauge: MapGaugeView }[] = [];
        for (const [mapId, gauge] of this.mapGauges) {
            if (gauge.cleared || gauge.gaugeType !== 2) continue;
            if (gauge.maxHp <= 0 || gauge.maxHp === 9999 || gauge.nowHp <= 0) continue;
            out.push({ mapId, mapArea: Math.floor(mapId / 10), mapNo: mapId % 10, gauge });
        }
        return out.sort((a, b) => a.mapId - b.mapId);
    }

    // boss擊破型量表的剩餘攻略次數估算。boss HP 需先實戰擊破一次才知。
    // TP輸送型不以艦隊TP反推場數：面板直接顯示封包的剩餘TP，避免把不同勝利
    // 評價、退避與裝備變動造成的推測值誤當成確定次數。
    // mapId 省略＝目前出擊海域（沿用舊呼叫端語意）；帶入即可查任一海域，不必正在出擊。
    mapRemainingRuns(mapId?: number): number | null {
        const id = mapId ?? this.currentMapId();
        if (id == null) return null;
        const g = this.mapGauges.get(id);
        if (!g || g.maxHp <= 0 || g.maxHp === 9999) return null;
        if (g.gaugeType === 2) {
            const bossHp = this.bossHpForGauge(id, g);
            if (!bossHp || bossHp <= 0) return null;
            return Math.max(0, Math.ceil(g.nowHp / bossHp));
        }
        return null;
    }

    // boss 撃破型量表是否已進入斬殺期。poi 的活動解謎工具與遊戲中的「最後一場」
    // 語意一致：殘量小於或等於最終形態 Boss 旗艦 HP 時，下一次到王就是斬殺期。
    // 同上：mapId 省略＝目前出擊海域，帶入即可在母港查任一海域。
    mapInFinalPhase(mapId?: number): boolean {
        const id = mapId ?? this.currentMapId();
        if (id == null) return false;
        const g = this.mapGauges.get(id);
        if (!g || g.cleared || g.gaugeType !== 2 || g.nowHp <= 0
            || g.nowHp >= g.maxHp || g.maxHp <= 1 || g.maxHp === 9999) return false;
        // 活動圖的量表會依難度改變；沒有有效難度時不能把其他難度的歷史門檻套進來。
        // 一般海域 selectedRank 固定為 0，仍可使用本機觀測到的 Boss HP。
        if (Math.floor(id / 10) >= 10 && g.selectedRank <= 0) return false;
        // **唯一不需要 Boss HP 的判定**：量表進入最終段後，對 boss 旗艦的傷害不會把它打到
        // 0，而是 floor 在 1（唯有實際沉沒 boss 旗艦才變 0＝通關，見「關卡進度」一節）。
        // 所以 nowHp===1 這個值本身就是「已在最終段」的封包事實——只要 boss 旗艦 HP > 1
        // 就必然成立，不必知道它到底是多少。零紀錄的新環境在最後一場也能標出斬殺期。
        if (g.nowHp === 1) return true;
        const bossHp = this.bossHpForGauge(id, g);
        return bossHp != null && bossHp > 0 && g.nowHp <= bossHp;
    }

    // ── 待驗證封包自動偵測 ──────────────────────────────
    // 比照 KC3Kai 已可轉寫的機制，僅保留「表／欄位更新」類且不會洗版的鉤子。
    // 命中時回傳人類可讀分類；main.ts 只在 live 事件呼叫並寫入 db.wanted。
    wantedTag(path: string, api: any, _req?: Record<string, string>): string | null {
        // 渦潮：表內已查表扣減；表外且真有 api_happening 才抓（活動新紫點，供補表）。
        if ((path === 'api_req_map/next' || path === 'api_req_map/start')
            && this.sortieInfo && this.maelstromUnknownCount < 3) {
            const happening = readMaelstromHappening(api);
            const edgeId = Number(api?.api_no);
            if (happening && Number.isFinite(edgeId)
                && !lookupMaelstromLoss(this.sortieInfo.mapArea, this.sortieInfo.mapNo, edgeId)) {
                this.maelstromUnknownCount++;
                return t('wanted.tagMaelstromUnknown', {
                    map: `${this.sortieInfo.mapArea}-${this.sortieInfo.mapNo}`,
                    edge: edgeId,
                    n: this.maelstromUnknownCount,
                });
            }
        }
        // 未知 sally 系欄位＝標籤名最可能的所在（查不到＝只能手動命名）。
        if (this.sallyKeySampleCount < 3) {
            const key = findUnknownSallyKey(api);
            if (key) {
                this.sallyKeySampleCount++;
                return t('wanted.tagSallyKey', { key, path });
            }
        }
        return null;
    }
}

/**
 * 依 `api_squadron_id` 合併中隊，未被提及的中隊原樣保留。
 *
 * 為什麼不能直接覆蓋整排：`set_plane`／`supply` 的回應**只帶被更動的中隊**，不是完整四格。
 * 回應只帶被更動的中隊，直接覆蓋 `ab.api_plane_info` 會把沒動到的中隊整個丟掉——換一架
 * 飛機就剩一格、換兩架剩兩格，且 `lbasAirPower()` 與 `airBases_()` 都直接讀這個陣列，
 * 所以制空與格數會一起錯，要回母港收到完整的 `base_air_corps` 才會修回來。
 *
 * 合併在「回應是完整四格」的情況下與覆蓋等價（四個 id 都會被蓋掉），故不論回應是部分
 * 還是完整都安全。中隊被卸下時遊戲送的是 `api_state:0` 的條目而非缺席，不會殘留舊值。
 */
function mergeSquadrons(current: unknown, incoming: unknown): unknown {
    if (!Array.isArray(incoming)) return current;
    if (!Array.isArray(current) || current.length === 0) return incoming;
    const byId = new Map<unknown, any>();
    for (const sq of current) byId.set(sq?.api_squadron_id, sq);
    for (const sq of incoming) {
        // 沒有 api_squadron_id 可對位就無從合併，退回整排覆蓋，不猜測缺失的對位。
        if (sq?.api_squadron_id == null) return incoming;
        byId.set(sq.api_squadron_id, sq);
    }
    return [...byId.values()].sort(
        (a, b) => (a?.api_squadron_id ?? 0) - (b?.api_squadron_id ?? 0));
}

// 已知的 sally 系欄位。出現在這之外的 sally 系 key＝標籤名驗證鉤子的命中目標（見 wantedTag）。
const KNOWN_SALLY_KEYS = new Set(['api_sally_area', 'api_sally_flag']);

/**
 * 淺層搜尋未知的 sally 系欄位名，命中回傳該 key，否則 null。
 * 深度上限 3、陣列只看首元素——start2 這種 1MB＋、含 1755 艘艦的封包每筆都會經過這裡，
 * 不能全走訪。深度 3 足以涵蓋「新增的頂層 master 表」與「既有表元素上的新欄位」兩種形態。
 */
function findUnknownSallyKey(node: unknown, depth = 0): string | null {
    if (depth > 3 || node == null || typeof node !== 'object') return null;
    if (Array.isArray(node)) return node.length ? findUnknownSallyKey(node[0], depth + 1) : null;
    for (const [k, v] of Object.entries(node)) {
        if (k.toLowerCase().includes('sally') && !KNOWN_SALLY_KEYS.has(k)) return k;
        const hit = findUnknownSallyKey(v, depth + 1);
        if (hit) return hit;
    }
    return null;
}
