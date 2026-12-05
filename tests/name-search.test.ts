// 艦娘／裝備的跨語言搜尋：任何介面語言都能用台灣華語、日文（含讀音）、英文（羅馬字）找到同一艘艦或同一件裝備。
import { afterEach, describe, expect, it } from 'vitest';
import { setDisplayLang } from '../utils/gamedata-i18n';
import { SHIP_NAMES } from '../utils/gamedata-names';
import { gearMatchesQuery, gearSearchNames, shipMatchesQuery, shipSearchNames } from '../utils/name-search';
import { searchKey } from '../utils/search-key';
import { SHIP_JA } from '../utils/name-search-data';
import { matchShipClassQuery } from '../utils/ship-class';
import start2 from '../samples/start2-master.json';

afterEach(() => setDisplayLang('ja'));

describe('正規化', () => {
    it('片假名＝平假名、全形＝半形、去空白標點、羅馬字長音不分寫法', () => {
        expect(searchKey('ヤハギ')).toBe(searchKey('やはぎ'));
        expect(searchKey('１２．７ｃｍ')).toBe(searchKey('12.7cm'));
        expect(searchKey('Samuel B.Roberts')).toBe('samuelbroberts');
        expect(searchKey('I-168')).toBe('i168');
        expect(searchKey('Yuudachi')).toBe(searchKey('yudachi'));
        expect(searchKey('Ōyodo')).toBe(searchKey('Ooyodo'));
    });
});

describe('艦娘', () => {
    it('矢矧：華語介面也能用羅馬字、平假名、片假名、漢字找到', () => {
        setDisplayLang('zh-TW');
        for (const q of ['yahagi', 'YAHAGI', 'やはぎ', 'ヤハギ', '矢矧']) expect(shipMatchesQuery(139, q), q).toBe(true);
        expect(shipMatchesQuery(139, '能代')).toBe(false);
    });

    it('外國艦：日文原名是拉丁字母時，片假名讀音與華語名也找得到', () => {
        for (const q of ['Warspite', 'ウォースパイト', 'うぉーすぱいと', SHIP_NAMES[439]['zh-TW']!]) expect(shipMatchesQuery(439, q), q).toBe(true);
    });

    it('羅馬字長音不同寫法、日文與繁中字形不同都找得到', () => {
        for (const q of ['yudachi', 'yuudachi', 'ゆうだち', '夕立']) expect(shipMatchesQuery(45, q), q).toBe(true);
        // 陸奥（日）／陸奧（華）
        expect(shipMatchesQuery(81, '陸奥')).toBe(true);
        expect(shipMatchesQuery(81, '陸奧')).toBe(true);
    });

    it('名稱與目前顯示語言無關；索引沒有的艦靠呼叫端給的名稱', () => {
        setDisplayLang('en');
        const en = shipSearchNames(139);
        setDisplayLang('zh-TW');
        expect(shipSearchNames(139)).toEqual(en);
        expect(shipMatchesQuery(999999, '新艦', '新艦娘')).toBe(true);
        expect(shipMatchesQuery(undefined, 'yahagi')).toBe(false);
        expect(shipMatchesQuery(139, '  ')).toBe(true);
    });

    it('索引涵蓋 start2 的全部玩家艦，日文原名與遊戲一致', () => {
        for (const ship of start2.api_mst_ship.filter((s) => s.api_id < 1500)) {
            expect(SHIP_JA[ship.api_id]?.[0], String(ship.api_id)).toBe(ship.api_name);
        }
    });
});

describe('裝備', () => {
    // 1 號：12cm單裝砲（封包原名 12cm単装砲，注意「単」與繁中「單」字形不同）
    it('繁中、日文、英文關鍵字都搜得到，與顯示語言無關', () => {
        setDisplayLang('en');
        expect(gearSearchNames(1).sort()).toEqual(['12cm單裝砲', '12cm Single Gun Mount', '12cm単装砲'].sort());
        for (const q of ['單裝砲', '単装砲', 'single gun', 'SINGLE GUN MOUNT', '１２ｃｍ', '  單裝砲 ']) expect(gearMatchesQuery(1, q), q).toBe(true);
        expect(gearMatchesQuery(1, '魚雷')).toBe(false);
    });

    it('索引沒有的裝備靠呼叫端給的封包原名', () => {
        expect(gearSearchNames(999999, '未知の装備')).toEqual(['未知の装備']);
        expect(gearMatchesQuery(999999, '未知', '未知の装備')).toBe(true);
        expect(gearMatchesQuery(undefined, '單裝砲')).toBe(false);
    });
});

describe('艦型', () => {
    // 41＝阿賀野型，代表艦 137 阿賀野；37＝大和型，代表艦 131 大和
    it('代表艦的讀音與三語名稱也找得到艦型', () => {
        for (const q of ['あがの', 'アガノ', 'agano', '阿賀野型']) expect(matchShipClassQuery(41, q, '阿賀野', 137), q).toBe(true);
        expect(matchShipClassQuery(37, 'やまと', '大和', 131)).toBe(true);
        expect(matchShipClassQuery(41, 'やまと', '阿賀野', 137)).toBe(false);
    });

    it('沒給代表艦 id 時退回代表艦顯示名', () => {
        expect(matchShipClassQuery(41, 'あがの', '阿賀野')).toBe(false);
        expect(matchShipClassQuery(41, '阿賀野', '阿賀野')).toBe(true);
    });
});
