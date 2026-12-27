/**
 * 任務前置的人工裁決：自動合併（見 quest-flow.ts）仍判為衝突、且經人工逐項核對來源後定案的任務。
 * 本檔由人維護，不是 tools/quest-graph 的產生物；每筆都要寫明依據與核對日期，
 * 有新證據推翻時直接修改該筆。裁決只決定主要前置與備考，各來源的原始說法仍照常引用顯示。
 * 「依使用者調查」表示證據（wiki 留言、個人 Blog、官方公告）由開發者提供，產生器快取無法直接查證。
 */
export interface QuestReviewedPhase {
    /** 起日（日本時間，含當日）。 */
    from: string;
    /** 迄日（日本時間，不含當日；維護日當天切換）；null＝至今。 */
    until: string | null;
    prerequisites: number[];
}

export interface QuestReviewedRelation {
    /** 主要前置（全部完成後才開放）。有 phases 時依日期取對應分段，這裡放最後一段。 */
    prerequisites: number[];
    /** 曾被提出但證據不足的前置，作為備考顯示。 */
    remarks: number[];
    /** 核對日期（YYYY-MM-DD）。 */
    reviewed: string;
    /** 前置尚未確定：不指定主要前置，候選全部列為備考。 */
    undetermined?: boolean;
    /** 已知前置之外，可能還有尚未確認的條件。 */
    incomplete?: boolean;
    /** 營運在任務期間更新過觸發條件時，依日期分段的前置。 */
    phases?: QuestReviewedPhase[];
}

export const QUEST_REVIEWED_RELATIONS: Readonly<Record<number, QuestReviewedRelation>> = {
    // 2026 Xmas 期間限定任務（重用 2025 編號 962～965）：依開發者備份／ぜかまし／wikiwiki 2026 實測建立，不沿用 2025 舊邊。
    // 963 留言區有多筆回報另需日任 210／218，維持 incomplete: true 不推論已解鎖（226 實為 964 前置）。
    // 964 ぜかまし 12/20 正文、多筆實測與社群彙整確認前置為 963＋日任 226（南西諸島海域の制海権を握れ！）。
    // 965 的前置是 314 冬季大演習＋964（開發者 2026-12-19 實機確認，與社群彙整一致）。
    // 1054（時津風改二）ぜかまし留言區有日任 226 與單發 993（天津風改二）線索，尚待交叉驗證，列 undetermined。
    963: { prerequisites: [962], remarks: [210, 218], reviewed: '2026-12-20', incomplete: true },
    964: { prerequisites: [963, 226], remarks: [], reviewed: '2026-12-20' },
    965: { prerequisites: [314, 964], remarks: [], reviewed: '2026-12-20' },
    1054: { prerequisites: [], remarks: [226, 993], reviewed: '2026-12-20', undetermined: true },

    // C56 改装航空巡洋艦「最上」、進発せよ！ ← B14「西村艦隊」出撃せよ！＋C31 艦載機演習
    // - 舰娘百科任務表明列「B14／C31」（poi／kcQuests 同源同說）。
    // - wikiwiki 開放条件為「【検証中】() 及び ()」：尚未確認，不是「沒有前置」，也不支持其他說法。
    // - ぜかまし攻略寫「三川艦隊」を新編、突入準備せよ！（A50）「(要確認) あり？」，作者自己未定案；
    //   同頁 2023-04-11 讀者回報 A50 未完成、完成 B14 後 C56 即出現。A50 另有確定的後續 C5
    //   （wikiwiki：C5 開放条件「(A50) 達成後」），推測是早期觀察時的誤認，列為備考。
    351: { prerequisites: [224, 331], remarks: [152], reviewed: '2026-09-28' },

    // Fy10 改良三座水上偵察機の増備：前置未定。
    // - ぜかまし（2026-09-27 更新的快取）寫「前提に 続：「駆逐艦」の改修工事を実施せよ！（Gy2） あり。」
    // - 舰娘百科現行頁同一任務有兩列：現行代號 Fy10 列「Gy3」、單發時期舊代號 F114 列「B107／F73」。
    // - wikiwiki「【検証中】() 及び ()」。依使用者調查，wikiwiki 留言中 F110 的說法已被反證，
    //   其餘候選都查不到排除實驗，四個候選全部列為備考。
    1123: { prerequisites: [], remarks: [715, 716, 869, 682], reviewed: '2026-09-28', undetermined: true },

    // C33 航空戦隊演習(その壱) ← Cq1 空母機動部隊、演習始め！（另可能有未確認條件）
    // - wikiwiki「【検証中】(Cq1) 及び ()」。依使用者調查：2019-06-25 實裝當日 wiki 留言「トリガーはc29
    //   （＝Cq1）」、2023-08-07 留言「Cq1 初達成で C33 が出現」復驗。
    // - 舰娘百科寫 B9，但 B9 是 Cq1 的前置（wikiwiki：Cq1「(Bd1) 及び (B9)」），是把前置的前置
    //   記成直接前置，列為備考。
    333: { prerequisites: [330], remarks: [209], reviewed: '2026-09-28', incomplete: true },

    // Bq9 空母戦力の投入による兵站線戦闘哨戒 ← Cd1「演習」で練度向上！
    // - 依使用者調查：2018-12-07 實裝當日 wiki 留言「C2（＝Cd1）の達成で出現」並附大量未完成任務
    //   作排除；2021 年個人 Blog 亦記 Cd1。ぜかまし寫 Cd1「あり？（要確認）」。
    // - 舰娘百科寫 B6（quest-planner 新版已刪除），查無同等證據，列為備考。
    894: { prerequisites: [303], remarks: [206], reviewed: '2026-09-28', incomplete: true },

    // 2603D1【期間限定:拡張任務】水雷戦隊遠征作戦！：營運中途更新觸發條件。
    // - 2026-03-13 實裝至 2026-04-07 維護：2603G3【桃の節句拡張任務】菱餅特別改修2026（ぜかまし）。
    // - 2026-04-07 維護後：2604B1【春限定】春の近海哨戒お散歩！2026（KC3 開放邊；ぜかまし 2604B1 頁
    //   「後続に…水雷戦隊遠征作戦！※クリア済みの場合出現しません」）。依使用者調查，官方 4/7 公告
    //   桃の節句任務群終了後本任務「トリガー条件が更新されます」。
    450: {
        prerequisites: [941],
        remarks: [],
        reviewed: '2026-09-28',
        phases: [
            { from: '2026-03-13', until: '2026-04-07', prerequisites: [709] },
            { from: '2026-04-07', until: null, prerequisites: [941] },
        ],
    },

    // 2026 秋刀魚任務（11/24 實裝）：wikiwiki 任務表四項都寫「【検証中】(前一項) 及び ()」，其餘來源與留言實測一致。
    // 秋刀魚祭結束後連同 quest-goal-local 的本機條件一併刪除。
    // - 866 2611B1 秋刀魚漁：鎮守府秋刀魚祭り、二航戦出ます！：ぜかまし、舰娘百科都列為無前置。
    // - 369 2611C3 秋刀魚塩焼き演習！ ← 866：ぜかまし；wiki 留言 2026-11-30「866 達成済み、デイリーとウィークリー
    //   すべて未達成の状態で出現」。
    // - 867 2611B2 こんな量じゃ、多聞丸に怒られちゃうなぁ！ ← 369：ぜかまし、舰娘百科；wiki 留言 2026-11-25。
    // - 868 2611B3 どんな逆境でも、大漁にしてみせます！ ← 867：ぜかまし、舰娘百科；wiki 留言 2026-11-25。
    866: { prerequisites: [], remarks: [], reviewed: '2026-12-01' },
    369: { prerequisites: [866], remarks: [], reviewed: '2026-12-01' },
    867: { prerequisites: [369], remarks: [], reviewed: '2026-12-01' },
    868: { prerequisites: [867], remarks: [], reviewed: '2026-12-01' },

    // 2026 年末年始期間限定任務（重用 2024／2025 編號，標題多半一字不差）：自動合併沒有 1024 的前置，1146、1147 只有往年文章的關係。
    // - 依據：開發者備份 questSeen／questObserved（2026-12-27，領取前一項後的下一次清單首次出現），社群整理一致。
    1024: { prerequisites: [361], remarks: [], reviewed: '2026-12-27' },
    1146: { prerequisites: [1121], remarks: [], reviewed: '2026-12-27' },
    1147: { prerequisites: [1146], remarks: [], reviewed: '2026-12-27' },

    // F145 夜戦突撃装備の強化【II】 ← F144【I】：僅社群整理文一處記載，尚無排除實測；wikiwiki 或攻略頁佐證後移除本筆。
    1173: { prerequisites: [1172], remarks: [], reviewed: '2026-12-27', incomplete: true },
};
