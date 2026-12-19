// 改造消耗例外表與艦娘累計經驗表。純資料模組、無 chrome.*。
//
// **本檔由 tools/remodel-cost/generate.py 產生，請勿手改**。
// 來源：KC3Kai（MIT）commit 55605eb22e1c5aa0bd3291f382f44216ce5ce219
//   src/library/modules/RemodelDb.js、src/data/exp_ship.json
//
// 這些數量不在遊戲 master 裡，屬外部整理的參照資料，不是封包事實；介面一律標「推算」。
// 表內沒有的艦＝來源沒有記載例外，不代表確定為 0（新艦可能尚未收錄）。

export interface RemodelGearRequirement {
    /** 消耗裝備的 master id（api_mst_slotitem.api_id）。 */
    gearMst: number;
    /** 最低改修星等（0＝不限，10＝★max）。 */
    minStar: number;
    /** 需求件數。 */
    count: number;
}

export interface RemodelExtraCost {
    /** 開發資材。未列時依鋼材量與設計圖數的通則推算，見 utils/remodel-goals.ts。 */
    devmat?: number;
    /** 高速建造材。 */
    torch?: number;
    /** 新型砲熕兵裝資材。 */
    gunMat?: number;
    /** 改修資材。 */
    screw?: number;
    /** 工廠資源。 */
    arsenalMat?: number;
    /** 額外消耗的裝備（星等為下限）。 */
    gears?: readonly RemodelGearRequirement[];
}

/** 鍵＝改造前的 master id。 */
export const REMODEL_EXTRA_COST: Readonly<Record<number, RemodelExtraCost>> = {
    73: { devmat: 60 },
    82: { devmat: 80 },
    88: { devmat: 181 },
    119: { devmat: 55, torch: 550, arsenalMat: 5 },
    121: { devmat: 60 },
    136: { gunMat: 3 },
    145: { devmat: 77 },
    148: { gunMat: 3 },
    149: { devmat: 300, gunMat: 2 },
    150: { devmat: 330, gunMat: 2 },
    151: { devmat: 390 },
    152: { devmat: 400, gunMat: 2 },
    158: { devmat: 55, torch: 22, arsenalMat: 3, gears: [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 28, minStar: 4, count: 1 }] },
    196: { devmat: 220 },
    202: { devmat: 20, torch: 5, gunMat: 1 },
    203: { devmat: 28, torch: 7, gunMat: 2 },
    204: { devmat: 10 },
    206: { devmat: 28, gunMat: 1 },
    208: { devmat: 20 },
    213: { devmat: 24, torch: 8 },
    214: { devmat: 15, torch: 5 },
    215: { devmat: 55, torch: 55 },
    225: { devmat: 20 },
    226: { devmat: 20 },
    227: { devmat: 20 },
    228: { devmat: 50 },
    231: { devmat: 30, torch: 15 },
    242: { devmat: 15 },
    246: { devmat: 27, torch: 27, arsenalMat: 1, gears: [{ gearMst: 40, minStar: 2, count: 3 }] },
    264: { devmat: 120, torch: 36, arsenalMat: 4, gears: [{ gearMst: 129, minStar: 10, count: 2 }, { gearMst: 30, minStar: 4, count: 1 }] },
    277: { devmat: 100 },
    278: { devmat: 120 },
    285: { torch: 20 },
    293: { devmat: 30, torch: 30 },
    301: { devmat: 20 },
    306: { devmat: 80, torch: 77 },
    307: { devmat: 88, torch: 88 },
    312: { devmat: 40, torch: 10 },
    313: { devmat: 50, torch: 20 },
    316: { devmat: 65, torch: 30 },
    317: { devmat: 40, torch: 10 },
    318: { devmat: 20 },
    320: { devmat: 40, torch: 10 },
    322: { devmat: 30, torch: 15, arsenalMat: 1 },
    323: { torch: 15, screw: 5 },
    324: { devmat: 30 },
    325: { devmat: 30 },
    330: { devmat: 30 },
    344: { devmat: 30 },
    345: { devmat: 20 },
    350: { devmat: 30 },
    354: { devmat: 32, torch: 16, arsenalMat: 2, gears: [{ gearMst: 28, minStar: 4, count: 1 }, { gearMst: 266, minStar: 4, count: 2 }] },
    355: { devmat: 32, torch: 16, arsenalMat: 2, gears: [{ gearMst: 28, minStar: 4, count: 1 }, { gearMst: 27, minStar: 8, count: 1 }] },
    357: { devmat: 30 },
    359: { devmat: 80 },
    362: { devmat: 20 },
    368: { devmat: 20 },
    373: { devmat: 65 },
    381: { devmat: 40 },
    382: { devmat: 64 },
    390: { devmat: 20, torch: 10 },
    391: { devmat: 20, torch: 38, arsenalMat: 2 },
    392: { devmat: 30, torch: 120 },
    396: { devmat: 60, torch: 73 },
    399: { devmat: 20, torch: 20, arsenalMat: 2, gears: [{ gearMst: 210, minStar: 0, count: 2 }, { gearMst: 522, minStar: 4, count: 1 }] },
    411: { devmat: 48, torch: 188, arsenalMat: 3 },
    412: { devmat: 48, torch: 188, arsenalMat: 3 },
    426: { devmat: 280, torch: 800 },
    488: { devmat: 55, torch: 22, arsenalMat: 3, gears: [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 30, minStar: 4, count: 1 }] },
    501: { devmat: 45, torch: 60 },
    502: { devmat: 35, torch: 40 },
    503: { torch: 20 },
    504: { torch: 20 },
    506: { devmat: 15, torch: 40 },
    507: { devmat: 15, torch: 40 },
    508: { torch: 20 },
    509: { torch: 20 },
    520: { devmat: 90, torch: 10 },
    543: { devmat: 48, torch: 60, arsenalMat: 3 },
    545: { devmat: 20, torch: 30 },
    550: { devmat: 20, torch: 30 },
    555: { devmat: 5, torch: 20 },
    560: { devmat: 5, torch: 20 },
    562: { devmat: 80, torch: 10 },
    578: { devmat: 36, torch: 48, arsenalMat: 2 },
    579: { devmat: 55, torch: 35 },
    588: { devmat: 10, torch: 10 },
    593: { devmat: 55, torch: 35 },
    594: { devmat: 80, torch: 30 },
    596: { devmat: 80, torch: 10 },
    597: { devmat: 100, torch: 20 },
    599: { devmat: 80, torch: 30 },
    610: { devmat: 84, torch: 84 },
    622: { devmat: 30, torch: 30 },
    623: { devmat: 30, torch: 30 },
    624: { devmat: 30, torch: 30 },
    628: { devmat: 180, torch: 30 },
    629: { devmat: 20, torch: 20 },
    632: { devmat: 15, torch: 10 },
    633: { devmat: 15, torch: 10 },
    643: { devmat: 15, torch: 10 },
    645: { devmat: 20, torch: 10 },
    646: { devmat: 60, torch: 30 },
    649: { devmat: 36, torch: 18, arsenalMat: 2, gears: [{ gearMst: 129, minStar: 10, count: 1 }, { gearMst: 28, minStar: 4, count: 1 }] },
    650: { torch: 5 },
    651: { devmat: 60, torch: 30 },
    652: { devmat: 30, torch: 15 },
    657: { devmat: 30, torch: 15 },
    663: { devmat: 45, torch: 30 },
    667: { devmat: 10, torch: 10 },
    668: { devmat: 15, torch: 20 },
    680: { devmat: 60 },
    681: { devmat: 60, torch: 20 },
    688: { devmat: 78 },
    692: { devmat: 120, torch: 30 },
    698: { devmat: 88, torch: 30 },
    699: { devmat: 5, torch: 5 },
    710: { devmat: 82 },
    718: { devmat: 81 },
    720: { devmat: 20 },
    730: { devmat: 13 },
    734: { devmat: 30 },
    877: { devmat: 30, torch: 10 },
    878: { devmat: 50, torch: 20 },
    883: { torch: 20 },
    884: { devmat: 32 },
    888: { torch: 20 },
    894: { devmat: 20, torch: 20 },
    899: { torch: 20 },
    900: { devmat: 10, torch: 15 },
    901: { devmat: 95, torch: 10 },
    903: { devmat: 20, torch: 10 },
    908: { devmat: 5, torch: 10 },
    916: { devmat: 50, torch: 50 },
    941: { devmat: 80, torch: 10 },
    942: { devmat: 80, torch: 10 },
    943: { devmat: 22, torch: 18 },
    945: { devmat: 9, torch: 11 },
    954: { devmat: 15, torch: 35 },
    955: { devmat: 10, torch: 10 },
    960: { devmat: 10, torch: 10 },
    962: { devmat: 10 },
    973: { devmat: 20, torch: 10 },
    991: { devmat: 100, torch: 20 },
    992: { devmat: 22, torch: 17 },
    993: { devmat: 22, torch: 17 },
    994: { devmat: 22, torch: 17 },
    995: { devmat: 12, torch: 8 },
    996: { devmat: 9, torch: 7 },
    1001: { devmat: 26, torch: 18 },
    1003: { devmat: 18, torch: 22 },
    1028: { devmat: 85, torch: 50, arsenalMat: 2 },
    1034: { devmat: 36, torch: 48, arsenalMat: 2 },
    1035: { devmat: 320, torch: 1946, arsenalMat: 5 },
    1060: { devmat: 60, torch: 40, arsenalMat: 1 },
};

/** 改造用到設計圖時通常不耗開發資材；這些改造前 master id 例外，仍依鋼材量計。 */
export const BLUEPRINT_STILL_NEEDS_DEVMAT: readonly number[] = [503, 504];

/** 索引＝等級（1–99），值＝到達該等級的累計經驗；索引 0 不使用。 */
export const SHIP_EXP_TOTAL: readonly number[] = [
    0, 0, 100, 300, 600, 1000, 1500, 2100, 2800, 3600,
    4500, 5500, 6600, 7800, 9100, 10500, 12000, 13600, 15300, 17100,
    19000, 21000, 23100, 25300, 27600, 30000, 32500, 35100, 37800, 40600,
    43500, 46500, 49600, 52800, 56100, 59500, 63000, 66600, 70300, 74100,
    78000, 82000, 86100, 90300, 94600, 99000, 103500, 108100, 112800, 117600,
    122500, 127500, 132700, 138100, 143700, 149500, 155500, 161700, 168100, 174700,
    181500, 188500, 195800, 203400, 211300, 219500, 228000, 236800, 245900, 255300,
    265000, 275000, 285400, 296200, 307400, 319000, 331000, 343400, 356200, 369400,
    383000, 397000, 411500, 426500, 442000, 458000, 474500, 491500, 509000, 527000,
    545500, 564500, 584500, 606500, 631500, 661500, 701500, 761500, 851500, 1000000,
];
