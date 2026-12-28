// 同場交戰重繪出擊區時原地修補 DOM：
// 沿 DOM 樹自動比對，不寫死版面選擇器清單；不含戰術卡觸發鈕的子樹直接替換，
// 已存在的戰術卡 host（[data-tac-toggle]＋.s-tac-card）保留節點本體只更新內容，
// 讓瀏覽器原生維持 :hover、.tac-dismissed、捲動位置與焦點。
import { setHtml } from '../../utils/safe-html';

function directChild(el: Element, match: (child: Element) => boolean): HTMLElement | null {
    for (const child of el.children) {
        if (match(child)) return child as HTMLElement;
    }
    return null;
}

function syncAttributes(cur: Element, next: Element): void {
    for (const attr of [...cur.attributes]) {
        if (!next.hasAttribute(attr.name)) cur.removeAttribute(attr.name);
    }
    for (const attr of [...next.attributes]) {
        if (cur.getAttribute(attr.name) !== attr.value) cur.setAttribute(attr.name, attr.value);
    }
}

export function patchTacticalHost(oldHost: HTMLElement, newHost: HTMLElement): boolean {
    const oldBtn = directChild(oldHost, c => c.hasAttribute('data-tac-toggle'));
    const newBtn = directChild(newHost, c => c.hasAttribute('data-tac-toggle'));
    const oldCard = directChild(oldHost, c => c.classList.contains('s-tac-card'));
    const newCard = directChild(newHost, c => c.classList.contains('s-tac-card'));
    if (!oldBtn || !newBtn || !oldCard || !newCard
        || oldBtn.getAttribute('data-tac-toggle') !== newBtn.getAttribute('data-tac-toggle')) {
        return false;
    }
    const nextAria = newBtn.getAttribute('aria-label') ?? '';
    if (oldBtn.getAttribute('aria-label') !== nextAria) oldBtn.setAttribute('aria-label', nextAria);
    if (oldBtn.innerHTML !== newBtn.innerHTML) setHtml(oldBtn, newBtn.innerHTML);
    const nextCardAria = newCard.getAttribute('aria-label') ?? '';
    if (oldCard.getAttribute('aria-label') !== nextCardAria) oldCard.setAttribute('aria-label', nextCardAria);
    const oldHead = directChild(oldCard, c => c.classList.contains('s-tac-head'));
    const newHead = directChild(newCard, c => c.classList.contains('s-tac-head'));
    if (oldHead && newHead) {
        const oldHeadL = directChild(oldHead, c => c.classList.contains('s-tac-head-l'));
        const newHeadL = directChild(newHead, c => c.classList.contains('s-tac-head-l'));
        if (oldHeadL && newHeadL && oldHeadL.innerHTML !== newHeadL.innerHTML) {
            setHtml(oldHeadL, newHeadL.innerHTML);
        }
        const oldKpis = directChild(oldHead, c => c.classList.contains('s-tac-kpis'));
        const newKpis = directChild(newHead, c => c.classList.contains('s-tac-kpis'));
        if (oldKpis && newKpis && oldKpis.innerHTML !== newKpis.innerHTML) {
            const oldClose = directChild(oldKpis, c => c.hasAttribute('data-tac-close'));
            const newClose = directChild(newKpis, c => c.hasAttribute('data-tac-close'));
            if (oldClose && newClose) {
                const closeLabel = newClose.getAttribute('aria-label') ?? '';
                oldClose.setAttribute('aria-label', closeLabel);
                oldClose.setAttribute('title', closeLabel);
                for (const el of [...oldKpis.children]) if (el !== oldClose) el.remove();
                for (const el of [...newKpis.children]) if (el !== newClose) oldKpis.insertBefore(el, oldClose);
            } else {
                setHtml(oldKpis, newKpis.innerHTML);
            }
        }
    }
    const oldBody = directChild(oldCard, c => c.classList.contains('s-tac-body'));
    const newBody = directChild(newCard, c => c.classList.contains('s-tac-body'));
    if (oldBody && newBody) {
        if (oldBody.className !== newBody.className) oldBody.className = newBody.className;
        if (oldBody.innerHTML !== newBody.innerHTML) setHtml(oldBody, newBody.innerHTML);
    }
    return true;
}

function patchElementTree(cur: HTMLElement, next: HTMLElement): boolean {
    if (patchTacticalHost(cur, next)) return true;
    // 子樹內沒有既有的戰術卡 host：整塊替換，確保日後新增的任何子元素都會同步更新。
    if (!cur.querySelector('[data-tac-toggle]')) {
        cur.replaceWith(next);
        return true;
    }
    if (cur.tagName !== next.tagName || cur.children.length !== next.children.length) {
        return false;
    }
    syncAttributes(cur, next);
    const curChildren = [...cur.children] as HTMLElement[];
    const nextChildren = [...next.children] as HTMLElement[];
    for (let i = 0; i < curChildren.length; i++) {
        if (!patchElementTree(curChildren[i], nextChildren[i])) return false;
    }
    return true;
}

/**
 * 原地修補出擊容器。成功回傳 `true`；若含戰術卡的祖先結構改變（子節點數或標籤不同），
 * 回傳 `false` 讓呼叫端安全退回整塊 `innerHTML` 重建，不靜默漏更任何元素。
 */
export function patchSortieInPlace(sortieEl: HTMLElement, html: string): boolean {
    const cur = sortieEl.firstElementChild as HTMLElement | null;
    if (!cur || !cur.classList.contains('sortie-container')) return false;
    const holder = sortieEl.ownerDocument.createElement('div');
    setHtml(holder, html);
    const next = holder.firstElementChild as HTMLElement | null;
    if (!next || !next.classList.contains('sortie-container')) return false;
    return patchElementTree(cur, next);
}
