// 搜尋比對用的正規化 —— 純函式，不匯入任何資料表。
//
// 艦娘／裝備（utils/name-search.ts）、任務（utils/quest-flow.ts）、遠征等所有名稱搜尋共用；獨立成檔，
// 背景頁與 content script 經 quest-flow 匯入時才不會連帶打包艦名索引。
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
