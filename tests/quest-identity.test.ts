// 任務編號的身分核對（utils/quest-identity.ts）。期間限定任務每年內容不同但會重用編號，
// 標題與目錄不同時不可套用以編號對應的舊譯文、舊獎勵與舊進度條件。
import { beforeAll, describe, expect, it } from 'vitest';
import { questCatalogIdentity, questTitleKey } from '../utils/quest-identity';
import { buildQuestFlow } from '../utils/quest-flow';
import { GameState } from '../utils/state';
import { QUEST_CATALOG_RAW } from '../utils/quest-catalog-data';
import japaneseTitles from './fixtures/quest-catalog-japanese-titles.json';
import { loadQuestCatalogLocale, questCatalogTranslation, localizedQuestReward } from '../utils/quest-catalog-localization';

beforeAll(() => loadQuestCatalogLocale('zh-TW'));

// 2026 南瓜任務實施期間（10/14～11/11）內的觀測時間；結束後同編號一律視為重用。
const DURING_HALLOWEEN_2026 = Date.parse('2026-11-01T12:00:00+09:00');

describe('questCatalogIdentity', () => {
    it('所有目錄任務與固定版本 KC3Kai 日文標題相符', () => {
        const titles = new Map(japaneseTitles.titles as [number, string][]);
        for (const [no] of QUEST_CATALOG_RAW) {
            const title = titles.get(no);
            expect(title, `任務 ${no} 的來源日文標題`).toBeTruthy();
            expect(questCatalogIdentity(no, title, DURING_HALLOWEEN_2026), `任務 ${no}：${title}`).toBe('match');
        }
    });

    it('2025 Xmas 舊標題對重用編號 962～965 回傳 mismatch，且 5 項新任務三語皆解析出兩組各三項選擇報酬', () => {
        const old2025: [number, string][] = [
            [962, '【Xmas限定】Xmas 健康駆逐隊、抜錨です！'],
            [963, '【Xmas限定】聖夜の特務艦隊、南西諸島へ！'],
            [964, '【拡張作戦】Xmas戦艦戦隊、堂々進撃せよ！'],
            [965, '【拡張作戦】Xmas巡洋艦級、今冬も大暴れッ！'],
        ];
        const afterXmas = Date.parse('2026-12-19T12:00:00+09:00');
        for (const [no, title] of old2025) {
            expect(questCatalogIdentity(no, title, afterXmas), `任務 ${no} 去年標題`).toBe('mismatch');
        }
        for (const no of [962, 963, 964, 965, 1054]) {
            for (const locale of ['zh-TW', 'en', 'ja'] as const) {
                const reward = localizedQuestReward(no, locale);
                expect(reward.verified, `${no} ${locale} verified`).toBe(true);
                const choices = reward.groups.filter(g => g.kind === 'choice');
                expect(choices, `${no} ${locale} choice groups`).toHaveLength(2);
                expect(choices[0].items, `${no} ${locale} choice 1`).toHaveLength(3);
                expect(choices[1].items, `${no} ${locale} choice 2`).toHaveLength(3);
            }
        }
        const r964 = localizedQuestReward(964, 'ja').groups.filter(g => g.kind === 'choice').flatMap(g => g.items);
        expect(r964.some(item => item.includes('★+9') && item.includes('×2'))).toBe(true);
        const r1054 = localizedQuestReward(1054, 'ja').groups.filter(g => g.kind === 'choice').flatMap(g => g.items);
        expect(r1054.some(item => item.includes('★+7') && item.includes('×2'))).toBe(true);
        expect(r1054.some(item => item.includes('★+3') && item.includes('×2'))).toBe(true);
    });

    it('2026 Xmas 任務 962～965：12/27 當日仍是同一任務，12/28 0 時起不論標題一律視為重用編號', () => {
        const titles = new Map(japaneseTitles.titles as [number, string][]);
        for (const no of [962, 963, 964, 965]) {
            const title = titles.get(no);
            expect(questCatalogIdentity(no, title, Date.parse('2026-12-27T23:59:59+09:00')), `任務 ${no}`).toBe('match');
            expect(questCatalogIdentity(no, title, Date.parse('2026-12-28T00:00:00+09:00')), `任務 ${no}`).toBe('mismatch');
        }
    });

    it('2026 年末年始任務：1024 的 2025 標題為 mismatch；兩組選擇報酬各三項且三語皆有譯名，1173 只有固定報酬', () => {
        const during = Date.parse('2026-12-28T12:00:00+09:00');
        expect(questCatalogIdentity(1024, '【年末年始】出撃！海防戦艦、海上戦闘哨戒！', during)).toBe('mismatch');
        const itemsOf = (no: number, locale: 'zh-TW' | 'en' | 'ja', kind: 'fixed' | 'choice') =>
            localizedQuestReward(no, locale).groups.filter(group => group.kind === kind).map(group => group.items);
        for (const no of [361, 1024, 1121, 1146, 1147]) {
            for (const locale of ['zh-TW', 'en', 'ja'] as const) {
                expect(itemsOf(no, locale, 'choice').map(items => items.length), `${no} ${locale}`).toEqual([3, 3]);
            }
            // 譯名漏收時會退回日文原名
            expect(itemsOf(no, 'en', 'choice').flat().join(''), `${no} en`).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
        }
        const flat = (no: number) => itemsOf(no, 'ja', 'choice').flat();
        expect(itemsOf(361, 'ja', 'fixed')).toEqual([['応急修理女神 ×2']]);
        expect(flat(361)).toContain('鋼材 ×3300');
        expect(flat(361).some(item => item.includes('燃料'))).toBe(false);
        expect(flat(1024).some(item => item.includes('熟練見張員') && item.includes('★+6'))).toBe(true);
        expect(flat(1147).some(item => item.includes('FuMO25 レーダー') && item.includes('★+1'))).toBe(true);
        expect(flat(1147)).toEqual(expect.arrayContaining(['装備運用枠+1装備分', '装備運用枠+4装備分']));
        for (const locale of ['zh-TW', 'en', 'ja'] as const) {
            expect(itemsOf(1173, locale, 'choice')).toEqual([]);
            expect(itemsOf(1173, locale, 'fixed').map(items => items.length)).toEqual([1]);
        }
    });

    it('2027 新春任務：去年標題為 mismatch；報酬組數、數量與三語譯名', () => {
        const now = Date.parse('2027-01-02T12:00:00+09:00');
        expect(questCatalogIdentity(801, '迎春新年！二〇二六年、艦隊抜錨せよ！', now)).toBe('mismatch');
        expect(questCatalogIdentity(803, '恭賀新年2027年！高速機動部隊、北方新春哨戒！', now)).toBe('match');
        const counts = (no: number, locale: 'zh-TW' | 'en' | 'ja') =>
            localizedQuestReward(no, locale).groups.map(group => [group.kind, group.items.length]);
        for (const locale of ['zh-TW', 'en', 'ja'] as const) {
            for (const no of [378, 801, 802, 803]) expect(counts(no, locale), `${no} ${locale}`).toEqual([['choice', 3], ['choice', 3]]);
            expect(counts(804, locale)).toEqual([['fixed', 1], ['choice', 3]]);
            expect(counts(1174, locale)).toEqual([['fixed', 2]]);
        }
        for (const no of [378, 801, 802, 803, 804, 1174]) {
            const en = localizedQuestReward(no, 'en').groups.flatMap(group => group.items).join('');
            expect(en, `${no} en`).not.toMatch(/[\u3040-\u30ff\u4e00-\u9fff]/);
        }
        expect(localizedQuestReward(803, 'ja').groups.flatMap(group => group.items)).toContain('熟練甲板要員 ×2');
    });

    it('已有名稱的目錄任務均有雙語翻譯與可顯示的獎勵', () => {
        for (const [no, , name] of QUEST_CATALOG_RAW) {
            if (!name) continue;
            for (const locale of ['zh-TW', 'en'] as const) {
                expect(questCatalogTranslation(no, locale), `任務 ${no} ${locale}`).toBeDefined();
                expect(localizedQuestReward(no, locale).verified, `任務 ${no} ${locale} 獎勵`).toBe(true);
            }
        }
    });

    it.each([
        [345, '演習ティータイム！'],
        [346, '最精鋭！主力オブ主力、演習開始！'],
        [355, '精鋭「第十五駆逐隊」第一小隊演習！'],
    ])('已校正的日文標題不誤判為編號重用（%i）', (no, title) => {
        expect(questCatalogIdentity(no, title)).toBe('match');
    });

    it('同一任務的括號與驚嘆號寫法差異視為相同（1047：目錄【】、遊戲「」）', () => {
        expect(questCatalogIdentity(1047, '「涼波改二」ラバウルより抜錨せよ！')).toBe('match');
        expect(questTitleKey('【涼波改二】ラバウルより抜錨せよ!')).toBe(questTitleKey('「涼波改二」ラバウルより抜錨せよ！'));
    });

    it('同編號但標題不同：營運重用編號的新任務', () => {
        // 目錄是 2026 年版（14年目），假設隔年沿用同一編號
        expect(questCatalogIdentity(984, '【期間限定任務】14年目実りの秋、南瓜始め！', DURING_HALLOWEEN_2026)).toBe('match');
        expect(questCatalogIdentity(984, '【期間限定任務】15年目実りの秋、南瓜始め！', DURING_HALLOWEEN_2026)).toBe('mismatch');
    });

    it('已結束的期間限定任務：結束後再出現時標題相同也是重用編號（1119 的 2025、2026 年標題一字不差）', () => {
        const title = '【期間限定】Halloweenの南瓜、食べりゅ?';
        expect(questCatalogIdentity(1119, title, DURING_HALLOWEEN_2026)).toBe('match');
        // 11/11 維護當天仍可能讀到維護前的清單；隔天 0 時（日本時間）起才判定結束
        expect(questCatalogIdentity(1119, title, Date.parse('2026-11-11T23:59:59+09:00'))).toBe('match');
        expect(questCatalogIdentity(1119, title, Date.parse('2026-11-12T00:00:00+09:00'))).toBe('mismatch');
        expect(questCatalogIdentity(1119, title, Date.parse('2027-10-14T20:00:00+09:00'))).toBe('mismatch');
        // 沒有結束日的任務仍只比標題
        expect(questCatalogIdentity(1047, '「涼波改二」ラバウルより抜錨せよ！', Date.parse('2030-01-01T00:00:00+09:00'))).toBe('match');
        // 2026 秋刀魚／秋月型演習任務：12/18 當天仍辨識舊標題，12/19 00:00 JST 起視為重用
        expect(questCatalogIdentity(381, '【期間限定任務】秋月型演習任務2026', Date.parse('2026-12-18T23:59:59+09:00'))).toBe('match');
        expect(questCatalogIdentity(381, '【期間限定任務】秋月型演習任務2026', Date.parse('2026-12-19T00:00:00+09:00'))).toBe('mismatch');
        expect(questCatalogIdentity(866, '秋刀魚漁：鎮守府秋刀魚祭り、二航戦出ます！', Date.parse('2026-12-18T23:59:59+09:00'))).toBe('match');
        expect(questCatalogIdentity(866, '秋刀魚漁：鎮守府秋刀魚祭り、二航戦出ます！', Date.parse('2026-12-19T00:00:00+09:00'))).toBe('mismatch');
    });

    it('沒有即時標題或目錄沒有這個編號：無從比對', () => {
        expect(questCatalogIdentity(984, undefined)).toBe('unknown');
        expect(questCatalogIdentity(999_999, '新任務')).toBe('unknown');
    });
});

describe('GameState：重用編號的新任務不套用舊資料', () => {
    const questlist = (s: GameState, list: object[]) =>
        s.applyEvent('api_get_member/questlist', { api_list: list }, { api_tab_id: '0' }, 3_000);

    it('標題不同時不套用進度條件表（1047 的舊條件）', () => {
        const s = new GameState();
        questlist(s, [{ api_no: 1047, api_state: 2, api_title: '（新）別の任務', api_detail: '艦隊を整備せよ！', api_progress_flag: 0 }]);
        const quest = s.quests_().find(q => q.no === 1047)!;
        expect(quest.progress).toBeNull();
        expect(quest.tracking?.tier).toBe('server');
    });

    it('標題不同時不套用以編號對應的人工目標（216），只剩文字推算', () => {
        const s = new GameState();
        questlist(s, [{ api_no: 216, api_state: 2, api_title: '（新）演習任務', api_detail: '「演習」で3回勝利せよ！', api_progress_flag: 0 }]);
        expect(s.quests_().find(q => q.no === 216)?.progress).toEqual({ count: 0, target: 3 });
    });

    it('標題相同時照常套用條件表', () => {
        const s = new GameState();
        questlist(s, [{ api_no: 1047, api_state: 2, api_title: '「涼波改二」ラバウルより抜錨せよ！', api_detail: '…', api_progress_flag: 0 }]);
        expect(s.quests_().find(q => q.no === 1047)?.progress).toEqual({ count: 0, target: 6 });
    });
});


describe('任務導覽：重用編號的關係隔離', () => {
    it.each([1, 2])('即時新任務（state %i）不沿用舊前後置、週期與 Wiki ID', apiState => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', { api_list: [{
            api_no: 986, api_state: apiState, api_title: '【期間限定任務】15年目の南瓜祭り！',
            api_detail: '新任務', api_category: 2,
        }] }, { api_tab_id: '0' }, 3000);
        const model = buildQuestFlow(state);
        const row = model.byNo.get(986)!;
        expect(row.name).toContain('15年目');
        expect(row.definition.category).toBe('sortie');
        expect(row.definition.wikiIds).toEqual([]);
        expect(row.definition.period).toBe('unknown');
        expect(row.prerequisiteNos).toEqual([]);
        expect(row.postrequisiteNos).toEqual([]);
        expect(row.relation.confidence).toBe('checking');
        for (const other of model.rows) {
            expect(other.prerequisiteNos).not.toContain(986);
            expect(other.remarkNos).not.toContain(986);
        }
    });
    it('重用編號不從人工裁決沿前置鏈推論完成', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', { api_list: [{
            api_no: 1052, api_state: 2, api_title: '別の新任務', api_detail: '新任務', api_category: 2,
        }] }, { api_tab_id: '0' }, 3000);
        const model = buildQuestFlow(state);
        expect(model.byNo.get(1052)!.relation.reviewed).toBeNull();
        expect(model.byNo.get(1052)!.prerequisiteNos).toEqual([]);
        expect(model.byNo.get(1050)!.status).not.toBe('inferred-complete');
    });
    it('已結束的期間限定任務隔年以相同標題出現：視為新任務，不沿用今年的週期、代號與關係', () => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', { api_list: [{
            api_no: 1119, api_state: 2, api_title: '【期間限定】Halloweenの南瓜、食べりゅ?',
            api_detail: '新任務', api_category: 6,
        }] }, { api_tab_id: '0' }, Date.parse('2027-10-14T20:00:00+09:00'));
        const row = buildQuestFlow(state).byNo.get(1119)!;
        expect(row.definition.catalogMismatch).toBe(true);
        expect(row.definition.wikiIds).toEqual([]);
        expect(row.definition.limitedWindow).toBeUndefined();
        expect(row.prerequisiteNos).toEqual([]);
    });
    it.each(['claim', 'stop', 'empty'])('新任務離開清單（%s）仍隔離舊關係', reason => {
        const state = new GameState();
        state.applyEvent('api_get_member/questlist', { api_list: [{
            api_no: 984, api_state: 2, api_title: '別の新任務', api_detail: '新任務', api_category: 2,
        }] }, { api_tab_id: '0' }, 3000);
        if (reason === 'empty') state.applyEvent('api_get_member/questlist', { api_list: null }, { api_tab_id: '0' }, 4000);
        else state.applyEvent(reason === 'claim' ? 'api_req_quest/clearitemget' : 'api_req_quest/stop', {}, { api_quest_id: '984' }, 4000);
        const model = buildQuestFlow(state);
        expect(model.byNo.get(984)!.name).toBe('別の新任務');
        expect(model.byNo.get(984)!.prerequisiteNos).toEqual([]);
        expect(model.byNo.get(984)!.postrequisiteNos).toEqual([]);
    });
    it('未重用任務保持既有解鎖關係', () => {
        const model = buildQuestFlow(new GameState());
        expect(model.byNo.get(986)!.prerequisiteNos).toContain(359);
        expect(model.byNo.get(986)!.postrequisiteNos).toContain(987);
    });
});
