// panel-order 預覽的瀏覽器端入口：以正式 mountOrder 掛上假設持有裝備，檢查裝備艦展開列與檢視切換。
import { mountOrder, renderOrder } from '../../entrypoints/panel/order';
import { GameState, type GearHolderView, type OwnedGearView } from '../../utils/state';
import { setLang } from '../../utils/ui-i18n';
// 離線預覽也要顯示艦名與介面文案：安裝 state.ts 的顯示命名（見 utils/state-format.ts）。
import '../../utils/state-display';

const params = new URLSearchParams(location.search);
const lang = (['zh-TW', 'ja', 'en'].includes(params.get('lang') ?? '') ? params.get('lang') : 'zh-TW') as Parameters<typeof setLang>[0];
setLang(lang);
document.documentElement.lang = lang;
if (params.has('theme')) document.documentElement.dataset.theme = params.get('theme')!;

// 假設情境：名稱、數量與持有者只供版面預覽；英文名為暫填，不代表譯名表。
const en = lang === 'en';
const ship = (ja: string, e: string, ex = false): GearHolderView => ({ kind: 'ship', name: en ? e : ja, sub: '', ex });
const lbas = (ja: string, e: string): GearHolderView => ({ kind: 'lbas', name: en ? e : ja, sub: '', ex: false });
const zero = { houg: 0, houm: 0, leng: 0, luck: 0, houk: 0, baku: 0, raig: 0, saku: 0, tais: 0, tyku: 0, souk: 0 };
const kinds: { mst: number; ja: string; en: string; cat: number; stats: Partial<typeof zero>; level?: number; on: GearHolderView[]; idle: number }[] = [
    { mst: 290, ja: '41cm連装砲改二', en: '41cm Twin Gun Mount K2', cat: 3, level: 10, stats: { houg: 22, tyku: 4, houm: 3, leng: 3 },
        on: [ship('長門改二', 'Nagato K2'), ship('長門改二', 'Nagato K2'), ship('陸奥改二', 'Mutsu K2'), ship('陸奥改二', 'Mutsu K2')], idle: 1 },
    { mst: 36, ja: '九一式徹甲弾', en: 'Type 91 AP Shell', cat: 19, level: 6, stats: { houg: 8, houm: 1 },
        on: [ship('長門改二', 'Nagato K2'), ship('陸奥改二', 'Mutsu K2'), ship('大和改二', 'Yamato K2')], idle: 1 },
    { mst: 68, ja: '大発動艇', en: 'Daihatsu Landing Craft', cat: 24, stats: {},
        on: [...Array(3).fill(ship('皐月改二', 'Satsuki K2')), ...Array(3).fill(ship('大潮改二', 'Ooshio K2')),
            ship('霞改二乙', 'Kasumi K2B'), ship('霞改二乙', 'Kasumi K2B'), ship('朝霜改二', 'Asashimo K2')], idle: 3 },
    { mst: 88, ja: '22号対水上電探改四', en: 'Type 22 Surface Radar K4', cat: 12, level: 4, stats: { saku: 6, houm: 5 },
        on: [ship('島風改', 'Shimakaze Kai'), ship('夕立改二', 'Yuudachi K2'), ship('時雨改二', 'Shigure K2'),
            ship('綾波改二', 'Ayanami K2'), ship('雪風改二', 'Yukikaze K2'), ship('磯風乙改', 'Isokaze B Kai'),
            ship('浜風乙改', 'Hamakaze B Kai'), ship('秋月改', 'Akizuki Kai')], idle: 1 },
    { mst: 106, ja: '13号対空電探改', en: 'Type 13 Air Radar Kai', cat: 12, stats: { tyku: 4, saku: 4, houm: 1 },
        on: [ship('雪風改二', 'Yukikaze K2', true), ship('磯風乙改', 'Isokaze B Kai', true), ship('時雨改二', 'Shigure K2'), ship('時雨改二', 'Shigure K2', true)], idle: 4 },
    { mst: 110, ja: '烈風改', en: 'Reppuu Kai', cat: 6, stats: { tyku: 10 },
        on: [ship('赤城改二戊', 'Akagi K2E'), ship('赤城改二戊', 'Akagi K2E'), ship('加賀改二戊', 'Kaga K2E')], idle: 0 },
    { mst: 169, ja: '一式陸攻(野中隊)', en: 'Type 1 Land Attacker (Nonaka)', cat: 47, stats: { raig: 15, tyku: 1, saku: 3 },
        on: [lbas('第1航空隊', 'Air Group 1')], idle: 0 },
    { mst: 168, ja: '九六式陸攻', en: 'Type 96 Land Attacker', cat: 47, stats: { raig: 8, tyku: 1, saku: 2 },
        on: [lbas('第1航空隊', 'Air Group 1'), lbas('第1航空隊', 'Air Group 1'), lbas('第2航空隊', 'Air Group 2')], idle: 1 },
    { mst: 131, ja: '25mm三連装機銃 集中配備', en: '25mm Triple AA (Concentrated)', cat: 21, stats: { tyku: 9 }, on: [], idle: 10 },
    { mst: 16, ja: '九七式艦攻', en: 'Type 97 Torpedo Bomber', cat: 8, stats: { raig: 5, saku: 1 }, on: [], idle: 20 },
    { mst: 15, ja: '61cm四連装(酸素)魚雷', en: '61cm Quad (Oxygen) Torpedo', cat: 5, level: 2, stats: { raig: 10 },
        on: [ship('綾波改二', 'Ayanami K2'), ship('綾波改二', 'Ayanami K2'), ship('夕立改二', 'Yuudachi K2')], idle: 11 },
];
let id = 1;
const gears: OwnedGearView[] = kinds.flatMap(k => [...k.on, ...Array<null>(k.idle).fill(null)].map(holder => ({
    id: id++, mst: k.mst, name: en ? k.en : k.ja, icon: 1, catId: k.cat, catName: '', sortNo: k.mst,
    consumable: false, level: holder ? k.level ?? 0 : 0, alv: 0, stats: { ...zero, ...k.stats }, holder,
})));

const state = new GameState();
for (const g of gears) state.slotItems.set(g.id, { mst: g.mst, level: g.level, alv: 0 });
state.ownedGears = () => gears;

const view = params.get('view');
const showShips = view === 'ships' || view === 'loadout';
if (showShips) {
    // 預覽用的簡化艦娘＋裝備實例（master id 對齊 gamedata-names 譯名表，英文／華語才顯示正確艦名），涵蓋 5 槽滿裝、空槽、空打洞、僅增設有裝與無裝備情境。
    const shipBase = {
        fuelMax: 100, bullMax: 100, afterLv: 0, afterShipId: 0, kyoukaMax: [],
        afterAmmo: 0, afterSteel: 0, taik0: 50, luck0: 10, luckMax: 50, luckMod: 40, taikMax: 60,
    };
    const mockMasterShips = [
        { id: 916, name: '大和改二重', sortId: 101, sortno: 546, stype: 8, ctype: 37, slotNum: 5 },
        { id: 541, name: '長門改二', sortId: 102, sortno: 275, stype: 9, ctype: 19, slotNum: 4 },
        { id: 920, name: 'Samuel B.Roberts Mk.II', sortId: 301, sortno: 495, stype: 2, ctype: 87, slotNum: 3 },
        { id: 656, name: '雪風改二', sortId: 302, sortno: 228, stype: 2, ctype: 18, slotNum: 3 },
        { id: 229, name: '島風改', sortId: 303, sortno: 50, stype: 2, ctype: 22, slotNum: 3 },
    ];
    for (const ms of mockMasterShips) state.master.set(ms.id, { ...shipBase, ...ms });
    const mockMasterGears = [
        { mst: 9, name: '46cm三連装砲', icon: 3, cat: 3, stats: { houg: 26, tyku: 0, houm: 0, leng: 4, luck: 0, houk: 0, baku: 0, raig: 0, saku: 0, tais: 0, souk: 0 } },
        { mst: 36, name: '九一式徹甲弾', icon: 13, cat: 19, stats: { houg: 8, tyku: 0, houm: 1, leng: 0, luck: 0, houk: 0, baku: 0, raig: 0, saku: 0, tais: 0, souk: 0 } },
        { mst: 102, name: '九八式水上偵察機(夜偵)', icon: 10, cat: 10, stats: { houg: 0, tyku: 0, houm: 1, leng: 0, luck: 0, houk: 0, baku: 0, raig: 0, saku: 3, tais: 0, souk: 0 } },
        { mst: 124, name: 'FuMO25 レーダー', icon: 11, cat: 13, stats: { houg: 3, tyku: 7, houm: 10, leng: 0, luck: 0, houk: 0, baku: 0, raig: 0, saku: 9, tais: 0, souk: 0 } },
        { mst: 173, name: 'Bofors 40mm四連装機関砲', icon: 15, cat: 21, stats: { houg: 1, tyku: 10, houm: 1, leng: 0, luck: 0, houk: 2, baku: 0, raig: 0, saku: 0, tais: 0, souk: 0 } },
        { mst: 149, name: '四式水中聴音機', icon: 18, cat: 14, stats: { houg: 0, tyku: 0, houm: 1, leng: 0, luck: 0, houk: 0, baku: 0, raig: 0, saku: 0, tais: 12, souk: 0 } },
    ];
    for (const mg of mockMasterGears) {
        state.masterGears.set(mg.mst, {
            ...mg, aa: mg.stats.tyku, los: mg.stats.saku, distance: 0, sortNo: mg.mst,
        });
    }
    let slotId = 9000;
    const addGear = (mst: number, level = 0, alv = 0) => {
        const sid = ++slotId;
        state.slotItems.set(sid, { mst, level, alv });
        return sid;
    };
    const mockShips = [
        { id: 1, mst: 916, lv: 155, fp: 162, tp: 0, slots: [addGear(9, 10), addGear(9, 8), addGear(102, 0, 7), addGear(36, 6), addGear(124)], ex: addGear(173), fleet: true },
        { id: 2, mst: 541, lv: 138, fp: 144, tp: 0, slots: [addGear(9, 10), addGear(102, 0, 5), -1, -1], ex: -1, fleet: true },
        { id: 3, mst: 920, lv: 131, fp: 42, tp: 54, slots: [addGear(149, 6), addGear(124, 4), -1], ex: addGear(173), fleet: false },
        { id: 4, mst: 656, lv: 124, fp: 66, tp: 99, slots: [-1, -1, -1], ex: addGear(173), fleet: false },
        { id: 5, mst: 229, lv: 112, fp: 59, tp: 99, slots: [-1, -1, -1], ex: 0, fleet: false },
    ];
    for (const s of mockShips) {
        state.ships.set(s.id, {
            api_id: s.id, api_ship_id: s.mst, api_lv: s.lv, api_cond: 49,
            api_nowhp: 50, api_maxhp: 50, api_karyoku: [s.fp], api_raisou: [s.tp],
            api_slot: s.slots, api_slot_ex: s.ex,
        });
    }
    state.decks[0] = { api_ship: [1, 2, -1, -1, -1, -1] };
}

const el = document.getElementById('tab-order')!;
mountOrder(el, () => state);
renderOrder();
if (view === 'loadout') document.querySelector<HTMLButtonElement>('[data-toggle="shipView"]')?.click();
else if (showShips) document.querySelector<HTMLElement>('[data-sort="night"]')?.click();
else document.getElementById('od-mode')!.click();
if (view === 'holders') document.querySelector<HTMLButtonElement>('[data-toggle="gearView"]')!.click();
for (const mst of (params.get('open') ?? '').split(',').filter(Boolean)) {
    document.querySelector<HTMLElement>(`[data-gear="${mst}"]`)?.click();
}
