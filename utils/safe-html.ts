// 擴充頁面把 HTML 字串放進畫面的唯一入口（panel／overview 共用，依賴 DOM，核心模組不得匯入）。
// 樣板裡的外來文字仍要先經 esc()：這裡移除的是能執行程式或對外連線的內容，擋不住被改寫的版面文字。

const FORBIDDEN_TAGS = 'script,style,link,meta,base,iframe,frame,object,embed,template,foreignObject,animate,animateMotion,animateTransform,set';
const DROPPED_ATTRS = new Set(['srcdoc', 'srcset', 'action', 'formaction', 'poster', 'background', 'ping']);

/** 圖片只准擴充自己的檔案與 data:／blob: 圖片；連結只准頁內、擴充內與 http(s)。 */
function allowedUrl(attr: string, value: string): boolean {
    // 瀏覽器解析網址時會忽略控制字元與空白，比對前先去掉。
    const url = value.replace(/[\0-\x20]/g, '').toLowerCase();
    const scheme = /^([a-z][a-z0-9+.-]*):/.exec(url)?.[1];
    if (attr !== 'src') return !scheme || scheme === 'http' || scheme === 'https';
    if (!scheme) return !/^[\\/]{2}/.test(url);
    return scheme === 'blob' || scheme === 'chrome-extension' || scheme === 'moz-extension' || url.startsWith('data:image/');
}

/** HTML 字串 → 已過濾的節點。包在 template 裡解析，tr／option 等片段才不會被丟掉，圖片也不會提早載入。 */
function safeFragment(html: string): DocumentFragment {
    const parsed = new DOMParser().parseFromString(`<template>${html}</template>`, 'text/html');
    const { content } = parsed.querySelector('template')!;
    content.querySelectorAll(FORBIDDEN_TAGS).forEach(el => el.remove());
    content.querySelectorAll('*').forEach(el => {
        for (const { name, value } of [...el.attributes]) {
            const attr = name.toLowerCase();
            if (attr.startsWith('on') || DROPPED_ATTRS.has(attr)
                || (/^(?:src|href|xlink:href)$/.test(attr) && !allowedUrl(attr, value))
                || (attr === 'style' && /url\(|image-set\(|\\/i.test(value))) el.removeAttribute(name);
        }
    });
    return content;
}

/** 取代元素內容。 */
export function setHtml(el: Element, html: string): void {
    el.replaceChildren(safeFragment(html));
}

/** 在元素旁或元素內插入內容；位置同 insertAdjacentHTML()。 */
export function insertHtml(el: Element, position: InsertPosition, html: string): void {
    const nodes = safeFragment(html);
    if (position === 'beforebegin') el.before(nodes);
    else if (position === 'afterbegin') el.prepend(nodes);
    else if (position === 'beforeend') el.append(nodes);
    else el.after(nodes);
}
