// 情報總括「工廠 → 改修試算」子頁的離線預覽：打包正式 factorySection（含改修日程與改修試算），
// 在 headless Chrome 上逐一跑情境，印出量測（版面、溢位、主控台錯誤）並各存一張截圖。
// 資料：samples/start2-master.json＋samples/slot_to_port.json（真實封包）；持有裝備與道具是假資料。
// 樣式取 overview/index.html 的 <style>。
//
//   npx vite-node --config vitest.config.ts tools/preview/akashi-calc.ts
//   → .preview/akashi-calc{,-en,-ja}.html（共用 .preview/akashi-calc.bundle.js）與 akashi-calc-<語言>-<情境>.png
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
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
body { display: block; height: auto; padding: 16px; overflow: auto; background: var(--bg); color: var(--text); }
#frame { border: 1px dashed var(--line); padding: 16px 20px; }
</style></head><body><div id="frame"></div><pre id="measure" hidden></pre><script>window.__lang = ${JSON.stringify(lang)};window.addEventListener("error",e=>{document.getElementById("measure").textContent=JSON.stringify({error:String(e.message)+" @"+e.lineno})});window.addEventListener("unhandledrejection",e=>{document.getElementById("measure").textContent=JSON.stringify({error:String(e.reason&&e.reason.stack||e.reason).slice(0,600)})});</script><script type="module" src="akashi-calc.bundle.js"></script></body></html>`;
    writeFileSync(resolve(root, '.preview', name), page);
    console.log(resolve(root, '.preview', name));
}

// 情境：空狀態、日程捷徑後開目標選擇器、選定後的結果、假設本體（起始本體列）、二番艦提問、760 窄版、淺色
const scenes = [
    { key: 'empty', query: '?scene=empty', size: '1400,900' },
    { key: 'shortcut-picker', query: '?scene=shortcut', size: '1400,900' },
    { key: 'result', query: '?scene=result', size: '1400,1000' },
    { key: 'assumed', query: '?scene=assumed', size: '1400,1000' },
    { key: 'helper-question', query: '?scene=helper', size: '1400,1000' },
    { key: 'result-760', query: '?scene=result&w=760', size: '820,1300' },
    { key: 'result-light', query: '?scene=result&theme=light', size: '1400,1000' },
    { key: 'picker-760', query: '?scene=shortcut&w=760', size: '820,900' },
];
const chrome = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'].find(existsSync);
if (!chrome) console.log('找不到 Chrome／Edge，未量測；請用瀏覽器開上面的頁面（加 ?scene=result 等參數）。');
else {
    const run = (args: string[]) => execFileSync(chrome, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--virtual-time-budget=6000', ...args],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
    for (const [lang, name] of langs) {
        const table: Record<string, unknown>[] = [];
        for (const scene of scenes) {
            const url = `file://${resolve(root, '.preview', name)}${scene.query}`;
            const dom = run([`--window-size=${scene.size}`, '--dump-dom', url]);
            const raw = dom.match(/<pre id="measure"[^>]*>([\s\S]*?)<\/pre>/)?.[1];
            if (!raw) { table.push({ scene: scene.key, error: '沒有量到資料' }); continue; }
            table.push({ scene: scene.key, ...JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) });
            run([`--window-size=${scene.size}`, `--screenshot=${resolve(root, '.preview', `akashi-calc-${lang}-${scene.key}.png`)}`, url]);
        }
        console.log(`\n[${lang}]`);
        for (const row of table) console.log(JSON.stringify(row));
    }
}
