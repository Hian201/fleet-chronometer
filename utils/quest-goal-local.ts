// 本機撰寫的任務進度條件（純資料，無 chrome.*）。
//
// 用途：新活動任務在來源條件表更新前先自行撰寫，或修正來源條件。格式與 QUEST_GOAL_RAW
// 相同（見 utils/quest-goals.ts 的語意說明），判定時優先於來源條件表。
// 撰寫依據與來源條件表相同：遊戲送來的任務說明原文（擴充已存下的 questlist）、wikiwiki 任務頁
// （以 curl 讀原始 HTML 核對，不用摘要工具）、艦娘 id 以 samples/start2-master.json 的完整艦名查。
//
// title 是撰寫時對照的任務日文標題：遊戲即時標題與它不同時（營運重用編號）不套用這筆。
// 來源條件表收錄後，以 tools/quest-goal/compare.ts 比對；一致就刪掉本機這筆，有差異再查證。
import { QUEST_GOAL_RAW } from './quest-goal-data';

export interface LocalQuestGoal {
    /** 撰寫時對照的任務日文標題（身分核對用）。 */
    title: string;
    /** 撰寫依據，例：「任務說明原文」「wikiwiki 任務頁 2026-10-14」。 */
    basis: readonly string[];
    /** 撰寫日期（YYYY-MM-DD）。 */
    written: string;
    /** 與 QUEST_GOAL_RAW 相同格式的條件。 */
    goal: Record<string, unknown>;
}

/** 從來源條件表派生覆寫：補齊 resetInterval: 1，或把名單長度等於需求數的 escortshipId 轉為各自必到齊的 escortshipIdAll。 */
function patchSourceGoal(no: number, opts: { resetDaily?: boolean; requireAllShips?: boolean }): Record<string, unknown> {
    const raw = QUEST_GOAL_RAW[String(no)];
    if (!raw) throw new Error(`來源條件表缺少任務 ${no}`);
    const out: Record<string, unknown> = opts.resetDaily ? { ...raw, resetInterval: 1 } : { ...raw };
    if (!opts.requireAllShips) return out;
    for (const [key, value] of Object.entries(raw)) {
        if (!value || typeof value !== 'object') continue;
        const sub = { ...(value as Record<string, unknown>) };
        const entries = sub.escortshipId;
        if (Array.isArray(entries) && entries.length === 1) {
            const [ids, count, ignoreFlagship] = entries[0] as [readonly number[], number, boolean?];
            if (Array.isArray(ids) && ids.length > 1 && ids.length === count) {
                delete sub.escortshipId;
                const existing = Array.isArray(sub.escortshipIdAll) ? sub.escortshipIdAll : [];
                sub.escortshipIdAll = [
                    ...existing,
                    ...ids.map(id => (ignoreFlagship ? [[id], 1, true] : [[id], 1])),
                ];
            }
        }
        out[key] = sub;
    }
    return out;
}

function dailyResetPatch(no: number, title: string, code: string): [number, LocalQuestGoal] {
    return [no, {
        title,
        basis: [`任務說明原文（「本日中」每日 05:00 JST 歸零，${code}）`, 'wikiwiki「任務/演習任務」與 EO V2 QuestsMetadata 交叉核對'],
        written: '2026-12-02',
        goal: patchSourceGoal(no, { resetDaily: true }),
    }];
}

function allShipsPatch(no: number, title: string, code: string, resetDaily: boolean): [number, LocalQuestGoal] {
    return [no, {
        title,
        basis: [
            `任務說明原文（${code}：各指定艦均須出場，不可由重複艦頂替${resetDaily ? '；「本日中」每日 05:00 JST 歸零' : ''}）`,
            'EO V2 QuestTrackersV2 交叉核對',
        ],
        written: '2026-12-02',
        goal: patchSourceGoal(no, { resetDaily, requireAllShips: true }),
    }];
}

function seasonalPracticeGoal(no: number, title: string, code: string): [number, LocalQuestGoal] {
    return [no, {
        title,
        basis: [`任務說明原文（${code}：一日中演習 8 回以上勝利，來源條件表未收錄）`, 'wikiwiki「任務/演習任務」與 EO V2 QuestTrackersV2 交叉核對'],
        written: '2026-12-02',
        goal: { resetInterval: 1, practice_win: { required: 8, init: 0 } },
    }];
}

const PATCHED_LOCAL_GOALS: Readonly<Record<number, LocalQuestGoal>> = Object.fromEntries([
    // 318（Cm2）：輕巡 2 隻以上配備的第一艦隊於本日中演習 3 勝；旗艦裝備 2 個戰鬥糧食另由 quest-prep 核對。
    [318, {
        title: '給糧艦「伊良湖」の支援',
        basis: ['任務說明原文（Cm2：輕巡 2 隻以上配備之第一艦隊本日中演習 3 勝，每日 05:00 JST 歸零）', 'wikiwiki「任務/演習任務」#id-Cm2'],
        written: '2026-12-02',
        goal: {
            type: 3,
            resetInterval: 1,
            practice_win: { deck: 1, escortshiptype: [[[3], 2]], required: 3, init: 0 },
        },
    }],
    // 「本日中」定期演習補齊每日 05:00 JST 歸零（來源條件表漏標 resetInterval: 1）。
    dailyResetPatch(330, '空母機動部隊、演習始め！', 'Cq1'),
    dailyResetPatch(342, '小艦艇群演習強化任務', 'Cq4'),
    dailyResetPatch(345, '演習ティータイム！', 'Cy1'),
    dailyResetPatch(348, '「精鋭軽巡」演習！', 'Cy3'),
    dailyResetPatch(353, '「巡洋艦戦隊」演習！', 'Cy5'),
    dailyResetPatch(354, '「改装特務空母」任務部隊演習！', 'Cy6'),
    dailyResetPatch(355, '精鋭「第十五駆逐隊」第一小隊演習！', 'Cy7'),
    dailyResetPatch(368, '「十六駆」演習！', 'Cy11'),
    dailyResetPatch(371, '春です！「春雨」、演習しますっ！', 'Cy12'),
    dailyResetPatch(372, '水上艦「艦隊防空演習」を実施せよ！', 'Cy13'),
    dailyResetPatch(373, '「フランス艦隊」演習！', 'Cy14'),
    dailyResetPatch(377, '「第二駆逐隊(後期編成)」、練度向上！', 'Cy16'),
    // 指定艦全員到齊＋「本日中」每日歸零。
    allShipsPatch(337, '「十八駆」演習！', 'Cq2', true),
    allShipsPatch(339, '「十九駆」演習！', 'Cq3', true),
    allShipsPatch(346, '最精鋭！主力オブ主力、演習開始！', 'Cy2', true),
    allShipsPatch(350, '精鋭「第七駆逐隊」演習開始！', 'Cy4', true),
    allShipsPatch(356, '精鋭「第十九駆逐隊」演習！', 'Cy8', true),
    allShipsPatch(357, '「大和型戦艦」第一戦隊演習、始め！', 'Cy9', true),
    allShipsPatch(362, '特型初代「第十一駆逐隊」演習スペシャル！', 'Cy10', true),
    allShipsPatch(375, '「第三戦隊」第二小隊、演習開始！', 'Cy15', true),
    // 指定艦全員到齊（出擊任務，非「本日中」）。
    allShipsPatch(249, '「第五戦隊」出撃せよ！', 'Bm1', false),
    allShipsPatch(904, '精鋭「十九駆」、躍り出る！', 'By1', false),
    allShipsPatch(975, '精鋭「第十九駆逐隊」、全力出撃！', 'By12', false),
    allShipsPatch(1005, '精強「第七駆逐隊」緊急出動！', 'By13', false),
    allShipsPatch(1018, '「第三戦隊」第二小隊、鉄底海峡へ！', 'By15', false),
    allShipsPatch(1050, '「第九戦隊」抜錨！前線展開せよッ！', 'By17', false),
    // 季節大演習（來源條件表只收錄秋季 313）。
    seasonalPracticeGoal(314, '冬季大演習', 'Cs2'),
    seasonalPracticeGoal(315, '春季大演習', 'Cs3'),
    seasonalPracticeGoal(326, '夏季大演習', 'Cs5'),
    // B138（237）：羽黑＋神風基幹，另配重巡級（含航巡）1＋驅逐 2（固定 5 艘），或驅逐 4（固定 6 艘）；來源只檢羽黑＋神風。
    [237, {
        title: '「羽黒」「神風」、出撃せよ！',
        basis: [
            '任務說明原文（B138：「羽黒」「神風」基幹，他重巡級1＋駆逐2 或 駆逐4，2-1／2-2／2-3 王點 S 勝各 1 次）',
            'wikiwiki「任務/出撃任務」#id-B138 與航巡編成實測（tonahazana.com）',
            'samples/start2-master.json（羽黒 65、神風 471；重巡 5、航巡 6、駆逐 2）',
        ],
        written: '2026-12-02',
        goal: {
            fuzzy: true,
            ...Object.fromEntries([21, 22, 23].map(area => [
                `battle_boss_win_rank_s@${area}`,
                {
                    maparea: [area],
                    escortshipIdAll: [[[65], 1], [[471], 1]],
                    fleetAny: [
                        { fleetExact: 5, escortshiptype: [[[5, 6], 2], [[2], 3]] },
                        { fleetExact: 6, escortshiptype: [[[2], 5]] },
                    ],
                    required: 1,
                    init: 0,
                },
            ])),
        },
    }],
]);

export const QUEST_GOAL_LOCAL: Readonly<Record<number, LocalQuestGoal>> = {
    ...PATCHED_LOCAL_GOALS,
    // 驗證本機條件流程用的範例：與來源條件表相同，比對工具應回報一致。來源更新到一致後可刪除。
    1047: {
        title: '「涼波改二」ラバウルより抜錨せよ！',
        basis: ['任務說明原文', '任務目錄譯文（5-4／5-5／5-6-Z 各王點 S 勝利 2 次）', 'samples/start2-master.json（涼波改二 1034、鳥海 69、鈴谷 124、最上 70、能代 138、玉波 674、藤波 485、早波 528）'],
        written: '2026-09-30',
        goal: {
            fuzzy: true,
            'battle_boss_win_rank_s@54': { maparea: [54], flagshipId: [1034], escortshipIdAll: [[[69, 124, 70, 138, 674, 485, 528], 2]], required: 2, init: 0 },
            'battle_boss_win_rank_s@55': { maparea: [55], flagshipId: [1034], escortshipIdAll: [[[69, 124, 70, 138, 674, 485, 528], 2]], required: 2, init: 0 },
            'battle_boss_win_rank_s@56Z': { maparea: [56], mapcell: [43], flagshipId: [1034], escortshipIdAll: [[[69, 124, 70, 138, 674, 485, 528], 2]], required: 2, init: 0 },
        },
    },
    // 2026 秋刀魚塩焼き演習（11/24 實裝，週任；重用往年 369；866 完成後開放），來源條件表尚未收錄。結束後刪除這筆。
    // 時雨改二（145）透過 shipCountsAs 自動涵蓋時雨改三（961）。
    369: {
        title: '【鎮守府秋刀魚祭り】秋刀魚塩焼き演習！',
        basis: ['任務說明原文（KC3Kai kc3-translations 041c065311，2026-11-25）', 'ぜかまし攻略（2026sannma-ensyuu，2026-11-24）', 'samples/start2-master.json（第七駆逐隊：朧 93、曙 15、漣 94、潮 16；夕立改二 144、時雨改二 145、秋月 421、初月 423、敷波 14、磯風 167、祥鳳 74、大泊 995、平安丸 944、Béarn 1055、Vautour 1053、Mogador 962）', '編成：名單中 4 艘以上；本日中 A 勝利以上 4 次'],
        written: '2026-11-25',
        goal: {
            resetInterval: 1,
            practice_win_a: {
                escortshipId: [[[93, 15, 94, 16, 144, 145, 421, 423, 14, 167, 74, 995, 944, 1055, 1053, 962], 4]],
                required: 4,
                init: 0,
            },
        },
    },
    // 2026 秋月型演習任務（11/11 實裝，週任；重用 2025 年的 381），來源條件表尚未收錄。結束後刪除這筆。
    381: {
        title: '【期間限定任務】秋月型演習任務2026',
        basis: ['任務說明原文（wikiwiki 任務頁留言 2026-11-11）', '開發者提供的任務條件與獎勵', 'samples/start2-master.json（秋月型 ctype 54：秋月 421、照月 422、初月 423、涼月 532、冬月 533、花月 1041；秋雲 132、秋霜 625、秋津洲 445）', '編成：名單中 3 艘以上；本日中 A 勝利以上 3 次'],
        written: '2026-11-11',
        goal: { resetInterval: 1, practice_win_a: { escortshipId: [[[421, 422, 423, 532, 533, 1041, 132, 625, 445], 3]], required: 3, init: 0 } },
    },
    // 2026 秋刀魚祭準備演習（11/11 實裝，週任；218 完成後開放，可能另有未確認條件），來源條件表尚未收錄。結束後刪除這筆。
    // 「旗艦を含む計4隻」寫成旗艦在名單內＋名單計 4 艘（含旗艦）。
    // 11/24 維護後對象艦更新（同一任務、進度延續）；原文已由 KC3Kai 041c065311 與ぜかまし攻略確認。
    386: {
        title: '【期間限定任務】秋刀魚祭り準備演習！',
        basis: ['任務說明原文（KC3Kai kc3-translations 041c065311，2026-11-25）', '11/24 更新後對象艦：wikiwiki 任務頁留言＋ぜかまし攻略（sanma-junbi-ensyuu-2026，2026-11-24）', 'samples/start2-master.json（しまね丸 1003、熊野丸 943、山汐丸 900、Béarn 1055、狭霧 480、天霧 479、村雨 44、夕立改二 144、敷波 14、大潮 96、曙 15）', '編成：名單中 1 艘任旗艦，名單計 4 艘以上；本日中 S 勝利 3 次'],
        written: '2026-11-25',
        goal: {
            resetInterval: 1,
            practice_win_s: {
                flagshipId: [1003, 943, 900, 1055, 480, 479, 44, 144, 14, 96, 15],
                escortshipId: [[[1003, 943, 900, 1055, 480, 479, 44, 144, 14, 96, 15], 4]],
                required: 3,
                init: 0,
            },
        },
    },
    // 修正來源條件：來源寫成「魚雷」系任意 3 件，任務原文指定「61cm三連装(酸素)魚雷」（會多算）。
    1103: {
        title: '潜水艦強化兵装の量産',
        basis: ['任務說明原文（KC3Kai kc3-translations 日文任務表 e72c4261）', 'wikiwiki「任務/工廠任務」Fy5 2026-11-03', 'samples/start2-master.json（61cm三連装(酸素)魚雷 125）'],
        written: '2026-11-03',
        goal: { type: 106, destory_item: { slotitemId: [125], required: 3, init: 0 } },
    },
};
