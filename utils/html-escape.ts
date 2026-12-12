// HTML 跳脫與 extension-page 圖示 markup。零 chrome.*、零 i18n 依賴，panel／overview
// 共用；勿讓 state.ts／battle.ts 依賴此模組（核心須可獨立編譯）。

import type { QuestCategory } from './quest-category';

/** HTML 跳脫：文字節點與屬性值（title／value／class 片段）皆涵蓋 & < > " '。 */
export const esc = (s: string) => s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** 裝備圖示（extension 根 root-relative）。icon<=0 用文字退路避免破圖。 */
export const gearIconHtml = (icon: number, short = '') =>
    icon > 0 ? `<img class="g-icon" src="/icons/equipment/${icon}.svg" alt="${esc(short)}" loading="lazy">` : esc(short);

/** 資源圖示；`file` 為檔名（fuel／ammo／…），不含路徑與副檔名。 */
export const matIconHtml = (file: string, alt = '') =>
    `<img class="m-icon" src="/icons/resource/${file}.svg" alt="${esc(alt)}">`;

/** 任務種類色標；色塊不含文字，種類名稱放在提示與輔助標籤。 */
export const questCategoryMarkHtml = (category: QuestCategory, label: string) =>
    `<i class="qc-mark qc-${category}" role="img" aria-label="${esc(label)}" title="${esc(label)}"></i>`;

/** 標籤名稱；tip 有值時在名稱右上角加閒置圓點（不佔寬度），數字與說明放在輔助標籤與整個標籤的提示（圓點只有 5px，滑鼠很難對準）。 */
export const idleLabelHtml = (label: string, tip: string | null) => tip
    ? `<span class="idle-host" title="${esc(tip)}">${esc(label)}<i class="idle-mark" role="img" aria-label="${esc(tip)}"></i></span>`
    : `<span>${esc(label)}</span>`;

/** 共用圖釘向量圖示（與道具欄 pinMark 同形狀）；label 留空時為純裝飾（aria-hidden）。 */
export const pinIconHtml = (cls = 'pin-mark', label = '') =>
    `<svg class="${esc(cls)}" viewBox="0 0 10 10" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}><path d="M3 1h4v1L6.2 2.6V5L8 6.4V7H5.5v2.5L5 10l-.5-.5V7H2v-.6L3.8 5V2.6L3 2z"/></svg>`;
