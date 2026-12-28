import { readFileSync, readdirSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { insertHtml, setHtml } from '../utils/safe-html';

const host = () => parseHTML('<div id="host"></div>').document.getElementById('host') as unknown as HTMLElement;
const render = (html: string) => { const el = host(); setHtml(el, html); return el.innerHTML; };

describe('setHtml', () => {
    it('介面用到的標籤與屬性原樣保留', () => {
        for (const html of [
            '<button type="button" class="ov-btn" data-act="x" aria-label="移除">✕</button>',
            '<img class="g-icon" src="/icons/equipment/1.svg" alt="">',
            '<img src="data:image/png;base64,AAAA">', '<img src="moz-extension://id/a.png">', '<img src="chrome-extension://id/a.png">',
            '<a href="#/exped-log?sub=plan">a</a>', '<a href="https://example.com/" target="_blank" rel="noopener noreferrer">b</a>',
            '<i style="left:12%;width:3px"></i>', '<svg viewBox="0 0 1 1"><path d="M0 0" /><use href="#g" /></svg>',
        ]) expect(render(html)).toBe(html);
    });
    it('表格列與選項片段不會被解析器丟掉', () => {
        expect(render('<tr><td>1</td></tr>')).toBe('<tr><td>1</td></tr>');
        expect(render('<option value="1">一</option>')).toBe('<option value="1">一</option>');
    });
    it('移除能執行程式或對外連線的內容', () => {
        expect(render('a<script>x()</script><style>*{}</style><iframe src="/x"></iframe><meta http-equiv="refresh">b')).toBe('ab');
        for (const html of [
            '<img onerror="x()">', '<img src="https://evil.example/a.png">', '<img src="//evil.example/a.png">', '<img src="/\\evil.example/a">',
            '<img srcset="https://evil.example/a.png 1x">', '<img style="background:url(https://evil.example/)">', '<img src="data:text/html,x">',
        ]) expect(render(html)).toBe('<img>');
        for (const url of ['javascript:x()', ' JaVa&#10;Script:x()', 'data:text/html,x']) expect(render(`<a href="${url}">a</a>`)).toBe('<a>a</a>');
    });
});

describe('insertHtml', () => {
    it('四個位置與 insertAdjacentHTML() 相同', () => {
        const el = host();
        setHtml(el, '<b>m</b>');
        const mid = el.firstElementChild!;
        insertHtml(mid, 'beforebegin', '<i>1</i>');
        insertHtml(mid, 'afterbegin', '<i>2</i>');
        insertHtml(mid, 'beforeend', '<i>3</i>');
        insertHtml(mid, 'afterend', '<i>4</i>');
        expect(el.innerHTML).toBe('<i>1</i><b><i>2</i>m<i>3</i></b><i>4</i>');
    });
});

describe('唯一入口', () => {
    it('擴充頁面不直接寫入 HTML 字串', () => {
        // viewer-html.ts 是匯出的獨立網頁（無法匯入模組）；theater.content.ts 只放固定範本。
        const exempt = new Set(['entrypoints/overview/viewer-html.ts', 'entrypoints/theater.content.ts']);
        const files = ['entrypoints', 'utils'].flatMap(dir => readdirSync(dir, { recursive: true }).map(file => `${dir}/${file}`))
            .filter(file => file.endsWith('.ts') && !exempt.has(file));
        expect(files.length).toBeGreaterThan(100);
        const direct = files.filter(file => /\.(?:inner|outer)HTML\s*\+?=(?!=)|\.insertAdjacentHTML\(|createContextualFragment|setHTMLUnsafe/
            .test(readFileSync(file, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')));
        expect(direct).toEqual([]);
    });
});
