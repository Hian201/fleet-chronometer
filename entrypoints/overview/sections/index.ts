// 分區登錄表：順序即側欄顯示順序。新增分區＝新增一檔＋在此登錄一行。
//
// 分區程式碼依分區以 import() 載入，各自成一個 chunk：開總括只解析目前分區，分區自己的大型資料
// （地理底圖、裝備加成表等）跟著分區一起載入，分區內不必再各自處理「載入中」。側欄與 hash 路由在
// 載入前就要 id／titleKey／redirects，所以寫在這裡；tests/overview-routes.test.ts 核對與分區檔一致。
import type { RouteSection } from '../routes';
import type { OverviewSection } from './types';

export interface SectionEntry extends RouteSection {
    titleKey: string;
    load(): Promise<OverviewSection>;
}

export const sections: SectionEntry[] = [
    // 艦隊四隊＋基地航空隊全覽（＋markdown/PNG 匯出）
    { id: 'fleet-overview', titleKey: 'ov.fleetOverview', load: () => import('./fleet-overview').then((m) => m.fleetOverviewSection) },
    // 活動配船板（自由池 × 標籤欄；hash 仍為 event-ops）
    { id: 'event-ops', titleKey: 'ov.eventOps', load: () => import('./tag-board').then((m) => m.tagBoardSection) },
    // 艦娘全覽（詳細清單：篩選抽屜＋十八個排序欄＋分頁）
    { id: 'ships', titleKey: 'ov.ships', load: () => import('./ships').then((m) => m.shipsSection) },
    // 目標規劃（改造目標的等級、經驗與消耗缺口）
    { id: 'goals', titleKey: 'ov.goals', load: () => import('./goals').then((m) => m.goalsSection) },
    // 裝備全覽（圖示篩選架＋圖磚／詳細清單雙模式）
    { id: 'equipment', titleKey: 'ov.equip', load: () => import('./equipment').then((m) => m.equipmentSection) },
    // 配裝參考（在案艦 × 藍字／主砲適性，全圖鑑＋庫存標記）
    { id: 'equip-ref', titleKey: 'ov.equipRef', load: () => import('./equip-ref').then((m) => m.equipRefSection) },
    // 出擊紀錄（＋KC3Kai 重播匯出）
    { id: 'sortie-log', titleKey: 'ov.sortieLog', load: () => import('./sortie-log').then((m) => m.sortieLogSection) },
    // 常規導航（分岐法則 × 目前編成，真實地理底圖）
    { id: 'route-forecast', titleKey: 'ov.routeForecast', load: () => import('./route-forecast').then((m) => m.routeForecastSection) },
    // 打撈紀錄（通常／活動篩選＋可選欄位詳細清單）
    { id: 'drop-log', titleKey: 'ov.dropLog', load: () => import('./drop-log').then((m) => m.dropLogSection) },
    // 遠征（子分頁：紀錄／規劃／開放；hash 仍為 exped-log）
    { id: 'exped-log', titleKey: 'ov.exped', load: () => import('./exped-log').then((m) => m.expedLogSection) },
    // 工廠（子分頁：建造紀錄／開發紀錄／改修日程／改造紀錄；舊 #/build-log 等網址轉進來）
    {
        id: 'factory', titleKey: 'ov.factory',
        redirects: { 'build-log': 'sub=build', 'dev-log': 'sub=develop', 'improve-plan': 'sub=improve' },
        load: () => import('./factory').then((m) => m.factorySection),
    },
    // 資源紀錄（趨勢圖＋詳細清單＋活動區段消耗）
    { id: 'resource-log', titleKey: 'ov.resourceLog', load: () => import('./resource-log').then((m) => m.resourceLogSection) },
    // 戰果（本月普通戰果與截止倒數）
    { id: 'senka', titleKey: 'ov.senka', load: () => import('./senka').then((m) => m.senkaSection) },
    // 任務導覽（目錄＋關聯路線＋本機狀態）
    { id: 'quest-flow', titleKey: 'ov.questFlow', load: () => import('./quest-flow').then((m) => m.questFlowSection) },
    // LLM 分析
    { id: 'llm', titleKey: 'ov.llm', load: () => import('./llm').then((m) => m.llmSection) },
    // 資料備份與還原（＋FSA 資料夾備份、重播層裁剪）
    { id: 'backup', titleKey: 'ov.backup', load: () => import('./backup').then((m) => m.backupSection) },
];
