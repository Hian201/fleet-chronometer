/**
 * 工廠與改修追蹤器：開發（createitem）、建造（kdock 新建造偵測、高速建造材）、改修（改修選單、
 * 確認畫面、remodel_slot）與道具兌換（itemuse）的事件處理，以及工廠分頁的「最新結果」看板
 * （lastDevelop／lastImprove／newBuilds／lastSpeedup）與改修選單見過的配方消耗、改修上限。
 *
 * 由 GameState 建立並持有，只寫工廠自己的狀態；裝備、資材、建造渠快照（kdockData，
 * 另有 require_info、getship 寫入與 kdocks() 檢視使用，故留在 GameState）與任務進度計數
 * 都經建構子收到的 GameState 參照取用。事件分派仍在 GameState.applyEvent，該處依事件順序呼叫
 * 本類別的處理方法。外部程式讀看板與 remodelMaxLevel 一律走 GameState 同名的轉呼叫。
 * 與 GameState 一樣是純函式核心：不得依賴 chrome.* 或 DOM。
 */
import type { GameState, BuildStartView, DevelopView, ImproveView, SpeedupView } from './state';
import { nonNegativeIntOrNull, positiveId } from './positive-id';

// 大型艦建造的最低資源門檻 [燃,彈,鋼,鋁]＝1500/1500/2000/1000（開發資材則 1/20/100
// 三選一皆可、不影響是否算大型）。用來判定 createship_speedchange 該扣 1 還是 10 個
// 高速建造材——來源：使用者提供之遊戲設定（非封包驗證，該端點回應本身不帶資料）。
const LARGE_BUILD_MIN = [1500, 1500, 2000, 1000];

export class FactoryTracker {
    constructor(private readonly state: GameState) {}

    // 最近一次改修選單（remodel_slotlist）各配方的基本資源消耗（燃／彈／鋼／鋁）。
    private readonly remodelRecipeBasics = new Map<string, [number, number, number, number]>();
    // 改修選單（remodel_slotlist）看到的改修上限：裝備 master id → 最高可改到的星數（無上限記 10）。
    // 只放已見過的裝備；同一裝備多個配方時取最寬。
    private readonly remodelMaxLevels = new Map<number, number>();
    // 最近一次改修確認畫面（remodel_slotlist_detail）的開發資材／改修資材消耗（一般與確実化）。
    private pendingRemodelCost: {
        recipeId: string; slotId: string;
        reqBuildkit: number; reqRemodelkit: number;
        certainBuildkit: number; certainRemodelkit: number;
    } | null = null;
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

    onGetMemberKdock(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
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
        const prevById = new Map(this.state.kdockData.map((k: any) => [k.api_id, k]));
        for (const d of api as any[]) {
            const prev = prevById.get(d.api_id);
            const isNewBuild = (d.api_state === 2 || d.api_state === 3) && d.api_created_ship_id > 0
                && (!prev || prev.api_created_ship_id !== d.api_created_ship_id);
            if (!isNewBuild) continue;
            const used = [d.api_item1, d.api_item2, d.api_item3, d.api_item4, 0, 0, d.api_item5, 0]
                .map((v: any) => Number(v) || 0);
            used.forEach((v, i) => {
                if (v > 0 && typeof this.state.materials[i] === 'number')
                    this.state.materials[i] = Math.max(0, this.state.materials[i] - v);
            });
            this.newBuilds.push({ kdockId: d.api_id, shipMst: d.api_created_ship_id, secretary: this.state.secretaryMst(), used });
            this.state.questTracker.bumpQuestProgress('build');
            this.state.questTracker.countQuestFactory({ event: 'create_ship', amount: 1 }, ts);
        }
        this.state.kdockData = api;
    }

    onReqKousyouCreateshipSpeedchange(path: string, api: any, req: Record<string, string>, ts: number) {
        // 高速建造材：response 不帶任何資料，只能靠 req.api_kdock_id（已用真實封包驗證）
        // 找到對應渠，直接標記為完成待領取（state 3, complete_time 0）。領取仍走 getship 分支。
        // 消耗顆數：普通1／大型10（LARGE_BUILD_MIN 判定，使用者提供之遊戲設定，見常數註解），
        // 用該渠自己的 api_item1-4（送出建造當下的真實投入量，此刻尚未被清空）判斷。
        // 每次先清空 lastSpeedup，避免 kdockData 缺該渠時殘留上一筆加速被重覆歸檔。
        this.lastSpeedup = null;
        const dock = this.state.kdockData.find((k: any) => k.api_id === Number(req.api_kdock_id));
        if (dock && dock.api_created_ship_id > 0) {
            const large = LARGE_BUILD_MIN.every((min, i) => (Number(dock[`api_item${i + 1}`]) || 0) >= min);
            const qty = large ? 10 : 1;
            // 餘額未知時不動，不把「不可考」寫成 0（同 useBucket）。
            if (typeof this.state.materials[4] === 'number') this.state.materials[4] = Math.max(0, this.state.materials[4] - qty);
            this.lastSpeedup = { kdockId: dock.api_id, shipMst: dock.api_created_ship_id, qty, secretary: this.state.secretaryMst() };
            dock.api_state = 3;
            dock.api_complete_time = 0;
        }
    }

    onReqKousyouCreateitem(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
        // 裝備開發。已用真實封包驗證（samples/kousyou_1.json 單發失敗、
        // kousyou_2.json 三發連續）：api_get_items 恆為陣列（每項
        // {api_id, api_slotitem_id}，失敗時 api_id=-1/api_slotitem_id=-1）、
        // api_material 為 8 項純數字餘額（見 DevelopView 註解）。
        const items: any[] = Array.isArray(api?.api_get_items) ? api.api_get_items : [];
        const results: { mst: number }[] = [];
        for (const it of items) {
            const mst = Number(it?.api_slotitem_id ?? -1);
            this.state.upsertSlotItem(it);
            results.push({ mst: mst > 0 ? mst : -1 });
        }
        const diffUsed = this.state.updateMaterials(api?.api_material);
        // 優先讀請求的單次配方 api_item1~4 × 試行次數（KC3Kai Kcsapi.js、ElectronicObserver
        // DevelopmentData.cs 交叉確認），避免改造、入渠或自然回復等前置餘額變動混入開發消耗。
        // 開發資材只在成功時消耗 1 顆、失敗不消耗（wikiwiki「開発」、KC3Kai Kcsapi.js）。
        const recipe = [
            nonNegativeIntOrNull(req?.api_item1),
            nonNegativeIntOrNull(req?.api_item2),
            nonNegativeIntOrNull(req?.api_item3),
            nonNegativeIntOrNull(req?.api_item4),
        ];
        const trials = results.length;
        const successCount = results.filter(r => r.mst > 0).length;
        const used = recipe.every((v): v is number => v !== null)
            ? [recipe[0] * trials, recipe[1] * trials, recipe[2] * trials, recipe[3] * trials, 0, 0, successCount, 0]
            : [diffUsed[0], diffUsed[1], diffUsed[2], diffUsed[3], 0, 0, successCount, 0];
        this.lastDevelop = { results, secretary: this.state.secretaryMst(), used };
        // 開發任務常註明「失敗もOK」，故不論成敗都算；三連開發算 3 次（poi quests-cross-slice.ts
        // 以 api_get_items 件數計、KC3Kai Kcsapi.js 逐件累加，兩者一致）。
        this.state.questTracker.bumpQuestProgress('development', results.length);
        this.state.questTracker.countQuestFactory({ event: 'create_item', amount: results.length }, ts);
    }

    onReqKousyouRemodelSlotlist(api: any) {
        // 改修工廠選單：記錄各配方的燃／彈／鋼／鋁消耗（KC3Kai Kcsapi.js、
        // ElectronicObserver apilist.txt 交叉確認），供 remodel_slot 直接取用。
        if (!Array.isArray(api)) return;
        for (const entry of api) {
            const id = positiveId(entry?.api_id);
            const fuel = nonNegativeIntOrNull(entry?.api_req_fuel);
            const bull = nonNegativeIntOrNull(entry?.api_req_bull);
            const steel = nonNegativeIntOrNull(entry?.api_req_steel);
            const bauxite = nonNegativeIntOrNull(entry?.api_req_bauxite);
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
            const gearMst = positiveId(entry?.api_slot_id);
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

    onReqKousyouRemodelSlotlistDetail(api: any, req: Record<string, string>) {
        // 改修確認畫面：記錄該配方＋裝備的開發資材與改修資材消耗（一般與確実化，
        // KC3Kai Kcsapi.js、ElectronicObserver apilist.txt 交叉確認）。
        const recipeId = req.api_id;
        const slotId = req.api_slot_id;
        const reqBuildkit = nonNegativeIntOrNull(api?.api_req_buildkit);
        const reqRemodelkit = nonNegativeIntOrNull(api?.api_req_remodelkit);
        const certainBuildkit = nonNegativeIntOrNull(api?.api_certain_buildkit);
        const certainRemodelkit = nonNegativeIntOrNull(api?.api_certain_remodelkit);
        this.pendingRemodelCost = recipeId && slotId
            && reqBuildkit !== null && reqRemodelkit !== null
            && certainBuildkit !== null && certainRemodelkit !== null
            ? { recipeId, slotId, reqBuildkit, reqRemodelkit, certainBuildkit, certainRemodelkit }
            : null;
    }

    onReqMemberItemuse(path: string, api: any, req: Record<string, string> | undefined, ts: number) {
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
                if (record && typeof record === 'object') this.state.upsertSlotItem(record);
            }
        }
    }

    onReqKousyouRemodelSlot(path: string, api: any, req: Record<string, string>, ts: number) {
        // 改修（明石の改修工廠）。已用真實封包驗證（見 state.ts 開頭註解，含成功／
        // 確実化／失敗三案例）：req.api_slot_id=對象裝備實例、req.api_certain_flag=
        // 確実化；回應失敗時 api_after_slot 整個不存在（undefined），api_use_slot_id
        // 仍會出現（飼料無論成敗都被消耗）——以下 optional chaining／回退鏈天然覆蓋兩案例。
        const before = this.state.slotItems.get(Number(req.api_slot_id ?? 0));
        const levelBefore = before?.level ?? 0;
        const after = api?.api_after_slot;
        const afterId = this.state.upsertSlotItem(after);
        const afterItem = afterId == null ? undefined : this.state.slotItems.get(afterId);
        for (const cid of api?.api_use_slot_id ?? []) {
            const id = positiveId(cid);
            if (id != null) this.state.slotItems.delete(id);
        }
        const diffUsed = this.state.updateMaterials(api?.api_after_material);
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
            secretary: this.state.secretaryMst(),
            used,
        };
        // 條件表的改修子目標不論成敗都算（poi quests-cross-slice.ts 與 KC3Kai Kcsapi.js 對 619／1166／1167
        // 皆不看 api_remodel_flag）；remodel 僅供文字推算的「改修 N 回」任務。
        this.state.questTracker.bumpQuestProgress('remodelAttempt');
        if (remodelSuccess) this.state.questTracker.bumpQuestProgress('remodel');
        this.state.questTracker.countQuestFactory({ event: 'remodel_item', amount: 1 }, ts);
    }
}
