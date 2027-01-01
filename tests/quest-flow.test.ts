import { describe, expect, it } from 'vitest';
import { GameState } from '../utils/state';
import {
    buildQuestFlow, normalizeQuestSearch, questRelation, questSearchHaystack,
    QUEST_CATALOG, QUEST_CATALOG_BY_NO,
} from '../utils/quest-flow';
import type { QuestDefinition } from '../utils/quest-flow';
import { questFlowDetailHtml } from '../entrypoints/overview/sections/quest-flow';
import { setLang, t } from '../utils/ui-i18n';

describe('任務導覽資料目錄', () => {
    it('保留 api_no 作為核心身分，並以 Wiki ID 作為對照欄位', () => {
        const first = QUEST_CATALOG_BY_NO.get(101);
        expect(first?.apiNo).toBe(101);
        expect(first?.wikiIds).toContain('A1');
        expect(first?.name).toBe('はじめての「編成」！');
    });

    it('同一 api_no 的重複資料只採用日文任務欄位', () => {
        const task = QUEST_CATALOG_BY_NO.get(353);
        expect(task?.name).toBe('「巡洋艦戦隊」演習！');
        expect(task?.detail).toContain('艦隊');
        expect(task?.detail).toContain('勝利');
    });

    it('常設年常出擊任務 By8 有目錄紀錄，搜尋可略過句末感嘆號與全形標點', () => {
        const task = QUEST_CATALOG_BY_NO.get(946);
        expect(task?.wikiIds).toContain('By8');
        expect(task?.period).toBe('yearly');
        expect(task?.name).toBe('空母機動部隊、出撃！敵艦隊を迎撃せよ！');
        const haystack = questSearchHaystack({
            name: task!.name, detail: task!.detail, definition: task!,
        });
        expect(haystack).toContain(normalizeQuestSearch('空母機動部隊、出撃！敵艦隊を迎撃せよ'));
        expect(haystack).toContain(normalizeQuestSearch('空母機動部隊、出撃!敵艦隊を迎撃せよ'));
        expect(haystack).toContain('by8');
        // 從別處貼來的名稱多了括號、標點寫法不同也對得上
        expect(haystack).toContain(normalizeQuestSearch('「空母機動部隊、出撃！敵艦隊を迎撃せよ！」'));
        expect(haystack).toContain(normalizeQuestSearch('空母機動部隊 出撃 敵艦隊を迎撃せよ'));
    });

    it('任務搜尋平假名與片假名視為相同', () => {
        const haystack = questSearchHaystack({ name: '「ろ号作戦」', detail: '', definition: { apiNo: 1, wikiIds: [] } });
        expect(haystack).toContain(normalizeQuestSearch('ロ号作戦'));
        expect(haystack).toContain(normalizeQuestSearch('ろ号'));
    });

    it('收錄 2026-09-10 北上改三與扶桑型補強的相關任務', () => {
        const kitakamiYearly = QUEST_CATALOG_BY_NO.get(1050);
        const yamashiroYearly = QUEST_CATALOG_BY_NO.get(1051);
        const kitakamiSortie = QUEST_CATALOG_BY_NO.get(1052);
        const arsenal = QUEST_CATALOG_BY_NO.get(1170);
        expect(kitakamiYearly?.wikiIds).toContain('By17');
        expect(kitakamiYearly?.period).toBe('yearly');
        expect(yamashiroYearly?.wikiIds).toContain('By18');
        expect(yamashiroYearly?.name).toContain('1YB3H');
        expect(kitakamiSortie?.wikiIds).toContain('B217');
        expect(kitakamiSortie?.period).toBe('once');
        expect(arsenal?.wikiIds).toContain('F143');
        // 舰娘百科另列 Cs8 秋季大演習（313），wikiwiki（期間限定表 2609B1）只列北上改三任務，313 待查
        expect(questRelation(1052).prerequisites).toEqual([313, 1050]);
        expect(questRelation(1052).edges.find(edge => edge.no === 313)?.evidence).toBe('checking');
        expect(questRelation(1170).prerequisites).toEqual([1050]);
        expect(questRelation(1052).operator).toBe('unknown');
        // wikiwiki 期間限定表以 2609B2 收錄（目錄代號 By18，靠唯一同名對應）：「(Bd8) 及び (A44) 達成後」。
        // KC3 開放邊只有 Bd8：少列不算矛盾，A44 維持單一來源。
        expect(questRelation(1051).operator).toBe('all');
        expect(questRelation(1051).confidence).not.toBe('conflict');
        expect(questRelation(1051).prerequisites).toEqual([147, 230]);
        expect(QUEST_CATALOG_BY_NO.get(1051)?.unresolvedPrerequisites).toEqual([]);
        expect(QUEST_CATALOG_BY_NO.get(313)?.wikiIds).toContain('Cs8');
        expect(QUEST_CATALOG_BY_NO.get(384)?.wikiIds).toContain('2609C1');
        expect(QUEST_CATALOG_BY_NO.get(385)?.period).toBe('weekly');
        expect(QUEST_CATALOG_BY_NO.get(385)?.limited).toBe(true);
    });

    it('收錄 2026-11-11 秋刀魚準備演習與同期任務的前置（wikiwiki＋ぜかまし）', () => {
        // 386（2611C2）秋刀魚祭り準備演習！：wikiwiki「【検証中】(Bd5) 及び ()」、ぜかまし「敵補給艦を3隻撃沈せよ！」
        expect(QUEST_CATALOG_BY_NO.get(386)?.wikiIds).toContain('2611C2');
        const sauryPrep = questRelation(386);
        expect(sauryPrep.prerequisites).toEqual([218]);
        expect(sauryPrep.edges.find(edge => edge.no === 218)).toMatchObject({
            pending: false,
            evidence: 'confirmed',
            sources: ['catalog', 'zekamashi'],
        });
        expect(sauryPrep.operator).toBe('unknown');
        expect(sauryPrep.confidence).toBe('checking');

        // 381（2611C1）秋月型演習任務2026：wikiwiki「【検証中】(Cd1) 及び ()」、ぜかまし「「演習」で練度向上！」
        expect(QUEST_CATALOG_BY_NO.get(381)?.wikiIds).toContain('2611C1');
        const akizuki = questRelation(381);
        expect(akizuki.prerequisites).toEqual([303]);
        expect(akizuki.edges.find(edge => edge.no === 303)).toMatchObject({
            pending: false,
            evidence: 'confirmed',
            sources: ['catalog', 'zekamashi'],
        });
        expect(akizuki.operator).toBe('unknown');
        expect(akizuki.confidence).toBe('checking');

        // 1172（F144）夜戦突撃装備の強化【I】：Fd5＋F97，ぜかまし另註記「他不詳」
        expect(QUEST_CATALOG_BY_NO.get(1172)?.wikiIds).toContain('F144');
        const torpedo = questRelation(1172);
        expect(torpedo.prerequisites).toEqual([609, 1102]);
        expect(torpedo.edges.every(edge => !edge.pending && edge.evidence === 'confirmed')).toBe(true);
        expect(torpedo.operator).toBe('unknown');
        expect(torpedo.confidence).toBe('checking');
    });

    it('收錄 2026-11-24 秋刀魚任務全鏈（866 → 369 → 867 → 868／1110，868＋1110 → 1144）且不沿用往年舊邊', () => {
        expect(QUEST_CATALOG_BY_NO.get(866)?.wikiIds).toEqual(['2611B1']);
        expect(QUEST_CATALOG_BY_NO.get(369)?.wikiIds).toEqual(['2611C3']);
        expect(QUEST_CATALOG_BY_NO.get(867)?.wikiIds).toEqual(['2611B2']);
        expect(QUEST_CATALOG_BY_NO.get(868)?.wikiIds).toEqual(['2611B3']);
        expect(QUEST_CATALOG_BY_NO.get(1110)?.wikiIds).toEqual(['2611F1']);
        expect(QUEST_CATALOG_BY_NO.get(1144)?.wikiIds).toEqual(['2611F2']);
        const expected: [number, number[]][] = [
            [866, []],
            [369, [866]],
            [867, [369]],
            [868, [867]],
            [1110, [618, 867]],
            [1144, [868, 1110]],
        ];
        for (const [no, pre] of expected) {
            const relation = questRelation(no);
            expect(relation.prerequisites, `任務 ${no}`).toEqual(pre);
            expect(relation.conditionUnknown, `任務 ${no}`).toBe(false);
            expect(relation.sources, `任務 ${no}`).toContain('zekamashi');
        }
        expect(questRelation(1144).operator).toBe('all');
    });

    it('只存在多個前置但無法判定組合時，不自行指定 all 或 any', () => {
        const relation = questRelation({
            apiNo: 999999,
            wikiIds: ['TEST'],
            name: '測試任務',
            detail: '',
            category: 'unknown',
            period: 'unknown',
            limited: false,
            limitedState: 'unknown',
            apiCategory: null,
            apiType: null,
            wikiPrerequisites: [101, 102],
            structuredPrerequisites: [],
            unresolvedPrerequisites: [],
            sources: ['catalog'],
            wikiPresent: true,
            structuredPresent: false,
            wikiConditionUnknown: false,
            structuredConditionUnknown: false,
        });
        expect(relation.prerequisites).toEqual([101, 102]);
        expect(relation.operator).toBe('unknown');
        expect(relation.confidence).toBe('single-source');
    });

    it('不同來源的前置不做多數決，保留 conflict', () => {
        const relation = questRelation({
            apiNo: 999998,
            wikiIds: [],
            name: '測試任務',
            detail: '',
            category: 'unknown',
            period: 'unknown',
            limited: false,
            limitedState: 'unknown',
            apiCategory: null,
            apiType: null,
            wikiPrerequisites: [101],
            structuredPrerequisites: [102],
            unresolvedPrerequisites: [],
            sources: ['catalog', 'structured'],
            wikiPresent: true,
            structuredPresent: true,
            wikiConditionUnknown: false,
            structuredConditionUnknown: false,
        });
        expect(relation.prerequisites).toEqual([101, 102]);
        expect(relation.operator).toBe('conflict');
        expect(relation.confidence).toBe('conflict');
    });
});

const syntheticDefinition = (overrides: Partial<QuestDefinition>): QuestDefinition => ({
    apiNo: 999990,
    wikiIds: [],
    name: '測試任務',
    detail: '',
    category: 'unknown',
    period: 'once',
    limited: false,
    limitedState: 'unknown',
    apiCategory: null,
    apiType: null,
    wikiPrerequisites: [],
    structuredPrerequisites: [],
    unresolvedPrerequisites: [],
    sources: [],
    wikiPresent: false,
    structuredPresent: false,
    wikiConditionUnknown: false,
    structuredConditionUnknown: false,
    ...overrides,
});

describe('任務前置的逐條證據', () => {
    it('某來源少列前置只是沒提到，不算衝突；逐條記錄支持來源', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102],
            structuredPrerequisites: [101],
            wikiPresent: true,
            structuredPresent: true,
        }));
        expect(relation.operator).toBe('unknown');
        expect(relation.confidence).toBe('single-source');
        expect(relation.edges.map(edge => [edge.no, edge.evidence])).toEqual([
            [101, 'confirmed'],
            [102, 'single-source'],
        ]);
    });

    it('wiki 的「及び」「または」句型決定 all／any，混合時不壓成單一運算子', () => {
        const edge = (no: number) => ({ no, pending: false });
        const all = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102], wikiPresent: true, wikiClauses: [[edge(101)], [edge(102)]],
        }));
        const any = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102], wikiPresent: true, wikiClauses: [[edge(101), edge(102)]],
        }));
        const mixed = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102, 103], wikiPresent: true,
            wikiClauses: [[edge(101)], [edge(102), edge(103)]],
        }));
        expect(all.operator).toBe('all');
        expect(any.operator).toBe('any');
        expect(mixed.operator).toBe('unknown');
        expect(mixed.clauses).toEqual([[101], [102, 103]]);
    });

    it('其他來源多列 wiki 句型沒有的前置時，不沿用 wiki 的組合', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            structuredPrerequisites: [101, 102], structuredPresent: true,
        }));
        expect(relation.clauses).toBeNull();
        expect(relation.operator).toBe('unknown');
    });

    it('wiki 標【検証中】的前置讓整體可信度為檢證中', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102], wikiPresent: true,
            wikiClauses: [[{ no: 101, pending: false }], [{ no: 102, pending: true }]],
            structuredPrerequisites: [101, 102], structuredPresent: true,
        }));
        expect(relation.operator).toBe('all');
        expect(relation.confidence).toBe('checking');
        expect(relation.edges.find(edge => edge.no === 102)?.pending).toBe(true);
    });

    it('ぜかまし明確列出的前置，解除 wiki 的【検証中】；兩方都待驗證時維持', () => {
        const wikiClauses = [[{ no: 101, pending: true }], [{ no: 102, pending: true }]];
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102], wikiPresent: true, wikiClauses,
            zekamashiPrerequisites: [{ no: 101, pending: false }, { no: 102, pending: true }],
        }));
        expect(relation.edges.find(edge => edge.no === 101)).toMatchObject({
            pending: false, evidence: 'confirmed', sources: ['catalog', 'zekamashi'],
        });
        expect(relation.edges.find(edge => edge.no === 102)?.pending).toBe(true);
        expect(relation.confidence).toBe('checking');
    });

    it('ぜかまし多列的前置成為額外的 AND 子句，並補上 wiki「他」的缺口', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiConditionUnknown: true,
            wikiClauses: [[{ no: 101, pending: false }]],
            zekamashiPrerequisites: [{ no: 101, pending: false }, { no: 102, pending: false }],
        }));
        expect(relation.clauses).toEqual([[101], [102]]);
        expect(relation.operator).toBe('all');
        expect(relation.confidence).toBe('single-source');
    });

    it('ぜかまし自己註記「他不明」且沒有其他來源補上時，組合維持不可考', () => {
        const relation = questRelation(syntheticDefinition({
            zekamashiPrerequisites: [{ no: 101, pending: false }], zekamashiConditionUnknown: true,
        }));
        expect(relation.operator).toBe('unknown');
        expect(relation.confidence).toBe('checking');
    });

    it('ぜかまし與 wiki 互有對方沒有的前置時才算衝突', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            zekamashiPrerequisites: [{ no: 102, pending: false }],
        }));
        expect(relation.operator).toBe('conflict');
    });

    it('wiki 與ぜかまし一致時，只有 KC3／poi 多列的前置標為有爭議，不成為 conflict', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            zekamashiPrerequisites: [{ no: 101, pending: false }],
            structuredPrerequisites: [102], structuredPresent: true,
        }));
        expect(relation.operator).not.toBe('conflict');
        expect(relation.edges.find(edge => edge.no === 102)).toMatchObject({ disputed: true, pending: true });
        expect(relation.edges.find(edge => edge.no === 101)?.evidence).toBe('confirmed');
    });

    it('來源衝突時以至少兩個來源的共識為主要前置，單一來源的說法列為備考', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101, 102], wikiPresent: true,
            wikiClauses: [[{ no: 101, pending: false }], [{ no: 102, pending: false }]],
            zekamashiPrerequisites: [{ no: 101, pending: false }, { no: 103, pending: false }],
            structuredPrerequisites: [101, 102], structuredPresent: true,
        }));
        expect(relation.consensus).toBe(true);
        expect(relation.operator).toBe('all');
        expect(relation.prerequisites).toEqual([101, 102]);
        expect(relation.remarks.map(edge => [edge.no, edge.sources])).toEqual([[103, ['zekamashi']]]);
    });

    it('tsukinohashi 只在衝突時投票；沒有衝突的任務不受它影響', () => {
        const calm = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            tsukinohashiPrerequisites: [999],
        }));
        expect(calm.prerequisites).toEqual([101]);
        expect(calm.sources).not.toContain('tsukinohashi');

        const contested = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            structuredPrerequisites: [102], structuredPresent: true,
            tsukinohashiPrerequisites: [102],
        }));
        expect(contested.consensus).toBe(true);
        expect(contested.prerequisites).toEqual([102]);
        expect(contested.edges[0].sources).toEqual(['structured', 'tsukinohashi']);
        expect(contested.remarks.map(edge => edge.no)).toEqual([101]);
    });

    it('沒有任何前置達到兩個來源時維持 conflict', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            structuredPrerequisites: [102], structuredPresent: true,
        }));
        expect(relation.consensus).toBe(false);
        expect(relation.operator).toBe('conflict');
        expect(relation.remarks).toEqual([]);
    });

    it('產生資料：A82 以 D27＋Dd1 為主要前置，ぜかまし單獨提出的 Bw8 為備考', () => {
        const relation = questRelation(187);
        expect(relation.consensus).toBe(true);
        expect(relation.prerequisites).toEqual([402, 429]);
        expect(relation.remarks.map(edge => edge.no)).toEqual([242]);
    });

    it('產生資料：poi 前置改用 quest-planner 新版，取代目錄舊版而不另計來源', () => {
        // A51（153）：目錄舊版 poi 列 A17＋B42，quest-planner 新版只列 B42，與 wiki 一致
        const definition = QUEST_CATALOG_BY_NO.get(153)!;
        expect(definition.structuredPrerequisites).toEqual([274]);
        expect(questRelation(153).edges.find(edge => edge.no === 111)).toBeUndefined();
        expect(questRelation(153).confidence).not.toBe('conflict');
    });

    it('舰娘百科與 poi 同源，計票合為一票，不會湊成兩個來源的共識', () => {
        const relation = questRelation(syntheticDefinition({
            wikiPrerequisites: [101], wikiPresent: true, wikiClauses: [[{ no: 101, pending: false }]],
            structuredPrerequisites: [102], structuredPresent: true,
            kcwikiPrerequisites: [{ no: 102, pending: false }],
        }));
        expect(relation.operator).toBe('conflict');
        expect(relation.consensus).toBe(false);
    });

    it('人工裁決：C56 以 B14＋C31 為主要前置，ぜかまし標要確認的 A50 列為備考', () => {
        const relation = questRelation(351);
        expect(relation.reviewed).toBe('2026-09-28');
        expect(relation.operator).toBe('all');
        expect(relation.prerequisites).toEqual([224, 331]);
        expect(relation.remarks.map(edge => [edge.no, edge.pending])).toEqual([[152, true]]);
        expect(relation.confidence).not.toBe('conflict');
    });

    it('人工裁決：Fy10 前置未定，四個候選都列為備考、不推論', () => {
        const relation = questRelation(1123);
        expect(relation.prerequisites).toEqual([]);
        expect(relation.remarks.map(edge => edge.no)).toEqual([682, 715, 716, 869]);
        expect(relation.operator).toBe('unknown');
        expect(relation.confidence).toBe('checking');
    });

    it('人工裁決：C33 ← Cq1（可能另有條件）、Bq9 ← Cd1，舰娘百科的說法列為備考', () => {
        const c33 = questRelation(333);
        expect(c33.prerequisites).toEqual([330]);
        expect(c33.remarks.map(edge => edge.no)).toEqual([209]);
        expect(c33.operator).toBe('unknown');
        const bq9 = questRelation(894);
        expect(bq9.prerequisites).toEqual([303]);
        expect(bq9.remarks.map(edge => edge.no)).toEqual([206]);
    });

    it('2026 年末年始任務：361 → 1024、1121 → 1146 → 1147，1172＋日任 609 → 1173，不接往年的 990；1024 另有未確認條件', () => {
        const patrol = questRelation(1024);
        expect(patrol.prerequisites).toEqual([361]);
        expect(patrol.remarks.map(edge => edge.no)).toEqual([218]);
        expect(patrol.conditionUnknown).toBe(true);
        expect(questRelation(1146).prerequisites).toEqual([1121]);
        expect(questRelation(1147).prerequisites).toEqual([1146]);
        const torpedo = questRelation(1173);
        expect(torpedo.prerequisites).toEqual([609, 1172]);
        expect(torpedo.remarks).toEqual([]);
        expect(torpedo.conditionUnknown).toBe(false);
        const model = buildQuestFlow(new GameState());
        expect(model.byNo.get(361)?.postrequisiteNos).toEqual([1024]);
        expect(model.byNo.get(1121)?.postrequisiteNos).toEqual([1146]);
        expect(model.byNo.get(1146)?.postrequisiteNos).toEqual([1147]);
        expect(questRelation(990).prerequisites).toEqual([]);
    });

    it('2027 新春任務：801 → 802 → 378＋803 → 804，802＋日任 1166 → 1174；去年的同編號關係不留', () => {
        expect(questRelation(801).prerequisites).toEqual([]);
        expect(questRelation(802).prerequisites).toEqual([801]);
        expect(questRelation(378).prerequisites).toEqual([802]);
        expect(questRelation(803).prerequisites).toEqual([802]);
        expect(questRelation(804).prerequisites).toEqual([378, 803]);
        expect(questRelation(804).operator).toBe('all');
        expect(questRelation(1174).prerequisites).toEqual([802, 1166]);
        const model = buildQuestFlow(new GameState());
        expect(model.byNo.get(801)?.postrequisiteNos).toEqual([802]);
        expect(model.byNo.get(802)?.postrequisiteNos).toEqual([378, 803, 1174]);
        expect(model.byNo.get(804)?.postrequisiteNos).toEqual([]);
        // 去年的新春攻略不得因標題相似併入 Bm6「空母機動部隊」西へ！
        expect(questRelation(264).unresolvedPrerequisites).toEqual([]);
    });

    it('人工裁決：2603D1 的觸發條件在 2026-04-07 維護時更新，依日期取對應前置', () => {
        const march = questRelation(450, Date.parse('2026-03-20T12:00:00+09:00'));
        expect(march.prerequisites).toEqual([709]);
        expect(march.phases?.map(phase => phase.current)).toEqual([true, false]);
        const april = questRelation(450, Date.parse('2026-04-08T12:00:00+09:00'));
        expect(april.prerequisites).toEqual([941]);
        expect(april.phases?.map(phase => phase.current)).toEqual([false, true]);
        expect(april.confidence).not.toBe('conflict');
    });

    it('產生資料：B204 與 2603G2 補齊代號後，期間限定前置對上 KC3 的 api_no', () => {
        // 1020＝2409B1「第三戦隊」緊急展開！、450＝2603D1「水雷戦隊遠征作戦！」
        expect(QUEST_CATALOG_BY_NO.get(1020)?.wikiIds).toContain('2409B1');
        expect(questRelation(1017).prerequisites).toContain(1020);
        expect(questRelation(1017).confidence).not.toBe('conflict');
        expect(questRelation(720).prerequisites).toEqual([450, 702]);
        expect(questRelation(720).confidence).not.toBe('conflict');
    });

    it('產生資料：B137 的兩條【検証中】前置已由ぜかまし攻略確認', () => {
        // B137（283）：wiki「【検証中】(C33) 及び 【検証中】(B40)」，ぜかまし明確列出兩者
        const relation = questRelation(283);
        expect(relation.clauses).toEqual([[333], [272]]);
        expect(relation.edges.every(edge => !edge.pending)).toBe(true);
        expect(relation.operator).toBe('all');
        expect(relation.sources).toContain('zekamashi');
    });

    it('產生資料：ぜかまし的連結掛錯或在說明前置的前置時，不算成本任務的前提', () => {
        // Bw10（261）的攻略被別篇以「海上護衛戦」連入；以標題為準，A45／Bw4 屬於 Bw10 而非 Bw5（228）
        expect(questRelation(228).prerequisites).toEqual([220]);
        expect(questRelation(261).edges.find(edge => edge.no === 146)?.sources).toContain('zekamashi');
        // Fw1（613）攻略「…があり、これを出現させるには い号作戦…。い号作戦の前提は 敵補給艦…」只有 Bw5 是本任務的前提
        expect(questRelation(613).prerequisites).toEqual([228]);
    });

    it('季節大演習以 seasonal 週期收錄，2025／2026 年夏季版 Cs6／Cs7 沿用 326', () => {
        for (const no of [313, 314, 315, 326]) expect(QUEST_CATALOG_BY_NO.get(no)?.period, `api_no ${no}`).toBe('seasonal');
        expect(QUEST_CATALOG_BY_NO.get(326)?.wikiIds).toEqual(expect.arrayContaining(['Cs6', 'Cs7']));
        // 秋季大演習是常設單發 F40 的前置
        expect(questRelation(644).prerequisites).toContain(313);
    });

    it('wikiwiki 產生資料：Fq2 與 B48 的組合依現行開放条件', () => {
        // Fq2（643）：(F38) 及び (Dw2)
        expect(questRelation(643).clauses).toEqual([[642], [410]]);
        expect(questRelation(643).operator).toBe('all');
        // B48（286）：wiki「【検証中】(B5) 及び 【検証中】(Bd1) または 【検証中】(Bd2)」；
        // 舰娘百科明確列出 B5 與 Bd2，解除這兩條的待驗證，Bd1 仍待驗證
        const b48 = questRelation(286);
        expect(b48.clauses).toEqual([[205], [201, 216]]);
        expect(b48.edges.map(edge => [edge.no, edge.pending])).toEqual([[201, true], [205, false], [216, false]]);
    });
});

describe('任務導覽與本機狀態', () => {
    it('把目前可接受的 state 1 任務與受注中任務分開', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [
                { api_no: 101, api_state: 1, api_title: '可接受任務', api_detail: '內容' },
                { api_no: 102, api_state: 2, api_title: '進行中任務', api_detail: '內容' },
            ],
        }, { api_tab_id: '0' });

        expect(state.availableQuests_().map(quest => quest.no)).toEqual([101]);
        expect(state.quests_().map(quest => quest.no)).toEqual([102]);
    });

    it('領獎事件只形成獨立的本機觀測紀錄', () => {
        const state = new GameState();
        state.applyEvent('api_req_quest/clearitemget', {}, { api_quest_id: '101' }, 1000);
        state.applyEvent('api_req_quest/clearitemget', {}, { api_quest_id: '101' }, 2000);

        expect(state.questObservedCompletions_().get(101)).toEqual({ count: 2, lastTs: 2000 });
        expect(state.quests_()).toEqual([]);
    });

    it('定期任務的歷史觀測不直接解除目前週期的前置', () => {
        const state = new GameState();
        const observedAt = Date.UTC(2026, 8, 1, 20, 0);
        const nextWeek = observedAt + 7 * 24 * 60 * 60 * 1000;
        state.applyEvent('api_req_quest/clearitemget', {}, { api_quest_id: '302' }, observedAt);

        const sameWeek = buildQuestFlow(state, new Set(), observedAt + 24 * 60 * 60 * 1000);
        expect(sameWeek.byNo.get(302)?.observedCurrentPeriod).toBe(true);

        const model = buildQuestFlow(state, new Set(), nextWeek);
        const weekly = model.byNo.get(302);
        expect(weekly?.status).toBe('observed-complete');
        expect(weekly?.observedCurrentPeriod).toBe(false);
    });

    it('達成待領取仍保留為目前狀態，不先當成已完成前置', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 102, api_state: 3, api_title: QUEST_CATALOG_BY_NO.get(102)!.name, api_detail: '內容' }],
        }, { api_tab_id: '9' });

        const model = buildQuestFlow(state);
        expect(model.byNo.get(102)?.status).toBe('ready-to-claim');
        expect(model.byNo.get(103)?.blockers).toContain(102);
    });

    it('後續任務出現在目前清單時，前置只標為關聯推論完成', () => {
        const definition = QUEST_CATALOG.find(row => {
            const relation = questRelation(row);
            return relation.operator === 'all' && relation.prerequisites.length === 1;
        });
        expect(definition).toBeDefined();
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{
                api_no: definition!.apiNo,
                api_state: 2,
                api_title: definition!.name,
                api_detail: definition!.detail,
            }],
        }, { api_tab_id: '9' });

        const model = buildQuestFlow(state);
        const prerequisite = questRelation(definition!).prerequisites[0];
        expect(model.byNo.get(prerequisite)?.status).toBe('inferred-complete');
        expect(model.byNo.get(prerequisite)?.observed).toBeNull();
    });

    it('可見任務會沿 operator=all 的前置鏈往回標，不把旁支單發當成完成', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{
                api_no: 107,
                api_state: 2,
                api_title: '空母機動部隊を編成せよ！',
                api_detail: '空母1隻以上を旗艦とし',
            }],
        }, { api_tab_id: '9' });

        const model = buildQuestFlow(state);
        expect(model.byNo.get(107)?.status).toBe('in-progress');
        expect(model.byNo.get(106)?.status).toBe('inferred-complete');
        expect(model.byNo.get(105)?.status).toBe('inferred-complete');
        expect(model.byNo.get(103)?.status).toBe('inferred-complete');
        expect(model.byNo.get(102)?.status).toBe('inferred-complete');
        expect(model.byNo.get(101)?.status).toBe('inferred-complete');
        expect(model.byNo.get(104)?.status).not.toBe('inferred-complete');
        expect(state.questOnceCatalogNos_()).toBeNull();
    });

    it('全部 tab 的缺席單發，在前置已滿足時標成關聯推論完成', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{
                api_no: 107,
                api_state: 1,
                api_title: '空母機動部隊を編成せよ！',
                api_detail: '空母1隻以上を旗艦とし',
            }],
        }, { api_tab_id: '0' });

        const model = buildQuestFlow(state);
        expect(state.questOnceCatalogNos_()).toEqual([107]);
        expect(model.byNo.get(107)?.status).toBe('available');
        for (const no of [101, 102, 103, 104, 105, 106, 108, 109]) {
            expect(model.byNo.get(no)?.status, `api_no ${no}`).toBe('inferred-complete');
        }
        expect(model.byNo.get(104)?.nearUnlock).toBe(false);
    });

    it('單發 tab 也足以做缺席推論；遂行中不會清掉全部 tab 的可接受任務', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [
                { api_no: 107, api_state: 1, api_title: '空母機動部隊を編成せよ！', api_detail: '內容' },
                { api_no: 201, api_state: 2, api_title: '敵艦隊を撃破せよ！', api_detail: '內容' },
            ],
        }, { api_tab_id: '0' });
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 201, api_state: 2, api_title: '敵艦隊を撃破せよ！', api_detail: '內容' }],
        }, { api_tab_id: '9' });

        expect(state.availableQuests_().map(quest => quest.no)).toEqual([107]);
        expect(state.quests_().map(quest => quest.no)).toEqual([201]);
        expect(state.questOnceCatalogNos_()).toEqual([107, 201]);

        const model = buildQuestFlow(state);
        expect(model.byNo.get(107)?.status).toBe('available');
        expect(model.byNo.get(101)?.status).toBe('inferred-complete');
    });

    it('前置鏈不經過待驗證的前置，也不把定期任務標成推論完成', () => {
        // B121（889）：(B115) 及び (Dd1) 及び 【検証中】(Bm3)
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 889, api_state: 2, api_title: QUEST_CATALOG_BY_NO.get(889)!.name, api_detail: '內容' }],
        }, { api_tab_id: '9' });

        const model = buildQuestFlow(state);
        expect(model.byNo.get(880)?.status).toBe('inferred-complete');
        expect(model.byNo.get(257)?.status).not.toBe('inferred-complete');
        expect(model.byNo.get(402)?.status).not.toBe('inferred-complete');
    });

    it('接到的任務：單發前置推論已完成，定期前置維持未完成並列為本週期待完成', () => {
        // A82（187）主要前置：D27（429，單發）＋Dd1（402，每日）；Bw8 為備考
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 187, api_state: 2, api_title: QUEST_CATALOG_BY_NO.get(187)!.name, api_detail: '內容' }],
        }, { api_tab_id: '9' });

        const model = buildQuestFlow(state);
        expect(model.byNo.get(429)?.status).toBe('inferred-complete');
        expect(model.byNo.get(402)?.status).not.toBe('inferred-complete');
        expect(model.byNo.get(242)?.status).not.toBe('inferred-complete');
    });

    it('未出現的任務：主要前置中本週期未完成的定期任務列為 periodicBlockerNos', () => {
        const state = new GameState();
        const model = buildQuestFlow(state);
        const row = model.byNo.get(187)!;
        expect(row.periodicBlockerNos).toEqual([402]);
        expect(row.remarkNos).toEqual([242]);
    });

    it('季節大演習過季不在清單時，前置都完成也不標成關聯推論完成', () => {
        // Cs5 夏季大演習（326）前置 B6／C1／Cd1 都完成；過季後不會出現在全部 tab
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 107, api_state: 1, api_title: '空母機動部隊を編成せよ！', api_detail: '內容' }],
        }, { api_tab_id: '0' });

        const model = buildQuestFlow(state, new Set([206, 301, 303]));
        expect(model.byNo.get(326)?.status).not.toBe('inferred-complete');
    });

    it('季節大演習的領獎觀測只算當季；後續單發出現也不把它標成推論完成', () => {
        const day = 24 * 60 * 60 * 1000;
        const state = new GameState();
        const observedAt = Date.UTC(2025, 9, 1, 3, 0);
        state.applyEvent('api_req_quest/clearitemget', {}, { api_quest_id: '313' }, observedAt);
        expect(buildQuestFlow(state, new Set(), observedAt + 60 * day).byNo.get(313)?.observedCurrentPeriod).toBe(true);
        expect(buildQuestFlow(state, new Set(), Date.UTC(2026, 8, 15)).byNo.get(313)?.observedCurrentPeriod).toBe(false);

        const listed = new GameState();
        listed.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 644, api_state: 1, api_title: QUEST_CATALOG_BY_NO.get(644)!.name, api_detail: '內容' }],
        }, { api_tab_id: '9' });
        expect(buildQuestFlow(listed).byNo.get(313)?.status).not.toBe('inferred-complete');
    });

    it('期間限定與未解析條件的單發，不因清單缺席而標成完成', () => {
        const limited = QUEST_CATALOG.find(row => row.period === 'once' && row.limited);
        const unresolved = QUEST_CATALOG.find(row =>
            row.period === 'once' && !row.limited && row.unresolvedPrerequisites.length > 0);
        const unknownCondition = QUEST_CATALOG.find(row =>
            row.period === 'once' && !row.limited && (row.wikiConditionUnknown || row.structuredConditionUnknown));
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 107, api_state: 1, api_title: '空母機動部隊を編成せよ！', api_detail: '內容' }],
        }, { api_tab_id: '4' });

        const model = buildQuestFlow(state);
        expect(state.questOnceCatalogNos_()).toEqual([107]);
        if (limited) expect(model.byNo.get(limited.apiNo)?.status).not.toBe('inferred-complete');
        if (unresolved) expect(model.byNo.get(unresolved.apiNo)?.status).not.toBe('inferred-complete');
        if (unknownCondition) {
            expect(model.byNo.get(unknownCondition.apiNo)?.status).not.toBe('inferred-complete');
        }
    });

    it('235（B135）、236（B136）、237（B138）歸類為單發，並參與單發前置鏈與完整清單缺席推論', () => {
        for (const no of [235, 236, 237]) {
            expect(QUEST_CATALOG_BY_NO.get(no)?.period, `quest ${no}`).toBe('once');
        }
        // 前置鏈：清單看到 237（B138）時，其單發前置 235（B135）被推論完成。
        const chainState = new GameState();
        chainState.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 237, api_state: 1, api_title: QUEST_CATALOG_BY_NO.get(237)!.name, api_detail: '內容' }],
        }, { api_tab_id: '9' });
        expect(buildQuestFlow(chainState).byNo.get(235)?.status).toBe('inferred-complete');

        // 缺席推論：完整單發清單看到 928（237 的下游）且不含 235／236／237 時，235 與 237 被標為推論完成；
        // 且已手動完成 273（236 的另一前置）後，缺席的 236 亦由缺席推論標為完成。
        const absentState = new GameState();
        absentState.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 928, api_state: 1, api_title: QUEST_CATALOG_BY_NO.get(928)!.name, api_detail: '內容' }],
        }, { api_tab_id: '4' });
        const model = buildQuestFlow(absentState, new Set([273]));
        expect(model.byNo.get(235)?.status).toBe('inferred-complete');
        expect(model.byNo.get(236)?.status).toBe('inferred-complete');
        expect(model.byNo.get(237)?.status).toBe('inferred-complete');
    });

    it('2026 Xmas 任務不沿用 2025 舊邊，且跨年度舊標題／舊領獎／手動完成標記不解鎖今年任務', () => {
        const r962 = questRelation(962);
        const r963 = questRelation(963);
        const r964 = questRelation(964);
        const r965 = questRelation(965);
        const r1054 = questRelation(1054);
        expect(r962.prerequisites).toEqual([]);
        expect(r963.prerequisites).toEqual([962]);
        expect(r963.remarks.map(e => e.no)).toEqual([210, 218]);
        expect(r963.conditionUnknown).toBe(true);
        expect(r964.prerequisites).toEqual([226, 963]);
        expect(r964.prerequisites).not.toContain(962);
        expect(r965.prerequisites).toEqual([314, 964]);
        expect(r965.operator).toBe('all');
        expect(r965.conditionUnknown).toBe(false);
        expect(r965.prerequisites).not.toContain(962);
        expect(r965.prerequisites).not.toContain(963);
        expect(r1054.prerequisites).toEqual([]);
        expect(r1054.remarks.map(e => e.no)).toEqual([226, 993]);
        expect(r1054.conditionUnknown).toBe(true);

        const now2026 = Date.parse('2026-12-19T12:00:00+09:00');
        // 1. 去年舊標題：963 被判為重用編號後，指向它的 964 亦隔離為不可考，不因舊領獎紀錄而解鎖
        const oldTitleState = new GameState();
        oldTitleState.applyEvent('api_get_member/questlist', {
            api_list: [{ api_no: 963, api_state: 2, api_title: '【Xmas限定】聖夜の特務艦隊、南西諸島へ！', api_detail: '舊', api_category: 2 }],
        }, { api_tab_id: '0' }, now2026);
        oldTitleState.ingestArchivedQuestClaim(963, now2026 - 60_000);
        const oldTitleModel = buildQuestFlow(oldTitleState, new Set(), now2026);
        expect(oldTitleModel.byNo.get(963)?.observedCurrentPeriod).toBe(false);
        expect(oldTitleModel.byNo.get(964)?.status).toBe('unknown');
        expect(oldTitleModel.byNo.get(964)?.relation.confidence).toBe('checking');
        expect(oldTitleModel.byNo.get(964)?.prerequisiteNos).toEqual([]);

        // 2. 實裝日前的舊領獎時間（即使今日已完成 226，964 仍維持鎖定）
        const oldClaimState = new GameState();
        oldClaimState.ingestArchivedQuestClaim(963, Date.parse('2025-12-20T12:00:00+09:00'));
        oldClaimState.ingestArchivedQuestClaim(226, Date.parse('2026-12-19T10:00:00+09:00'));
        const oldClaimModel = buildQuestFlow(oldClaimState, new Set(), now2026);
        expect(oldClaimModel.byNo.get(963)?.observedCurrentPeriod).toBe(false);
        expect(oldClaimModel.byNo.get(964)?.status).toBe('locked');

        // 今年實裝日後僅完成 963 時 964 仍鎖定；補齊日常 226 後正常解鎖
        const curClaimState = new GameState();
        curClaimState.ingestArchivedQuestClaim(963, Date.parse('2026-12-18T22:00:00+09:00'));
        const curBeforeDaily = buildQuestFlow(curClaimState, new Set(), now2026);
        expect(curBeforeDaily.byNo.get(963)?.observedCurrentPeriod).toBe(true);
        expect(curBeforeDaily.byNo.get(964)?.status).toBe('locked');
        curClaimState.ingestArchivedQuestClaim(226, Date.parse('2026-12-19T10:00:00+09:00'));
        const curClaimModel = buildQuestFlow(curClaimState, new Set(), now2026);
        expect(curClaimModel.byNo.get(964)?.status).not.toBe('locked');

        // 3. 僅有編號的 manualComplete 對期間限定任務不採計、不解鎖今年後續任務
        const manualModel = buildQuestFlow(new GameState(), new Set([963]), now2026);
        expect(manualModel.byNo.get(963)?.status).not.toBe('manual-complete');
        expect(manualModel.byNo.get(964)?.status).toBe('locked');

        // 介面按鈕與判定一致：期間限定未標記時停用並說明原因；既有舊標記仍允許清除但不顯示生效中的「使用者標記」；常設維持可標記
        setLang('zh-TW');
        const baseView = { tab: 'path' as const, doneOpen: false, graphDone: false, japaneseOriginalOpen: false, pinned: false, nowTs: now2026 };
        const manualBtnOf = (html: string) => html.match(/<button[^>]*data-qf-manual="[^"]+"[^>]*>/)?.[0] ?? '';
        const limitedUnmarked = questFlowDetailHtml(manualModel, manualModel.byNo.get(963)!, { ...baseView, manual: false });
        expect(manualBtnOf(limitedUnmarked)).toContain('data-qf-manual="963"');
        expect(manualBtnOf(limitedUnmarked)).toContain(' disabled>');
        expect(manualBtnOf(limitedUnmarked)).toContain(t('ov.qfManualLimitedDisabled'));
        const limitedMarked = questFlowDetailHtml(manualModel, manualModel.byNo.get(963)!, { ...baseView, manual: true });
        expect(manualBtnOf(limitedMarked)).not.toContain(' disabled');
        expect(limitedMarked).not.toContain(t('ov.qfManual'));
        expect(limitedMarked).toContain(t('ov.qfManualUnmark'));
        const permanentHtml = questFlowDetailHtml(manualModel, manualModel.byNo.get(1054)!, { ...baseView, manual: false });
        expect(manualBtnOf(permanentHtml)).toContain('data-qf-manual="1054"');
        expect(manualBtnOf(permanentHtml)).not.toContain(' disabled');
    });
});
