// 改修日程的介面層：情報總括「改修日程」分區與面板工廠「今日改修」的 HTML 純函式。
// master 與艦隊取自 samples（真實封包）；裝備庫在 sample 的 port 裡沒有，下面補一份測試用的。
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameState } from '../utils/state';
import { LANGS, setLang, t, tFor, uiStringKeys } from '../utils/ui-i18n';
import type { Lang } from '../utils/gamedata-i18n';
import { AKASHI_SCHEDULE } from '../utils/akashi-schedule-data';
import type { HelperCandidate } from '../entrypoints/overview/sections/improve-plan';
import {
    akashiCapHtml, akashiDataDate, akashiMaxedHtml, allHeldMaxedGears, currentHelperMasterId, groupHelpers,
    helperHoverName,
} from '../utils/akashi-owned';
import { akashiMaxLevel } from '../utils/akashi-schedule';
import { AKASHI_MAX_LEVEL } from '../utils/akashi-schedule-data';
import {
    AKASHI_CATEGORIES, akashiCategoryOf, compareGearBookOrder, groupByAkashiCategory,
    groupByEquipType, sortByAkashiCategoryAndBook,
} from '../utils/akashi-categories';
import { parseImprovePins, toggleImprovePin } from '../utils/improve-pins';
import {
    defaultOptions, helperCandidates, helperGroups, helperPickHtml, helperResultHtml,
    iconRailHtml, improvePlanHtml, statsBodyHtml, weekBodyHtml, weekRows,
} from '../entrypoints/overview/sections/improve-plan';
import { TODAY_HELPER_LIMIT, factoryTodayView, resolveInitialTodayFilter } from '../entrypoints/panel/factory-today';

// 本測試斷言的是顯示名稱：匯入 state-display 安裝真正的實作（見 utils/state-format.ts），
// 否則 t() 會回傳 key、艦名與艦種名會回退成封包原名或數字。
import '../utils/state-display';

// 「資料待確認」區塊的測試需要未確認裝備；產生物的清單會隨 wiki 補齊而清空，這裡固定兩件
// （305 Ju87C改二(KMX搭載機)、466 流星改(熟練)），並從週表移除，模擬「表內有、曜日未確認」。
vi.mock('../utils/akashi-schedule-data', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../utils/akashi-schedule-data')>();
    const unconfirmed = [305, 466];
    return {
        ...actual,
        AKASHI_UNCONFIRMED: unconfirmed,
        AKASHI_SCHEDULE: actual.AKASHI_SCHEDULE.filter(([mst]) => !unconfirmed.includes(mst)),
    };
});

const readJson = (rel: string) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const scheduled = new Set(AKASHI_SCHEDULE.map(([mst]) => mst));

function makeState(heldMasters: readonly number[], withShips = true): GameState {
    const state = new GameState();
    state.applyEvent('api_start2/getData', readJson('samples/start2-master.json'));
    if (withShips) state.applyEvent('api_port/port', readJson('samples/slot_to_port.json').api_data);
    if (heldMasters.length) {
        state.applyEvent('api_get_member/slot_item', {
            api_slot_item: heldMasters.map((mst, index) => ({ api_id: 800000 + index, api_slotitem_id: mst, api_level: 0, api_alv: 0 })),
        });
    }
    return state;
}

// 87 新型高温高圧缶：週二有四個形態的第二艦（島風／島風改／天津風改／天津風改二）。
// 2 是每天明石單獨；8 週三沒有任何可用組合。
const TUESDAY = Date.UTC(2026, 10, 17, 3, 0, 0); // 2026-11-17 12:00 JST
const WEDNESDAY = Date.UTC(2026, 10, 18, 3, 0, 0);
// 表內查不到的持有裝備，用來走「尚未收錄」
const uncoveredMst = [...makeState([]).masterGears.keys()].find(id => !scheduled.has(id))!;
const state = makeState([87, 87, 2, 8, uncoveredMst]);

afterEach(() => setLang('zh-TW'));

const NEW_PREFIXES = ['ov.ip', 'ov.improvePlan', 'factory.today', 'akashi.cat.'];
const newKeys = (lang: Lang) => uiStringKeys(lang).filter(key => NEW_PREFIXES.some(prefix => key.startsWith(prefix)));

describe('文案', () => {
    for (const { code } of LANGS) {
        it(`${code}：新增的鍵都有非空字串`, () => {
            const keys = newKeys(code);
            expect(keys.length).toBeGreaterThan(40);
            for (const key of keys) {
                const text = tFor(code, key);
                expect(text.trim(), key).not.toBe('');
                expect(text, key).not.toBe(key);
            }
        });
    }
});

describe('情報總括「改修日程」', () => {
    for (const { code } of LANGS) {
        it(`${code}：不露出原始鍵名、沒有空欄頭`, () => {
            setLang(code);
            const html = improvePlanHtml(state, TUESDAY, [
                { gearMst: 87, attempts: 3, successes: 2, certain: 1, lastTs: TUESDAY },
            ]);
            expect(html).not.toMatch(/\b(?:ov\.ip|ov\.improvePlan|factory\.today)\w*/);
            expect(html).not.toMatch(/<(?:th|button|summary|label|option)[^>]*>\s*<\/(?:th|button|summary|label|option)>/);
            expect(html).toContain(t('ov.ipDataDate', { date: akashiDataDate() }));
        });
    }

    it('不寫資料來源（§2.5）', () => {
        for (const { code } of LANGS) {
            for (const key of newKeys(code)) expect(tFor(code, key), `${code} ${key}`).not.toMatch(/wiki|KC3|kc3|社群|community/i);
        }
    });

    it('一週總表的第二艦提示：同一艘艦的各形態併成一個名字', () => {
        const opts = { ...defaultOptions(TUESDAY), scope: 'all' as const, day: 'all' as const };
        const html = weekBodyHtml(state, TUESDAY, weekRows(state, opts), opts);
        const titles = [...html.matchAll(/class="ip-need[^"]*" role="img" title="改修秘書艦：([^"]*)"/g)].map(match => match[1]);
        expect(titles.length).toBeGreaterThan(100);
        for (const title of titles) {
            const names = title.split('、').map(name => name.replace(/^✓/, ''));
            expect(new Set(names).size, title).toBe(names.length);
        }
        // 41cm連装砲(8) 的長門系三個形態併成一個名字；持有改二就顯示改二
        expect(html).toContain('改修秘書艦：✓長門改二、');
        expect(html).not.toMatch(/改修秘書艦：[^"]*長門[^"]*、[^"]*長門改/);
    });

    it('遊戲資料未載入時只有一句說明', () => {
        expect(improvePlanHtml(new GameState(), TUESDAY, null)).toContain(t('ov.glNoMaster'));
    });

    it('一週總表：預設今天、可立即改修；持有且可改修的列才出現，今天那欄有標記', () => {
        const opts = defaultOptions(TUESDAY);
        expect(opts).toMatchObject({ day: 2, scope: 'ready', icons: [], pinnedOnly: false });
        const rows = weekRows(state, opts);
        expect(rows.map(row => row.gearMst)).toEqual([2, 8, 87]); // 依圖鑑順（api_sortno）；沒持有與週二不可改不列
        const html = weekBodyHtml(state, TUESDAY, rows, opts);
        expect(html).toContain('ip-solo');
        expect(html).toContain('ip-today');
        expect(html).toContain('×2'); // 87 持有兩件
        expect(html).toContain('scope="rowgroup"');
    });

    it('全部／曜日不限：顯示未持有者，並可用名稱搜尋', () => {
        const all = weekRows(state, { ...defaultOptions(TUESDAY), scope: 'all', day: 'all' });
        expect(all.length).toBe(AKASHI_SCHEDULE.length);
        expect(all.slice(0, 3).every(row => row.held > 0)).toBe(true); // 持有的排前面
        const found = weekRows(state, { ...defaultOptions(TUESDAY), scope: 'all', day: 'all', query: state.gearName(87) });
        expect(found.map(row => row.gearMst)).toContain(87);
        expect(found.length).toBeLessThan(all.length);
    });

    it('總括的名稱搜尋三語比對：顯示語言是繁中時，日文與英文關鍵字也找得到', () => {
        setLang('zh-TW');
        const base = { ...defaultOptions(TUESDAY), scope: 'all' as const, day: 'all' as const };
        expect(state.gearName(87)).toBe('新型高溫高壓罐');
        for (const query of ['高温高圧缶', 'New Model High Temperature', 'HIGH TEMPERATURE', '新型高溫']) {
            expect(weekRows(state, { ...base, query }).map(row => row.gearMst), query).toContain(87);
        }
        // 與「只看持有」並用：87 有持有，搜日文仍在；沒持有的 13 在只看持有下不出現
        expect(weekRows(state, { ...defaultOptions(TUESDAY), scope: 'held', day: 'all', query: '高温高圧缶' }).map(row => row.gearMst)).toEqual([87]);
        expect(weekRows(state, { ...defaultOptions(TUESDAY), scope: 'held', day: 'all', query: 'torpedo' }).map(row => row.gearMst)).not.toContain(13);
        // 搜尋框的說明寫明三種語言可用
        for (const { code } of LANGS) {
            setLang(code);
            const html = improvePlanHtml(state, TUESDAY, [], base);
            expect(html).toContain(`aria-label="${t('ov.ipSearchLabel')}"`);
            expect(t('ov.ipSearchLabel')).toMatch(code === 'zh-TW' ? /繁體中文.*日文.*英文/ : code === 'ja' ? /繁体字.*日本語.*英語/ : /Traditional Chinese.*Japanese.*English/);
        }
    });

    it('總括 7.4 建議版：三段範圍、裝備圖示篩選架多選與清除、表格依大類分段、釘選圖釘', () => {
        // 範圍 ready vs held：缺二番艦時 ready 排除，held 保留
        const lackHelper = makeState([13], false); // 13 九七式艦攻，無艦娘
        expect(weekRows(lackHelper, { ...defaultOptions(TUESDAY), day: 1, scope: 'ready' })).toEqual([]);
        expect(weekRows(lackHelper, { ...defaultOptions(TUESDAY), day: 1, scope: 'held' }).map(r => r.gearMst)).toEqual([13]);

        // 一週總表依 9 大類分段；已釘選列帶 ip-pin on
        const optsAll = { ...defaultOptions(TUESDAY), scope: 'all' as const, day: 'all' as const };
        const htmlAll = weekBodyHtml(state, TUESDAY, weekRows(state, optsAll), optsAll, [87]);
        expect(htmlAll.match(/<tbody/g)?.length).toBe(AKASHI_CATEGORIES.length);
        expect(htmlAll).toContain('ip-pin on');

        // 裝備圖示多選聯集，表格仍依大類分段
        const gunIcon = state.gearIconId(2);
        const engineIcon = state.gearIconId(87);
        const torpedoPlaneIcon = state.gearIconId(13);
        const multiOpts = { ...optsAll, icons: [gunIcon, engineIcon] };
        const multiRows = weekRows(state, multiOpts);
        expect(multiRows.map(r => r.gearMst)).toEqual(expect.arrayContaining([2, 87]));
        expect(multiRows.map(r => r.gearMst)).not.toContain(13);
        const multiBody = weekBodyHtml(state, TUESDAY, multiRows, multiOpts);
        expect(multiBody.match(/<tbody/g)?.length).toBe(2);

        // 圖示篩選架：📌 可與圖示並用，選中後出現清除鈕，已選圖示就算當前 0 件也不停用
        const railSelected = iconRailHtml(state, { ...optsAll, icons: [torpedoPlaneIcon], pinnedOnly: true }, [87]);
        expect(railSelected).toContain('data-ip-pinonly aria-pressed="true"');
        expect(railSelected).toContain(`data-ip-icon="${torpedoPlaneIcon}" aria-pressed="true"`);
        expect(railSelected).not.toMatch(new RegExp(`data-ip-icon="${torpedoPlaneIcon}"[^>]*disabled`));
        expect(railSelected).toContain('data-ip-clear-icons');

        const railPlain = iconRailHtml(state, optsAll, [87]);
        expect(railPlain).not.toContain('data-ip-clear-icons');
        expect(weekRows(state, { ...optsAll, pinnedOnly: true }, [87]).map(r => r.gearMst)).toEqual([87]);
    });

    it('沒有結果時是空狀態文字而不是空白', () => {
        const opts = { ...defaultOptions(TUESDAY), query: '不存在的裝備名稱zzz' };
        expect(weekBodyHtml(state, TUESDAY, weekRows(state, opts), opts)).toContain(t('ov.ipEmptyWeek'));
        const noGear = makeState([]);
        const noGearOpts = defaultOptions(TUESDAY);
        expect(weekBodyHtml(noGear, TUESDAY, weekRows(noGear, noGearOpts), noGearOpts)).toContain(t('ov.ipNoHeld'));
    });

    it('第二艦反查：候選只含今天會多出裝備的持有艦，結果不含明石單獨裝備', () => {
        const candidates = helperCandidates(state, TUESDAY);
        expect(candidates.length).toBeGreaterThan(0);
        expect(candidates.every(candidate => candidate.n > 0)).toBe(true);
        const html = helperResultHtml(state, TUESDAY, candidates, candidates[0].id);
        expect(html).toContain(state.gearName(87));
        expect(html).not.toContain(`>${state.gearName(2)}<`); // 2 號每天明石單獨，不算多出
        expect(helperPickHtml(state, candidates, candidates[0].id)).toContain('<select');
    });

    it('改修秘書艦選單依艦種分組：組序為 stype id、組內維持多出件數多者在前，標籤不重複', () => {
        for (const { code } of LANGS) {
            setLang(code);
            const candidates = helperCandidates(state, TUESDAY);
            const groups = helperGroups(candidates);
            const html = helperPickHtml(state, candidates, null);
            const labels = [...html.matchAll(/<optgroup label="([^"]*)">/g)].map(match => match[1]);
            expect(labels.length, code).toBe(groups.length);
            expect(new Set(labels).size, code).toBe(labels.length);
            expect(groups.map(group => group.stypeId), code).toEqual([...new Set(candidates.map(candidate => candidate.stypeId))].sort((a, b) => a - b));
            expect(groups.flatMap(group => group.items).length, code).toBe(candidates.length);
            for (const group of groups) {
                expect(group.items.every(item => item.stypeId === group.stypeId)).toBe(true);
                expect(group.items.map(item => item.n), code).toEqual([...group.items.map(item => item.n)].sort((a, b) => b - a));
                expect(group.label).toBe(state.shipStypeLabel(group.items[0].id));
            }
        }
    });

    it('同名艦種經 stype-label 消歧；選項文字、預設選中與退回第一艘不變', () => {
        const ship = (id: number, stypeId: number, soku: number, n: number): HelperCandidate =>
            ({ id, name: `艦${id}`, n, stypeId, stype: '戰艦', soku });
        // stype 8 多數高速、stype 9 低速：兩組都叫「戰艦」，高速那組要加註
        const candidates = [ship(2, 9, 5, 5), ship(1, 8, 10, 4), ship(3, 8, 10, 3)];
        const groups = helperGroups(candidates);
        expect(groups.map(group => group.stypeId)).toEqual([8, 9]);
        expect(groups.map(group => group.label)).toEqual([t('ov.rsStypeFast', { stype: '戰艦' }), '戰艦']);
        // 個別艦的航速取自自己：stype 9 的高速艦不會讓整組被加註
        expect(helperGroups([ship(4, 9, 10, 1), ship(5, 9, 5, 1), ship(6, 9, 5, 1), ship(7, 8, 5, 1)]).map(group => group.label)).toEqual(['戰艦', '戰艦']);
        const html = helperPickHtml(state, candidates, 3);
        expect(html).toContain('<option value="3" selected>艦3（+3）</option>');
        expect(html.match(/ selected>/g)).toHaveLength(1);
        // 指定者不在名單內就退回第一艘（名單第一個，不是分組後第一個）
        expect(helperPickHtml(state, candidates, 999)).toContain('<option value="2" selected>艦2（+5）</option>');
        expect(helperResultHtml(state, TUESDAY, candidates, 999)).toBe(helperResultHtml(state, TUESDAY, candidates, 2));
        // 名單沒變，HTML 完全相同（分區據此決定要不要重建選單）
        expect(helperPickHtml(state, candidates, 3)).toBe(html);
    });

    it('第二艦沒有候選時有說明文字', () => {
        const candidates = helperCandidates(state, WEDNESDAY);
        const picked = helperPickHtml(state, candidates, null);
        if (!candidates.length) expect(picked).toContain(t('ov.ipHelperNone'));
        const empty = makeState([]);
        expect(helperPickHtml(empty, [], null)).toContain(t('ov.ipNoHeld'));
    });

    it('改修紀錄彙總：沒有紀錄寫明，不畫空表；有紀錄時含成功率', () => {
        expect(statsBodyHtml(state, null)).toContain(t('ov.loading'));
        const none = statsBodyHtml(state, []);
        expect(none).toContain(t('ov.ipStNone'));
        expect(none).not.toContain('<table');
        const html = statsBodyHtml(state, [{ gearMst: 87, attempts: 3, successes: 2, certain: 1, lastTs: TUESDAY }]);
        expect(html).toContain('67%');
        expect(html).toContain('<table');
    });
});

describe('groupHelpers', () => {
    it('同一艘艦的改造形態歸成一組：持有者顯示持有的形態，否則顯示組內最早的形態', () => {
        // 11 號艦的改造鏈：11（起點）→ 204 等形態
        expect(groupHelpers([{ masterId: 11, owned: false }, { masterId: 204, owned: false }])).toEqual([{ base: 11, shown: 11, owned: false, current: false }]);
        expect(groupHelpers([{ masterId: 11, owned: false }, { masterId: 204, owned: true }])).toEqual([{ base: 11, shown: 204, owned: true, current: false }]);
    });

    it('只限改造後形態時不顯示不在清單內的起點；先後看改造步數，不看 master id', () => {
        // 金剛（78）→ 金剛改（209）→ 金剛改二（149）：id 小的反而是後面的形態
        expect(groupHelpers([{ masterId: 149, owned: false }, { masterId: 209, owned: false }])).toEqual([{ base: 78, shown: 209, owned: false, current: false }]);
        // 大鯨（184）→ 龍鳳 → 龍鳳改 → 龍鳳改二戊（883）→ 龍鳳改二（888）
        expect(groupHelpers([{ masterId: 888, owned: false }, { masterId: 883, owned: false }])).toEqual([{ base: 184, shown: 883, owned: false, current: false }]);
    });

    it('目前二番艦只比對完全相同的改造形態並排最前', () => {
        // 131（大和）→ 136（大和改）→ 911（大和改二）→ 916（大和改二重）
        expect(groupHelpers([
            { masterId: 131, owned: true },
            { masterId: 911, owned: true },
            { masterId: 916, owned: true },
        ], 916)).toEqual([{ base: 131, shown: 916, owned: true, current: true }]);
        // 指定不在列表中的形態不誤亮
        expect(groupHelpers([{ masterId: 131, owned: true }], 916)).toEqual([{ base: 131, shown: 131, owned: true, current: false }]);
    });

    it('持有的組排前面；表外的艦以自己為起點', () => {
        expect(groupHelpers([{ masterId: 12, owned: false }, { masterId: 13, owned: true }, { masterId: 999999, owned: false }]).map(group => [group.shown, group.owned]))
            .toEqual([[13, true], [12, false], [999999, false]]);
    });
});

describe('面板「今日改修」', () => {
    // 13 號裝備（九七式艦攻）週一有 11／12／13／14／33 五艘不同的第二艦（各有多個改造形態）。
    const MONDAY = Date.UTC(2026, 10, 16, 3, 0, 0); // 2026-11-16 12:00 JST
    const withShips = (masters: number[], held: number[]) => {
        const custom = makeState(held, false);
        masters.forEach((mst, index) => custom.ships.set(700000 + index, { api_ship_id: mst }));
        return custom;
    };
    const rowOf = (html: string, name: string) => html.split('<div class="fac-t-row">').find(chunk => chunk.includes(`title="${name}"`))!;

    it('主清單只列今天動得了的持有裝備；明石單獨給線框徽章；標頭件數＝主清單件數', () => {
        const view = factoryTodayView(state, TUESDAY);
        const mainList = view.list.split('<details')[0];
        expect(mainList).toContain(state.gearName(2));
        expect(mainList).toContain('fac-solo');
        expect(mainList).toContain(state.gearName(8));
        expect(mainList).toContain(state.gearName(87));
        const rows = mainList.split('<div class="fac-t-row">').length - 1;
        expect(view.head).toContain(t('factory.todayHead', { day: t('factory.todayDay2'), n: rows }));
        expect(factoryTodayView(state, WEDNESDAY).list).not.toContain(state.gearName(8)); // 週三沒有任何可用組合
    });

    it('第二艦欄只列持有的艦；超過 3 艘只顯示前 3 艘，完整名單（譯名（日文原名））收進 title', () => {
        const owned = withShips([11, 12, 13, 14], [13]);
        const row = rowOf(factoryTodayView(owned, MONDAY).list, owned.gearName(13));
        expect((row.match(/class="fac-h"/g) ?? []).length).toBe(TODAY_HELPER_LIMIT);
        expect(row).not.toContain('fac-h off');
        expect(row).toContain('fac-more">+1<');
        const title = row.match(/class="fac-t-side" title="([^"]*)"/)![1];
        for (const id of [11, 12, 13, 14]) expect(title).toContain(helperHoverName(owned, id));
        expect(title).not.toContain(owned.shipNameJa(33)); // 沒持有的不列

        // 切換英文介面：畫面顯示譯名、hover 為「譯名（日文原名）」
        setLang('en');
        const enRow = rowOf(factoryTodayView(owned, MONDAY).list, owned.gearName(13));
        const enTitle = enRow.match(/class="fac-t-side" title="([^"]*)"/)![1];
        expect(enRow).toContain(`>${owned.shipName(11)}<`);
        expect(enTitle).toContain(helperHoverName(owned, 11));
        expect(enTitle).toContain(`${owned.shipName(11)} (${owned.shipNameJa(11)})`);
    });

    it('改修上限預設用資料表；改修選單見過的上限優先，高於資料表時提示已提高', () => {
        expect(AKASHI_MAX_LEVEL).toContainEqual([466, 4]);   // 流星改(熟練)：wiki「初期～★4」
        expect(akashiMaxLevel(466, null)).toEqual({ cap: 4, raisedFrom: null });
        expect(akashiMaxLevel(466, 4)).toEqual({ cap: 4, raisedFrom: null });
        expect(akashiMaxLevel(466, 3)).toEqual({ cap: 3, raisedFrom: null });   // 遊戲調低也照封包
        expect(akashiMaxLevel(466, 6)).toEqual({ cap: 6, raisedFrom: 4 });
        expect(akashiMaxLevel(466, 10)).toEqual({ cap: 10, raisedFrom: 4 });
        expect(akashiMaxLevel(13, null)).toBeNull();                            // 資料表沒列、也沒見過
        expect(akashiMaxLevel(13, 10)).toBeNull();
        expect(akashiMaxLevel(13, 6)).toEqual({ cap: 6, raisedFrom: null });    // 資料表還沒收錄的新上限

        const html = (observed: number | null) => akashiCapHtml({ remodelMaxLevel: () => observed }, 466, 'x');
        expect(html(null)).toContain(`>${t('factory.todayCap', { n: 4 })}<`);
        expect(html(6)).toContain(`>${t('factory.capRaised', { n: 6 })}<`);
        expect(html(6)).toContain(t('factory.capRaisedTitle', { old: 4, n: 6 }));
        expect(html(10)).toContain(`>${t('factory.capLifted')}<`);
        expect(akashiCapHtml({ remodelMaxLevel: () => null }, 13, 'x')).toBe('');
    });

    it('改修選單見過低於 ★10 的上限才標出；-1、★10、同裝備有無上限配方並存都不標', () => {
        const owned = withShips([11], [13]);
        const slotlist = (recipes: [number, unknown][]) => owned.applyEvent('api_req_kousyou/remodel_slotlist',
            recipes.map(([gear, cap], index) => ({ api_id: 900 + index, api_slot_id: gear, api_max_level: cap,
                api_req_fuel: 10, api_req_bull: 10, api_req_steel: 10, api_req_bauxite: 10 })));
        const capOf = () => rowOf(factoryTodayView(owned, MONDAY).list, owned.gearName(13));
        expect(capOf()).not.toContain('fac-t-cap');
        slotlist([[13, 6]]);
        expect(owned.remodelMaxLevel(13)).toBe(6);
        expect(capOf()).toContain(`>${t('factory.todayCap', { n: 6 })}<`);
        slotlist([[13, 4], [13, 8]]);                       // 多個配方取最寬
        expect(owned.remodelMaxLevel(13)).toBe(8);
        slotlist([[2, 3]]);                                 // 沒出現在這份選單的裝備保留先前所見
        expect(owned.remodelMaxLevel(13)).toBe(8);
        slotlist([[13, 5], [13, -1]]);                      // 任一配方無上限（記為 10）就不標
        expect(owned.remodelMaxLevel(13)).toBe(10);
        expect(capOf()).not.toContain('fac-t-cap');
        slotlist([[13, 10]]);
        expect(capOf()).not.toContain('fac-t-cap');
        slotlist([[13, '6']]);                              // 非整數欄位不採用，維持先前值
        expect(owned.remodelMaxLevel(13)).toBe(10);
    });

    it('同一艘艦的各形態只出現一次，顯示持有的形態', () => {
        // 13 與 195 同屬一條改造鏈
        const owned = withShips([195], [13]);
        const row = rowOf(factoryTodayView(owned, MONDAY).list, owned.gearName(13));
        expect([...row.matchAll(/class="fac-h">([^<]*)</g)].map(match => match[1])).toEqual([owned.shipName(195)]);
    });

    it('需要未持有改修秘書艦的裝備收進清單下方的 <details>，不計入標頭件數', () => {
        const none = withShips([], [13]);
        const view = factoryTodayView(none, MONDAY);
        expect(view.head).toContain(t('factory.todayHead', { day: t('factory.todayDay1'), n: 0 }));
        expect(view.list).toContain(t('factory.todayNoneNow'));
        expect(view.list).toContain(t('factory.todayNeedHelper', { n: 1 }));
        const details = view.list.slice(view.list.indexOf('<details'));
        expect(details).toContain('fac-h off');
        expect(details).toContain(none.gearName(13));
        expect(factoryTodayView(none, MONDAY, { need: true }).list).toContain('<details class="fac-need" open>');
    });

    it('面板 A4：10 顆圖示分類鈕、初始檢視與 📌 退回規則、搜尋跨越全類與小段標題', () => {
        // 初始檢視：有今天可改釘選 → pinned；否則上次大類（有件數時）；否則 all
        const counts = new Map<typeof AKASHI_CATEGORIES[number]['id'], number>([['mainGun', 2], ['radar', 0]]);
        expect(resolveInitialTodayFilter(1, 'mainGun', counts)).toBe('pinned');
        expect(resolveInitialTodayFilter(0, 'mainGun', counts)).toBe('mainGun');
        expect(resolveInitialTodayFilter(0, 'radar', counts)).toBe('all');

        // 單選大類主砲：標頭寫「{day}・{cat} n/total」、插入原始類別小段標題、需要未持有也套用大類
        const mix = withShips([], [2, 87, 13]); // 2=主砲(明石單獨), 87=其他(高壓缶), 13=艦載機(缺二番艦)
        const gunView = factoryTodayView(mix, MONDAY, { need: true }, '', 'mainGun');
        expect(gunView.effectiveFilter).toBe('mainGun');
        expect(gunView.head).toContain(t('factory.todayHeadCat', {
            day: t('factory.todayDay1'), cat: t('akashi.cat.mainGun'), n: 1, total: 1,
        }));
        expect(gunView.list).toContain('fac-subhead');
        expect(gunView.list).toContain(mix.gearName(2));
        expect(gunView.list).not.toContain(mix.gearName(87));
        expect(gunView.list).not.toContain(mix.gearName(13)); // 13 不屬於主砲，需要未持有也不列
        const mainBtn = gunView.buttons.find(b => b.id === 'mainGun')!;
        expect(mainBtn.active).toBe(true);
        expect(mainBtn.title).toContain(t('factory.todayCatTipActive', { cat: t('akashi.cat.mainGun'), n: 1 }));

        // 📌 檢視：不插小段標題；需要未持有也只列釘選；每列皆有圖釘鈕；釘選當日 0 件時自動退回 savedCat
        const pinMix = makeState([2, 87, 8]); // 週二：2(主砲)、87(其他)、8(主砲)
        const pinView = factoryTodayView(pinMix, TUESDAY, {}, '', 'pinned', [87]);
        expect(pinView.effectiveFilter).toBe('pinned');
        expect(pinView.list).toContain(pinMix.gearName(87));
        expect(pinView.list).toContain('class="fac-t-pin on" data-fpin="87" aria-pressed="true"');
        expect(pinView.list).not.toContain(pinMix.gearName(2));
        expect(pinView.list).not.toContain('fac-subhead');
        const allViewPinCheck = factoryTodayView(pinMix, TUESDAY, {}, '', 'all', [87]);
        expect(allViewPinCheck.list).toContain('class="fac-t-pin" data-fpin="2" aria-pressed="false"');
        // 週三 8 不可改、沒持有 87 時退回 mainGun
        const fallbackView = factoryTodayView(makeState([2, 8]), WEDNESDAY, {}, '', 'pinned', [8], 'mainGun');
        expect(fallbackView.effectiveFilter).toBe('mainGun');
        const pinBtnFallback = fallbackView.buttons.find(b => b.id === 'pinned')!;
        expect(pinBtnFallback.disabled).toBe(true);
        expect(pinBtnFallback.title).toBe(t('factory.todayPinNoneToday', { n: 1 }));
        // 完全沒有釘選時提示可在每列圖釘釘選
        expect(gunView.buttons.find(b => b.id === 'pinned')!.title).toBe(t('factory.todayPinEmpty'));

        // 搜尋優先於大類：停在 other 時搜 2 仍命中，且按鈕計數改為命中數、0 命中停用
        const searchView = factoryTodayView(pinMix, TUESDAY, {}, pinMix.gearName(2), 'other', [87]);
        expect(searchView.list).toContain(pinMix.gearName(2));
        expect(searchView.buttons.find(b => b.id === 'mainGun')!.count).toBe(1);
        expect(searchView.buttons.find(b => b.id === 'other')!.disabled).toBe(true);
        expect(searchView.buttons.every(b => !b.active)).toBe(true);
    });

    it('底部只列「資料待確認」的持有裝備；沒有命中就不出現', () => {
        const view = factoryTodayView(makeState([305, 305, uncoveredMst]), TUESDAY);
        expect(view.foot).toContain(t('factory.todayUnconfirmed', { n: 2 }));
        expect(view.foot).toContain(t('factory.todayUnconfirmedTitle'));
        expect(view.foot).not.toContain(makeState([]).gearName(uncoveredMst)); // 本來就不能改修的裝備不標「待確認」
        expect(factoryTodayView(makeState([87, uncoveredMst]), TUESDAY).foot).toBe('');
        expect(factoryTodayView(makeState([305]), TUESDAY, { unconfirmed: true }).foot).toContain('<details class="fac-unconfirmed" open>');
    });

    it('沒有裝備資料或今天沒有可改修裝備：顯示空狀態文字，不留白', () => {
        for (const { code } of LANGS) {
            setLang(code);
            const noData = factoryTodayView(makeState([]), TUESDAY);
            expect(noData.list).toContain(t('factory.todayNoData'));
            expect(noData.head).toContain(t('factory.todayDay2'));
            const nothingToday = factoryTodayView(makeState([8]), WEDNESDAY);
            expect(nothingToday.list).toContain(t('factory.todayNone'));
            expect(nothingToday.head).toContain(t('factory.todayHead', { day: t('factory.todayDay3'), n: 0 }));
            for (const html of [noData.head, noData.list, nothingToday.head, nothingToday.list]) {
                expect(html.trim()).not.toBe('');
                expect(html).not.toMatch(/factory\.today/);
            }
        }
    });

    it('裝備搜尋：三語關鍵字都能篩，主清單、需要未持有摺疊與標頭件數用同一個條件', () => {
        const held = withShips([], [13, 13, 2, 87]);
        // 2 號每天明石單獨（主清單）；13 號週一沒有持有任何改修秘書艦（摺疊）
        expect(factoryTodayView(held, MONDAY).list).toContain(held.gearName(2));
        for (const query of ['連裝砲', '12.7cm連装砲', 'TWIN GUN', '１２．７ＣＭ']) {
            const view = factoryTodayView(held, MONDAY, {}, query);
            expect(view.list, query).toContain(held.gearName(2));
            expect(view.list, query).not.toContain(held.gearName(13));
            expect(view.head, query).toContain(t('factory.todayHeadMatch', { day: t('factory.todayDay1'), n: 1 }));
        }
        // 摺疊清單（13 號）用日文與英文名都搜得到，且摺疊標題的件數跟著變
        for (const query of ['三連装魚雷', 'torpedo mount']) {
            const view = factoryTodayView(held, MONDAY, { need: true }, query);
            expect(view.list, query).toContain(held.gearName(13));
            expect(view.list, query).not.toContain(held.gearName(2));
            expect(view.list, query).toContain(t('factory.todayNeedHelper', { n: 1 }));
            expect(view.head, query).toContain(t('factory.todayHeadMatch', { day: t('factory.todayDay1'), n: 0 }));
        }
    });

    it('裝備搜尋沒有符合時給明確的空狀態；不搜尋時標頭回到可改修件數；不比對艦名', () => {
        const held = withShips([], [13, 2]);
        const none = factoryTodayView(held, MONDAY, {}, '不存在的裝備名');
        expect(none.list).toContain(t('factory.todayNoMatch'));
        expect(none.list).not.toContain('fac-t-row');
        expect(none.list).not.toContain('<details');
        expect(factoryTodayView(held, MONDAY, {}, '  ').head).toContain(t('factory.todayHead', { day: t('factory.todayDay1'), n: 1 }));
        // 艦名不參與比對（改修秘書艦的名字搜不到裝備）
        expect(factoryTodayView(makeState([87]), TUESDAY, {}, state.shipName(2)).list).toContain(t('factory.todayNoMatch'));
    });

    it('裝備搜尋也套用到底部「資料待確認」，且三語都有搜尋文案', () => {
        const held = makeState([305, 466]);
        const all = factoryTodayView(held, TUESDAY).foot;
        expect(all).toContain(held.gearName(305));
        expect(all).toContain(held.gearName(466));
        const filtered = factoryTodayView(held, TUESDAY, {}, held.gearNameJa(305)).foot;
        expect(filtered).toContain(held.gearName(305));
        expect(filtered).not.toContain(held.gearName(466));
        for (const { code: lang } of LANGS) {
            for (const key of ['factory.searchOpen', 'factory.searchClose', 'factory.searchPlaceholder', 'factory.searchLabel', 'factory.todayHeadMatch', 'factory.todayNoMatch']) {
                expect(tFor(lang, key), `${lang} ${key}`).not.toBe(key);
            }
            expect(tFor(lang, 'factory.searchLabel')).toMatch(lang === 'zh-TW' ? /繁體中文.*日文.*英文/ : lang === 'ja' ? /繁体字.*日本語.*英語/ : /Traditional Chinese.*Japanese.*English/);
        }
    });

    it('曜日依日本時間：UTC 15:00 已是隔天', () => {
        expect(factoryTodayView(state, Date.UTC(2026, 10, 16, 14, 59, 0)).head).toContain(t('factory.todayDay1')); // 週一 23:59 JST
        expect(factoryTodayView(state, Date.UTC(2026, 10, 16, 15, 0, 0)).head).toContain(t('factory.todayDay2'));
    });
});

describe('改修大類與釘選（utils/akashi-categories.ts、improve-pins.ts）', () => {
    it('AKASHI_SCHEDULE 全部裝備 100% 歸類、沒有重複、未知 catId 落入「其他」', () => {
        const typeSets = AKASHI_CATEGORIES.filter(c => c.catIds).map(c => new Set(c.catIds!));
        const allListed = AKASHI_CATEGORIES.flatMap(c => c.catIds ?? []);
        expect(new Set(allListed).size).toBe(allListed.length); // 互斥不重複
        expect(typeSets.length).toBe(8);
        for (const [mst] of AKASHI_SCHEDULE) {
            const cat = akashiCategoryOf(state.gearCatId(mst));
            expect(cat).toBeDefined();
        }
        expect(akashiCategoryOf(9999).id).toBe('other');
        expect(akashiCategoryOf(undefined).id).toBe('other');
    });

    it('依圖鑑順（api_sortno）與大類＋原始類別排序：同原始類別嚴格連續，缺值退回 master id', () => {
        expect(compareGearBookOrder(10, 0, 20, 0)).toBeLessThan(0);
        expect(compareGearBookOrder(10, 50, 20, 10)).toBeGreaterThan(0);
        const rows = [
            { mst: 8, cat: 3, sortNo: 8 },   // 大口徑主砲
            { mst: 2, cat: 1, sortNo: 2 },   // 小口徑主砲
            { mst: 87, cat: 17, sortNo: 87 }, // 其他
            { mst: 1, cat: 1, sortNo: 1 },   // 小口徑主砲
        ];
        const sorted = sortByAkashiCategoryAndBook(rows, r => r.mst, r => r.cat, r => r.sortNo);
        expect(sorted.map(r => r.mst)).toEqual([1, 2, 8, 87]);
        expect(groupByAkashiCategory(sorted, r => r.cat).map(g => g.category.id)).toEqual(['mainGun', 'other']);
        expect(groupByEquipType(sorted, r => r.cat).map(g => g.catId)).toEqual([1, 3, 17]);
    });

    it('釘選清單正規化與切換', () => {
        expect(parseImprovePins([10, 'x', -1, 0, 10, 20, 1.5])).toEqual([10, 20]);
        expect(parseImprovePins('invalid')).toEqual([]);
        expect(toggleImprovePin([10, 20], 30)).toEqual([10, 20, 30]);
        expect(toggleImprovePin([10, 20], 10)).toEqual([20]);
    });
});

describe('第二階段：C1 目前二番艦與 C2 全滿星排尾淡化', () => {
    function makeLevelState(items: readonly { mst: number; level?: number }[], withShips = true, remodelCaps: [number, number][] = []): GameState {
        const custom = makeState([], withShips);
        if (items.length) {
            custom.applyEvent('api_get_member/slot_item', {
                api_slot_item: items.map((item, idx) => ({
                    api_id: 850000 + idx, api_slotitem_id: item.mst, api_level: item.level ?? 0, api_alv: 0,
                })),
            });
        }
        if (remodelCaps.length) {
            custom.applyEvent('api_req_kousyou/remodel_slotlist', remodelCaps.map(([mst, max], i) => ({
                api_id: 9500 + i, api_slot_id: mst, api_max_level: max,
            })));
        }
        return custom;
    }

    it('currentHelperMasterId 與 allHeldMaxedGears 純函式行為', () => {
        expect(currentHelperMasterId(state)).toBe(916); // sample 第一艦隊二番艦為大和改二重
        expect(currentHelperMasterId(makeState([], false))).toBeNull();

        // 2 全部 ★10（滿）、8 有 ★10 與 ★4（未全滿）、466 上限 ★4 全在 ★4（滿）、未持有不計入
        const s1 = makeLevelState([{ mst: 2, level: 10 }, { mst: 8, level: 10 }, { mst: 8, level: 4 }, { mst: 466, level: 4 }]);
        const maxed1 = allHeldMaxedGears(s1);
        expect(maxed1.has(2)).toBe(true);
        expect(maxed1.has(8)).toBe(false);
        expect(maxed1.has(466)).toBe(true);
        expect(maxed1.has(87)).toBe(false);

        // 466 遊戲選單已將上限提到 ★10 時，★4 不再視為全滿
        const s2 = makeLevelState([{ mst: 466, level: 4 }], false, [[466, 10]]);
        expect(allHeldMaxedGears(s2).has(466)).toBe(false);
        // helperHoverName：譯名與日文名不同時顯示「譯名（日文原名）」（括號依語系本地化），不分大小寫相同時省略括號
        setLang('en');
        expect(helperHoverName(s1, 360)).toBe('Iowa Kai (Iowa改)');
        expect(helperHoverName({ shipName: () => 'Z3 Zwei', shipNameJa: () => 'Z3 zwei' }, 1)).toBe('Z3 Zwei');
        setLang('zh-TW');
        expect(helperHoverName(s1, 360)).toBe('愛荷華改（Iowa改）');
        expect(helperHoverName(s1, 916)).toBe('大和改二重');
        setLang('ja');
        expect(helperHoverName(s1, 360)).toBe('Iowa改');
    });

    it('C1 面板「今日改修」：目前二番艦標 .fac-h.cur＋底線（無 ✓）、排在最前且 hover 顯示「譯名（日文原名）」', () => {
        const s = makeLevelState([{ mst: 9, level: 0 }]); // 9: 46cm三連装砲（週二有大和改二重 916）
        const list = factoryTodayView(s, TUESDAY).list;
        expect(list).toContain(`<span class="fac-h cur" title="${t('factory.todayCurHelperTag', { name: helperHoverName(s, 916) })}">${s.shipName(916)}</span>`);
        expect(list).not.toContain(`✓${s.shipName(916)}`);
        const shipsBlock = list.match(/<span class="fac-t-ships">(.*?)<\/span><\/span>/)?.[1] ?? '';
        expect(shipsBlock.startsWith('<span class="fac-h cur"')).toBe(true);

        setLang('en');
        const enList = factoryTodayView(s, TUESDAY).list;
        expect(enList).toContain(`<span class="fac-h cur" title="${t('factory.todayCurHelperTag', { name: `${s.shipName(916)} (${s.shipNameJa(916)})` })}">${s.shipName(916)}</span>`);
    });

    it('C1 情報總括：右欄預設選中目前二番艦，週表今日欄標記 .ip-need.cur（非今日不標）與雙名 hover', () => {
        const s = makeLevelState([{ mst: 9, level: 0 }]); // 9: 週二限定 916
        const candidates = helperCandidates(s, TUESDAY);
        const pick = helperPickHtml(s, candidates, null);
        const curCandidate = candidates.find(c => c.id === 916)!;
        expect(pick).toContain(`<option value="916" selected>${t('ov.ipHelperOptionCurrent', { name: curCandidate.name, n: curCandidate.n })}</option>`);
        expect(helperResultHtml(s, TUESDAY, candidates, null)).toContain(s.gearName(9));
        // 手動指定其他二番艦時不被預設覆蓋
        const other = candidates.find(c => c.id !== 916);
        if (other) expect(helperPickHtml(s, candidates, other.id)).toContain(`<option value="${other.id}" selected>`);

        const opts = { ...defaultOptions(TUESDAY), scope: 'all' as const, day: 'all' as const, query: '46cm' };
        const body = weekBodyHtml(s, TUESDAY, weekRows(s, opts), opts);
        // 週二（ip-today）標 cur，週三不標 cur
        expect(body).toMatch(/class="ip-c-day ip-today"><span class="ip-need own cur"/);
        expect(body).not.toMatch(/class="ip-c-day"><span class="ip-need[^"]*cur/);

        setLang('en');
        const enBody = weekBodyHtml(s, TUESDAY, weekRows(s, opts), opts);
        expect(enBody).toContain(t('factory.todayCurHelperTag', { name: `${s.shipName(916)} (${s.shipNameJa(916)})` }));
    });

    it('C2 全滿星裝備於同分段內排到最後並淡化，混合星數裝備維持原位', () => {
        // 1=12cm単装砲(小口徑主砲, sortNo=1) 全★10、2=12.7cm連装砲(小口徑主砲, sortNo=2) ★3、8=41cm連装砲(大口徑主砲) ★10與★0混持
        const s = makeLevelState([
            { mst: 1, level: 10 },
            { mst: 2, level: 3 },
            { mst: 8, level: 10 },
            { mst: 8, level: 0 },
        ]);
        // 面板（mainGun 分小段，小口徑主砲段內應 2 在前、1 排尾帶 is-maxed）
        const panelHtml = factoryTodayView(s, TUESDAY, {}, '', 'mainGun').list;
        const pos2 = panelHtml.indexOf(s.gearName(2));
        const pos1 = panelHtml.indexOf(s.gearName(1));
        expect(pos2).toBeGreaterThan(-1);
        expect(pos1).toBeGreaterThan(pos2);
        expect(panelHtml).toContain('class="fac-t-row is-maxed"');
        expect(panelHtml).toContain(`class="fac-t-maxed" title="${t('factory.todayAllMaxedTitle')}">${t('factory.todayAllMaxed')}<`);

        // 總括週表：1 在 mainGun 持有層排到 2、8 之後，且帶 ip-maxed；未持有（128 等）仍在最尾帶 ip-off
        const optsAll = { ...defaultOptions(TUESDAY), scope: 'all' as const, day: 'all' as const };
        const body = weekBodyHtml(s, TUESDAY, weekRows(s, optsAll), optsAll);
        const w2 = body.indexOf(s.gearName(2));
        const w8 = body.indexOf(s.gearName(8));
        const w1 = body.indexOf(s.gearName(1));
        const wOff = body.indexOf('class="ip-off"');
        expect(w2).toBeLessThan(w8);
        expect(w8).toBeLessThan(w1);
        expect(w1).toBeLessThan(wOff);
        expect(body).toContain('class="ip-maxed"');
        expect(body).toContain(`class="ip-maxed-tag" title="${t('factory.todayAllMaxedTitle')}">${t('factory.todayAllMaxed')}<`);

        // 全滿＋低於 ★10 上限：面板與總括都不再並排顯示 ≤★N，上限移入全滿標記的 hover；且面板標記與 ×n 收進 .fac-t-gear
        const capped = makeLevelState([
            { mst: 1, level: 6 },
            { mst: 2, level: 2 },
        ], true, [[1, 6], [2, 6]]);
        const cappedPanel = factoryTodayView(capped, TUESDAY, {}, '', 'mainGun').list;
        const row1 = cappedPanel.split('<div class="fac-t-row').find(chunk => chunk.includes(`title="${capped.gearName(1)}"`))!;
        const row2 = cappedPanel.split('<div class="fac-t-row').find(chunk => chunk.includes(`title="${capped.gearName(2)}"`))!;
        expect(row1).not.toContain('fac-t-cap');
        expect(row1).toContain(`class="fac-t-maxed" title="${t('factory.todayAllMaxedCapTitle', { n: 6 })}">${t('factory.todayAllMaxed')}<`);
        expect(row1).toMatch(/<span class="fac-t-gear"[^>]*>.*class="fac-t-maxed".*class="fac-t-held"[^>]*>×1<\/span><\/span>/);
        expect(row2).toContain(`class="fac-t-cap" title="${t('factory.todayCapTitle', { n: 6 })}">${t('factory.todayCap', { n: 6 })}<`);

        const cappedBody = weekBodyHtml(capped, TUESDAY, weekRows(capped, { ...defaultOptions(TUESDAY), day: 'all' }), defaultOptions(TUESDAY));
        const weekRow1 = cappedBody.split('<tr').find(chunk => chunk.includes(capped.gearName(1)))!;
        expect(weekRow1).not.toContain('ip-cap');
        expect(weekRow1).toContain(`class="ip-maxed-tag" title="${t('factory.todayAllMaxedCapTitle', { n: 6 })}">${t('factory.todayAllMaxed')}<`);
        expect(weekRow1).toMatch(/class="ip-maxed-tag"[^>]*>.*class="ip-held">×1</);
        expect(akashiMaxedHtml(capped, 1, 'x')).toContain(t('factory.todayAllMaxedCapTitle', { n: 6 }));
    });
});
