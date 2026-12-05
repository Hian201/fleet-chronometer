// 艦娘／裝備名稱的跨語言搜尋 —— 純函式，無 chrome.*／DOM。
//
// 一艘艦或一件裝備可被搜尋的名稱：譯名表（utils/gamedata-names.ts）裡的每一種語言、日文原名與讀音
// （utils/name-search-data.ts），與目前介面語言無關。所以華語介面輸入 yahagi、やはぎ、ヤハギ、矢矧都找得到矢矧。
// 譯名表新增語言欄時，那個語言的名稱自動能搜，這裡不用改。
// 新的艦娘／裝備搜尋一律走這裡，不要各自比對顯示名稱。
import { GEAR_NAMES, SHIP_NAMES } from './gamedata-names';
import { GEAR_JA, SHIP_JA } from './name-search-data';

/**
 * 比對用的正規化（關鍵字與名稱兩邊都套）：
 * - NFKD 後去掉拉丁字母的變音符號（Ōyodo → oyodo），全形與半形視為相同；
 * - 小寫；片假名轉平假名（ヤハギ＝やはぎ）；
 * - 去掉空白與標點符號（Samuel B.Roberts＝samuelbroberts、I-168＝i168）；
 * - 羅馬字長音不分寫法：ou→o、uu→u、oo→o（Yuudachi＝yudachi、Shoukaku＝shokaku）。
 */
export function searchKey(text: string): string {
    return text.normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLocaleLowerCase()
        .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
        .replace(/[\s\p{P}\p{S}]/gu, '')
        .replace(/ou/g, 'o').replace(/uu/g, 'u').replace(/oo/g, 'o');
}

const unique = (names: readonly (string | undefined)[]) => [...new Set(names.filter((n): n is string => !!n))];

/** 一艘艦可被搜尋的名稱。extra：呼叫端手上的其他名稱（封包原名、目前顯示名），新艦尚未進索引時靠它們。 */
export function shipSearchNames(mstId: number | undefined, ...extra: (string | undefined)[]): string[] {
    const names = mstId == null ? undefined : SHIP_NAMES[mstId];
    const ja = mstId == null ? undefined : SHIP_JA[mstId];
    return unique([...Object.values(names ?? {}), ...ja ?? [], ...extra]);
}

/** 一件裝備可被搜尋的名稱。extra 同 shipSearchNames。 */
export function gearSearchNames(mstId: number | undefined, ...extra: (string | undefined)[]): string[] {
    const names = mstId == null ? undefined : GEAR_NAMES[mstId];
    return unique([...Object.values(names ?? {}), mstId == null ? undefined : GEAR_JA[mstId], ...extra]);
}

/** 關鍵字是否符合任一名稱；空關鍵字視為全部符合。 */
export function namesMatch(names: readonly (string | undefined)[], query: string): boolean {
    const term = searchKey(query);
    return !term || names.some((name) => !!name && searchKey(name).includes(term));
}

export function shipMatchesQuery(mstId: number | undefined, query: string, ...extra: (string | undefined)[]): boolean {
    return namesMatch(shipSearchNames(mstId, ...extra), query);
}

export function gearMatchesQuery(mstId: number | undefined, query: string, ...extra: (string | undefined)[]): boolean {
    return namesMatch(gearSearchNames(mstId, ...extra), query);
}
