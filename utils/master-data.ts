// start2（api_start2/getData）主檔解析：把封包寫進 GameState 的主檔表。各表的清空或累加方式
// 維持原樣（有的每次全量重建，有的只覆寫同 id），由 GameState.onStart2GetData 呼叫。
// 純函式模組：不依賴 chrome.* 或 DOM，可直接以 samples/start2-master.json 測試。
import type { GameState } from './state';
import { positiveId } from './positive-id';

// 消耗型裝備（出擊中會被吃掉）：主檔載入時記下這些名稱對應的裝備 master id。
const CONSUMABLE_NAMES = new Set([
    '洋上補給', '戦闘糧食', '戦闘糧食(特別なおにぎり)',
    '秋刀魚の缶詰', '応急修理要員', '応急修理女神',
]);

// 2026-12-18 起主檔 api_mst_shipupgrade 全數移除 api_boiler_count 鍵；
// 2026-12-19 實機確認大和改(136)→大和改二(911)仍需新型高溫高壓缶 ×2（改二重 916→911 為 0），wikiwiki 大和頁亦同。
// 只在缺鍵時補值，主檔有鍵時仍以主檔為準。
const MISSING_BOILER_FALLBACK: Readonly<Record<number, number>> = { 136: 2 };

export type MasterTables = Pick<GameState,
    'master' | 'masterGears' | 'masterUseItems' | 'masterMapAreas' | 'masterMapInfo' | 'masterEquipTypes' | 'masterMissions' | 'remodelPrev' | 'upgradeOriginal' | 'remodelItems' | 'consumableGearIds' | 'exSlotTypes' | 'exSlotItemShips' | 'exSlotLimit' | 'stypeEquip' | 'shipEquipOverride'>;

export function applyStart2(t: MasterTables, api: any): void {
    t.remodelPrev.clear();
    t.masterUseItems.clear();
    for (const s of api.api_mst_ship) {
        t.master.set(s.api_id, {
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
            // 護衛空母：輕空母（stype 7）且主檔具基礎對潛值（api_tais[0] > 0），與 EO／logbook-kai 一致。
            ...(s.api_stype === 7 && Array.isArray(s.api_tais) && Number(s.api_tais[0]) > 0 ? { isEscortCarrier: true } : {}),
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
            const preds = t.remodelPrev.get(after);
            if (preds) preds.push(s.api_id); else t.remodelPrev.set(after, [s.api_id]);
        }
    }
    // 改造 → 基礎形態的直接對應（主要解法，見 upgradeOriginal 宣告處說明）
    t.upgradeOriginal.clear();
    t.remodelItems.clear();
    for (const u of api.api_mst_shipupgrade ?? []) {
        const id = u?.api_id, base = u?.api_original_ship_id;
        if (Number.isSafeInteger(id) && Number.isSafeInteger(base) && id > 0 && base > 0
            && !t.upgradeOriginal.has(id)) t.upgradeOriginal.set(id, base);
        // 同一個改造後形態可有多個來源（可逆改裝），故以「改造前」為鍵；只收與
        // api_aftershipid 對得上的列，對不上的不猜。
        const from = Number(u?.api_current_ship_id);
        if (from > 0 && t.master.get(from)?.afterShipId === id) {
            t.remodelItems.set(from, {
                blueprint: Number(u.api_drawing_count) || 0,
                catapult: Number(u.api_catapult_count) || 0,
                report: Number(u.api_report_count) || 0,
                aviationMat: Number(u.api_aviation_mat_count) || 0,
                armsMat: Number(u.api_arms_mat_count) || 0,
                tech: Number(u.api_tech_count) || 0,
                boiler: 'api_boiler_count' in u && u.api_boiler_count != null
                    ? Number(u.api_boiler_count) || 0
                    : (MISSING_BOILER_FALLBACK[from] ?? 0),
            });
        }
    }
    for (const g of api.api_mst_slotitem ?? []) {
        t.masterGears.set(g.api_id, {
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
        if (CONSUMABLE_NAMES.has(g.api_name)) t.consumableGearIds.add(g.api_id);
    }
    for (const item of api.api_mst_useitem ?? []) {
        const id = positiveId(item?.api_id);
        if (id != null && typeof item?.api_name === 'string' && item.api_name.length > 0)
            t.masterUseItems.set(id, item.api_name);
    }
    // 補強增設三張表（見宣告處的欄位說明）。任一缺席就維持空集合，呼叫端需可降級。
    t.exSlotTypes = new Set(
        (Array.isArray(api.api_mst_equip_exslot) ? api.api_mst_equip_exslot : []).map(Number));
    t.exSlotItemShips.clear();
    const exShip = api.api_mst_equip_exslot_ship;
    if (exShip && typeof exShip === 'object') {
        for (const [itemId, entry] of Object.entries<any>(exShip)) {
            t.exSlotItemShips.set(Number(itemId), {
                // 三個欄位皆可能是 null（＝不以這種方式指定）；只收值為 1 的 key。
                shipIds: new Set(Object.keys(entry?.api_ship_ids ?? {}).map(Number)),
                stypes: new Set(Object.keys(entry?.api_stypes ?? {}).map(Number)),
                ctypes: new Set(Object.keys(entry?.api_ctypes ?? {}).map(Number)),
                reqLevel: entry?.api_req_level ?? 0,
            });
        }
    }
    t.exSlotLimit.clear();
    const exLimit = api.api_mst_equip_limit_exslot;
    if (exLimit && typeof exLimit === 'object') {
        for (const [mstId, types] of Object.entries<any>(exLimit)) {
            if (Array.isArray(types)) t.exSlotLimit.set(Number(mstId), new Set(types.map(Number)));
        }
    }
    for (const m of api.api_mst_maparea ?? []) {
        t.masterMapAreas.set(m.api_id, m.api_name);
    }
    // 活動結束後該活動的海域會從 master 消失，故每次 start2 全量重建（不 merge）。
    t.masterMapInfo.clear();
    for (const m of api.api_mst_mapinfo ?? []) {
        if (!m?.api_id) continue;
        t.masterMapInfo.set(m.api_id, {
            area: m.api_maparea_id ?? 0, no: m.api_no ?? 0,
            name: m.api_name ?? '', opetext: m.api_opetext ?? '',
        });
    }
    // 裝備類別名（「裝備全覽」的種類標示與圖示篩選架的標籤用）。
    t.masterEquipTypes.clear();
    for (const e of api.api_mst_slotitem_equiptype ?? []) {
        if (e?.api_id != null) t.masterEquipTypes.set(Number(e.api_id), String(e.api_name ?? ''));
    }
    // 可裝備類別。api_equip_type 是 { 類別id: 0|1 } 的物件（key 為字串），取值 1 者。
    t.stypeEquip.clear();
    for (const s of api.api_mst_stype ?? []) {
        const et = s?.api_equip_type;
        if (!et || typeof et !== 'object') continue;
        t.stypeEquip.set(s.api_id, new Set(
            Object.entries(et).filter(([, v]) => v === 1).map(([k]) => Number(k))));
    }
    // 逐艦例外。key 為艦 master id（字串），值 { api_equip_type: { 類別id: null|number[] } }。
    // **這裡刻意忽略 null / [ids] 的差別**：null＝該類別全可裝、[ids]＝僅限特定裝備。
    // 目前唯一的消費者是「這艘艦能不能裝這個類別」的篩選，兩者答案都是「能」；
    // 真封包實測 type 24（上陸用舟艇）全部是 null，尚無需要區分的實例。
    t.shipEquipOverride.clear();
    const equipShip = api.api_mst_equip_ship;
    if (equipShip && typeof equipShip === 'object') {
        for (const [mstId, entry] of Object.entries<any>(equipShip)) {
            const et = entry?.api_equip_type;
            if (!et || typeof et !== 'object') continue;
            t.shipEquipOverride.set(Number(mstId), new Set(Object.keys(et).map(Number)));
        }
    }
    // api_reset_type === 1 為每月只能通關一次的月常遠征（遠征組合建議不把它們放進每小時收益排序）。
    // 依 KC3Kai src/pages/devtools/themes/natsuiro/natsuiro.js（遠征規劃以 api_reset_type == 1 標 "(M)"
    // 並接每月重置時間）與 ElectronicObserver ElectronicObserver/Data/MissionData.cs（ResetType => api_reset_type，
    // 註解「進捗リセットタイミング」）交叉比對；samples/start2-master.json 中值為 1 的有 16 條
    // （42、43、44、46、A4–A6、B2–B6、D2、D3、E1、E2）。
    for (const m of api.api_mst_mission ?? [])
        t.masterMissions.set(m.api_id, {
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
