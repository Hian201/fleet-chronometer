import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// 資材色（--mat-*）是全專案共用的一組值（design-guidelines §1.2），但面板與情報總括各有自己的
// :root。這裡守住兩頁同名變數的值一致，以及寫死資材色的舊做法不再出現。
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const overview = read('../entrypoints/overview/index.html');
const panel = read('../entrypoints/panel/index.html');

function tokens(html: string, selector: ':root' | ':root[data-theme="light"]'): Map<string, string> {
    const start = html.indexOf(`        ${selector} {`);
    const block = html.slice(start, html.indexOf('\n        }', start));
    return new Map([...block.matchAll(/(--mat-[a-z-]+):\s*(#[0-9a-f]{6});/g)].map(m => [m[1], m[2]]));
}

const MATS = ['fuel', 'ammo', 'ammo-strong', 'steel', 'bauxite', 'torch', 'bucket', 'devmat', 'screw'];

describe('資材色', () => {
    for (const selector of [':root', ':root[data-theme="light"]'] as const) {
        it(`情報總括 ${selector} 定義全部九個資材色`, () => {
            expect([...tokens(overview, selector).keys()].sort()).toEqual(MATS.map(m => `--mat-${m}`).sort());
        });

        it(`面板 ${selector} 用到的資材色與情報總括同值`, () => {
            const ov = tokens(overview, selector);
            const pn = tokens(panel, selector);
            expect(pn.size).toBeGreaterThan(0);
            for (const [name, value] of pn) expect(value, name).toBe(ov.get(name));
        });
    }

    it('資源紀錄序列色、建造／開發紀錄數字與面板補給條都吃 --mat-*', () => {
        expect(overview).toMatch(/\.rl-s0 \{ color: var\(--mat-fuel\); \}/);
        expect(overview).toMatch(/\.rl-s7 \{ color: var\(--mat-screw\); \}/);
        expect(overview).toMatch(/\.vl-mat-ammo \{ color: var\(--mat-ammo-strong\); \}/);
        expect(overview).toMatch(/\.vl-mat-devmat \{ color: var\(--mat-devmat\); \}/);
        expect(panel).toMatch(/\.resource-bar\.fuel \{ color: var\(--mat-fuel\); \}/);
        expect(panel).toMatch(/\.resource-bar\.ammo \{ color: var\(--mat-ammo-strong\); \}/);
        expect(overview).not.toMatch(/:root\[data-theme="light"\] \.rl-s\d/);
    });
});
