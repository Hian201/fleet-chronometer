import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gearChip, hasEquipment } from '@/entrypoints/panel/gear-chips';
import type { GearView } from '@/utils/state';

const panelHtml = readFileSync(new URL('../entrypoints/panel/index.html', import.meta.url), 'utf8');
const orderSource = readFileSync(new URL('../entrypoints/panel/order.ts', import.meta.url), 'utf8');
const css = panelHtml.slice(panelHtml.indexOf('<style>') + 7, panelHtml.indexOf('</style>'));
const gearColsSource = orderSource.slice(orderSource.indexOf('const GEAR_COLS'), orderSource.indexOf('let root'));
const withoutCtypeFn = orderSource.slice(
    orderSource.indexOf('function shipRowsWithoutCtype'),
    orderSource.indexOf('function shipRows('),
);
const loadoutFn = orderSource.slice(
    orderSource.indexOf('function loadoutTable'),
    orderSource.indexOf('function holderTable'),
);

describe('調度表格欄位對齊', () => {
    it('表頭標籤與數值置中，排序箭頭使用獨立欄位', () => {
        expect(css).toMatch(/table\.od th\s*\{[^}]*text-align:\s*center;/);
        expect(css).toContain('table.od td { text-align: center; color: var(--text); }');
        expect(css).toMatch(/table\.od th \.od-head\s*\{[\s\S]*grid-template-columns:\s*minmax\(0,\s*1fr\) auto minmax\(0,\s*1fr\);/);
        expect(css).toMatch(/table\.od th \.od-arrow\s*\{[\s\S]*grid-column:\s*3;[\s\S]*pointer-events:\s*none;/);
        expect(css).toContain('table.od th .od-arrow:empty { display: none; }');
    });

    it('艦娘與裝備兩種模式都以獨立標籤呈現表頭文字', () => {
        expect(orderSource).toContain('<span class="od-label">${esc(t(labelKey))}</span>');
        expect(orderSource).toContain('<span class="od-arrow" aria-hidden="true">${arrow}</span>');
    });

    it('裝備表格不顯示艦娘專用的運氣欄', () => {
        expect(gearColsSource).not.toContain("key: 'luck'");
        expect(gearColsSource).not.toContain('ov.rsColLuck');
        expect(orderSource).not.toMatch(/<td>\$\{statOrDot\(g\.stats\.luck\)\}<\/td>/);
    });

    it('裝備艦展開子列 sticky 在可視寬度內，不隨表格橫捲', () => {
        expect(css).toMatch(/table\.od tr\.od-hold \.od-hold-in\s*\{[^}]*position:\s*sticky;[^}]*left:\s*0;/);
        expect(orderSource).toContain('colspan="${GEAR_COLS.length}"');
    });

    it('艦娘配裝檢視切換是原生按鈕，篩選寫入 shipRowsWithoutCtype 且艦名仍可點選入組', () => {
        expect(orderSource).toMatch(/<button type="button" class="od-pill[^"]*" data-toggle="shipView" aria-pressed="\$\{shipView === 'loadout'\}"/);
        expect(withoutCtypeFn).toContain("shipView === 'loadout' && !hasEquipment(s)");
        expect(loadoutFn).toContain('data-pick="${s.id}"');
        expect(loadoutFn).not.toMatch(/<th class="eq"[^>]*data-sort=/);
    });

    it('艦娘配裝表格使用固定版面免橫捲，裝備欄寬與 chip 尺寸保持一致', () => {
        expect(css).toMatch(/table\.od\.od-lv\s*\{\s*width:\s*100%;\s*table-layout:\s*fixed;/);
        expect(css).toMatch(/table\.od\.od-lv th\.lv\s*\{\s*width:\s*33px;\s*\}/);
        expect(css).toMatch(/table\.od\.od-lv th\.lv \.od-label\s*\{\s*overflow:\s*visible;\s*\}/);
        expect(css).toMatch(/table\.od\.od-lv th\.n,\s*table\.od\.od-lv td\.n\s*\{\s*width:\s*auto;\s*max-width:\s*none;\s*\}/);
        const chipsRule = css.match(/table\.od\.od-lv td\.eq \.chips\s*\{([^}]*)\}/)?.[1] ?? '';
        expect(chipsRule).not.toMatch(/\bwidth\s*:/);

        const eqW = Number(css.match(/table\.od\.od-lv th\.eq\s*\{[^}]*width:\s*([\d.]+)px;/)?.[1]);
        const chipW = Number(css.match(/\.ship-gear-row \.chip:not\(\.ex\)\s*\{[^}]*width:\s*([\d.]+)px;/)?.[1]);
        const exW = Number(css.match(/\.ship-gear-row \.chip\.ex\s*\{[^}]*width:\s*([\d.]+)px;/)?.[1]);
        // 5 格一般槽 + 1 格補強增設 + 5 個 1px 間距 + 左右內距 4.4px×2
        expect(Number.isFinite(eqW) && Number.isFinite(chipW) && Number.isFinite(exW)).toBe(true);
        expect(eqW).toBeCloseTo(5 * chipW + exW + 5 + 2 * 4.4, 5);
    });

    it('hasEquipment 與共用 gearChip 在無搭載數時不輸出數字或變色標記', () => {
        const g: GearView = {
            mst: 9, name: '46cm三連装砲', short: '砲', cat: 'c-gun',
            type: 3, asw: 0, icon: 3, level: 6, alv: 0,
        };
        expect(hasEquipment({ gears: [null, null], exGear: null })).toBe(false);
        expect(hasEquipment({ gears: [g, null], exGear: null })).toBe(true);
        expect(hasEquipment({ gears: [null, null], exGear: g })).toBe(true);
        const html = gearChip(g);
        expect(html).toContain('<em class="oc "></em>');
        expect(html).not.toContain('oc hit');
        expect(html).not.toContain('oc zero');
    });

    it('裝備名稱的展開切換是原生按鈕，鍵盤可操作並回報展開狀態', () => {
        expect(orderSource).toMatch(/<button type="button" class="od-gear" data-gear="\$\{g\.mst\}"[^>]*aria-expanded="\$\{open\}"/);
        expect(orderSource).not.toMatch(/<td[^>]*data-gear=/);
        expect(css).toMatch(/table\.od td\.n \.od-gear:focus-visible\s*\{[^}]*outline:/);
    });

    it('裝備艦檢視不截斷清單，數量／閒置表頭不被壓成省略', () => {
        expect(css).not.toMatch(/od-hv td\.h \.od-hc-list\s*\{[^}]*max-height/);
        expect(css).toMatch(/table\.od\.od-hv th:not\(\.n\):not\(\.h\) \.od-label\s*\{[^}]*overflow:\s*visible;/);
    });
});
