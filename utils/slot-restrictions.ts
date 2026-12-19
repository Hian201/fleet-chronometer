// 單格裝備限制資料（純資料模組，不依賴 chrome.*、DOM 或 ui-i18n.ts）。
// 來源：noro6/kc-web（MIT）src/classes/constants/ships.ts SHIP_SLOT_EQUIP_RESTRICTIONS（clean-room 改寫，
// 登錄於 THIRD-PARTY-NOTICES.md；2026-12-19 取得的版本已含 754～757），與 wikiwiki 各艦頁的槽位說明逐條核對。
// 索引為 0 起算的通常槽位索引（kc-web 為 1 起算）。

export type SlotEquipTag =
    | 'mainGun' | 'medMainGun' | 'torpedo' | 'seaplaneRecon' | 'seaplaneBomber' | 'seaplaneFighter'
    | 'smallRadar' | 'largeRadar' | 'aaGun' | 'midgetSub' | 'landingCraft' | 'amphibiousTank'
    | 'aaShell' | 'apShell' | 'ration' | 'smallSonar' | 'engine' | 'antiGround' | 'subRadar';

export interface SlotRestrictionRule {
    kind: 'deny' | 'allowOnly';
    tags: readonly SlotEquipTag[];
}

interface RawSlotRule extends SlotRestrictionRule {
    shipIds: readonly number[];
    slots: readonly number[]; // 0-indexed
}

const RULES: readonly RawSlotRule[] = [
    // 2026-12-18 實裝新改裝
    { shipIds: [754], slots: [2], kind: 'allowOnly', tags: ['seaplaneRecon', 'smallSonar', 'engine', 'antiGround', 'subRadar'] }, // 伊58改哨 第 3 格
    { shipIds: [755], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo'] },                                         // 嵐改襲 第 4 格
    { shipIds: [756], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo', 'landingCraft'] },                         // 萩風改偵 第 4 格
    { shipIds: [757], slots: [3], kind: 'allowOnly', tags: ['aaGun', 'ration'] },                                       // 五月雨改補 第 4 格

    // 2026-11-24 實裝偵改裝
    { shipIds: [750, 751], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo', 'largeRadar', 'midgetSub', 'landingCraft'] }, // 由良改二偵／川内改二偵 第 4 格
    { shipIds: [752], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo', 'landingCraft'] },                                 // 高波改二偵 第 4 格
    { shipIds: [753], slots: [3, 4], kind: 'deny', tags: ['mainGun', 'seaplaneRecon', 'seaplaneBomber', 'seaplaneFighter', 'largeRadar', 'midgetSub', 'landingCraft', 'amphibiousTank'] }, // 青葉改偵 第 4、5 格

    // 既有補強／特殊槽位限制艦（noro6/kc-web SHIP_SLOT_EQUIP_RESTRICTIONS）
    { shipIds: [743, 744, 745], slots: [3], kind: 'allowOnly', tags: ['aaGun', 'ration'] },                                     // 長波／朝霜／涼波改二補 第 4 格
    { shipIds: [748, 749], slots: [3, 4], kind: 'allowOnly', tags: ['seaplaneBomber', 'aaShell', 'apShell', 'aaGun', 'ration', 'amphibiousTank'] }, // 扶桑／山城改二補 第 4、5 格
    { shipIds: [553, 554], slots: [2, 3, 4], kind: 'deny', tags: ['mainGun'] },                                                 // 伊勢／日向改二 第 3、4、5 格
    { shipIds: [622, 624], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo'] },                                            // 夕張改二／丁 第 4 格
    { shipIds: [623], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo', 'midgetSub'] },                                     // 夕張改二特 第 4 格
    { shipIds: [622, 623, 624], slots: [4], kind: 'allowOnly', tags: ['smallRadar', 'aaGun', 'ration'] },                     // 夕張改二／特／丁 第 5 格（特／丁全艦皆不可裝大型電探）
    { shipIds: [662, 663, 668], slots: [3], kind: 'deny', tags: ['torpedo'] },                                                  // 能代改二／矢矧改二／矢矧改二乙 第 4 格（能代／矢矧改二全艦皆不可裝甲標的）
    { shipIds: [963, 968], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo', 'largeRadar'] },                              // 秋月／初月改二 第 4 格
    { shipIds: [961, 1035], slots: [3], kind: 'deny', tags: ['mainGun', 'torpedo'] },                                           // 時雨／吹雪改三 第 4 格
    { shipIds: [1071], slots: [3, 4], kind: 'deny', tags: ['mainGun', 'torpedo', 'seaplaneRecon', 'seaplaneBomber', 'seaplaneFighter'] }, // 北上改三 第 4、5 格
    { shipIds: [978], slots: [2], kind: 'deny', tags: ['medMainGun'] },                                                         // Thonburi改 第 3 格
];

const BY_SHIP_SLOT = new Map<string, SlotRestrictionRule>();
for (const rule of RULES) {
    const entry: SlotRestrictionRule = { kind: rule.kind, tags: rule.tags };
    for (const shipId of rule.shipIds) {
        for (const slot of rule.slots) {
            BY_SHIP_SLOT.set(`${shipId}:${slot}`, entry);
        }
    }
}

/** 查詢特定艦娘（master id）與通常槽位索引（0 起算）的裝備限制；無限制回傳 null。 */
export function slotRestrictionOf(shipMst: number, slotIndex: number): SlotRestrictionRule | null {
    return BY_SHIP_SLOT.get(`${shipMst}:${slotIndex}`) ?? null;
}
