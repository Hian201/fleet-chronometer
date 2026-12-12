// 改修工廠共用的裝備 9 大類與排序／分組純函式（無 chrome.*／DOM，Node/Vitest 可測）。
//
// 為什麼不用調度分頁的 ORDER_GEAR_CATS：實測 AKASHI_SCHEDULE 380 件會漏掉 9 類共 23 件，
// 且 catId 48（局地戰鬥機）重複歸類。這裡定義互斥、100% 覆蓋的 9 大類，未知 catId 一律歸「其他」。

/** 9 個互斥改修大類識別碼。 */
export type AkashiCategoryId =
    | 'mainGun'
    | 'subAaShell'
    | 'torpedo'
    | 'carrierAir'
    | 'seaplane'
    | 'lbas'
    | 'radar'
    | 'asw'
    | 'other';

export interface AkashiCategory {
    id: AkashiCategoryId;
    labelKey: string;
    /** 代表圖示 id（取該大類在 AKASHI_SCHEDULE 中件數最多者）；null 表示改用「⋯」字元。 */
    icon: number | null;
    /** 涵蓋的 api_type[2]（裝備類別 id）；null 表示 fallback（收容其餘與未知 catId）。 */
    catIds: readonly number[] | null;
}

export const AKASHI_CATEGORIES: readonly AkashiCategory[] = [
    { id: 'mainGun', labelKey: 'akashi.cat.mainGun', icon: 3, catIds: [1, 2, 3, 38] },
    { id: 'subAaShell', labelKey: 'akashi.cat.subAaShell', icon: 15, catIds: [4, 18, 19, 21, 36, 95] },
    { id: 'torpedo', labelKey: 'akashi.cat.torpedo', icon: 5, catIds: [5, 22, 32, 51] },
    { id: 'carrierAir', labelKey: 'akashi.cat.carrierAir', icon: 6, catIds: [6, 7, 8, 9, 56, 57, 58] },
    { id: 'seaplane', labelKey: 'akashi.cat.seaplane', icon: 10, catIds: [10, 11, 25, 26, 41, 45] },
    { id: 'lbas', labelKey: 'akashi.cat.lbas', icon: 37, catIds: [47, 48, 49, 53] },
    { id: 'radar', labelKey: 'akashi.cat.radar', icon: 11, catIds: [12, 13, 93] },
    { id: 'asw', labelKey: 'akashi.cat.asw', icon: 17, catIds: [14, 15, 40] },
    { id: 'other', labelKey: 'akashi.cat.other', icon: null, catIds: null },
];

const CATEGORY_INDEX = new Map<AkashiCategoryId, number>(AKASHI_CATEGORIES.map((cat, index) => [cat.id, index]));
const OTHER_CATEGORY = AKASHI_CATEGORIES[AKASHI_CATEGORIES.length - 1];
const CAT_BY_EQUIP_TYPE = new Map<number, AkashiCategory>();
for (const cat of AKASHI_CATEGORIES) {
    if (!cat.catIds) continue;
    for (const typeId of cat.catIds) CAT_BY_EQUIP_TYPE.set(typeId, cat);
}

/** 依裝備類別 id（api_type[2]）取得所屬改修大類；未列舉或無效類別一律歸入「其他」。 */
export function akashiCategoryOf(catId: number | undefined): AkashiCategory {
    if (typeof catId !== 'number' || !Number.isFinite(catId)) return OTHER_CATEGORY;
    return CAT_BY_EQUIP_TYPE.get(catId) ?? OTHER_CATEGORY;
}

export function isAkashiCategoryId(value: unknown): value is AkashiCategoryId {
    return typeof value === 'string' && CATEGORY_INDEX.has(value as AkashiCategoryId);
}

/** 依遊戲圖鑑順（api_sortno）比較裝備；缺值時退回 master id，維持穩定順序。 */
export function compareGearBookOrder(
    aMst: number,
    aSortNo: number | undefined,
    bMst: number,
    bSortNo: number | undefined,
): number {
    const aOrder = (aSortNo && aSortNo > 0 ? aSortNo : aMst);
    const bOrder = (bSortNo && bSortNo > 0 ? bSortNo : bMst);
    return aOrder - bOrder || aMst - bMst;
}

/**
 * 依「大類順 → 原始裝備類別順（同原始類別內最小圖鑑順）→ 圖鑑順」排序。
 * 同一原始裝備類別因此嚴格連續，插入小段標題時不會重複拆散。
 */
export function sortByAkashiCategoryAndBook<T>(
    items: readonly T[],
    mstOf: (item: T) => number,
    catIdOf: (item: T) => number,
    sortNoOf: (item: T) => number,
): T[] {
    const typeOrder = new Map<number, number>();
    for (const item of items) {
        const catId = catIdOf(item);
        const sortNo = sortNoOf(item);
        const order = sortNo > 0 ? sortNo : mstOf(item);
        const prev = typeOrder.get(catId);
        if (prev === undefined || order < prev) typeOrder.set(catId, order);
    }
    return [...items].sort((a, b) => {
        const catA = akashiCategoryOf(catIdOf(a));
        const catB = akashiCategoryOf(catIdOf(b));
        const catDiff = (CATEGORY_INDEX.get(catA.id) ?? 99) - (CATEGORY_INDEX.get(catB.id) ?? 99);
        if (catDiff !== 0) return catDiff;
        const typeA = catIdOf(a);
        const typeB = catIdOf(b);
        if (typeA !== typeB) {
            const typeOrderDiff = (typeOrder.get(typeA) ?? 0) - (typeOrder.get(typeB) ?? 0);
            if (typeOrderDiff !== 0) return typeOrderDiff;
            return typeA - typeB;
        }
        return compareGearBookOrder(mstOf(a), sortNoOf(a), mstOf(b), sortNoOf(b));
    });
}

/** 依 9 大類分組（只保留有項目的組，順序固定同 AKASHI_CATEGORIES）。 */
export function groupByAkashiCategory<T>(
    items: readonly T[],
    catIdOf: (item: T) => number,
): { category: AkashiCategory; items: T[] }[] {
    const buckets = new Map<AkashiCategoryId, T[]>();
    for (const item of items) {
        const cat = akashiCategoryOf(catIdOf(item));
        const list = buckets.get(cat.id);
        if (list) list.push(item);
        else buckets.set(cat.id, [item]);
    }
    const out: { category: AkashiCategory; items: T[] }[] = [];
    for (const cat of AKASHI_CATEGORIES) {
        const list = buckets.get(cat.id);
        if (list?.length) out.push({ category: cat, items: list });
    }
    return out;
}

/** 依原始裝備類別（api_type[2]）分組；保留首次出現順序並合併同類別。 */
export function groupByEquipType<T>(
    items: readonly T[],
    catIdOf: (item: T) => number,
): { catId: number; items: T[] }[] {
    const buckets = new Map<number, T[]>();
    const order: number[] = [];
    for (const item of items) {
        const catId = catIdOf(item);
        const list = buckets.get(catId);
        if (list) list.push(item);
        else {
            buckets.set(catId, [item]);
            order.push(catId);
        }
    }
    return order.map(catId => ({ catId, items: buckets.get(catId)! }));
}
