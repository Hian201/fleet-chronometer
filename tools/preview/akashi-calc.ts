// 情報總括「工廠 → 改修試算」子頁的離線預覽：打包正式 factorySection（含改修日程與改修試算），
// 在 headless Chrome 上逐一跑情境，印出量測（版面、溢位、主控台錯誤）並各存一張截圖。
// 資料：samples/start2-master.json＋samples/slot_to_port.json（真實封包）；持有裝備與道具是假資料。
// 樣式取 overview/index.html 的 <style>。
//
//   npx vite-node --config vitest.config.ts tools/preview/akashi-calc.ts
//   → .preview/akashi-calc{,-en,-ja}.html（共用 .preview/akashi-calc.bundle.js）與 akashi-calc-<語言>-<情境>.png
import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const overviewHtml = readFileSync(resolve(root, 'entrypoints/overview/index.html'), 'utf8');
const css = overviewHtml.slice(overviewHtml.indexOf('<style>') + 7, overviewHtml.indexOf('</style>'));
const bundle = await build({
    entryPoints: [resolve(root, 'tools/preview/akashi-calc-entry.ts')],
    bundle: true, write: false, format: 'esm', target: 'chrome120', platform: 'browser',
    alias: { '@': root }, loader: { '.json': 'json' },
});
mkdirSync(resolve(root, '.preview'), { recursive: true });
// 預覽頁在 .preview/ 下，絕對路徑的圖示改指到 public/
writeFileSync(resolve(root, '.preview/akashi-calc.bundle.js'), bundle.outputFiles[0].text.replaceAll('/icons/', '../public/icons/'));

const langs = [['zh-TW', 'akashi-calc.html'], ['en', 'akashi-calc-en.html'], ['ja', 'akashi-calc-ja.html']] as const;
for (const [lang, name] of langs) {
    const page = `<!doctype html><html lang="${lang}" data-theme="dark"><head><meta charset="utf-8"><title>akashi-calc ${lang}</title><style>${css}
body { display: block; height: auto; padding: 17.6px; overflow: auto; background: var(--bg); color: var(--text); }
#frame { border: 1px dashed var(--line); padding: 17.6px 22px; }
</style></head><body><div id="frame"></div><pre id="measure" hidden></pre><script>window.__lang = ${JSON.stringify(lang)};window.addEventListener("error",e=>{document.getElementById("measure").textContent=JSON.stringify({error:String(e.message)+" @"+e.lineno})});window.addEventListener("unhandledrejection",e=>{document.getElementById("measure").textContent=JSON.stringify({error:String(e.reason&&e.reason.stack||e.reason).slice(0,600)})});</script><script type="module" src="akashi-calc.bundle.js"></script></body></html>`;
    writeFileSync(resolve(root, '.preview', name), page);
    console.log(resolve(root, '.preview', name));
}

// 情境：空狀態、日程捷徑後開目標選擇器、選定後的結果、假設本體（起始本體列）、二番艦提問、一層自製（收合、展開明細、淺色、760 窄版）、760 窄版、淺色；
// 1366×768（扣瀏覽器邊框後可視高 657，§4.7.1；headless 的 --window-size 會再扣約 87px，故給 1366,744）結果頁與選擇器、選擇器容器 <660px、快速篩選、起點兩組、目標星級確認，
// 以及高對比、強制色彩、減少動態效果（media 欄位：經 DevTools Protocol 的 Emulation.setEmulatedMedia 模擬）。
type Scene = { key: string; query: string; size: string; media?: { name: string; value: string } };
const scenes: Scene[] = [
    { key: 'empty', query: '?scene=empty', size: '1400,900' },
    { key: 'shortcut-picker', query: '?scene=shortcut', size: '1400,900' },
    { key: 'result', query: '?scene=result', size: '1400,1000' },
    { key: 'assumed', query: '?scene=assumed', size: '1400,1000' },
    { key: 'helper-question', query: '?scene=helper', size: '1400,1000' },
    { key: 'make', query: '?scene=make', size: '1400,1100' },
    { key: 'make-detail', query: '?scene=make&detail=1', size: '1400,1300' },
    { key: 'make-light', query: '?scene=make&detail=1&theme=light', size: '1400,1300' },
    { key: 'make-760', query: '?scene=make&detail=1&w=760', size: '820,1900' },
    { key: 'result-760', query: '?scene=result&w=760', size: '820,1300' },
    { key: 'result-light', query: '?scene=result&theme=light', size: '1400,1000' },
    { key: 'picker-760', query: '?scene=shortcut&w=760', size: '820,900' },
    { key: 'result-1366', query: '?scene=result', size: '1366,744' },
    { key: 'picker-1366', query: '?scene=pick', size: '1366,744' },
    { key: 'picker-560', query: '?scene=pick&w=560', size: '600,800' },
    { key: 'quick-filter', query: '?scene=pick&cat=all&qf=held,pins', size: '1400,900' },
    { key: 'start-groups', query: '?scene=pick&open=start&cat=all', size: '1400,900' },
    { key: 'end-confirm', query: '?scene=confirm', size: '1400,900' },
    { key: 'contrast-more', query: '?scene=pick&open=start&cat=all&qf=held', size: '1400,900', media: { name: 'prefers-contrast', value: 'more' } },
    { key: 'forced-colors', query: '?scene=pick&open=start&cat=all&qf=held', size: '1400,900', media: { name: 'forced-colors', value: 'active' } },
    { key: 'reduced-motion', query: '?scene=pick&open=start&cat=all&qf=held', size: '1400,900', media: { name: 'prefers-reduced-motion', value: 'reduce' } },
];
const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'].find(existsSync);
if (!chrome) console.log('找不到 Chrome／Edge，未量測；請用瀏覽器開上面的頁面（加 ?scene=result 等參數）。');
else {
    const run = (args: string[]) => execFileSync(chrome, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=6000', ...args],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    const parse = (raw: string) => JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    const cdp = scenes.some(scene => scene.media) ? await openCdp(chrome) : null;
    try {
        for (const [lang, name] of langs) {
            const table: Record<string, unknown>[] = [];
            for (const scene of scenes) {
                const url = `file://${resolve(root, '.preview', name)}${scene.query}`;
                const png = resolve(root, '.preview', `akashi-calc-${lang}-${scene.key}.png`);
                if (scene.media && cdp) {
                    const raw = await cdp.shoot(url, scene.size, scene.media, png);
                    table.push(raw ? { ...JSON.parse(raw), scene: scene.key } : { scene: scene.key, error: '沒有量到資料' });
                    continue;
                }
                const dom = run([`--window-size=${scene.size}`, '--dump-dom', url]);
                const raw = dom.match(/<pre id="measure"[^>]*>([\s\S]*?)<\/pre>/)?.[1];
                if (!raw) { table.push({ scene: scene.key, error: '沒有量到資料' }); continue; }
                table.push({ ...parse(raw), scene: scene.key });
                run([`--window-size=${scene.size}`, `--screenshot=${png}`, url]);
            }
            console.log(`\n[${lang}]`);
            for (const row of table) console.log(JSON.stringify(row));
        }
    } finally {
        await cdp?.close();
    }
}

/** 以 DevTools Protocol 開一個 headless Chrome，用來模擬 CSS media 特性（命令列旗標沒有對應的 prefers-contrast／forced-colors）。 */
async function openCdp(bin: string) {
    const profile = mkdtempSync(join(tmpdir(), 'akashi-calc-'));
    const proc = spawn(bin, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const wsUrl = await new Promise<string>((ok, fail) => {
        let buf = '';
        proc.stderr!.on('data', d => { buf += d; const m = /ws:\/\/\S+/.exec(buf); if (m) ok(m[0]); });
        proc.on('exit', () => fail(new Error('Chrome 啟動失敗')));
    });
    const ws = new WebSocket(wsUrl);
    await new Promise(r => { ws.onopen = r; });
    let seq = 0;
    const waiting = new Map<number, (m: { result?: Record<string, unknown> }) => void>();
    ws.onmessage = e => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m); waiting.delete(m.id); };
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<Record<string, unknown>>(r => {
        const id = ++seq;
        waiting.set(id, m => r(m.result ?? {}));
        ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }) as { sessionId: string };
    const page = (method: string, params?: Record<string, unknown>) => send(method, params, sessionId);
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    return {
        async shoot(url: string, size: string, media: { name: string; value: string }, png: string): Promise<string | null> {
            const [width, height] = size.split(',').map(Number);
            await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
            await page('Emulation.setEmulatedMedia', { features: [media] });
            await page('Page.navigate', { url });
            let raw = '';
            for (let i = 0; i < 100 && !raw; i++) {
                await sleep(100);
                const res = await page('Runtime.evaluate', { expression: 'document.getElementById("measure")?.textContent ?? ""', returnByValue: true }) as { result?: { value?: string } };
                raw = res.result?.value ?? '';
            }
            await sleep(200);
            const { data } = await page('Page.captureScreenshot', { format: 'png' }) as { data: string };
            writeFileSync(png, Buffer.from(data, 'base64'));
            await page('Emulation.setEmulatedMedia', { features: [] });
            return raw || null;
        },
        async close() {
            ws.close();
            await new Promise(r => { proc.once('exit', r); proc.kill(); });
            rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        },
    };
}
