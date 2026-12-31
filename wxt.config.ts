import { defineConfig } from 'wxt';
import { GAME_PAGE_MATCHES } from './utils/game-page';

// 單一 chunk 壓縮後的大小預算（kB，1 kB = 1000 bytes，與 Vite 計算方式相同）。
// Vite 預設 500 kB 是為經網路下載的網站設計；擴充頁 chunk 都從本機載入，大小只影響
// 解析時間。目前最大的是 overview（約 1.06 MB）與 background.js（約 1.17 MB，service worker
// 單檔、不能用 import()）。任務資料集中在 quest-data（約 575 kB，下方外掛分組）；任務目錄譯文
// 已依語言以 import() 分出（英文約 115 kB、台灣華語約 140 kB）。超過即代表資料又成長一截，
// 先依檔名找出成長來源再決定拆分。
const CHUNK_BUDGET_KB = 1200;

// See https://wxt.dev/api/config.html
export default defineConfig({
    imports: {
        dirsScanOptions: {
            // 這些模組由別處統一重新匯出，自動匯入只保留該入口，避免同名來源衝突：
            // battle-types 由 state.ts 匯出，lang.ts 的 LANGS 由 ui-i18n.ts 匯出
            // （劇場 content script 直接匯入 lang.ts，才不必載入整份字串表），
            // quest-reward-parse.ts 的 QuestRewardGroup 由 quest-catalog-localization.ts 匯出。
            fileFilter: (file) => {
                const path = file.replace(/\\/g, '/');
                return !['/utils/battle-types.ts', '/utils/lang.ts', '/utils/quest-reward-parse.ts'].some((tail) => path.endsWith(tail));
            },
        },
    },
    // 開發模式：擴充頁（chrome-extension://）會向 Vite 拉 @vite/client；Vite 預設
    // CORS 不放行該 origin。server.cors 反射 Origin 當雙重保險（主解仍靠下方
    // host_permissions 保留 localhost）。
    vite: () => ({
        server: {
            // 反射任意 Origin（含 chrome-extension://）；正式建置不走此路徑。
            cors: true,
        },
        plugins: [{
            // 超出 CHUNK_BUDGET_KB 時補一則說明下一步的警告；Vite 內建警告只列出 chunk。
            name: 'chunk-budget-advice',
            apply: 'build',
            generateBundle(_options, bundle) {
                const over = Object.values(bundle)
                    .filter((item) => item.type === 'chunk')
                    .map((chunk) => ({ name: chunk.fileName, kb: Buffer.byteLength(chunk.code) / 1000 }))
                    .filter((chunk) => chunk.kb > CHUNK_BUDGET_KB);
                if (over.length === 0) return;
                const list = over.map((chunk) => `${chunk.name} ${chunk.kb.toFixed(0)} kB`).join('、');
                this.warn(
                    `chunk 超出 ${CHUNK_BUDGET_KB} kB 預算：${list}。`
                    + '依檔名判斷成長來源：quest-data 是任務產生物與獎勵 JSON；quest-catalog-translations.* '
                    + '是依語言動態載入的任務譯文；overview／panel 是入口本身；background.js 是 service worker 單檔。'
                    + '其餘共用 chunk 請用 bundle 分析確認；確認不需處理才調高 wxt.config.ts 的 CHUNK_BUDGET_KB。',
                );
            },
        }, {
            // 任務產生物與獎勵 JSON 獨立成 quest-data chunk（Rolldown `output.codeSplitting.groups`），
            // 讓任務資料成長有固定檔名可歸因。只影響歸屬，不改變各入口載入的內容。
            // 不為 state／battle／db／dexie 另設 core 組：state 一旦集中成固定 chunk，popup 共用的
            // ui-prefs 會改為依賴它而連帶載入，popup 因此變大；它們維持由打包器判斷。
            // WXT 的 background 與 content script 是 iife 單檔建置，Rolldown 不允許 iife 搭配
            // code splitting，故只在 es 格式（擴充頁）的建置套用。
            name: 'shared-chunk-groups',
            apply: 'build',
            outputOptions(options) {
                if (options.format !== 'es') return;
                return {
                    ...options,
                    codeSplitting: {
                        groups: [
                            {
                                name: 'quest-data',
                                test: /[\\/]utils[\\/]quest-(?:[\w-]*-data\.ts|catalog-reward[\w-]*\.json)$/,
                                priority: 2,
                                // 只收兩個入口都用到的模組，避免把只有情報總括用的任務資料
                                // 也塞進共用 chunk、讓面板多載入。
                                minShareCount: 2,
                            },
                        ],
                    },
                };
            },
        }, {
            // lzma_worker.js 把 API 掛在 CJS `this` 上，沒有 ESM export。套件入口
            // 又用 Node `path`＋`require`，不能給擴充頁用。改成具名匯出時必須拿掉
            // `this.LZMA = …`：ESM 嚴格模式的 this 是 undefined，一載入就丟錯，
            // 情報總括整頁模組圖會一起掛掉。
            name: 'lzma-worker-esm',
            transform(code, id) {
                if (!id.replace(/\\/g, '/').endsWith('/lzma/src/lzma_worker.js')) return;
                const stripped = code.replace(/this\.LZMA = this\.LZMA_WORKER = LZMA;/, '');
                if (stripped.includes('export { LZMA }')) return { code: stripped, map: null };
                return { code: `${stripped}\nexport { LZMA };\n`, map: null };
            },
        }],
        build: {
            // 不產 `<link rel="modulepreload">`。Vite 一律替預載標籤加上 `crossorigin`，
            // 但擴充頁載入自家 chrome-extension:// 資源時的 fetch 模式對不上，Chrome 會在
            // 每個頁面吐一則「A preload ... is not used because it is a cross-world
            // extension resource mismatch」並白抓一次檔案。擴充頁的 chunk 都是本機檔案、
            // 零網路延遲，預載本來就沒有價值——關掉即可，模組仍由 <script type="module"> 載入。
            modulePreload: false,
            chunkSizeWarningLimit: CHUNK_BUDGET_KB,
        },
    }),
    manifest: ({ browser }) => ({
        default_locale: 'en',
        name: '__MSG_extName__',
        short_name: '__MSG_extShortName__',
        description: '__MSG_extDescription__',
        version: '1.1.1.6',
        action: {
            default_title: '__MSG_extShortName__',
        },
        icons: {
            '16': 'icon/16.png',
            '32': 'icon/32.png',
            '48': 'icon/48.png',
            '96': 'icon/96.png',
            '128': 'icon/128.png',
        },
        // scripting：劇場模式的 content script 走動態註冊（見下方 hook）。這個權限**不會**
        // 對使用者顯示任何警告，也不授予任何網站存取權——真正的存取權在
        // optional_host_permissions，使用者按下「劇場模式」時才跳一次原生授權視窗。
        // tabs：遊戲靜音以整個遊戲分頁為範圍（`tabs.update({ muted })`），涵蓋 BGM、語音與
        // 音效而不必改動遊戲頁的音訊物件；不讀取分頁內容。
        // activeTab：「拍照」用 `tabs.captureVisibleTab()`，其授權條件只接受 `<all_urls>` 或
        // `activeTab`；optional_host_permissions（dmm.com，用於注入劇場模式 content script）
        // 不滿足此 API。`<all_urls>` 違反權限精簡（設計原則5），因此維持 activeTab：不顯示
        // 任何警告、不進 host_permissions，且只在使用者實際「呼叫
        // 擴充」（點圖示開 popup／快捷鍵／右鍵選單）當下，對「那個分頁」暫時授予，分頁換頁
        // 或關閉即失效——與拍照「按下當下要看到的畫面」的使用情境完全吻合。
        permissions: ['activeTab', 'alarms', 'notifications', 'scripting', 'tabs'],
        optional_host_permissions: GAME_PAGE_MATCHES,
        ...(browser === 'firefox' ? {
            browser_specific_settings: {
                gecko: {
                    // 首次上架 AMO 後不能再改：換了就是另一個擴充，使用者資料不會跟過去。
                    id: 'fleet-chronometer@fleet-chronometer.pages.dev',
                    strict_min_version: '140.0',
                    data_collection_permissions: {
                        required: ['none'],
                        // 重播、制空計算、編成圖與出擊模擬器按鈕會把遊戲資料放進外部網址，
                        // 點擊時才詢問（entrypoints/overview/external-tool.ts）。
                        optional: ['websiteContent'],
                    },
                },
            },
            // Firefox 政策禁止將私密瀏覽工作階段資料落盤；首版明確排除私密視窗。
            incognito: 'not_allowed' as const,
        } : {}),
    }),
    zip: {
        // WXT 預設略過點開頭的檔案；重建要用同一個 Node 版本。
        includeSources: ['.nvmrc'],
        excludeSources: [
            'samples/**',
            'docs/**',
            'site/**',
            'tests/**',
            'tools/**',
            'fleet-combined-before.png',
            'sortie-diagnosis.png',
            '.preview/**',
            '.site/**',
            '.playwright-mcp/**',
            '.wrangler/**',
        ],
    },
    hooks: {
        // WXT 對 `registration: 'runtime'` 的 content script 會**自動把 matches 塞進
        // `host_permissions`**（見 wxt/dist/types.d.mts 的 registration 說明）。那等於安裝時
        // 就要求 dmm.com 權限，正是本專案「權限精簡」硬約束要避免的事（AGENTS.md 硬約束 7）。
        // 故剝掉網站權限；存取權改由上方的 optional_host_permissions 於執行期索取。
        //
        // **開發模式例外**：WXT serve 會把 Vite origin（localhost:3000）寫進
        // host_permissions，Chrome 靠它才能讓擴充頁跨源載入 @vite/client（否則 CORS
        // 擋下、面板／popup 一片空白）。正式 build 不需要——腳本已打包進擴充。
        // `tests/manifest.test.ts` 斷言的是正式產物 host_permissions 為空。
        'build:manifestGenerated'(wxt, manifest) {
            const m = manifest as { host_permissions?: string[] };
            if (wxt.config.command === 'serve') {
                // WXT 會寫入無 port 的 localhost pattern（等同涵蓋 :3000）；
                // 這裡固定覆寫，避免 theater matches 或剝除邏輯誤傷。
                m.host_permissions = [
                    'http://localhost/*',
                    'http://127.0.0.1/*',
                ];
            } else {
                delete m.host_permissions;
            }
        },
    },
});
