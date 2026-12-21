import Dexie, { type Table } from 'dexie';
import type { PlanStage, PlanTag } from './event-plan';
import type { ClearSource, GaugeAtStart, LandingHp } from './gauge-clear';
import type { SortieBill } from './sortie-bill';
import type { RemodelGoalRow } from './remodel-goals';
import type { StockpileGoalRow } from './stockpile';
import type { SenkaMonthRow, SenkaRankingRow } from './senka-store';
import type { MapInfoPart } from './map-resource';
import type { PostProcessSkipEntry } from './post-process-step';
import { listedQuestNos, mergeQuestSeen } from './quest-seen';

// 事件日誌一筆 = provider 合約的載體。所有封包來源（目前 MAIN world interceptor；
// 未來 Native Companion / Proxy）交件時都必須滿足以下不變量，下游（GameState、面板）
// 才能對「封包從哪來」一無所知地運作：
//   · path：已去 `/kcsapi/` 前綴與 `svdata=`，形如 `api_port/port`（interceptor 負責）
//   · api ：已 JSON.parse 且取出 `api_data`（無則為整包）
//   · req ：URLSearchParams 解出的表單欄位，且已剔除 `api_token`、`api_verno`
//           （token 不落地為硬約束，見 AGENTS.md 硬約束 2，bridge 負責）
// 交件唯一入口是 background.ts 的 ingestEvent()，勿在他處直接 db.events.add（繞過合約）。
export interface ApiEventRow {
    id?: number;
    ts: number;
    path: string;
    api: unknown;
    req: Record<string, string>;
    // Batch 2.1 的 bridge 傳輸識別碼。歷史事件沒有此欄位，故保持 optional。
    captureId?: string;
    // 後續 post-processing 的處理狀態。未標記的歷史事件不是待處理工作。
    postProcessState?: 'pending' | 'processing' | 'done';
    // 封包來源。在各傳輸邊界標記（runtime message = main、connectNative = native…），
    // 多來源並存時用來除錯分辨髒資料出自哪個 provider。未標記者視為 'main'（相容歷史事件）。
    source?: 'main' | 'native' | 'proxy';
}

// 待驗證封包（自動擷取）：GameState.wantedTag() 判定符合待驗證條件時記一筆，
// 供「動態」分頁直接複製，不必再手動翻 Network 面板。見 docs/engineering/capture.md「待驗證封包的擷取」。
export interface WantedRow {
    id?: number;
    eventId: number;   // 對應 events.id，取完整 api 時用
    tag: string;        // 人類可讀分類，如「自軍聯合艦隊戰鬥」
    ts: number;
    path: string;
}

// 出擊紀錄（消化後的摘要，「紀錄」分頁用）。獨立於原始事件日誌：
// events 表會被裁剪（見 background.ts pruneEvents），本表永久保留、每筆 <1KB。
// 主鍵 eventId（battleresult 或基地空襲 map/next 的 events.id）→ 重播時 put 冪等，
// 面板重開會自動從既有事件回填，不會重複。
export interface SortieLogRow {
    eventId: number;
    sortieKey: number;   // 本次出擊的 api_req_map/start 事件 id（分組用）
    ts: number;
    map: string;         // '6-5'
    node: number;        // 當前節點 edge id
    boss: boolean;
    kind: 'battle' | 'raid';   // raid = 基地空襲（api_destruction_battle）
    rank: string;              // 結算 rank；raid 時為空字串
    seiku: number | null;      // 制空 0互角/1確保/2優勢/3劣勢/4喪失；無航空戰 = null
    enemyIds: number[];        // 敵主隊 master id
    enemyIdsEscort: number[];
    drop: string | null;
    // battle-result 已驗證的 api_get_ship.api_ship_id。舊資料可能沒有；不得由 drop 名稱反推。
    dropMst?: number;
    // 打撈當下鎮守府有沒有這條艦線（GameState battleInfo.dropIsNew 的結論，與面板 Drop 晶片同源）。
    // 只在有 dropMst 時寫。舊紀錄與匯入列缺席：當時的名冊無從還原，讀取端改用入手紀錄推算（見 drop-new-ship.ts）。
    dropNew?: boolean;
    // 結算掉落的道具（`api_get_useitem` 的原始 useitem id，例如秋刀魚 68）。三態：
    // 欄位缺席＝不可考（舊紀錄、匯入列、格式無法識別）；[]＝已確認沒有道具掉落；非空＝有掉落。
    // 舊紀錄不回填。EO 通關附帶的 `api_get_exmap_useitem_id`（勳章等）另外累加道具庫存，不收進掉落統計。
    useItemDrops?: number[];
    // 不記錄的海域在「仍統計道具掉落」開啟時寫的列（見 utils/sortie-exclude.ts）。只給道具捕撈
    // 統計讀；出擊紀錄、艦娘打撈與其他讀取端一律跳過，沒有重播也沒有出擊帳單。一般列不帶此欄位。
    catchOnly?: true;
    // 舊版曾用於打撈新船篩選修正；保留以相容既有備份，現行判定不讀取此欄位。
    newShipOverride?: 'old';
    taiha: boolean;
    raidLostKind?: number;     // 基地空襲損失種別（api_lost_kind；1–4 見 air-raid-lost-kind.ts）
    // 斬殺旗標：這一場打掉了一段量表（區別於 MapGaugeView.cleared 的「整張海域已通關」）。
    // 戰鬥結算當下由 GameState 依戰前量表判定並由 EventProjector 照抄（clearedBy: 'battle'）；
    // 面板中途開啟、跨裝置或欄位缺席時由 mapinfo 轉變後備補標（clearedBy: 'mapinfo'）。
    // 用於重播保留規則「斬殺永久保留」與 EO 戰果計算。
    cleared?: boolean;
    // ── 量表與斬殺相關的封包原始事實（皆為選填、非索引；缺席＝不可考，舊列不回填）──
    /** 目標量表 Boss 戰敵主隊旗艦戰後 HP ≤ 0（敵連合時只看主隊）。 */
    flagshipSunk?: boolean;
    /** 目標量表 Boss 戰敵主隊旗艦受傷量（0 為合法值；孤立夜戰接續包缺晝戰起點時不寫）。 */
    flagshipDamage?: number;
    /** 出擊起點 `api_req_map/start` 帶 `api_eventmap` 時的量表快照（僅寫於目標量表 Boss 戰）。 */
    gaugeAtStart?: GaugeAtStart;
    /** battleresult `api_get_exmap_rate` 或終點 `api_req_map/next` `api_get_eo_rate` 解析為正整數時的 EO 戰果值。 */
    exmapRate?: number;
    /** battleresult `api_first_clear` 原始值（0 或 1），供輔助核對。 */
    firstClear?: 0 | 1;
    /** 運輸作戰 battleresult `api_landing_hp` 原始值（`api_now_hp`／`api_max_hp`／`api_sub_value`）。 */
    landing?: LandingHp;
    /** 寫入 `cleared` 的規則來源；舊列缺席代表既有 mapinfo 後備規則。 */
    clearedBy?: ClearSource;
    // ── 以下皆取自 battleresult 封包（已用 samples/6-5-ec_result.json 逐欄驗證）。
    //    歷史資料可能缺少這些欄位，UI 一律當「不可考」處理，不得回填猜測值。
    /** 提督經驗值（`api_get_exp`）。※「基礎經驗值」不在封包裡（KC3Kai 靠自帶的海域資料庫），故不顯示。 */
    getExp?: number;
    /** MVP 位置（`api_mvp`，**1-based**）。已與 `analyzeBattle` 的傷害推算在真封包上比對一致。 */
    mvp?: number;
    /** 隨伴艦隊 MVP（`api_mvp_combined`，1-based；非連合時封包為 null → 不寫入）。 */
    mvpEscort?: number;
    /** 敵艦隊名（`api_enemy_info.api_deck_name`，例「任務部隊 主力群」）。 */
    enemyName?: string;
    /**
     * 基礎經驗值。**遊戲封包沒有這個欄位**（本機擷取一律沒有）；只有從 KC3Kai logger 匯出
     * 的 JSON 匯入時才有（它自己算出來的 `baseEXP`）。UI 有值才顯示，不可當成必有欄位。
     */
    baseExp?: number;
    // 節點類型（`api_req_map/start|next` 的 `api_event_id`／`api_event_kind`，封包事實）。
    // 語意對照見 utils/map-node-kind.ts。**存原始值不存推導出的標籤**——語意對照若調整，
    // 歷史紀錄才能套用新解讀；存標籤會固化擷取當下的理解。缺欄時維持不可考。
    nodeEventId?: number;
    nodeEventKind?: number;
    /** 敵陣形（戰鬥封包 `api_formation[1]` 原始值）。舊列缺席＝不可考，不推測。 */
    enemyFormation?: number;
    /**
     * 活動海域出擊當下的量表段數（`api_req_map/start` 的 gauge num）。每場戰鬥列都寫，
     * 與只寫在目標量表 Boss 戰的 `gaugeAtStart` 不同；舊列缺席時讀取端退回 `gaugeAtStart?.gaugeNum`。
     */
    gaugeNum?: number;
    // CSV 匯入（utils/drop-log-import.ts）產生的列一律標記，UI 顯示徽章區分
    // 「本機擷取」與「外部謄寫」。本機擷取的紀錄一律不帶此欄位（不是 false，是缺席）。
    imported?: boolean;
}

// 工廠紀錄（開發／建造／改修的消化後摘要，「工廠」分頁用）。與 sorties 同設計：
// 獨立於原始事件日誌、永久保留、每筆 <1KB；主鍵 eventId + put ⇒ 冪等，面板重播自動回填。
// 名稱不落地（只存 master id），渲染時經 state.gearName/shipName 取當前語言譯名。
export interface FactoryLogRow {
    eventId: number;
    ts: number;
    kind: 'develop' | 'build' | 'improve' | 'speedup';
    used: number[];            // 8 項資材消耗量（正值；燃彈鋼鋁/桶/開發資材/ネジ）
    secretary: number;         // 秘書艦（第一艦隊旗艦）master id；開發/改修結果受其影響
    /** 歸檔當下的司令部等級。舊紀錄沒有這項，UI 必須標為不可考而非取目前等級回填。 */
    hqLv?: number;
    // develop：一次請求 1 或 3 個結果；mst=-1 為開發失敗
    results?: { mst: number }[];
    // build：shipMst 在歸檔當下即已知（直接取自 api_get_member/kdock 該渠的
    // api_created_ship_id，見 state.ts BuildStartView 註解），不需要事後回填。
    // speedup（高速建造材完工）：shipMst/kdockId 為被完工的那艘船／渠，used 只有
    // index4（高速建造材）非零。
    shipMst?: number;
    kdockId?: number;
    // improve
    gearMst?: number;
    levelBefore?: number;
    levelAfter?: number;
    success?: boolean;
    certain?: boolean;         // 確実化（保證成功）
    // 2026-07-23 新增：CSV 匯入（utils/build-log-import.ts）。同 SortieLogRow.imported。
    imported?: boolean;
    // 匯入來源給的艦名／秘書艦名對不上目前 master（例如該艦形態已改造、或 master 未載入）
    // 時的備援顯示文字——**只用於顯示**，不得回頭當作 shipMst/secretary 使用；
    // 解得出 master id 時兩者都不寫，UI 一律以 shipMst/secretary 為準。
    importedShipName?: string;
    importedSecretaryName?: string;
}

// 出擊重播紀錄（KC3Kai battleplayer 相容格式）。與 sorties 的分工：
//   · sorties＝「消化後的摘要」（rank/掉落/大破…），面板/總括快速列表用，每筆 <1KB。
//   · replays＝「原始戰鬥封包＋出擊時艦隊快照」，可原封輸出成 KC3Kai kancolle-replay
//     battleplayer 能重播（並轉存圖片）的物件。體積較大（每節點原始封包數 KB），
//     故獨立成表、可個別裁剪。主鍵 sortieKey（api_req_map/start 事件 id）＝一次出擊一筆，
//     put 冪等、面板重播自動回填（同 sorties 設計）。
// 欄位命名對齊 KC3Kai 替播物件（fleet1/fleet2/battles[].data/yasen/node…），
// 匯出時 utils/replay.ts 的 toKc3Replay() 直接組裝，不需再做欄位翻譯（格式已用
// player.js 解析端與 poi→kc3 轉換器交叉確認，見 docs/engineering/records.md「出擊重播」）。
export interface ReplayShip {
    mst_id: number;          // api_ship_id（艦 master id）
    lv: number;
    equip: number[];         // 各裝備槽 master id（api_slotitem_id；空槽 -1）
    stars: number[];         // 各裝備改修值（與 equip 同序）
    ace: number[];           // 各裝備熟練度（與 equip 同序）
    exequip: number;         // 補強增設 master id（無則 -1）
    // 補強增設的改修／熟練。與一般槽的 stars／ace 分開存——KC3Kai 的 stars／ace
    // 只對齊 equip、不含 ex；舊快照缺這兩欄＝不可考（匯出時退回 0，不假裝有值）。
    exstars?: number;
    exace?: number;
    nowhp: number; maxhp: number;
    // Fleet Chronometer 的公開 toKc3Replay() 格式刻意不帶士氣；由該格式重新匯入時
    // 必須保留「來源未提供」，不可用 0 假裝成赤疲勞。
    cond?: number;
    kyouka?: number[];       // 近代化改修加值（api_kyouka，可選）
    // 以下為出擊開始快照補齊的艦娘狀態（皆為 optional、非索引，舊紀錄／KC3Kai 匯入缺席）。
    /** 出擊當下的運（api_lucky[0]，已含近代化改修）。 */
    luck?: number;
    /** 出擊當下的顯示對潛（api_taisen[0]，含裝備與裝備加成）；僅在對潛有改修時給外部工具反推。 */
    asw?: number;
    /** 出擊當下各一般裝備槽的實際搭載數（api_onslot）。 */
    onslot?: number[];
    /** 補強増設孔是否已開放（api_slot_ex !== 0）。 */
    exOpen?: boolean;
    /** 特殊補強道具種別（api_sp_effect_items[].api_kind：1＝海色リボン、2＝白たすき）。 */
    spEffect?: 1 | 2;
}
// KC3Kai logger 的第 3／4 艦隊快照有艦種、等級、裝備與士氣，但沒有 HP。
// 這不是格式錯誤；支援艦隊 HP 在來源中本來就不可考。用獨立型別表達缺席，避免把
// maxhp=0 這種無法通過 backup validator、也會誤導 UI 的假值持久化。
export interface ReplaySupportShip extends Omit<ReplayShip, 'nowhp' | 'maxhp'> {
    nowhp?: number;
    maxhp?: number;
}
export interface ReplayNode {
    node: number;            // 節點 edge id（api_no）
    data: unknown;           // 晝戰原始 api_data（api_req_sortie/battle 等）
    yasen?: unknown;         // 夜戰原始 api_data（api_req_battle_midnight/* 等）
    rank?: string;           // battleresult 的 api_win_rank
    // 以下逐節點結算欄位**只有單場 JSON 匯入（KC3Kai logger）才有**（見 utils/sortie-import.ts）：
    // 那份來源的 wrapper 自帶這些摘要，本機擷取的重播一律缺席（原始封包裡沒有 baseEXP，
    // 其餘則在 sorties 摘要列裡）。列在這裡是因為它們確實會落地到 db.replays，
    // 備份的欄位白名單（utils/backup.ts）必須認得，否則往返會靜默掉資料。
    dropMst?: number;
    mvp?: number;            // 1-based
    mvpEscort?: number;      // 1-based
    getExp?: number;
    baseExp?: number;
    boss?: boolean;
}
// 出擊當下的基地航空隊快照（一支中隊一筆）。**戰鬥封包只帶「有出擊的那幾波」**
// （api_air_base_attack），要知道「這次出擊時三個基地各自的編成與行動」只能在
// api_req_map/start 當下快照——同艦隊快照的道理。行動 api_action_kind：
// 0待機/1出擊/2防空/3退避/4休息（與 GameState.airBases_() 同一組值）。
export interface ReplayLbasSquadron {
    mst: number;             // 裝備 master id
    count: number;           // 現有機數
    maxCount: number;
    stars: number;           // 改修 ★
    ace: number;             // 熟練度
    state: number;           // api_state：0未配置/1配置済/2配置転換中
    cond: number;            // api_cond 顯示狀態碼（0/1無標記、2黃、3紅）
}
export interface ReplayLbas {
    areaId: number;          // api_area_id（＝出擊海域 world）
    rid: number;             // 第幾基地
    action: number;          // api_action_kind
    distance: number;        // 戰鬥行動半徑
    squadrons: ReplayLbasSquadron[];
}
export interface ReplayRow {
    sortieKey: number;       // api_req_map/start 事件 id（主鍵）
    ts: number;
    world: number;           // 海域 area（api_maparea_id）
    mapnum: number;          // 海域 no（api_mapinfo_no）
    diff: number;            // 難度 api_selected_rank（0=未選/一般圖）
    // `api_gauge_num` 的原始整數，只作同一張活動圖不同血條的識別鍵；不解讀其數字語意。
    // 舊重播沒有這欄，不能拿來推導目前血條。
    gaugeNum?: number;
    // api_req_map/start／next 的 `api_bosscell_no`。同一張活動圖在破甲等路線上仍可能抵達
    // api_event_id=5 的舊階段 Boss；只有這個目前血條的目標 Boss 節點可以更新 baseHp。
    // 舊重播沒有這欄，恢復時走保守相容規則，不能假裝知道當時的目標節點。
    bossCellNo?: number;
    combined: number;        // 0=單艦隊, 1=機動, 2=水上, 3=輸送（api_combined_flag）
    fleetnum: number;        // 出擊艦隊編號（1-4；聯合時為 1）
    fleet1: ReplayShip[];    // 主隊（聯合時第一艦隊）
    fleet2: ReplayShip[];    // 隨伴隊（聯合時第二艦隊；單艦隊為空）
    // 第3／第4艦隊快照＝支援艦隊候補（2026-07-22 新增，舊紀錄沒有）。戰鬥封包的
    // api_support_info 只給**艦實例 id**，沒有等級與裝備；要像 KC3Kai 那樣把「道中支援／
    // 決戰支援」當艦隊顯示，只能在出擊當下快照（同 fleet1/fleet2 的理由）。
    // 出擊時第3/4隊不一定是支援隊，故只是候補——實際有沒有出動看封包，對應靠 api_deck_id。
    fleet3?: ReplaySupportShip[];
    fleet4?: ReplaySupportShip[];
    // 出擊當下的基地航空隊（同海域的全部基地，2026-07-22 新增，舊紀錄沒有）
    lbas?: ReplayLbas[];
    battles: ReplayNode[];   // 依節點順序
    hqLv?: number;
    nickname?: string;
    // 手動 ★ 釘選：使用者在「出擊紀錄」標記為紀念場，永不被保留規則裁剪（見 utils/retention.ts）。
    // 非索引欄位（保留規則一律 toArray 全載計算，不需要索引）。
    pinned?: boolean;
    // 由單場 JSON 匯入（utils/sortie-import.ts），**不是本機觀測**。這個標記只代表來源，
    // 不代表結算欄位必然缺席：KC3Kai logger 匯出可帶 rating/drop/mvp/hqEXP/baseEXP，
    // Fleet Chronometer 自身的 toKc3Replay() 才通常沒有那些摘要。匯入時一併 pinned。
    imported?: boolean;
}

// 遠征紀錄（api_req_mission/result 消化後摘要，「遠征紀錄」分區用）。同 sorties/factory
// 設計：獨立於事件裁剪、永久保留、每筆 <1KB；主鍵 eventId + put ⇒ 冪等、重播自動回填。
export interface ExpeditionGear { mst: number; level: number }
export interface ExpeditionShip { name: string; level: number; gears?: ExpeditionGear[]; ex?: ExpeditionGear }

export interface ExpeditionRow {
    eventId: number;
    ts: number;
    deckId: number;          // req.api_deck_id
    missionId: number;       // 遠征編號（api_quest_level 或 req；見 archive 註解）
    name: string;            // 遠征名（api_quest_name，原文）
    result: number;          // api_clear_result：0=失敗, 1=成功, 2=大成功
    resources: number[];     // api_get_material：[燃, 彈, 鋼, 鋁]（可能缺，補 0）
    items: { id: number; count: number }[];   // api_get_item1/2（回航道具，如ネジ/バケツ/開発資材）
    // 回航道具依 api_useitem_flag 判種類寫入：高速修復材、高速建造材、開發資材有記錄。沒有此欄的舊紀錄缺這三種道具
    // （不是真的 0），遠征組合建議只用有此欄的紀錄算這三種的平均。
    flagItems?: boolean;
    // 結算封包到達時的艦隊快照。舊紀錄沒有這筆資料，UI 必須誠實顯示不可考。
    // gears／ex：月常與交戰型遠征才記（裝備 master id＋改修值；ex 是補強增設）；其他遠征與舊紀錄沒有。
    fleet?: ExpeditionShip[];
}

// 母港快照：不受 M6 event 裁剪影響的「重建目前狀態所需關鍵原始封包」，每個 path 只留
// 最新一筆（primary key = path，put 覆蓋）。存在理由：db.events 會被裁剪到約兩個登入
// 世代（見 background.ts pruneEvents），且擴充若被完全解除安裝再重裝，db.events 直接歸零
// ——這種情況下光靠 db.events 重播出來的 GameState 會沒有任何艦娘/裝備/艦隊資料，要等
// 使用者重新登入遊戲才會恢復。本表獨立於裁剪機制，讓「資料備份與還原」匯出的檔案在全新
// 安裝匯入後，總括頁能立即用 GameState.applyEvent() 重建可瀏覽的狀態（不必等待重新登入）。
// 寫入時機：background.ts ingestEvent() 收到 SNAPSHOT_PATHS 內的 path 就 put 一筆
// （與 M6 pruneEvents 的 KEEP_RECENT 保護名單概念一致，但那份只在同一次安裝內生效，
// 這份要撐過重灌）。api/req 格式與 ApiEventRow 相同，匯入時直接餵同一套 applyEvent()
// reducer，不需要另外設計反序列化邏輯。
export interface SnapshotRow {
    path: string;   // 主鍵，如 'api_start2/getData'／'api_port/port'
    ts: number;
    api: unknown;
    req?: Record<string, string>;
    eventId?: number;
}

// 投影進度 metadata。缺少或 version !== 3 時必須視為 throughEventId=0，讓目前仍保留的
// raw events 完整重投影；不可用 snapshot eventId 或未知版本的數值補造進度。
export interface ProjectionMetaRow {
    key: 'projection';
    version: number;
    throughEventId: number;
    updatedAt: number;
}

// 安全還原 session metadata。沿用 v10 已存在的 meta object store，不改 IndexedDB
// schema/version；v6 完整備份以一次 transaction 同時標兩項完成，v1–v5 舊拆檔才用它辨識
// 「目前非空資料確實來自前一個已完成的安全匯入」。不能用它宣稱舊兩檔必然同源。
export interface BackupRestoreMetaRow {
    key: 'backup-restore';
    importedRestore: boolean;
    importedReplays: boolean;
    highestSourceEventId: number;
    // 下一次 auto-increment 應配出的 key；complementary 匯入用 guard 實際核對，
    // 可辨識「rows 已刪但 generator 被未知本機寫入推進」的來源不明環境。
    nextEventId: number;
    updatedAt: number;
}

// 遊戲頁（DMM）相關的使用者偏好，由 background 持有：靜音開關，以及擴充頁面語言的鏡像。
// **為什麼放在 SW 這一側**：靜音狀態要在遊戲分頁重新載入後仍然生效，而 service worker
// 沒有 localStorage，chrome.storage 又要新增 storage 權限（權限精簡是硬約束）。語言的
// 真相仍在擴充頁面的 localStorage（utils/ui-prefs.ts），這裡只是給跑在 dmm.com 的劇場
// 模式工具列讀的鏡像——那支 content script 跨 origin，讀不到擴充頁面的 localStorage。
// 這一列**不參與投影、不引用任何 event id**，故備份還原的「乾淨環境」判定會略過它
// （見 utils/backup.ts restoreMarker）。
export interface GamePageMetaRow {
    key: 'game-page';
    muted: boolean;
    lang?: string;
    updatedAt: number;
}

// 士氣自然回復的 3 分鐘週期相位推估（見 utils/cond-phase-store.ts）。背景排士氣通知只從最近一次
// 母港重建 GameState，看不到更早的母港，故把每次回港推估的結果累積在這裡。純推算提示：
// 不引用 event id、不參與投影、不進備份；遺失只會退回保守推算，還原的乾淨環境判定略過它。
export interface CondPhaseMetaRow {
    key: 'cond-phase';
    // 回復時刻對 3 分鐘取餘數（毫秒）可能落在的閉區間，同 utils/cond.ts CondPhase。
    phase: [number, number][];
    // 已納入推估的最近一次母港時刻：同一筆母港重送或重排通知時不重複觀測。
    throughPortTs: number;
    updatedAt: number;
}

// 後處理略過的步驟摘要（見 utils/post-process-step.ts）：讓面板提示玩家某些功能因封包異常沒有處理。
// 只記 API 路徑、步驟、錯誤名稱與次數，不含封包內容；不引用 event id、不參與投影、不進備份，
// 還原的乾淨環境判定略過它。玩家在面板關閉提示時刪除。
export interface PostProcessSkipMetaRow {
    key: 'post-process-skips';
    entries: PostProcessSkipEntry[];
    updatedAt: number;
}

export interface ScheduledAlarmEntry {
    name: string;
    kind: 'mission' | 'ndock' | 'cond';
    when: number;
    deckId?: number;
    completeAt?: number;
    dockId?: number;
}

// Firefox 的 browser.alarms 不跨瀏覽器重啟保留；在此持久化原訂絕對時刻供啟動還原與對帳。
// 不引用 event id、不參與投影、不進備份，還原的乾淨環境判定略過它。
export interface AlarmScheduleMetaRow {
    key: 'alarm-schedule';
    entries: ScheduledAlarmEntry[];
    updatedAt: number;
}

export type DatabaseMetaRow =
    | ProjectionMetaRow
    | BackupRestoreMetaRow
    | GamePageMetaRow
    | CondPhaseMetaRow
    | PostProcessSkipMetaRow
    | AlarmScheduleMetaRow;

// 艦娘入手紀錄（收藏日誌）。遊戲 API 的艦娘物件**沒有入手日期欄位**——只有 api_id
// （艦實例 id，單調遞增、不重用）代表「首次進入鎮守府的順序」，沒有時間戳。故本表補記
// 「打撈上任日」：background.ts ingestEvent 於 api_port/port 到達時，對「從沒見過的
// api_id」記一筆自動入手日（source='auto'）。**首次追蹤（表為空）時的全 roster 當基準線**
// ——那批是「擴充安裝前既有的船」，真實入手日不可考，obtainedTs 留 null（source=null），
// 交給玩家在鎮守府情報總括自填（填寫下限＝該艦官方登場日，見 ship-debut-data）。
// 「官方初次登場日」是每艦 master 的參照常數，不存在本表、由參照資料查得（display/驗證時套用）。
export interface ShipObtainedRow {
    id: number;                          // api_id（艦實例 id＝入手順序），主鍵
    mst: number;                         // api_ship_id（艦 master），還原/查 debut 日用
    obtainedTs: number | null;           // 打撈上任日(ms)；null＝既有基準線，待玩家自填
    source: 'auto' | 'manual' | null;    // auto＝首次觀測自動填；manual＝玩家填；null＝基準線未知
    // 首次把這筆艦實例觀測進收藏日誌的 raw api_port/port event ID。舊資料可能沒有，禁止猜補。
    observedEventId?: number;
}

// 活動作戰板：一次活動一筆計畫（主鍵＝活動海域 maparea id，例 61）。
// **與其他表的性質不同**：這是使用者手輸的攻略意圖，不是從 events 投影出來的衍生資料，
// 故由 overview 直接讀寫（同 shipObtained 的手填入手日），不經 EventProjector。
//
// 標籤的**成員名單刻意不存**——那是 api_sally_area 即時算得出來的權威事實（見
// utils/event-plan.ts groupBySally），存下來只會過期。本表只存 API 給不出的東西：
// 標籤名、關卡的標籤約束（攻略情報）、計畫編成、解謎 checklist。
export interface EventPlanRow {
    areaId: number;
    title: string;              // 使用者命名，例「2025 秋活」
    tags: PlanTag[];
    stages: PlanStage[];
    updatedTs: number;
    // 解除鎖定。預設 undefined／false＝鎖定生效：**已確立的標籤**（遊戲裡實際已有船帶著它）
    // 其名稱與相關關卡的標籤約束一律唯讀——實際貼標是不可逆的事實，計畫端再去改只會讓
    // 兩邊對不上。僅當次活動進行中可暫時解除；活動結束後整份計畫刪除，不留到下一檔。
    unlocked?: boolean;
    // 活動仍在目前 master、且即時名冊有非零標籤且內容改變時，才更新「當時誰帶什麼標籤」。
    // 活動結束（該 area 從 master 消失）會刪除整份計畫，快照也不沿用——標籤分類是單次
    // 活動限定。key＝艦實例 id（api_id），value＝標籤 id。
    sallySnapshot?: Record<number, number>;
    /**
     * 配船板的計畫歸屬：艦實例 id → 計畫標籤 id（≥1）。
     * **省略＝自由池**（不得存 0）。新 UI 以本欄為分配真相來源；stages[].slots 僅保留
     * 相容舊資料，開啟時若本欄缺／空且 slots 有船，會一次性遷移（見 tag-board.ts）。
     * 非索引 optional 欄位——不升 Dexie schema 版本。
     */
    planByShip?: Record<number, number>;
    /**
     * 出擊觀測到的「mapKey → 貼出過的標籤 id[]」。
     * raw events 會被 M6 裁剪、restore 也不含 events——若不把觀測寫進計畫，第二條路線貼出的
     * 標籤會永遠停在「共用」。只增不減（標籤一旦觀測過就是事實）。非索引 optional。
     */
    observedGrants?: Record<number, number[]>;
}

// 資源時間序列（「資源紀錄」分區）。**與 db.snapshot 的分工是「歷史 vs 現狀」**：
// snapshot 的 api_port/port 只留最新一筆（主鍵＝path），答得出「現在有多少燃料」，
// 答不出「這次活動花了多少」。本表每收到一筆帶完整八項餘額的封包就記一列，
// 不受 M6 事件裁剪影響（裁剪只動 db.events）。
//
// 主鍵刻意用來源 raw event id 而非自增：SW recovery 會重跑同一筆事件的 post-processing，
// put 冪等才不會把同一個時刻記兩次（同 sorties/factory 的作法）。
export interface ResourceRow {
    eventId: number;
    ts: number;
    /**
     * 八項資材餘額，順序＝遊戲的 api_material：
     * 0燃料 1彈藥 2鋼材 3鋁土 4高速建造材 5高速修復材 6開發資材 7改修資材。
     * （與 FactoryLogRow.used、panel 的 MAT_KEYS 同一組索引。）
     */
    m: number[];
    /**
     * 提督累計經驗值（`api_port/port` 的 `api_basic.api_experience`，供戰果換算）。
     * 僅 `api_port/port` 寫入，`api_get_member/material` 與舊資料列不帶此欄；不建索引、不回填。
     */
    exp?: number;
}

// 資源紀錄的「特殊時間點」標記：活動海域的開打與量表歸零，用來把資源序列切成
// 「這一關花了多少」的區段（見 utils/resource-log.ts buildMilestones）。
//
// **為什麼不從 db.sorties 推導**：sorties 是面板（EventProjector）投影出來的，面板沒開
// 就不會有；而資源序列由 background 持續累積，兩者涵蓋範圍不同的話區段會對不起來。
// 故標記與資源同樣在 background 落地（見 utils/resource-capture.ts）。
//
// **為什麼需要 'gauge-seen'**：量表歸零只能從 mapinfo 觀測，而「一裝上擴充就看到某圖
// 已經是 cleared」不代表剛剛打通（同 EventProjector 的 gaugeSeenUncleared 守則）。
// 故必須先觀測到該圖「未歸零」，之後的歸零才算數；'gauge-seen' 就是那個守衛的落地形式
// （SW 隨時會死，不能用記憶體變數）。記到 'gauge-clear' 時刪掉，下一段量表再重新武裝。
export interface ResourceMarkRow {
    /** 主鍵：`open:${mapKey}` / `seen:${mapKey}` / `clear:${mapKey}#${seq}` */
    key: string;
    kind: 'stage-open' | 'gauge-clear' | 'gauge-seen';
    /** 海域鍵＝`mapArea * 10 + mapNo`（例 621＝活動 area 62 的 E1） */
    mapKey: number;
    ts: number;
    /** 來源 raw event id（除錯用；標記本身不參照它做任何運算） */
    eventId: number;
    /** gauge-clear：這是該海域第幾次觀測到量表歸零（0 起）。 */
    seq?: number;
    /** 觀測當下的 `api_gauge_num` 原始值。**語意未經真封包驗證**，只存不推導。 */
    gaugeNum?: number;
}

// 本機觀測到的任務領獎。raw `clearitemget` 會被 M6 裁剪，備份也不帶走 events，
// 故獨立永久表；主鍵 eventId + put ⇒ 冪等。還原後用 ts 對任務週期邊界比對，不另存旗標。
// m／sel／bonus（v20 備份 v16 起新增，不改索引）：保存當次領獎實收與原始獎項，供離散／基本分帳優先使用，
// 並在日後實機確認選擇報酬欄位後可重新解讀。
export interface QuestObservedRow {
    eventId: number;
    questNo: number;
    ts: number;
    /** 回應實收的 8 項資材量（索引 0–3 取 api_material、4–7 取 api_bounus type=1 id=5–8）；舊列或格式不符時缺席。 */
    m?: number[];
    /** 請求的選擇報酬編號（api_select_no、api_select_no2… 依序保存原值）；無選擇參數時缺席。 */
    sel?: number[];
    /** api_bounus 每筆非空項的 [api_type, api_item?.api_id ?? 0, api_count]，供實機確認後重解讀。 */
    bonus?: [number, number, number][];
}

// 道具使用與兌換紀錄（api_req_member/itemuse：勳章、禮物箱、季節道具等）。
// 不依賴 GameState，由 background 寫入（與 resources／questObserved 同層），主鍵 eventId + put ⇒ 冪等。
// 新增於 v20，不回填舊 raw events。
export interface ItemUseRow {
    eventId: number;
    ts: number;
    /** 請求的 api_useitem_id（57=勳章、60=禮物箱、68=秋刀魚…）。 */
    itemId: number;
    /** 請求的 api_exchange_type；非正整數時不寫。 */
    exchangeType?: number;
    /** 回應 api_material 的 8 項入手量；回應沒有該欄位或格式不符時為 null。 */
    m: number[] | null;
    /** 回應 api_getitem 每筆非空項的 [api_usemst, api_mst_id, api_getcount]；[null] 時為空陣列。 */
    got: [number, number, number][];
}

// 本機觀測到「出現在任務清單」的任務（受注中／達成／可接受）。任務看得到＝它的單發前置
// 必定已完成，單發任務完成後不會變回未完成，所以這份證據永久有效；raw questlist 會被 M6
// 裁剪、備份也不帶 events，故獨立永久表。主鍵 questNo，同一任務只留最早與最近的觀測，
// 以 min／max 合併 ⇒ 重跑同一筆事件冪等。只存證據，推論在 quest-flow.ts 進行。
export interface QuestSeenRow {
    questNo: number;
    firstTs: number;
    lastTs: number;
    firstEventId: number;
    lastEventId: number;
    /** 最近一次觀測的遊戲任務標題與說明（api_title／api_detail）；舊資料沒有。任務離開清單後顯示用。 */
    title?: string;
    detail?: string;
}

// 工廠以外的離散資材消耗動作（情報總括「離散資材分帳」用）。由 EventProjector 寫入，主鍵 eventId，put 冪等。
//   · bucket：入渠用高速修復材，每筆 1 個。nyukyo/start 的 req.api_highspeed='1'、nyukyo/speedchange
//     （KC3Kai src/library/modules/Kcsapi.js、ElectronicObserver Observer/kcsapi/api_req_nyukyo/start.cs／
//     speedchange.cs 都是各扣 1）。
//   · remodel：艦娘改造。只存事實（艦實例 id、改造前 master id）；消耗量在讀取端查改造消耗表，
//     表日後修正時不必改資料。改造需要 GameState 才知道改造前的形態，所以由投影寫入，入渠跟著同一個寫入者。
//   · airSupply：基地航空隊補充（v17 起）。花費＝補充前的餘額 − 回應的 api_after_fuel／api_after_bauxite
//     （samples/air-corps-supply.json）；補充前的餘額不可信時（見 sortie-bill.ts keepsMaterialsTracked）改用
//     「被補中隊補充前記錄的缺機數 × 規則費率」（sortie-bill.ts airSupplyCost，推算），缺機數也查不到才存 null。
//     列上不標示是哪一種，讀取端一律視為可能含推算。
//     出擊帳單在讀取時把它歸給同一 areaId、在它之前最近的一趟出擊；離散資材分帳不讀這一種。
// bucket 的 shipId（v17 起）：用桶修的艦，出擊帳單讀取時據此把桶歸給造成損傷的那一趟；舊列沒有。
// 新增於 v16，不回填：升級時寫 derived 表會繞過 EventProjector，已裁剪的 raw events 也無從補。
export type MaterialUseRow =
    | { eventId: number; ts: number; kind: 'bucket'; via: 'start' | 'speedchange'; shipId?: number }
    | { eventId: number; ts: number; kind: 'remodel'; shipId: number; fromMst: number }
    | { eventId: number; ts: number; kind: 'airSupply'; areaId: number; fuel: number | null; bauxite: number | null };

// 出擊帳單（情報總括「出擊紀錄」）：一趟出擊開始與回港兩個時刻的差，計算見 utils/sortie-bill.ts。
// 由 EventProjector 在出擊後第一筆母港封包寫入，主鍵 sortieKey（＝api_req_map/start 的 event id，
// 同 db.replays），put 冪等。difficulty 只在活動海域寫（出擊當下 mapGauges 的 selectedRank），
// db.sorties 沒有難度、db.replays 會被裁剪，不存就無法分難度彙總。
// 新增於 v17，不回填。
export type SortieBillRow = { sortieKey: number; ts: number; map: string; difficulty?: number } & SortieBill;

// 已通知過的遠征（防重複通知；鬧鐘提前響或立即通知時寫入，回港 port 封包據此略過）。狀態必須持久化，才能跨 service worker 重啟維持
// 「SW 不持跨事件狀態」的資料契約；以 deckId 為主鍵，同艦隊只需一筆、天然去重。
// 玩家設定的目標（情報總括「目標規劃」）。這是玩家的意圖，不是封包衍生資料：由分區直接
// 寫入（同 eventPlans），不經 EventProjector；備份要帶走，重裝後才不必重設。
// 主鍵 key 帶種類前綴，日後新增其他種類的目標不必再開表。備蓄目標只有一列（StockpileGoalRow，
// 見 utils/stockpile.ts），不帶 order：它不參與改造目標的排序分配。
export type GoalRow = RemodelGoalRow | StockpileGoalRow;

// 遊戲地圖資源 `_info*.json` 補出的節點字母（utils/map-labels.ts）。由 background 收到地圖資源訊息後
// 在 transaction 內讀、合併、寫回，冪等；不是 raw event 的衍生資料，不經 EventProjector。
// parts 以 part 為鍵（基本檔為 MAP_INFO_BASE_PART），letters 是對全部 parts 的配對結果。
// 內容隨時可從遊戲重新取得，不放進備份；新增於 v19，不回填。
export interface MapLabelRow {
    map: string;
    parts: Record<string, MapInfoPart>;
    letters: Record<number, string>;
    ts: number;
}

export interface NotifiedRow {
    deckId: number;
    completeAt: number;   // 需比對到完全相同的完成時刻才算「已通知過」，避免誤殺同艦隊之後的新遠征
    ts: number;
}

export class KcDb extends Dexie {
    events!: Table<ApiEventRow, number>;
    wanted!: Table<WantedRow, number>;
    sorties!: Table<SortieLogRow, number>;
    notified!: Table<NotifiedRow, number>;
    factory!: Table<FactoryLogRow, number>;
    replays!: Table<ReplayRow, number>;
    expeditions!: Table<ExpeditionRow, number>;
    snapshot!: Table<SnapshotRow, string>;
    shipObtained!: Table<ShipObtainedRow, number>;
    eventPlans!: Table<EventPlanRow, number>;
    resources!: Table<ResourceRow, number>;
    resourceMarks!: Table<ResourceMarkRow, string>;
    questObserved!: Table<QuestObservedRow, number>;
    itemUse!: Table<ItemUseRow, number>;
    questSeen!: Table<QuestSeenRow, number>;
    goals!: Table<GoalRow, string>;
    materialUse!: Table<MaterialUseRow, number>;
    sortieBills!: Table<SortieBillRow, number>;
    senkaRankings!: Table<SenkaRankingRow, string>;
    senkaMonths!: Table<SenkaMonthRow, string>;
    mapLabels!: Table<MapLabelRow, string>;
    meta!: Table<DatabaseMetaRow, string>;
    constructor(name = 'kc-monitor') {
        super(name);
        this.version(1).stores({ events: '++id, ts, path' });
        this.version(2).stores({ events: '++id, ts, path', wanted: '++id, eventId, tag, ts' });
        this.version(3).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
        });
        this.version(4).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
        });
        this.version(5).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
        });
        // v6：出擊重播（KC3Kai 相容）＋遠征紀錄。既有表 schema 不變（Dexie 只需列出，
        // 未列出的表沿用；此處全列以維持可讀性）。replays 以 sortieKey 為主鍵、
        // expeditions 以 eventId 為主鍵，皆非自增（put 冪等回填）。
        this.version(6).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
        });
        // v7：母港快照（見上方 SnapshotRow 註解）＋真正的資料備份還原（overview 的
        // backup.ts）所需。path 為主鍵（非自增字串鍵），每個 path 恆只有一筆。
        this.version(7).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
        });
        // v8：sorties 加 cleared（斬殺旗標）、replays 加 pinned（手動釘選）——皆為非索引
        // 欄位，Dexie 不需要遷移即可讀寫，此處 bump 版本純為文件化欄位新增（stores 不變）。
        this.version(8).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
        });
        // v9：艦娘入手紀錄（收藏日誌，見 ShipObtainedRow）。主鍵 id=api_id、另索引 mst。
        this.version(9).stores({
            events: '++id, ts, path',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
        });
        // v10：為去重／post-processing／投影進度預留欄位與 metadata 表。
        // 不執行 upgrade 回填：歷史 events 維持沒有 captureId 與 postProcessState，
        // meta 亦保持空白；Batch 2.7 首次啟動時會把缺少 metadata 視為游標 0，僅對目前
        // 仍保留的 raw events 做一次完整、冪等 persist replay。
        this.version(10).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            meta: 'key',
        });
        // v11：活動作戰板（見 EventPlanRow）。主鍵 areaId＝活動海域 maparea id，一次活動一筆。
        // 純新增表，既有表 schema 不變、不需要任何資料遷移。
        this.version(11).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            meta: 'key',
        });
        // v12：資源紀錄（見 ResourceRow／ResourceMarkRow）。兩張表皆為純新增，既有表
        // schema 與資料完全不變、無遷移。**不回填歷史**：v12 之前沒有任何資源時間序列
        // 可考（db.events 早被裁剪、snapshot 只有最新一筆），從安裝當下開始累積。
        this.version(12).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            meta: 'key',
        });
        // v13：任務領獎觀測（見 QuestObservedRow）。純新增表。升級時只把**當時仍保留**
        // 的 clearitemget raw events 抄進新表；已被裁剪的歷史不回填、不猜測。
        this.version(13).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            meta: 'key',
        }).upgrade(async trans => {
            const events = trans.table('events');
            const observed = trans.table('questObserved');
            const rows = await events.where('path').equals('api_req_quest/clearitemget').toArray();
            for (const event of rows as ApiEventRow[]) {
                const questNo = Number(event.req?.api_quest_id);
                if (event.id === undefined || !Number.isSafeInteger(questNo) || questNo < 1) continue;
                await observed.put({ eventId: event.id, questNo, ts: event.ts });
            }
        });
        // v14：任務清單觀測（見 QuestSeenRow）。純新增表。升級時只從**當時仍保留**的
        // questlist raw events 回填；已被裁剪的歷史不回填、不猜測。
        this.version(14).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            meta: 'key',
        }).upgrade(async trans => {
            const events = trans.table('events');
            const rows = await events.where('path').equals('api_get_member/questlist').sortBy('id');
            const merged = new Map<number, QuestSeenRow>();
            for (const event of rows as ApiEventRow[]) {
                if (event.id === undefined) continue;
                for (const questNo of listedQuestNos(event.path, event.api)) {
                    merged.set(questNo, mergeQuestSeen(merged.get(questNo), questNo, event.id, event.ts));
                }
            }
            if (merged.size) await trans.table('questSeen').bulkPut([...merged.values()]);
        });
        // v15：玩家設定的目標（見 GoalRow）。純新增表，沒有可回填的歷史。
        this.version(15).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            meta: 'key',
        });
        // v16：工廠以外的離散資材消耗（見 MaterialUseRow）。純新增表，不回填。
        this.version(16).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            meta: 'key',
        });
        // v17：出擊帳單（見 SortieBillRow）。純新增表，不回填。
        this.version(17).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            sortieBills: 'sortieKey, ts, map',
            meta: 'key',
        });
        // v18：戰果排行榜觀測／榜線紀錄（senkaRankings）與逐月最終結果（senkaMonths，定義見 utils/senka-store.ts）。
        // 純新增表，不回填既有 raw events：校準只需當月任一榜次的本人紀錄，升版後翻一次榜即得；
        // 回填僅能救回已看過且尚未被裁剪的極少數榜次，收益小，卻須在升級交易內解碼封包並讀取母港暱稱。
        this.version(18).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            sortieBills: 'sortieKey, ts, map',
            senkaRankings: 'key, publishedAt',
            senkaMonths: 'month',
            meta: 'key',
        });
        // v19：遊戲地圖資源補出的節點字母（見 MapLabelRow）。純新增表，不回填：資料來自遊戲資源檔，
        // 不在 raw events 裡；再開一次該地圖就會補上。
        this.version(19).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            sortieBills: 'sortieKey, ts, map',
            senkaRankings: 'key, publishedAt',
            senkaMonths: 'month',
            mapLabels: 'map',
            meta: 'key',
        });
        // v20：道具使用／兌換（itemUse，見 ItemUseRow）。純新增表，不回填：已裁剪的 raw events 無從重建。
        this.version(20).stores({
            events: '++id, ts, path, &captureId, postProcessState',
            wanted: '++id, eventId, tag, ts',
            sorties: 'eventId, sortieKey, ts',
            notified: 'deckId',
            factory: 'eventId, ts, kind',
            replays: 'sortieKey, ts, world',
            expeditions: 'eventId, ts, deckId',
            snapshot: 'path, ts',
            shipObtained: 'id, mst',
            eventPlans: 'areaId',
            resources: 'eventId, ts',
            resourceMarks: 'key, mapKey, ts',
            questObserved: 'eventId, questNo, ts',
            itemUse: 'eventId, ts',
            questSeen: 'questNo, lastTs',
            goals: 'key',
            materialUse: 'eventId, ts, kind',
            sortieBills: 'sortieKey, ts, map',
            senkaRankings: 'key, publishedAt',
            senkaMonths: 'month',
            mapLabels: 'map',
            meta: 'key',
        });
    }
}
export const db = new KcDb();
