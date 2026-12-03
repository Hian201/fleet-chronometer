// `analyzeBattle` 的節點附加資訊：基地航空隊戰果（BattleLbasView）、支援艦隊戰果
// （BattleSupportView）與敵艦詳細（BattleEnemyShipView）。三者都只供面板顯示，
// 不影響血量歸屬與 rank 判定。
//
// 全部數字取自**真封包**（samples/*.json 為 KC3Kai logger 匯出，battles[].data 就是原封的
// kcsapi 戰鬥封包），欄位佈局照 AGENTS.md 硬約束 8 先對照過再實作：
//   · `api_air_base_attack` 是陣列，一波一個元素（基地防空的同名欄位是物件，不走這裡）。
//   · 陸航損失＝`api_stage1.api_f_lostcount`（制空戰）＋`api_stage2.api_f_lostcount`（對空砲火）。
//   · 陸航對敵傷害＝`api_stage3.api_edam` ＋ `api_stage3_combined.api_edam`，先切捨再加總。
//   · 支援艦隊：`api_support_airatack`（航空）與 `api_support_hourai`（砲擊）擇一非 null。
//     傷害只加總、不逐位置歸屬——真封包的陣列長度時而 7 時而 12，索引基準尚未定案。
//   · 敵艦詳細：`api_ship_lv`／`api_eParam`／`api_eSlot`（＋`*_combined`）與
//     `api_ship_ke` 同序，皆 0-indexed；過濾掉 id<=0 的位置後仍須對齊原始索引。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyzeBattle, predictRank } from '../utils/battle';
import type { BattleShipView } from '../utils/battle-types';
import { GameState } from '../utils/state';
import { sortieFriendlyHoverHtml, sortieLbasHoverHtml, sortieSupportAriaLabel, sortieSupportHoverHtml } from '../entrypoints/panel/sortie-tactical-hover';
import { setLang } from '../utils/ui-i18n';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8'));

/** 只餵戰鬥封包即可——本測試看的是彙總欄位，不依賴損管與退避狀態。 */
const analyze = (api: unknown) => analyzeBattle([api], { main: [], escort: [] });

describe('基地航空隊戰果彙總', () => {
    const sample = load('61-4.json');
    const lbasBattle = sample.battles.find((b: any) => Array.isArray(b.data?.api_air_base_attack));

    it('61-4 節點55：四波合計與逐波明細與真封包一致', () => {
        const lbas = analyze(lbasBattle.data).lbas!;
        expect(lbas).not.toBeNull();
        expect(lbas.waves).toHaveLength(4);
        expect(lbas.waves.map(w => w.baseId)).toEqual([1, 1, 2, 2]);
        expect(lbas.waves.map(w => w.sent)).toEqual([58, 58, 58, 58]);
        expect(lbas.waves.map(w => w.lost)).toEqual([20, 24, 36, 27]);
        expect(lbas.waves.map(w => w.damage)).toEqual([628, 565, 478, 885]);
        expect(lbas.sent).toBe(232);
        expect(lbas.lost).toBe(107);
        expect(lbas.damage).toBe(2556);
    });

    it('逐波帶各自的制空狀態（api_stage1.api_disp_seiku）', () => {
        // 面板的陸航 hover 要逐波講「這一波是優勢還是劣勢」，故制空狀態必須逐波留著，
        // 不能只留整場合計。61-4 節點55：前兩波劣勢(3)、後兩波喪失(4)。
        expect(analyze(lbasBattle.data).lbas!.waves.map(w => w.seiku)).toEqual([3, 3, 4, 4]);
    });

    it('雙方都沒出動艦載機的波次不報制空狀態（回 null，不照抄 api_disp_seiku）', () => {
        // 判準與主隊航空戰一致：兩軍機數合計為 0 就是沒有制空戰。這裡用手捏封包
        // ——真封包樣本的陸航波次都有敵機，湊不出這個邊界。
        const noAir = {
            api_f_nowhps: [40], api_f_maxhps: [40],
            api_e_nowhps: [90], api_e_maxhps: [90], api_ship_ke: [1501],
            api_air_base_attack: [{
                api_base_id: 1,
                api_stage1: { api_f_count: 0, api_f_lostcount: 0, api_e_count: 0, api_e_lostcount: 0, api_disp_seiku: 1 },
            }],
        };
        expect(analyze(noAir).lbas!.waves.map(w => w.seiku)).toEqual([null]);
    });

    it('沒有 api_air_base_attack 的節點回 null（不是 0/0/0）', () => {
        const plain = sample.battles.find((b: any) => !b.data?.api_air_base_attack);
        expect(analyze(plain.data).lbas).toBeNull();
    });

    it('傷害欄的小數先切捨再加總（6-5 ec_battle 實測有 0.1）', () => {
        const ec = load('6-5-ec_battle.json');
        const waves = ec.api_air_base_attack;
        expect(Array.isArray(waves)).toBe(true);
        const lbas = analyze(ec).lbas!;
        // 0.1 切捨為 0，故該格不貢獻傷害；總和仍等於各整數格之和。
        const expected = waves.reduce((sum: number, w: any) => sum
            + [...(w.api_stage3?.api_edam ?? []), ...(w.api_stage3_combined?.api_edam ?? [])]
                .reduce((n: number, v: number) => n + Math.max(0, Math.floor(v ?? 0)), 0), 0);
        expect(lbas.damage).toBe(expected);
    });

    it('封包沒帶 api_base_id 時記 0＝不可考，不猜是第幾基地', () => {
        const ec = load('6-5-ec_battle.json');
        expect(analyze(ec).lbas!.waves.every(w => w.baseId === 0)).toBe(true);
    });

    it('61-3 節點53：逐波敵機擊落與逐敵艦累計傷害／暴擊／擊沉與真封包一致', () => {
        const sample613 = load('61-3.json');
        const boss = sample613.battles.find((b: any) => b.node === 53);
        const view = analyzeBattle([boss.data, boss.yasen], { main: [], escort: [] });
        const lbas = view.lbas!;
        expect(lbas.waves.map(w => [w.enemyLost, w.enemyPlanes])).toEqual([
            [96, 466], [73, 370], [73, 297], [74, 224],
        ]);
        expect(lbas.targets.main).toEqual([
            { damage: 0, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
            { damage: 90, crit: false, sunk: false },
            { damage: 50, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
        ]);
        // 隨伴 1–4 號艦在陸航階段結束時 HP 均歸零，4 號艦另有 wave 1 api_ecl_flag=1 暴擊；
        // 後續夜戰造成的擊沉不得混進陸航擊沉。
        expect(lbas.targets.escort).toEqual([
            { damage: 181, crit: false, sunk: true },
            { damage: 162, crit: false, sunk: true },
            { damage: 83, crit: false, sunk: true },
            { damage: 106, crit: true, sunk: true },
            { damage: 0, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
        ]);
        const targetSum = [...lbas.targets.main, ...lbas.targets.escort].reduce((n, t) => n + t.damage, 0);
        expect(targetSum).toBe(lbas.damage);
    });

    it('sortieLbasHoverHtml：輸出波次欄、艦位編號、敵艦雙欄與無基地編號回退文案', () => {
        const ec = load('6-5-ec_battle.json');
        const view = analyze(ec);
        setLang('zh-TW');
        const htmlZh = sortieLbasHoverHtml(view.lbas!, {
            main: view.lbas!.targets.main.map((t, i) => ({ name: `主${i + 1}`, ...t })),
            escort: view.lbas!.targets.escort.map((t, i) => ({ name: `隨${i + 1}`, ...t })),
        });
        expect(htmlZh).toContain('<span class="wave">1</span>');
        expect(htmlZh).toContain('<span class="base zero">—</span>');
        expect(htmlZh).toContain('<span class="sd-hit">68</span><span class="sd-tot">/277</span>');
        expect(htmlZh).toContain('<span class="s-tac-pos">1</span>');
        expect(htmlZh).toContain('title="隨1"');
        expect(htmlZh).toContain('s-tac-grid two-col');
        expect(htmlZh).toContain('−177');
        setLang('en');
        const htmlEn = sortieLbasHoverHtml(view.lbas!, {
            main: view.lbas!.targets.main.map((t, i) => ({ name: `M${i + 1}`, ...t })),
            escort: [],
        });
        expect(htmlEn).toContain('<span class="wave">1</span>');
        expect(htmlEn).toContain('s-tac-grid one-col');
        setLang('ja');
    });
});

describe('支援艦隊戰果彙總', () => {
    /** 樣本中每個帶 api_support_info 的節點 → 期望值（由原始封包逐格切捨加總算出）。 */
    const cases: { file: string; node: number; kind: 'air' | 'shelling' | 'torpedo' | 'asw'; deckId: number; damage: number }[] = [
        { file: '61-3.json', node: 25, kind: 'shelling', deckId: 3, damage: 103 },
        { file: '61-3.json', node: 51, kind: 'shelling', deckId: 3, damage: 186 },
        // 決戰支援出動了但一發沒中：0 是事實，不是「沒有支援」——故仍要有 support 物件。
        { file: '61-3.json', node: 53, kind: 'shelling', deckId: 4, damage: 0 },
        { file: '61-5-jibun-rengou-node52.json', node: 1, kind: 'asw', deckId: 4, damage: 135 },
        { file: '61-5-jibun-rengou-node52.json', node: 15, kind: 'air', deckId: 4, damage: 36 },
        { file: '61-5-jibun-rengou-node52.json', node: 55, kind: 'shelling', deckId: 3, damage: 452 },
    ];

    for (const c of cases) {
        it(`${c.file} 節點${c.node}：${c.kind} 第${c.deckId}艦隊 傷害${c.damage}`, () => {
            const battle = load(c.file).battles.find((b: any) => b.node === c.node);
            const support = analyze(battle.data).support!;
            expect(support).not.toBeNull();
            expect(support.kind).toBe(c.kind);
            expect(support.deckId).toBe(c.deckId);
            expect(support.damage).toBe(c.damage);
            // api_ship_id 是艦實例 id，原樣保留（反查名稱是呼叫端的事）
            expect(support.shipIds).toHaveLength(6);
        });
    }

    it('沒有 api_support_info 的節點回 null', () => {
        const plain = load('61-3.json').battles.find((b: any) => !b.data?.api_support_info);
        expect(analyze(plain.data).support).toBeNull();
    });

    it('砲擊支援依敵艦隊位置對應名稱所需的索引，並保留命中／暴擊判定', () => {
        const combined = load('61-5-jibun-rengou-node52.json').battles.find((b: any) => b.node === 55);
        const phase = analyze(combined.data).timeline!.phases.find(p => p.kind === 'supportShell')!;
        expect(phase.events.map(event => ({
            defenderIndex: event.defenderIndex, damage: event.damage, critical: event.critical,
        }))).toEqual([
            { defenderIndex: 7, damage: 123, critical: false },
            { defenderIndex: 8, damage: 329, critical: true },
        ]);
        expect(phase.events.every(event => event.beforeHp !== null && event.afterHp !== null)).toBe(true);
    });

    it('敵單艦隊支援封包 0 起算：6 艘敵艦時第 0 格為 0 不是佔位', () => {
        const single = load('61-3.json').battles.find((b: any) => b.node === 25);
        const phase = analyze(single.data).timeline!.phases.find(p => p.kind === 'supportShell')!;
        expect(phase.events.map(event => [event.defenderIndex, event.damage])).toEqual([[1, 103]]);
        // 61-3 第 51 戰：175 打在 2 號艦（160 HP）而擊沉，旗艦不受支援傷害。
        const node51 = load('61-3.json').battles.find((b: any) => b.node === 51);
        const phase51 = analyze(node51.data).timeline!.phases.find(p => p.kind === 'supportShell')!;
        expect(phase51.events.map(event => [event.defenderIndex, event.damage])).toEqual([[1, 175], [2, 11]]);
    });

    it('支援戰果彙總：砲擊聯合逐艦暴擊擊沉與航空對潛出擊損失與真封包一致', () => {
        const s615 = load('61-5-jibun-rengou-node52.json');
        const boss = s615.battles.find((b: any) => b.node === 55);
        const bossSupport = analyze(boss.data).support!;
        expect(bossSupport.air).toBeUndefined();
        expect(bossSupport.targets.main.every(t => t.damage === 0)).toBe(true);
        expect(bossSupport.targets.escort).toEqual([
            { damage: 0, crit: false, sunk: false },
            { damage: 123, crit: false, sunk: true },
            { damage: 329, crit: true, sunk: true },
            { damage: 0, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
        ]);

        const asw = s615.battles.find((b: any) => b.node === 1);
        const aswSupport = analyze(asw.data).support!;
        expect(aswSupport.air).toEqual({ sent: 260, lost: 2, enemyPlanes: 0, enemyLost: 0 });
        expect(aswSupport.targets.main).toEqual([
            { damage: 3, crit: false, sunk: false },
            { damage: 0, crit: false, sunk: false },
            { damage: 90, crit: true, sunk: true },
            { damage: 42, crit: false, sunk: false },
        ]);

        setLang('zh-TW');
        const html = sortieSupportHoverHtml(aswSupport, ['艦A', '艦B'], {
            main: aswSupport.targets.main.map((t, i) => ({ name: `敵${i + 1}`, ...t })),
            escort: [],
        });
        expect(html).toContain('對潛支援');
        expect(html).toContain('出擊 260 機');
        expect(html).toContain('−90★');
        setLang('ja');
    });

    it('同節點日夜雙支援：各自歸屬所屬艦隊，且不把後續本隊砲擊擊沉誤算給支援', () => {
        const view = analyzeBattle([
            {
                api_f_nowhps: [60, 60], api_f_maxhps: [60, 60],
                api_e_nowhps: [20, 30], api_e_maxhps: [20, 30],
                api_ship_ke: [1501, 1502],
                api_support_flag: 2,
                api_support_info: {
                    api_support_airatack: null,
                    api_support_hourai: {
                        api_deck_id: 3, api_ship_id: [101, 102],
                        api_cl_list: [1, 0], api_damage: [7, 0],
                    },
                },
                api_hougeki1: {
                    api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]],
                    api_damage: [[25]], api_cl_list: [[1]],
                },
            },
            {
                api_f_nowhps: [60, 60], api_f_maxhps: [60, 60],
                api_e_nowhps: [0, 30], api_e_maxhps: [20, 30],
                api_ship_ke: [1501, 1502],
                api_n_support_flag: 2,
                api_n_support_info: {
                    api_support_airatack: null,
                    api_support_hourai: {
                        api_deck_id: 4, api_ship_id: [201, 202],
                        api_cl_list: [0, 2], api_damage: [0, 9],
                    },
                },
            },
        ], { main: [], escort: [] });
        const sup = view.support!;
        expect(sup.damage).toBe(16);
        // 敵 1 號艦是後續本隊砲擊擊沉，不是日間支援擊沉，兩處都不得標 sunk: true。
        expect(sup.targets.main).toEqual([
            { damage: 7, crit: false, sunk: false },
            { damage: 9, crit: true, sunk: false },
        ]);
        expect(sup.waves).toHaveLength(2);
        expect(sup.waves![0]).toMatchObject({
            phase: 'day', deckId: 3, damage: 7, shipIds: [101, 102],
            targets: { main: [{ damage: 7, crit: false, sunk: false }, { damage: 0, crit: false, sunk: false }], escort: [] },
        });
        expect(sup.waves![1]).toMatchObject({
            phase: 'night', deckId: 4, damage: 9, shipIds: [201, 202],
            targets: { main: [{ damage: 0, crit: false, sunk: false }, { damage: 9, crit: true, sunk: false }], escort: [] },
        });

        setLang('zh-TW');
        const html = sortieSupportHoverHtml(
            sup,
            ['日艦1', '日艦2'],
            { main: [{ name: '敵1', ...sup.targets.main[0] }, { name: '敵2', ...sup.targets.main[1] }], escort: [] },
            sup.waves!.map(w => ({
                phase: w.phase, kind: w.kind, deckId: w.deckId, damage: w.damage,
                shipNames: w.deckId === 3 ? ['日艦1', '日艦2'] : ['夜艦1', '夜艦2'],
                enemies: { main: w.targets.main.map((t, i) => ({ name: `敵${i + 1}`, ...t })), escort: [] },
            })),
        );
        expect(html).toContain('日間・砲擊支援');
        expect(html).toContain('第3艦隊');
        expect(html).toContain('夜間・砲擊支援');
        expect(html).toContain('第4艦隊');
        expect(html).not.toContain('s-tac-row sunk');
        // 多批支援的按鈕讀屏名稱只念總傷，不把兩批合計歸給第 3 艦隊。
        expect(sortieSupportAriaLabel(sup, ['日艦1', '日艦2'])).toBe('支援艦隊，總傷 16');
        setLang('en');
        expect(sortieSupportAriaLabel(sup, ['Ship1'])).toBe('Support fleet, total damage 16');
        setLang('ja');
        expect(sortieSupportAriaLabel(sup, ['艦1'])).toBe('支援艦隊、合計与ダメージ 16');
    });

    it('友軍戰果彙總：61-5 Boss 夜戰的照明彈、逐艦輸出與敵艦傷害／暴擊與真封包一致', () => {
        const s615 = load('61-5-jibun-rengou-node52.json');
        const boss = s615.battles.find((b: any) => b.node === 55);
        const view = analyzeBattle([boss.data, boss.yasen], { main: [], escort: [] });
        const fr = view.friendly!;
        expect(fr).not.toBeNull();
        expect(fr.starShell).toBe(true);
        expect(fr.targetFleet).toBe('main');
        expect(fr.damage).toBe(995);
        expect(fr.ships).toEqual([
            { mst: 546, damage: 81, crit: false },
            { mst: 955, damage: 283, crit: true },
            { mst: 981, damage: 177, crit: true },
            { mst: 688, damage: 115, crit: false },
            { mst: 118, damage: 339, crit: false },
        ]);
        expect(fr.targets.main.map(t => ({ damage: t.damage, crit: t.crit }))).toEqual([
            { damage: 0, crit: false },
            { damage: 292, crit: true },
            { damage: 0, crit: false },
            { damage: 283, crit: true },
            { damage: 0, crit: false },
            { damage: 420, crit: false },
        ]);
        setLang('zh-TW');
        const html = sortieFriendlyHoverHtml(
            fr,
            fr.ships.map(s => ({ name: `#${s.mst}`, damage: s.damage, crit: s.crit })),
            fr.targets.main.map((t, i) => ({ name: `敵${i + 1}`, ...t })),
        );
        expect(html).toContain('照明彈');
        expect(html).toContain('友軍輸出');
        expect(html).toContain('敵主隊承傷');
        expect(html).toContain('283★');
        expect(html).toContain('−292★');
        expect(html).toContain('data-tac-close');
        setLang('ja');
    });

    it('友軍目標艦隊不明（敵聯合缺 api_active_deck）：保留總傷與友軍輸出，不把承傷硬歸給敵主隊', () => {
        const s615 = load('61-5-jibun-rengou-node52.json');
        const boss = s615.battles.find((b: any) => b.node === 55);
        const yasenWithoutActive = { ...boss.yasen };
        delete yasenWithoutActive.api_active_deck;
        const view = analyzeBattle([boss.data, yasenWithoutActive], { main: [], escort: [] });
        expect(view.nightTarget).toBe('unknown');
        expect(view.rank).toBe('?');
        expect(view.unattributedEnemyDamage).toBeGreaterThanOrEqual(995);
        const frPhase = view.timeline!.phases.find(p => p.kind === 'friendlyShelling')!;
        expect(frPhase.enemyDamage).toBe(995);
        expect(frPhase.events.filter(e => e.attackerSide === 'friendly').every(
            e => e.defenderIndex === null && e.beforeHp === null && e.afterHp === null && !e.sunk,
        )).toBe(true);
        const fr = view.friendly!;
        expect(fr).not.toBeNull();
        expect(fr.targetFleet).toBe('unknown');
        expect(fr.damage).toBe(995);
        expect(fr.ships.map(s => s.damage)).toEqual([81, 283, 177, 115, 339]);
        expect(fr.targets.main.every(t => t.damage === 0 && !t.crit && !t.sunk)).toBe(true);
        expect(fr.targets.escort.every(t => t.damage === 0 && !t.crit && !t.sunk)).toBe(true);

        setLang('zh-TW');
        const html = sortieFriendlyHoverHtml(
            fr,
            fr.ships.map(s => ({ name: `#${s.mst}`, damage: s.damage, crit: s.crit })),
            fr.targets.main.map((t, i) => ({ name: `敵${i + 1}`, ...t })),
        );
        expect(html).toContain('s-tac-grid one-col');
        expect(html).toContain('友軍輸出');
        expect(html).toContain('敵方目標艦隊未明');
        expect(html).not.toContain('敵主隊承傷');
        expect(html).not.toContain('敵隨伴承傷');
        setLang('ja');
    });

    it('友軍目標不明時不誤扣敵主隊 HP、保留未歸因傷害並將預測評級標為未確認', () => {
        const makePacket = (activeDeck?: number[]) => ({
            api_f_nowhps: [40], api_f_maxhps: [40],
            api_e_nowhps: [11], api_e_maxhps: [11], api_ship_ke: [1501],
            api_e_nowhps_combined: [15], api_e_maxhps_combined: [15], api_ship_ke_combined: [1502],
            ...(activeDeck ? { api_active_deck: activeDeck } : {}),
            api_friendly_info: { api_ship_id: [546] },
            api_friendly_battle: {
                api_hougeki: {
                    api_at_eflag: [0], api_at_list: [0],
                    api_df_list: [[0]], api_damage: [[12]], api_cl_list: [[1]],
                },
            },
        });
        // 有 api_active_deck=[1, 2] 確認打隨伴：敵主隊維持 11、隨伴降到 3、預測 B 勝。
        const confirmed = analyzeBattle([makePacket([1, 2])], { main: [], escort: [] });
        expect(confirmed.resultFleets!.enemyMain[0].hp).toBe(11);
        expect(confirmed.resultFleets!.enemyEscort[0].hp).toBe(3);
        expect(confirmed.rank).toBe('B');
        expect(confirmed.unattributedEnemyDamage).toBeUndefined();

        // 移除 api_active_deck：敵主隊與隨伴 HP 皆維持戰前值，保留 12 點未歸因傷害，評級標為 '?'。
        const unknown = analyzeBattle([makePacket()], { main: [], escort: [] });
        expect(unknown.resultFleets!.enemyMain[0].hp).toBe(11);
        expect(unknown.resultFleets!.enemyEscort[0].hp).toBe(15);
        expect(unknown.unattributedEnemyDamage).toBe(12);
        expect(unknown.rank).toBe('?');
        expect(unknown.friendly!.damage).toBe(12);
        expect(unknown.friendly!.ships).toEqual([{ mst: 546, damage: 12, crit: false }]);
        const phase = unknown.timeline!.phases.find(p => p.kind === 'friendlyShelling')!;
        expect(phase.enemyDamage).toBe(12);
        expect(phase.events[0]).toMatchObject({
            attackerSide: 'friendly', attackerIndex: 0,
            defenderSide: 'enemy', defenderIndex: null,
            damage: 12, beforeHp: null, afterHp: null, sunk: false,
        });
    });

    it('僅有 api_friendly_battle 而缺 api_friendly_info：仍判定友軍抵達、保留總傷並標示編成不可考', () => {
        const s615 = load('61-5-jibun-rengou-node52.json');
        const boss = s615.battles.find((b: any) => b.node === 55);
        const yasenBattleOnly = { ...boss.yasen };
        delete yasenBattleOnly.api_friendly_info;
        const view = analyzeBattle([boss.data, yasenBattleOnly], { main: [], escort: [] });
        expect(view.friendlyFleetIds).toBeNull();
        const fr = view.friendly!;
        expect(fr).not.toBeNull();
        expect(fr.damage).toBe(995);
        expect(fr.starShell).toBe(true);
        expect(fr.ships).toEqual([]);
        expect(fr.targetFleet).toBe('main');

        setLang('zh-TW');
        const htmlZh = sortieFriendlyHoverHtml(
            fr,
            [],
            fr.targets.main.map((t, i) => ({ name: `敵${i + 1}`, ...t })),
        );
        expect(htmlZh).toContain('編成不可考');
        expect(htmlZh).toContain('<b class="dmg">995</b>');
        expect(htmlZh).toContain('敵主隊承傷');
        setLang('en');
        expect(sortieFriendlyHoverHtml(fr, [], [])).toContain('Roster unknown');
        setLang('ja');
        expect(sortieFriendlyHoverHtml(fr, [], [])).toContain('編成不明');
    });

    it('僅有 api_friendly_info 而缺 api_friendly_battle：保留友軍名單，不產出全員 0 傷的戰果卡', () => {
        const s615 = load('61-5-jibun-rengou-node52.json');
        const boss = s615.battles.find((b: any) => b.node === 55);
        const yasenInfoOnly = { ...boss.yasen };
        delete yasenInfoOnly.api_friendly_battle;
        const view = analyzeBattle([boss.data, yasenInfoOnly], { main: [], escort: [] });
        expect(view.friendlyFleetIds).toEqual([546, 955, 981, 688, 118]);
        expect(view.friendly).toBeNull();
    });
});

describe('交戰記錄時間線', () => {
    it('依官方階段欄位區分基地噴式、空母噴式與一般基地航空隊順序', () => {
        const packet = {
            api_f_nowhps: [100], api_f_maxhps: [100],
            api_e_nowhps: [100], api_e_maxhps: [100],
            api_ship_ke: [1501],
            api_air_base_injection: {
                api_stage3: { api_edam: [11] },
            },
            api_injection_kouku: {
                api_stage3: { api_edam: [13] },
            },
            api_air_base_attack: [{
                api_base_id: 1,
                api_stage1: { api_f_count: 18, api_f_lostcount: 0, api_e_count: 0, api_e_lostcount: 0 },
                api_stage3: { api_edam: [17] },
            }],
        };
        const view = analyzeBattle([packet], { main: [], escort: [] });
        expect(view.timeline!.phases.map(phase => phase.kind)).toEqual([
            'jetBase', 'jet', 'landBase',
        ]);
        expect(view.timeline!.phases.map(phase => phase.events[0]?.kind)).toEqual([
            'landBase', 'air', 'landBase',
        ]);
        expect(view.timeline!.phases.map(phase => phase.enemyDamage)).toEqual([11, 13, 17]);
        // 基地噴式強襲獨立列在陸航卡波次中並計入總傷與逐艦傷害（11 + 17 = 28）。
        expect(view.lbas).not.toBeNull();
        expect(view.lbas!.damage).toBe(28);
        expect(view.lbas!.waves).toHaveLength(2);
        expect(view.lbas!.waves[0]).toMatchObject({ jet: true, damage: 11 });
        expect(view.lbas!.waves[1]).toMatchObject({ baseId: 1, sent: 18, damage: 17 });
        expect(view.lbas!.targets.main[0]).toEqual({ damage: 28, crit: false, sunk: false });

        setLang('zh-TW');
        const htmlZh = sortieLbasHoverHtml(view.lbas!, {
            main: [{ name: '敵1', ...view.lbas!.targets.main[0] }],
            escort: [],
        });
        expect(htmlZh).toContain('<span class="wave">—</span>');
        expect(htmlZh).toContain('>噴式</span>');
        expect(htmlZh).toContain('<span class="wave">1</span>');
        expect(htmlZh).toContain('<b class="dmg">28</b>');
        setLang('en');
        const htmlEn = sortieLbasHoverHtml(view.lbas!, {
            main: [{ name: 'E1', ...view.lbas!.targets.main[0] }],
            escort: [],
        });
        expect(htmlEn).toContain('>Jet</span>');
        setLang('ja');
    });

    it('僅有基地噴式強襲（無一般波次）時仍輸出 BattleLbasView，不誤判為未出擊', () => {
        const packet = {
            api_f_nowhps: [100], api_f_maxhps: [100],
            api_e_nowhps: [20], api_e_maxhps: [20],
            api_ship_ke: [1501],
            api_air_base_injection: {
                api_stage1: { api_f_count: 12, api_f_lostcount: 1, api_e_count: 10, api_e_lostcount: 4 },
                api_stage2: { api_f_lostcount: 2, api_e_lostcount: 0 },
                api_stage3: { api_edam: [20], api_ecl_flag: [1] },
            },
        };
        const view = analyzeBattle([packet], { main: [], escort: [] });
        expect(view.lbas).not.toBeNull();
        expect(view.lbas!.sent).toBe(12);
        expect(view.lbas!.lost).toBe(3);
        expect(view.lbas!.damage).toBe(20);
        expect(view.lbas!.waves).toEqual([{
            jet: true, baseId: 0, sent: 12, lost: 3, enemyPlanes: 10, enemyLost: 4, damage: 20, seiku: null,
        }]);
        expect(view.lbas!.targets.main).toEqual([{ damage: 20, crit: true, sunk: true }]);
    });

    it('GameState.battleEngagementId：同場夜戰接續與結算維持同一識別值，開幕夜戰／夜轉日／下一場換新識別值', () => {
        const st = new GameState();
        const baseBattle = {
            api_deck_id: 1,
            api_f_nowhps: [40], api_f_maxhps: [40],
            api_e_nowhps: [50], api_e_maxhps: [50],
            api_ship_ke: [1501],
        };
        expect(st.battleEngagementId()).toBeNull();
        st.applyEvent('api_req_sortie/battle', baseBattle, undefined, 1);
        const dayId = st.battleEngagementId();
        expect(dayId).not.toBeNull();

        // 同一節點的夜戰接續與結算必須沿用同一識別值，面板才不會關掉已展開的陸航卡。
        st.applyEvent('api_req_battle_midnight/battle', baseBattle, undefined, 2);
        expect(st.battleEngagementId()).toBe(dayId);
        st.applyEvent('api_req_sortie/battleresult', { api_win_rank: 'S' }, undefined, 3);
        expect(st.battleEngagementId()).toBe(dayId);

        // 開幕夜戰點（sp_midnight）是新交戰，必須換新識別值。
        st.applyEvent('api_req_battle_midnight/sp_midnight', baseBattle, undefined, 4);
        const spNightId = st.battleEngagementId();
        expect(spNightId).not.toBeNull();
        expect(spNightId).not.toBe(dayId);

        // 夜轉日也是新交戰。
        st.applyEvent('api_req_combined_battle/night_to_day', baseBattle, undefined, 5);
        const ntdId = st.battleEngagementId();
        expect(ntdId).not.toBeNull();
        expect(ntdId).not.toBe(spNightId);

        // 換場（下一則晝戰）必須換新識別值，避免舊畫面的滑入預覽被帶到下一場。
        st.applyEvent('api_req_sortie/battle', baseBattle, undefined, 6);
        const nextDayId = st.battleEngagementId();
        expect(nextDayId).not.toBeNull();
        expect(nextDayId).not.toBe(ntdId);

        // 新出擊開始（尚未開戰）時為 null。
        st.applyEvent('api_req_map/start', { api_maparea_id: 1, api_mapinfo_no: 1, api_no: 1, api_event_id: 4 }, { api_deck_id: '1' }, 7);
        expect(st.battleEngagementId()).toBeNull();
    });

    it('用開幕雷擊的攻擊者／目標陣列還原聯合艦隊隨伴艦，不再只顯示受擊總表', () => {
        const packet = {
            api_f_nowhps: [100, 100, 100, 100, 100, 100],
            api_f_maxhps: [100, 100, 100, 100, 100, 100],
            api_f_nowhps_combined: [100, 100, 100, 100, 100, 100],
            api_f_maxhps_combined: [100, 100, 100, 100, 100, 100],
            api_e_nowhps: [300, 300, 300, 300],
            api_e_maxhps: [300, 300, 300, 300],
            api_opening_atack: {
                // E2_Boss.json 的實際形狀：第 11 格（0-based）是我方隨伴艦第 5 格。
                api_frai_list_items: [null, null, null, null, null, null, null, null, null, null, [3], null],
                api_fydam_list_items: [null, null, null, null, null, null, null, null, null, null, [131], null],
                api_fcl_list_items: [null, null, null, null, null, null, null, null, null, null, [1], null],
                api_erai_list_items: [null, null, null, null],
                api_eydam_list_items: [null, null, null, null],
                api_ecl_list_items: [null, null, null, null],
                api_fdam: [0, 0, 0, 0, 0, 0],
                api_edam: [0, 0, 0, 131],
            },
        };
        const view = analyzeBattle([packet], { main: [], escort: [] });
        const phase = view.timeline!.phases.find(item => item.kind === 'openingTorpedo')!;
        expect(phase.events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                attackerSide: 'player', attackerIndex: 10,
                defenderSide: 'enemy', defenderIndex: 3, damage: 131,
            }),
        ]));
        expect(phase.enemyDamage).toBe(131);
        expect(phase.events.some(event => event.attackerIndex === null)).toBe(false);
    });

    it('開幕雷擊保留封包明示的 0 傷害命中，不製造目標未提供列', () => {
        const packet = {
            api_f_nowhps: [100], api_f_maxhps: [100],
            api_e_nowhps: [100], api_e_maxhps: [100],
            api_opening_atack: {
                api_frai: [0], api_fydam: [0], api_fcl: [1],
                api_erai: [-1], api_eydam: [0], api_ecl: [0],
                api_fdam: [0], api_edam: [0],
            },
        };
        const view = analyzeBattle([packet], { main: [], escort: [] });
        const phase = view.timeline!.phases.find(item => item.kind === 'openingTorpedo')!;
        expect(phase.events).toHaveLength(1);
        expect(phase.events[0]).toMatchObject({
            attackerIndex: 0, defenderIndex: 0, damage: 0,
        });
    });

    it('沿用同一套傷害解析，留下陸航／支援／砲雷擊階段與 HP 快照', () => {
        const sample = load('61-3.json');
        const node = sample.battles.find((b: any) => b.node === 53);
        const view = analyzeBattle([node.data, node.yasen], { main: [], escort: [] });
        expect(view.timeline).toBeDefined();
        expect(view.timeline!.initial.enemyMain).toHaveLength(6);
        expect(view.timeline!.phases.map(phase => phase.kind)).toEqual(expect.arrayContaining([
            'landBase', 'supportShell', 'shelling1', 'torpedo', 'nightShelling',
        ]));
        const shelling = view.timeline!.phases.find(phase => phase.kind === 'shelling1')!;
        expect(shelling.events.length).toBeGreaterThan(0);
        expect(shelling.events.some(event => event.kind === 'ship' && event.attackerIndex !== null)).toBe(true);
        expect(shelling.events.some(event => event.damage > 0 && event.beforeHp !== null && event.afterHp !== null)).toBe(true);
        const last = view.timeline!.phases.at(-1)!;
        expect(last.enemyDamage).toBeGreaterThanOrEqual(0);
        expect(last.playerMain.map(ship => ship?.hp ?? 0)).toEqual(
            view.resultFleets!.playerMain.map(ship => ship.hp),
        );
    });

    it('保留特殊砲擊／夜戰 CI 的攻擊代碼與裝備，且忽略 -1 填充欄位', () => {
        const sample = load('61-5-jibun-rengou-node52.json');
        const node = sample.battles.find((b: any) => b.node === 55);
        const view = analyzeBattle([node.data, node.yasen], { main: [], escort: [] });
        expect(view.nightEffects).toMatchObject({ nightRecon: true }); // yasen 的 api_touch_plane[0] = 469
        const daySpecial = view.timeline!.phases.find(phase => phase.kind === 'shelling1')!;
        expect(daySpecial.events.slice(0, 3).map(event => ({
            attackerIndex: event.attackerIndex,
            defenderIndex: event.defenderIndex,
            damage: event.damage,
            attackType: event.attackType,
            specialType: event.specialType,
        }))).toEqual([
            { attackerIndex: 0, defenderIndex: 4, damage: 1152, attackType: 401, specialType: null },
            { attackerIndex: 0, defenderIndex: 2, damage: 804, attackType: 401, specialType: null },
            { attackerIndex: 0, defenderIndex: 0, damage: 412, attackType: 401, specialType: null },
        ]);

        const night = view.timeline!.phases.find(phase => phase.kind === 'nightShelling')!;
        const torpedoLookout = night.events.filter(event => event.specialType === 9);
        expect(torpedoLookout.map(event => ({
            defenderIndex: event.defenderIndex,
            damage: event.damage,
            attackSlots: event.attackSlots,
        }))).toEqual([
            { defenderIndex: 3, damage: 369, attackSlots: [179, 285, 412] },
        ]);
        expect(torpedoLookout.every(event => event.attackerIndex === 11)).toBe(true);

        const radarSample = load('61-4.json');
        const radarNode = radarSample.battles.find((b: any) => b.node === 55);
        const radarView = analyzeBattle([radarNode.data, radarNode.yasen], { main: [], escort: [] });
        const mainTorpedoRadar = radarView.timeline!.phases
            .find(phase => phase.kind === 'nightShelling')!.events
            .filter(event => event.specialType === 7);
        expect(mainTorpedoRadar[0]).toMatchObject({
            attackerIndex: 3, defenderIndex: 0, damage: 209, attackSlots: [366, 286, 506],
        });
    });

    it('夜戰只標記封包明示或出擊快照可確認的夜戰裝備發動', () => {
        const packet = {
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [30], api_e_maxhps: [30],
            api_flare_pos: [0, -1], api_touch_plane: [102, -1],
            api_hougeki: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]],
                api_damage: [[3]], api_si_list: [[74]],
            },
        };
        const view = analyzeBattle([packet], { main: [], escort: [] }, {
            playerGearIds: { main: [[101, 102, 74]], escort: [] },
        });
        expect(view.nightEffects).toEqual({ starShell: true, nightRecon: true, searchlight: true });

        const noEffect = analyzeBattle([{
            ...packet,
            api_flare_pos: [-1, -1], api_touch_plane: [471, -1],
            api_hougeki: { ...packet.api_hougeki, api_si_list: [[122]] },
        }], { main: [], escort: [] }, {
            playerGearIds: { main: [[122]], escort: [] },
        });
        // 夜戰封包已明示正的 api_touch_plane[0]；即使本機尚未載入該裝備 master，
        // 仍應沿用 KC3Kai 的「已觸接」事實。
        expect(noEffect.nightEffects).toEqual({ starShell: false, nightRecon: true, searchlight: false });

        // 新夜偵不應被固定 master id 名單擋掉；正的 api_touch_plane 即可亮燈。
        const dynamicNightRecon = analyzeBattle([{
            ...packet,
            api_flare_pos: [-1, -1], api_touch_plane: [471, -1],
            api_hougeki: { ...packet.api_hougeki, api_si_list: [[122]] },
        }], { main: [], escort: [] }, {
            playerGearIds: { main: [[471]], escort: [] },
        });
        expect(dynamicNightRecon.nightEffects?.nightRecon).toBe(true);

        const taihaSearchlight = analyzeBattle([{
            ...packet,
            api_f_nowhps: [1], api_flare_pos: [-1, -1], api_touch_plane: [471, -1],
            api_hougeki: { ...packet.api_hougeki, api_si_list: [[74]] },
        }], { main: [], escort: [] });
        expect(taihaSearchlight.nightEffects?.searchlight).toBe(false);

        const striking = analyzeBattle([{
            ...packet,
            api_f_nowhps: [20, 20, 20, 20, 20, 20, 20],
            api_f_maxhps: [20, 20, 20, 20, 20, 20, 20],
            api_flare_pos: [6, -1],
        }], { main: [], escort: [] }, {
            playerGearIds: {
                main: [[], [], [], [], [], [], [101, 102, 74]], escort: [],
            },
        });
        expect(striking.nightEffects?.starShell).toBe(true);
    });

    it('讀取 KC3Kai phaseParserMap 對應的 api_n_* 夜戰欄位與夜戰支援', () => {
        const packet = {
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [30], api_e_maxhps: [30], api_ship_ke: [1501],
            api_n_support_flag: 2,
            api_n_support_info: {
                api_support_airatack: null,
                api_support_hourai: { api_deck_id: 4, api_ship_id: [101], api_damage: [7] },
            },
            api_n_hougeki1: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]],
                api_damage: [[5]], api_si_list: [[74]],
            },
            api_flare_pos: [0, -1], api_touch_plane: [102, -1],
        };
        const view = analyzeBattle([packet], { main: [], escort: [] }, {
            playerGearIds: { main: [[101, 102, 74]], escort: [] },
        });
        expect(view.nightObserved).toBe(true);
        expect(view.nightTarget).toBe('main');
        expect(view.nightTouchPlane).toBe(102);
        expect(view.nightEffects).toEqual({ starShell: true, nightRecon: true, searchlight: true });
        expect(view.support).toMatchObject({ kind: 'shelling', damage: 7 });
        expect(view.timeline!.phases.map(phase => phase.kind)).toEqual(['supportShell', 'nightShelling']);
    });

    it('連合艦隊夜戰依 api_active_deck[1] 把敵方局部索引對到隨伴艦隊', () => {
        const packet = {
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [30], api_e_maxhps: [30], api_ship_ke: [1501],
            api_e_nowhps_combined: [40], api_e_maxhps_combined: [40],
            api_ship_ke_combined: [1502], api_active_deck: [1, 2],
            api_hougeki: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]],
                api_damage: [[5]],
            },
        };
        const view = analyzeBattle([packet], { main: [], escort: [] });
        expect(view.nightTarget).toBe('escort');
        const phase = view.timeline!.phases.find(item => item.kind === 'nightShelling')!;
        expect(phase.events[0]).toMatchObject({ defenderSide: 'enemy', defenderIndex: 6, damage: 5 });
        expect(view.resultFleets!.enemyMain[0].hp).toBe(30);
        expect(view.resultFleets!.enemyEscort[0].hp).toBe(35);
    });

    it('日戰尚未收到夜戰封包時，比照 KC3Kai 分數規則預測敵方夜戰隊伍', () => {
        const escortPrediction = analyzeBattle([{
            api_midnight_flag: 1,
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [20], api_e_maxhps: [20],
            api_e_nowhps_combined: [10, 10], api_e_maxhps_combined: [10, 10],
            api_ship_ke_combined: [1502, 1503],
            api_hougeki1: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]], api_damage: [[20]],
            },
        }], { main: [], escort: [] });
        expect(escortPrediction.nightObserved).toBe(false);
        expect(escortPrediction.nightTarget).toBe('escort');
        expect(escortPrediction.nightTargetEstimated).toBe(true);

        const mainPrediction = analyzeBattle([{
            api_midnight_flag: 1,
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [20], api_e_maxhps: [20],
            api_e_nowhps_combined: [10, 3], api_e_maxhps_combined: [10, 10],
            api_ship_ke_combined: [1502, 1503],
        }], { main: [], escort: [] });
        expect(mainPrediction.nightTarget).toBe('main');
        expect(mainPrediction.nightTargetEstimated).toBe(true);

        const singleFleet = analyzeBattle([{
            api_midnight_flag: 1,
            api_f_nowhps: [20], api_f_maxhps: [20],
            api_e_nowhps: [20], api_e_maxhps: [20],
            api_ship_ke: [1501],
        }], { main: [], escort: [] });
        expect(singleFleet.nightTarget).toBe('main');
        expect(singleFleet.nightTargetEstimated).toBeUndefined();
    });

    it('敵方隨伴只在同節點後續封包出現時，日戰仍能預測夜戰目標', () => {
        const splitContext = analyzeBattle([
            {
                api_midnight_flag: 1,
                api_f_nowhps: [20], api_f_maxhps: [20],
                api_e_nowhps: [20], api_e_maxhps: [20],
                api_ship_ke: [1501],
            },
            {
                api_e_nowhps_combined: [10, 10], api_e_maxhps_combined: [10, 10],
                api_ship_ke_combined: [1502, 1503],
            },
        ], { main: [], escort: [] });
        expect(splitContext.enemyIdsEscort).toEqual([1502, 1503]);
        expect(splitContext.resultFleets?.enemyEscort).toHaveLength(2);
        expect(splitContext.nightObserved).toBe(false);
        expect(splitContext.nightTarget).toBe('escort');
        expect(splitContext.nightTargetEstimated).toBe(true);
    });
});

describe('敵艦詳細（等級／素質／裝備）', () => {
    // 61-3 節點53 是敵聯合，主隊與隨伴兩組平行陣列都在同一則封包裡，一次驗兩邊。
    const battle = load('61-3.json').battles.find((b: any) => b.node === 53).data;

    it('主隊與 api_ship_ke 同序、逐項對上真封包', () => {
        const { enemyIds, enemyDetail } = analyze(battle);
        expect(enemyIds).toEqual([2343, 1759, 1759, 1664, 2322, 2319]);
        expect(enemyDetail.main).toHaveLength(enemyIds.length);
        expect(enemyDetail.main[0].param).toEqual([360, 170, 105, 295]);
        expect(enemyDetail.main[0].slots).toEqual([1578, 1578, 1657, 1580, 1575]);
    });

    it('隨伴讀 *_combined，-1 空格不列入裝備', () => {
        const { enemyIdsEscort, enemyDetail } = analyze(battle);
        expect(enemyIdsEscort).toEqual([1862, 2051, 2051, 2051, 1623, 1623]);
        expect(enemyDetail.escort).toHaveLength(enemyIdsEscort.length);
        expect(enemyDetail.escort[0].param).toEqual([122, 98, 108, 108]);
        // 原始封包是 [1550, 1550, 1545, 1525, -1]
        expect(enemyDetail.escort[0].slots).toEqual([1550, 1550, 1545, 1525]);
    });

    it('欄位缺席時回可辨識的空值，不補猜測值', () => {
        // 只給敵艦 id，其餘平行陣列全缺。
        const { enemyDetail } = analyze({ api_ship_ke: [1501, 1502] });
        expect(enemyDetail.main).toEqual([
            { lv: 0, param: null, slots: [] },
            { lv: 0, param: null, slots: [] },
        ]);
        expect(enemyDetail.escort).toEqual([]);
    });

    it('api_ship_ke 中間有空格時，詳細仍對齊原始位置', () => {
        const { enemyIds, enemyDetail } = analyze({
            api_ship_ke: [1501, 0, 1503],
            api_eParam: [[10, 11, 12, 13], [0, 0, 0, 0], [30, 31, 32, 33]],
            api_eSlot: [[1], [2], [3]],
            api_ship_lv: [5, 6, 7],
        });
        expect(enemyIds).toEqual([1501, 1503]);
        // 第二艘取的是原始 index 2 那格，不是過濾後的 index 1
        expect(enemyDetail.main[1]).toEqual({ lv: 7, param: [30, 31, 32, 33], slots: [3] });
    });
});

describe('戰鬥階段順序與評級的邊界修正', () => {
    it('61-3 節點51：支援砲擊只打到敵 1、2 號位，絕不落在 0 號位', () => {
        const node51 = load('61-3.json').battles.find((b: any) => b.node === 51);
        const phase = analyze(node51.data).timeline!.phases.find(p => p.kind === 'supportShell')!;
        const indexes = phase.events.map(event => event.defenderIndex);
        expect(indexes).toEqual([1, 2]);
        expect(indexes).not.toContain(0);
        expect(phase.events.map(event => event.damage)).toEqual([175, 11]);
    });

    it('日戰砲雷階段依封包鍵序：61-3 節點25 的雷擊夾在 shelling1 與 shelling2 之間', () => {
        const node25 = load('61-3.json').battles.find((b: any) => b.node === 25);
        const kinds = analyze(node25.data).timeline!.phases.map(p => p.kind);
        const shelling1 = kinds.indexOf('shelling1');
        const torpedo = kinds.indexOf('torpedo');
        const shelling2 = kinds.indexOf('shelling2');
        expect(shelling1).toBeGreaterThanOrEqual(0);
        expect(torpedo).toBeGreaterThan(shelling1);
        expect(shelling2).toBeGreaterThan(torpedo);
    });

    it('夜轉日：nightShelling 記在日戰 shelling1 之前', () => {
        const packet = {
            api_f_nowhps: [50], api_f_maxhps: [50],
            api_e_nowhps: [60], api_e_maxhps: [60], api_ship_ke: [1501],
            // 刻意把日戰鍵放在夜戰鍵前面，確認順序不是由鍵序決定
            api_hougeki1: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]], api_damage: [[4]],
            },
            api_n_hougeki1: {
                api_at_eflag: [0], api_at_list: [0], api_df_list: [[0]], api_damage: [[5]],
            },
        };
        const kinds = analyze(packet).timeline!.phases.map(p => p.kind);
        expect(kinds).toEqual(['nightShelling', 'shelling1']);
    });

    it('api_kouku.api_stage2 沒有 air_fire 時，仍收集 api_kouku2 的對空 CI', () => {
        const packet = {
            api_f_nowhps: [40], api_f_maxhps: [40],
            api_e_nowhps: [90], api_e_maxhps: [90], api_ship_ke: [1501],
            api_kouku: {
                api_stage1: { api_f_count: 10, api_f_lostcount: 0, api_e_count: 10, api_e_lostcount: 0, api_disp_seiku: 1 },
                api_stage2: { api_f_count: 10, api_f_lostcount: 0, api_e_count: 10, api_e_lostcount: 0 },
            },
            api_kouku2: {
                api_stage2: {
                    api_f_count: 5, api_f_lostcount: 0, api_e_count: 5, api_e_lostcount: 0,
                    api_air_fire: { api_idx: 0, api_kind: 5, api_use_items: [12, 34] },
                },
            },
        };
        const view = analyze(packet);
        expect(view.aaci).toBe(5);
        expect(view.aaciDetails).toHaveLength(1);
        expect(view.aaciDetails[0]).toMatchObject({ type: 5, gearMst: [12, 34] });
    });

    describe('predictRank：女神回復使我方現值高於進場值', () => {
        const ship = (over: Partial<BattleShipView>): BattleShipView => ({
            hp: 30, maxHp: 30, beginHp: 30, damecon: 0, sunk: false, dealtDamage: 0, ...over,
        });

        it('敵方零損傷且我方 HP 超過進場值時為 D，不是 B', () => {
            const player = [ship({ beginHp: 10, hp: 30 })];
            const enemy = [ship({ beginHp: 50, hp: 50, maxHp: 50 }), ship({ beginHp: 50, hp: 50, maxHp: 50 })];
            expect(predictRank(player, enemy)).toBe('D');
        });
    });

    describe('predictRank／analyzeBattle：空襲戰與雷達射擊點勝敗規則（KC3Kai AirRaid.js）', () => {
        const ship = (over: Partial<BattleShipView>): BattleShipView => ({
            hp: 100, maxHp: 100, beginHp: 100, damecon: 0, sunk: false, dealtDamage: 0, ...over,
        });
        const enemy = [ship({ beginHp: 90, hp: 90, maxHp: 90 })];

        it('依我方損害比例判定 S／A／B／C／D／E 並避免浮點邊界誤差', () => {
            expect(predictRank([ship({ beginHp: 100, hp: 100 })], enemy, { airRaid: true })).toBe('S');
            expect(predictRank([ship({ beginHp: 100, hp: 91 })], enemy, { airRaid: true })).toBe('A');
            expect(predictRank([ship({ beginHp: 100, hp: 90 })], enemy, { airRaid: true })).toBe('B');
            expect(predictRank([ship({ beginHp: 100, hp: 81 })], enemy, { airRaid: true })).toBe('B');
            expect(predictRank([ship({ beginHp: 100, hp: 80 })], enemy, { airRaid: true })).toBe('C');
            expect(predictRank([ship({ beginHp: 100, hp: 51 })], enemy, { airRaid: true })).toBe('C');
            expect(predictRank([ship({ beginHp: 100, hp: 50 })], enemy, { airRaid: true })).toBe('D');
            expect(predictRank([ship({ beginHp: 100, hp: 21 })], enemy, { airRaid: true })).toBe('D');
            expect(predictRank([ship({ beginHp: 100, hp: 20 })], enemy, { airRaid: true })).toBe('E');
            // pBegin = 70：7/70 = 0.1（剛好 10% 為 B）、56/70 = 0.8（剛好 80% 為 E）
            expect(predictRank([ship({ beginHp: 70, maxHp: 70, hp: 63 })], enemy, { airRaid: true })).toBe('B');
            expect(predictRank([ship({ beginHp: 70, maxHp: 70, hp: 14 })], enemy, { airRaid: true })).toBe('E');
            // 女神回復超過進場值視同無傷 S
            expect(predictRank([ship({ beginHp: 10, maxHp: 40, hp: 40 })], enemy, { airRaid: true })).toBe('S');
        });

        it('5 份真實空襲封包（61-3/61-4/61-5）的預測 rank 與樣本實際 rating 一致', () => {
            const cases: [string, number, string][] = [
                ['61-3.json', 50, 'S'],
                ['61-4.json', 51, 'A'],
                ['61-5-jibun-rengou-node52.json', 48, 'S'],
                ['61-5-jibun-rengou-node52.json', 37, 'A'],
                ['61-5-jibun-rengou-node52.json', 51, 'A'],
            ];
            for (const [file, nodeNo, expectedRank] of cases) {
                const b = load(file).battles.find((x: any) => x.node === nodeNo);
                expect(analyze(b.data).rank, `${file} node ${nodeNo}`).toBe(expectedRank);
            }
        });

        it('analyzeBattle 傳入 airRaid: true 時，無傷雷達射擊點預測為 S 而非 D', () => {
            const packet = {
                api_f_nowhps: [40, 40], api_f_maxhps: [40, 40],
                api_e_nowhps: [90], api_e_maxhps: [90],
                api_ship_ke: [1501],
                api_hougeki1: {
                    api_at_eflag: [1], api_at_list: [0],
                    api_df_list: [[0]], api_damage: [[0]],
                },
            };
            expect(analyzeBattle([packet], { main: [], escort: [] }).rank).toBe('D');
            expect(analyzeBattle([packet], { main: [], escort: [] }, { airRaid: true }).rank).toBe('S');
        });
    });
});
