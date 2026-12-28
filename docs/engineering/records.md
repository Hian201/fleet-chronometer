# 出擊、打撈與建造紀錄

## 出擊重播（KC3Kai battleplayer 相容，`utils/replay.ts`＋`db.replays`）

面板 consume 期間把「出擊時艦隊快照＋各節點原始戰鬥封包」累積成 `ReplayRow`（主鍵
sortieKey，put 冪等、重播回填），`toKc3Replay()` 輸出 KC3Kai kancolle-replay
[battleplayer](https://kc3kai.github.io/kancolle-replay/battleplayer.html) 可貼上／可另存圖片的物件。
**格式來源已交叉確認**（player.js 解析端＋poi→kc3 轉換器，2026-07）：頂層
`{ fleet1, fleet2, fleetnum, combined, battles:[{node,data,yasen}], world, mapnum, diff, time }`；
**每個 `battles[i].data` 就是一則原封不動的原始 kcsapi 戰鬥封包**（與
`samples/61-5-jibun-rengou-node52.json` 同格式——該樣本本身即 KC3Kai logger 匯出）。
ship 欄位用 KC3Kai 命名（`mst_id`/`lv`/`equip`/`stars`/`ace`/`exequip`/`nowhps`/`maxhps`），
stats 由 battleplayer 依 mst_id+lv+equip 自算，故不帶。已用真實封包執行期驗證：
raw packet 原封保存、node/rank 歸位、fleet ship shape 正確。
擷取判別：夜戰＝path 含 `midnight` 但排除 `sp_midnight`（開幕夜戰當該節點主資料）；
`battleresult`＝補 rank 到最後節點；其餘帶 `api_f_nowhps` 者為晝戰/航空戰。
若保留的事件流沒有該次出擊的 `api_req_map/start`，就無從建立出擊時艦隊快照；該場只能保留
可建立的摘要，不能補猜編成或重播內容。面板何時開啟本身不是判定條件。
直接播放走 battleplayer 原生 `#fromLZString=`（官方 1.4.4 URI 安全壓縮），因為連合艦隊
重播的 raw JSON fragment 經常超過 30,000 字元上限、只開得到空白播放器；不經 kcrdb／
tinyurl 上傳。交給 battleplayer 的 JSON（網址與超長時複製到剪貼簿的內容）以 `kc3ReplayPlayerJson()` 去掉提督暱稱 `hq`；
本機的複製／下載 JSON 與 PNG 保留，供再匯入。帶遊戲資料開啟外部工具一律經 `entrypoints/overview/external-tool.ts`：
Firefox 以選用資料權限 `websiteContent` 徵求同意，拒絕就不開啟；`permissions.request()` 必須在點擊手勢內先呼叫，
之後改用 `tabs.create()`，因為詢問視窗會耗掉手勢。Chrome 沿用 `window.open()`。出擊紀錄「下載出擊記錄」把複製 JSON、下載 JSON、下載 PNG 重播圖與直接播放收在同一選單；PNG 可見層是本專案卡片，JSON 寫在 alpha。契約鎖在 `tests/replay-kc3-compat.test.ts`（含 61-5 甲水上打擊樣本）。

## 出擊紀錄的展開檢視（`utils/sortie-detail.ts`＋`sections/sortie-log.ts`＋`utils/deckbuilder.ts`＋`utils/sortie-simulator.ts`）

**現行呈現**：一次出擊一張卡，摺疊列兩行（行1＝#第幾次・關卡代號・出擊編成成員；
行2＝節點軌跡＋結果標記），展開才給細節。將出擊作為單位可同時辨識隊伍、路線與結果，
避免把同一場出擊拆成難以追溯的節點流水帳。

**資訊密度對照 KC3Kai 的出擊紀錄展開檢視**（參照圖 `samples/KC3kai_sortie_log.png`，
使用者指定的標竿）：四支艦隊各一欄（主力／護衛／道中支援／決戰支援）＋基地航空隊三隊
編成＋逐節點作戰資訊（敵編成與殘血、rank、索敵、航向、觸接、航空戰、雙方機數增減、
陣形、MVP、提督經驗值、掉落有無）。**與 KC3Kai 的兩處差異**：節點字母改走對照表（見 [maps.md](maps.md)「節點字母」）；
**「基礎經驗值」不在遊戲封包裡**，故本機擷取的紀錄一律沒有——只有從 KC3Kai 匯出匯入的紀錄
會帶（它自己算的 `baseEXP`），UI 因此是「有值才顯示」並標明來源。

**為此擴充了擷取層（皆為 optional 欄位、非索引，故 schema 不需升版；舊資料一律當
「不可考」，不回填猜測值）**：

| 新欄位 | 來源（皆已用真封包驗證） | 為什麼非存不可 |
|---|---|---|
| `SortieLogRow.getExp` | battleresult `api_get_exp` | 提督經驗值，KC3Kai 那張圖的主要數字之一 |
| `SortieLogRow.mvp`／`mvpEscort` | `api_mvp`／`api_mvp_combined`（**1-based**） | 遊戲回傳的**確定值**（非 `analyzeBattle` 的預測）。已用 `samples/6-5-ec_battle.json`＋`6-5-ec_result.json` 同一場交叉驗證：預測值 4 與 `api_mvp` 4 一致，且傷害最高者為 0-based index 3 ⇒ 確認 1-based |
| `SortieLogRow.enemyName` | `api_enemy_info.api_deck_name` | 敵艦隊名（「任務部隊 主力群」） |
| `SortieLogRow.baseExp` | **不在遊戲封包裡**——只有從 KC3Kai 匯出匯入時才有（`baseEXP`） | 基礎經驗值。本機擷取的紀錄永遠沒有這欄，UI 有值才顯示 |
| `SortieLogRow.nodeEventId`／`nodeEventKind` | `api_req_map/start\|next` 的 `api_event_id`／`api_event_kind` | 節點類型（見 [maps.md](maps.md)）。**存原始值不存推導出的標籤**——語意對照日後修正時，舊紀錄會跟著變正確 |
| `SortieLogRow.useItemDrops` | battleresult `api_get_useitem.api_useitem_id`（**例外：尚無真封包**，讀法依 KC3Kai `src/library/objects/Node.js`，見 `THIRD-PARTY-NOTICES.md`） | 道具掉落（秋刀魚等活動道具）。三態：缺席＝不可考；`[]`＝`api_get_useitem` 缺席、已確認沒有道具；`[id]`＝有掉落。欄位存在但格式無法識別時不寫欄位。`api_get_exmap_useitem_id` 語意未證實，不收。同值也寫在 `battleInfo.useItemDrops`，由 `state.ts` 的 `battleResultUseItemDrops` 唯一解析 |
| `ReplayRow.fleet3`／`fleet4` | `api_req_map/start` 當下的第3/4艦隊快照 | 支援艦隊編組。**戰鬥封包的 `api_support_info.api_ship_id` 是艦實例 id、沒有等級與裝備**，要像 KC3Kai 那樣把支援畫成艦隊只能事前快照 |
| `ReplayRow.lbas` | 出擊當下同海域的全部基地航空隊 | `api_air_base_attack` 只會出現「有出擊的那幾波」，答不了「這次三個基地各自的編成與行動」（含防空隊） |

**道中支援／決戰支援的分法**：以「該支援有沒有在 boss 節點出動」判定，不看 deck 編號——
玩家可以把任一隊當道中或決戰。61-3 真封包實測正好兩支（第3艦隊在 25／51、第4艦隊在 53），
這也是「必須分兩欄」的依據。

**出擊模擬器跳轉走 `#backup=`**：simulator.html 的 `{ fleetF, nodes }` hash 會呼叫
`initSimImport`、藏起編成介面並立刻開跑；`{ fleet1, battles }` 與 `#backup=` 才會停在
可編輯畫面。後者是模擬器自己的設定備份契約（CONVERT.loadSave），能帶補強增設與純潛艦
節點的 `subOnly`，並用 LZMA 壓進 fragment 上限。艦船 `unknownstats` 警示來自上游資料表
標記，不能靠填猜測素質消除。契約鎖在 `tests/sortie-simulator.test.ts`。

**制空権シミュレータ跳轉走 `#import:{predeck}`**：`?predeck=` 會整段送給 GitHub Pages，
出擊資料超過 request URI 上限就 414；hash 不上伺服器。noro6/kc-web（v2.54.0 核對）的
`Convert.loadDeckBuilder()` 除
f1～f4／a1～a3 外，另讀 `s`（`a`＝world、`i`＝mapnum、`c[]`＝各格 `c`／`pf`／`ef`／
`f1`／`f2`）與陸航 `sp`（派遣格，對 `c[].c`）。出擊紀錄因此另組
`buildReplayAirCalcDeck()`，不把 `f1.t`／`s`／`sp` 寫進複製用的標準 DeckBuilder JSON。`f1.t` 帶
`api_combined_flag`（1–3），否則 kc-web 把 f1／f2 當兩支單艦隊。f3／f4 支援艦隊保留匯入
（依 kc-web 2.54.0 原始碼核對，並經開發者於 2.54.0 確認 f3／f4 支援戰鬥機不會併入本隊制空：kc-web 只以
f1 或連合 f1＋f2 計主隊制空，f3／f4 獨立算支援火力與航空／對潛支援制空）。`buildReplayDeckBuilder()`
負責編成輸出，「複製 DeckBuilder JSON」與跳轉共用同一套規則：`f2` 只在連合時輸出；
單艦隊由第 3／4 艦隊出擊時（含遊撃部隊）略過與 `f1` 重疊的對應艦隊；艦娘補齊 `luck`（快照 `api_lucky[0]`
或由 `start2` 基礎運＋`kyouka[4]` 還原）、`exa`、有對潛改修（`kyouka[6] > 0`）時的 `asw`（`api_taisen[0]`）、
航空機槽位的 `ac`（`api_onslot`）與 `spi`（海色リボン／白たすき）；KC3Kai 匯入 3 槽艦落在 `equip[slotNum]`
之後的補強増設正規化到 `ix`；陸航只輸已配置（`state === 1`）中隊並以 `ac` 帶實際機數。跳轉時，原為出擊但
封包未觀測到任何波次者（例道中撤退，或目標格缺原始封包而無法確認）保守改輸出待機（`mode: 0`），避免
kc-web 缺 `sp` 時預設轟炸第 1 戰。基地空襲（`kind: 'raid'`）由 `airCalcCells()` 排除、不進 `s.c`。
`c`／`sp` 用出擊 edge id；對得上 kc-web MasterCell 才補節點名並讓陸航對到該格，對不上時敵艦隊
仍匯入。契約鎖在 `tests/air-calc-deck.test.ts`。

**摺疊列（banner）只放「哪一隊、誰帶隊」**：
`#第幾次・關卡代號・**旗艦**・艦隊編制・時間・展開箭頭`＋第二行的節點軌跡與結果標記。
12 艘全名單會把 banner 撐成三行、還把時間與箭頭擠掉；完整名單在展開後逐艘呈現。
編制標籤：連合三種（空母機動／水上打撃／輸送護衛，`api_combined_flag`）＋**遊撃部隊**
（`combined===0` 但主隊 7 艘——只有遊撃部隊艦隊司令部做得到，是封包事實不是猜測）＋單艦隊。

**節點藥丸：節點標籤是主角**。節點字母是 11px 的 `--dim`、rank 是同級距的粗體彩色，
兩個字擠在一起分不清哪個是節點哪個是戰果。現在節點 14px 粗體主要文字色、rank 以一條分隔線
推開並降一級字級；boss 藥丸另加語意色淡底。

**基地空襲節點掛空襲警報圖示**（`public/icons/ui/airraid.svg`）：
節點軌跡的藥丸與節點卡各一顆。**遊戲沒有這個圖示**——它是本專案繪製的回轉警示燈意象，
同樣由 `tools/icons/gen_ui.py` 產生、`normalize.py` 注入描邊，不手改 SVG。

**展開內容一律可折疊**：一次出擊的資訊量太大，全部攤開
反而找不到東西，故分四段、各有自己的開合：

- **出擊編成**：常駐（要看「帶了誰」），但**每艘的裝備預設折疊**——六艘×五格圖示會變成一面
  圖示牆。點艦卡展開單艘，或用區塊標題的「全部裝備」批次開合。艦卡收合時仍顯示 Lv／cond／
  血條／裝備數。
- **支援艦隊／基地航空隊**：整段預設折疊，但**收合時的摘要必須看得出內容**
  （「道中支援 第4艦隊・決戰支援 第3艦隊」「第1基地 出擊・第2基地 出擊・第3基地 防空」）
  ——藏起來讓人找等於沒做（同活動作戰板標籤成員的教訓）。
- **逐節點**：一節點一列、**由上而下＝路線先後順序**（網格排法左→右換行，會讓順序變成
  用猜的），預設收合，可單獨點開或用「全部節點」批次開。收合列放的是要橫向掃描比較的東西
  （節點・rank・boss／夜戰・制空・支援／基地・大破・掉落），細節留給展開。

折疊一律用原生 `<details>`：開合狀態由瀏覽器自己管，分區不必為此多一份 state；方向指示用
`▸`／`▾` 字元而非 `transform: rotate`（rotate 在 `prefers-reduced-motion` 下要關掉，關掉後
兩態長得一樣，狀態訊號就消失了——design-guidelines §4.3）。

**連合艦隊要顯示編成類型**：`api_combined_flag` 1＝空母機動部隊／2＝水上打撃部隊／
3＝輸送護衛部隊（2 已用 `samples/61-5-jibun-rengou-node52.json` 確認）。三者的隨伴艦隊角色
完全不同，只寫「連合艦隊」等於沒說。

**單場 JSON 匯入**：分區工具列的「匯入 JSON」只接受兩種
已確認來源：(a) 本專案 `toKc3Replay()` 產生、帶 `version:4` 的固定格式；(b) KC3Kai logger／
kancolle-replay 現有 fixture 證實的格式（`nodes`＋`eventmap`＋logger battle wrapper）。
`parseSortieImport()` 先辨識格式再逐欄驗證；其他通用 JSON、部分相似物件與未知工具格式一律拒絕。

- **重複判定**：海域＋**戰鬥節點序列**必須完全相同，
  且一律受 **±10 分鐘**邊界限制。兩邊都有重播時，比對 `data`＋實際存在的 `yasen` 完整原始
  封包（物件 key 排序後 FNV-1a）；不混入只存在 KC3Kai wrapper 的 rating/drop/MVP/EXP。
  任一邊沒有封包（既有紀錄的重播已裁剪）才在同一時間窗內只靠時間 fallback。故相同封包跨日
  不會誤判，同時間窗內相同路線但實際戰鬥內容不同也不會誤判。判定在 transaction 內做，命中
  即整個 rollback，不留半筆。
  **「已存在」是預期結果不是錯誤**，UI 用獨立的顏色與訊息，與「格式錯誤」分流。
- **event ID 向 generator 借**（`events.add`→`delete`，同 backup 的 reservation 手法）：
  這樣匯入的 derived rows 永遠不會被未來擷取的 raw event 撞號覆蓋。**但不寫任何 raw event**
  ——匯入的是別處的紀錄，不是本機觀測到的封包（provider 合約）。副作用：匯入過的安裝之後
  就不是「乾淨環境」，備份還原會被拒（與擷取過任何封包同一條規則，見 [backup.md](backup.md)）。
- **KC3Kai 對「沒有夜戰的節點」寫 `"yasen": {}`**（空物件仍是 truthy）：直接 `if (entry.yasen)`
  會讓每個節點都被標成夜戰接續，還會把空物件餵進 `analyzeBattle`。判準改為「至少有一個
  `api_` 開頭的欄位」（`hasPacket()`），`data` 也走同一關。這是靠離線預覽看出來的（見下）。
- **KC3Kai logger 的匯出帶完整結算資訊，但鍵名跟 kcsapi 不一樣**：**檢查欄位缺席前先把整個
  物件的鍵列出來**，避免把不同命名誤判為資料缺席：

  | KC3Kai 鍵 | 意義 | 存進 |
  |---|---|---|
  | `rating` | rank。**會吐 `SS`（完全勝利），遊戲的 `api_win_rank` 只吐 `S`** | `rank`（SS 正規化成 S，與本機擷取同形狀） |
  | `drop` | 掉落艦的 **master id**（0＝沒掉） | `dropMst`＋`drop`（艦名由呼叫端的 `shipName` 解析器補） |
  | `mvp` | `[主隊, 隨伴]` 位置（1-based） | `mvp`／`mvpEscort`（**隨伴只在連合艦隊採用**——單艦隊時它仍會填 1） |
  | `hqEXP` | 提督經驗值（同 `api_get_exp`） | `getExp` |
  | `baseEXP` | 基礎經驗值。**遊戲封包沒有這欄**，只有匯入的紀錄才有 | `baseExp`（UI 有值才顯示，並標明來源） |
  | `boss` | boss 節點旗標 | 與 `nodes[].eventColorNo===5` 互相補強 |

- **本專案自己的 `toKc3Replay()` 匯出不含結算**（那是重播格式，只有戰鬥封包），故走那條路徑
  匯入時 rank 仍為空、節點卡顯示 `analyzeBattle` 依損害率推算的**推定值**（虛線框＋title 標明），
  掉落顯示為不可考、**不顯示「無掉落」**——那是「不知道」不是「沒掉」。
- KC3Kai 的第 3／4 艦隊快照沒有 HP；本專案 `toKc3Replay()` 也沒有 cond。匯入時保留「來源
  未提供」而不是補 0：支援艦隊 HP 在 UI 顯示不可考，主力／護衛 HP 則必須由自身欄位或第一個
  戰鬥封包取得並通過 `0 <= nowhp <= maxhp`、`maxhp > 0` 驗證。
- 匯入的紀錄一律標「匯入」徽章，並自動 `pinned`（否則時間戳很舊的匯入紀錄下一次重播裁剪
  就被掃掉）。
- **清單排序與「第幾次」計數改依時間**（`sortieTime()`）：匯入紀錄拿的是當下最大的 event ID，
  照 ID 排會讓一場三年前的出擊變成「最新一次」。

**版面驗證用離線預覽**（`tools/preview/sortie-log.ts`，開發用、不進 bundle）：
`npx vite-node --config vitest.config.ts tools/preview/sortie-log.ts` 會把 `samples/` 的
KC3Kai logger 匯出轉成本專案的 ReplayRow／SortieLogRow、套 overview 的同一份 CSS，產出
`.preview/sortie-log.html`（深色）與 `-light.html`（亮色），可直接開瀏覽器或用 headless
Chrome 截圖檢視。**完全離線、不連遊戲、不需登入**（帳號安全紅線）。真實資料才看得出
版面問題——手捏假資料看不出 12 艘編成、4 波基地航空隊、12 隻敵艦時會怎麼爆版。

- **「第幾次」是該海域的第幾次出擊**（依時間升冪計數），**不隨篩選變動**——序號是歷史事實，
  篩選只是視窗。故 `numberSorties()` 必須餵全部紀錄，不是篩選後的子集。活動作戰時
  「E3 第 7 次」比時間戳更接近玩家腦中的計數方式。
- **通常／活動兩大分類做成分段控制**（不是下拉）：這是本分區最常切的維度，有幾個選項、
  現在在哪一邊，不展開就該看得到。活動判定＝`world >= 10`，**不列舉活動編號**（每次活動
  都換號，列舉必然過期）。海域下拉只列**該分類裡實際有紀錄的**海域（同裝備全覽的圖示架，
  選項隨資料收斂）。活動再拆「哪一次活動」與「該活動第幾關」：歷次活動各自一組
  En，關卡數跟紀錄走、不寫死五關；切到活動分類預設最新一次。活動主標走
  `event-calendar.ts` 的年份＋季節（「2026夏季」）；遊戲不送這層資訊，表外不從出擊
  時間戳反推。跨年時活動下拉依年份分組、組內只寫季節。卡片在單次活動內顯示
  `E{n}`＋難度徽章，跨活動並列才帶「2025秋季 E3」；官方作戰名與編號（`62-3`）在 title。
- **展開時才解析封包**（含 `analyzeBattle` 戰鬥重放），結果快取；摺疊列只用 `db.sorties`
  摘要＋快照——否則一進分區就要把整個重播層跑一遍。
- **先畫殼、再讀資料**：`render()` 第一件事是 `el.innerHTML = shellHtml()`
  並綁好工具列／匯入面板的事件，**之後**才 await `db.sorties`／`db.replays`。資料讀取慢、丟例外或
  **卡住**（Dexie 版本升級被其他分頁／面板擋住時 `open()` 會無限等待）時，
  整個分區就是一片空白——連「匯入 JSON」都按不到，使用者只看到「介面不見了」而毫無線索。
  現在殼一定先出現，載入中顯示「載入中…」，失敗只影響清單並印出原因（含「關掉其他分頁再
  重新整理」的提示）。`overview/main.ts` 也把 `sec.render()` 包在 try/catch 裡——**任何分區的
  例外都不得靜默留白**。
- **戰鬥細節不另寫一套解析**：直接餵 `utils/battle.ts` 的 `analyzeBattle()`（面板即時監控
用的同一支），故展開看到的與面板顯示的一致，日後解析修正兩邊同時受惠。damecon 由
  快照的裝備 master id 還原（42 要員／43 女神，同 `state.ts getDamecon`），不是猜的。

**兩邊資料的分工要在 UI 上誠實呈現**：節點序列與勝負來自 `db.sorties`（永久保留）；
敵艦等級／制空詳情／基地航空隊組成／支援艦隊編組**只存在於 `db.replays` 的原始封包**，
故沒有重播的舊出擊只顯示摘要那半邊，並明講原因（當時面板未開啟或重播已裁剪），
不假裝那些資訊不存在。

**已用真封包驗證的欄位**（`samples/61-3.json`、`samples/61-5-jibun-rengou-node52.json`，
測試在 `tests/sortie-detail.test.ts`）：

- `api_air_base_attack` 是**陣列**，一波一個元素：`api_base_id`（第幾基地）、
  `api_squadron_plane[]`（`api_mst_id`／`api_count`）、`api_stage1.api_disp_seiku`（該波制空）。
  61-3 boss 節點實測 4 波（基地1×2＋基地2×2），各波制空與損失皆不同，故 UI **一波一行**。
  ⚠️ 基地「防空」的 `api_destruction_battle.api_air_base_attack` 是**物件不是陣列**，
  兩者同名不同形；`lbasWaves()` 只認陣列，空襲節點走 `db.sorties` 的 raid 摘要。
- `api_support_info` 的 `api_support_airatack`（航空／對潛系）與 `api_support_hourai`
  （砲擊系）擇一非 null，兩者都帶 `api_deck_id` 與 `api_ship_id[]`。
  **`api_ship_id` 是艦實例 id 不是 master id**——UI 靠目前的 `GameState.ships` 反查艦名，
  查不到就顯示 `#id`（不猜）。已用 poi/lib-battle 對照與 61-5 真封包確認
  `api_support_flag` 的 1／2／3／4 分別對應航空／砲擊／雷擊／對潛；未知值才依存在的
  支援結構回退，並保留原始 flag 供除錯。
- `api_selected_rank`：1丁 2丙 3乙 4甲（三份甲難度樣本皆為 4）。

**節點標籤走 `utils/map-node-letters.ts` 的查表**：有對照顯示字母、沒有顯示原始 edge 編號，
絕不推算（兩種推算法皆已被真實資料否證，見 [maps.md](maps.md)「節點字母」）。

## 出擊帳單估算（`utils/sortie-bill.ts`＋`utils/sortie-bill-attribution.ts`＋`db.sortieBills`）

**記帳方式是發生制**：帳單記的是「這一趟留下多少待付的帳」，不是玩家哪天補給、入渠付了多少。
`EventProjector` 在 `api_req_map/start` 套用後擷取參與艦（出擊艦隊；聯合艦隊由第一艦隊出擊時加第二
艦隊）的燃彈、搭載數與 `api_ndock_item`，出擊後第一筆 `api_port/port` 套用後以同一批艦的差結算，寫入
`db.sortieBills`（主鍵 `sortieKey`）。回港不補給、不修、換別的船出擊，或帶傷、未補滿再出擊，都只影響
各趟自己的出擊前狀態，不會重複或漏記；之後的補給、入渠封包不讀。代價：帳最後沒付的情況會多算——
泊地修理修好的傷、修理前就解體或當素材的艦。介面因此標題寫「估算」。

- **要付的帳**＝補給燃彈＋艦載機每架 5 鋁土＋修理燃料、鋼材。結婚艦的補給折扣對總缺額取整，各趟各自
  取整只是近似，標推算。
- **途中進出**＝出擊開始與回港兩筆餘額之差，是「途中取得 − 基地航空隊出擊消耗 − 噴射機鋼材」的合計，
  不再拆；出擊期間（自然回復上限以下時）的自然回復也在內，單趟淨成本因此略為偏低（每 3 分鐘燃彈鋼 3、鋁 1），
  帳單不存回港時刻，無從扣除。出擊開始的餘額只在上一筆母港封包之後沒有 state 未追蹤的資材進出時才可信（白名單
  `keepsMaterialsTracked()`；任務領獎、解體、廢棄、入渠開始、改造、遠征結果、`set_plane` 等都會讓它變
  不可考）。不可考時淨成本只含要付的帳。
- **淨成本**＝要付的帳 − 途中進出。海域彙總（`summarizeBills()`）以它平均，活動海域依出擊當下的難度
  （`difficulty`）分開。
- **支援艦隊**：出擊開始時正在跑同海域支援遠征（`api_disp_no` 33／34／S1／S2）的艦隊，依消耗規則另算
  一份存在 `support`：燃料 50%、彈藥在正規空母／輕空母／水上機母艦合計 3 艘以上時 40%，否則 80%，
  小數進位；擊落數取戰鬥封包 `api_support_airatack` 的 stage1／stage2 `api_f_lostcount`。噴射機鋼材未計。
- **回港後才付、讀取時歸屬**：`db.materialUse` 的 bucket（帶 `shipId`）歸給之前最近一趟
  `damagedShipIds` 含該艦的出擊，同一趟同一艘最多一個（之後再用桶是別的傷）；`airSupply`（基地航空隊補充；補充前餘額不可信時改用「缺機數 × 規則費率」推算，缺機數也查不到才為 null）歸給之前
  同海域最近一趟。兩者與支援艦隊都另列，不併入淨成本。
- **強力友軍的高速建造材**：出擊前後兩筆母港餘額之差，落在 `specialDelta`，不另外推算。KC3Kai
  `src/library/managers/SortieManager.js` 的做法相同：母港 `api_friendly_setting.api_request_type` 非 0（強力）時，
  以「出擊前高速建造材＋途中取得−回港餘額」計消耗。
- 用桶時 state 把該艦 `api_ndock_item` 清為 `[0, 0]`，否則用桶後不經母港直接出擊會少算修理費。
- 卡片展開後帳單區塊預設折疊，摘要列淨成本；DB v17、備份 v11 起才有，不回填。

## 不記錄的海域（`utils/sortie-exclude.ts`＋`sections/sortie-log.ts`＋`utils/event-projector.ts`）

使用者在出擊紀錄分區指定通常海域（world 1–9），之後在這些海域的出擊不寫 `db.sorties`／
`db.replays`；打撈紀錄由 `db.sorties` 衍生，因此一併不收錄。

- **只擋 derived 寫入**：`EventProjector` 的 `skipSortieMap` 在 `api_req_map/start` 的 reducer
  套用後判定一次（`skipCurrentSortie`），整場沿用，出擊途中改設定不會只記半場。
  `GameState.applyEvent()` 照常執行，任務計數、戰況顯示與 raw events 都不受影響；既有紀錄不刪、
  不藏。
- **例外「仍統計道具掉落」**（預設關閉，localStorage `kc-sortie-exclude-catch`，隨完整備份走
  `sortieExcludeCatch`）：打開時，排除海域的戰鬥結算仍寫一筆 `catchOnly: true` 的 `db.sorties` 列，
  欄位與一般結算列相同；不存重播、不寫出擊帳單、不寫基地空襲列，也不標斬殺。開關同樣在
  `api_req_map/start` 定案（`catchOnlyCurrentSortie`）。理由：常設為不記錄的周回圖（例如刷閃的
  1-1）也是秋刀魚漁場，道具捕撈統計需要所有已知結果的場次當分母，只記有掉落的場次會失真。
  只有「打撈紀錄 › 道具捕撈」讀這種列；出擊紀錄、艦娘打撈、LLM 匯出、Boss HP 回推與
  `markLatestBossCleared()` 一律跳過。新增讀 `db.sorties` 的功能也要決定是否跳過。
- **斬殺標記**：被排除的海域不執行 `markLatestBossCleared()`，否則斬殺會標到該圖較舊的紀錄上。
- **活動海域不可指定**：活動的 Boss HP 斬殺線與斬殺旗標要從 sorties／replays 回推。
- **設定與時機**：名單存 localStorage（`kc-sortie-exclude-maps`，panel 與 overview 同源共享），
  面板以 `storage` 事件同步；讀寫失敗一律退回「不排除」，寧可多記也不漏記。判定發生在面板投影
  時：面板沒開時累積的事件，於下次開面板補投影時依當下名單判定。名單隨完整備份走
  （`sortieExclude`，見 [backup.md](backup.md)）。
- **候選清單**：start2 `api_mst_mapinfo` 的通常海域，加上紀錄裡出現過、master 已沒有的關；不寫死
  關卡表。選單的大區名、關名與作戰名查 `utils/map-names.ts`（規範見
  `docs/translation-guidelines.md`「海域與關卡名稱」）；master 名稱與表中日文不一致（遊戲改名）時
  省略譯名。
- 測試：`tests/sortie-exclude.test.ts`、`tests/event-projector.test.ts`（不記錄的海域與道具掉落例外）、
  `tests/backup-sortie-exclude.test.ts`。

## 打撈紀錄的道具捕撈（`utils/item-catch-stats.ts`＋`sections/item-catch.ts`）

「打撈紀錄」分成「艦娘打撈」與「道具捕撈」兩個子分頁（hash `sub=ship|item`，網址參數 → 上次選的
→ 艦娘打撈；選擇存 localStorage `kc-drop-log-sub`）。道具捕撈只讀 `db.sorties` 的 `useItemDrops`，
預設看秋刀魚（useitem 68），可切換紀錄中出現過的其他道具。
秋刀魚祭的設計理由、證據界線、歷年資料與每季開季更新清單見 [`saury-plan.md`](../saury-plan.md)。

- **版面**：工具列只常駐季別、道具、期間與「設定與提醒」；換海域提醒、爆雷提醒、自填結束時刻與清除捕撈專用紀錄
  收在錨定工具列的設定浮層（點外面或 Esc 收起），按鈕旁的短摘要顯示提醒與爆雷開關狀態。下方是目標進度帶，
  再下方左欄漁場捕撈狀況、右欄任務鏈與兌換；`.ic` 容器 ≤980px 或沒有任務鏈時改單欄。
  非秋刀魚道具或「全部期間」時，進度帶退回摘要（已記錄捕獲、活動期間、目前持有、觀測區間、首筆捕獲、不可考）。
- **目標進度帶**（有任務鏈時）：主數字「還要撈 N 尾」；手上夠了顯示「手上已夠」；持有不可考時寫「還需 N 尾」，
  旁列只寫一次「目前持有 不可考」。進度條以剩餘需求與最高持有門檻取大者為全長、目前持有為填色，
  刻度標出各持有任務門檻（已完成的淡化）。

- **三個數字分開**：`n`＝道具結果已知的結算場數（含 `[]`）；`k`＝其中有該道具的場數；
  `u`＝`useItemDrops` 缺席（舊紀錄、匯入列）的不可考場數，不併入 `n`。捕獲條數另按 id 出現次數加總。
  出擊趟數是相異 `sortieKey`，一趟多個漁點時場數多於趟數。基地空襲不列入。
- **只收通常海域**：活動海域（world >= 10，`isCatchRow()`）的結算不列入統計，也不出現在道具下拉。
  秋刀魚祭的漁場歷來是通常海域，活動海域的道具混進來會讓大海域分組與換海域判斷失真；營運明說
  活動海域也算漁場時再改。
- **季別**（`utils/catch-season.ts`）：`CATCH_SEASONS` 每季一列（開始＝官方開始維護的預定結束時刻，
  2026 年為 11-24 20:30 JST；結束＝官方公告的結束時刻，未公告為 null），每年新增、舊的保留。子頁的
  「季別」下拉預設最新一季，另有「全部期間」；期間＝所選季與日期篩選的交集，摘要列顯示「活動期間」。
  季的截止依序取官方結束、玩家自填、推算的「不晚於」、下一季開始，都沒有就是進行中。開服前與結束後
  不會掉魚，季外的場次只會稀釋紀錄；維護提早結束時，提早開服到預定時刻之間的場次不列入。
- **玩家自填結束時刻**：子頁「結束時刻（日本時間）」欄位，存 localStorage `kc-catch-season-user-end`
  （季 id → 時刻），不進備份；官方結束已內建或選「全部期間」時不顯示。早於季節開始的值不存，已存的也不採用。
  面板爆雷提醒也用同一個截止。
- **結束推算**：面板把每則 raw event（含重播）與套用前的秋刀魚持有數餵給 `SeasonEndDetector`。遊戲的
  道具清單只列數量 ≥ 1 的道具（開發者 2026-08-31 備份的登入清單 31 筆全 ≥ 1，往年回收過的 68 整筆
  不在），回收與換光在清單上一樣；所以改看「重新載入（`api_start2/getData`）前持有 > 0、上次完整清單
  後沒有兌換或任務領獎（之後再撈到秋刀魚則恢復，持有必定 ≥ 1），重新載入後的清單沒有秋刀魚」，推定活動已結束。
  任務領獎無法分辨有沒有交出秋刀魚，一律當消耗，所以最後一次捕獲之後還領過任務的季推不出來。回收不一定在結束那次維修
  （2026 年的南瓜等到下一次維修才回收），所以只給範圍：不早於季內最後一次撈到秋刀魚（raw event 與 `db.sorties`
  取較晚者，都沒有則為季節開始），不晚於看到回收；統計截止取後者，摘要標「A～B 之間（推算）」。結果存 localStorage
  `kc-catch-season-end`（每季只留第一次推出的），不進備份。結束前就換光的季推不出來。
- **清除捕撈專用紀錄**：所選季有 `catchOnly` 列時，子頁出現「清除 {季} 的捕撈專用紀錄（n 筆）」，確認後
  依當下期間重新查出該季的 `catchOnly` 列再刪，一般出擊紀錄不動；由玩家主動刪除，同出擊紀錄刪除重播的作法。
  CSV 與單場 JSON 匯入去重、AI 分析的近期 rank 都不看 `catchOnly` 列。
- **分組**：大海域（`map` 前段）→ 海域 → 節點（原始 edge id，字母查 `map-node-letters.ts`）；
  節點再分 S／A／其他。期間內有紀錄的戰鬥節點全部列出，從未捕獲也保留 0，分母不因首筆捕獲改變。
- **參考漁場範圍**：所選季的 `CATCH_SEASONS.likelyGrounds`（地圖 → `'all'`／`'boss'`／`{ boss?, nodes }`）只在看秋刀魚時套用：
  範圍內的戰鬥（`'all'` 全圖、`'boss'` 僅 Boss、`{ boss?, nodes }` Boss 與指定節點字母，依 `nodeLetter()` 比對）才算場次；
  範圍外的戰鬥撈到魚照算，地圖列與節點標「範圍外」（`outside` 場數），沒撈到不列入。
  其他道具與「全部期間」不限。2026 季以維護前後 `api_mst_mapbgm` 換曲的 17 張海域為底，重疊於 2025 掉落點表的 13 張海域
  收斂至參考節點，僅換曲的 2-1～2-4 維持全圖／Boss 範圍；未換曲但已有本季捕獲回報的 7-4 依往年點位（Boss・H・J）列入，
  共 18 張。皆屬推測，不是本季掉落證據。
  大海域分組只是整理方式，不代表遊戲內共用同一個隱藏值。
- **任務鏈與兌換**（`utils/saury-chain.ts`）：看某一季的秋刀魚、且 `SAURY_CHAINS` 有該季資料時，右欄依建議順序分兩段：
  階段一持有任務（含前置演習），階段二消耗任務與限量兌換；標題旁顯示「全部 N 尾」與完成步數（只數做完的，不計入的步驟從分母扣掉），
  兩段之間的分隔線在最高持有任務完成前提醒先別消耗（全頁只在這裡提醒一次），完成後轉中性。持有數已達門檻但
  任務未完成時標「已達」；分次兌換顯示剩餘尾數。計算方式收在可點開的「計算說明」。持有任務受注時只檢查持有數、
  不消耗，所以全部所需＝max(最高持有門檻, 消耗合計)；2026 季為 max(27, 8＋20＋27＋7×2)＝69。還要撈＝
  max(未完成持有任務的最高門檻, 未完成且仍計入的消耗) − 目前持有。刺身、塩焼不限次數，不列入。
  任務狀態取自任務導覽的 `buildQuestFlow()`，但本機領獎紀錄只認該季開始之後的（編號每年重用）；週任 369 本季領過
  一次即算鏈上完成。兌換的 `api_req_member/itemuse` 欄位對應沒有真封包，不自動判定。消耗與兌換步驟的勾選框表示「計入」，預設全勾；
  已換或不打算做的由玩家取消勾選（工廠任務例如沒有震電）。存 localStorage `kc-saury-chain` 的是「不計入」次數，畫面反過來呈現，
  依季分開，不隨完整備份走。遊戲裡做完的步驟標實心「已完成」、勾選框收起；玩家取消的標虛線「不計入」，兩者不混用。
  右欄底部另有可點開的「撈魚參考資訊」：有加成的裝備與艦、爆雷注意、蒲燒換得的秋刀魚の缶詰用途。只列定性說明，不計算補正。
- **漁場表欄位**（大海域與海域列共用）：
  - 近期 12 場：`recentOutcomes`，該列最後 12 場結算由舊到新；有魚（≥2 尾較高）、S／A 無魚、其他等級無魚、
    不可考四種格，不足 12 場補空格。
  - 近 6／24 時：以所選截止日（沒選則現在）為基準的捕獲條數；啟用換海域提醒時，大海域列下方加時窗內條數對門檻的細條。
  - 之後無獲：上次捕獲後的已知無魚場數（再分 S／A，夾雜的不可考另計）。期間內有已知結果卻從未捕獲時，
    以淡字顯示已知場數並標「本期間未曾捕獲」；只有不可考場次時顯示 –。
  - 距最後戰鬥：現在減最後一場結算時刻（分／小時／天），完整時刻在 `title`；每分鐘與切回分頁時就地更新文字。
    截止日早於現在（歷史檢視）時改顯示絕對時刻。不用「上次捕獲」算，因為打了沒魚也算碰過這片海。
  - 累計：捕獲條數，小字為有獲場數／已知場數，有不可考時加 `+u?`。
  - 上次捕獲（含出擊紀錄深連結）放在展開海域後的節點表下方。
  同時間的先後以 event id 決定。這些都是紀錄事實，不推算枯竭、恢復或掉率；無獲場數不設醒目門檻。
- **排序與展開**：依海域（預設）／最近活躍（最後戰鬥新到舊）／連續無獲優先，後兩者大海域與海域都排。
  連續無獲優先用 `compareDryCatch()`：從未捕獲的以已知場數參與比較、同數時排在曾捕獲者前，只有不可考的排最後。
  首次載入且沒有展開狀態時，自動展開最後戰鬥最新的兩個大海域。
- **參考漁場清單**：漁場表下列出所選期間尚未出擊的參考漁場；沒開「仍統計道具掉落」的不記錄海域不列入
  （那裡的戰鬥不會寫入，永遠看起來像沒去過）。完整清單與點位收在可點開的清單裡。
- **目前持有**：`GameState.useItemCount()`；庫存尚未觀測時顯示不可考，不顯示 0。
- **不記錄的海域**：子頁列出名單；沒開「仍統計道具掉落」時以警示條放在進度帶上方，開了則以淡字放在表底。`catchOnly` 列（見「不記錄的海域」）照常計入，但「上次捕獲」
  落在這種列時不給出擊紀錄深連結（那一場不在出擊紀錄裡）。
- **載入與更新**：先畫殼；期間改變才用 `ts` 索引重讀，過期查詢以序號丟棄。收到 battleresult
  通知後等 1.5 秒（投影由面板寫，與通知先後不保證），只讀較新的列合併，重畫時保留展開狀態。
- **自訂換海域提醒**（`utils/catch-alert.ts`，預設關閉）：玩家在設定浮層的「自訂換海域提醒」填
  「最近幾小時」X（1–168）與條數 N（1–999），沒有預設值；勾選開關時套到目前選的道具，已啟用時改數值沿用原本的道具。設定存 localStorage
  `kc-catch-alert`，不隨完整備份走。面板在 live battleresult 投影後讀 `db.sorties`，同一大海域
  （通常海域）在 (現在−X, 現在] 內捕獲 ≥ N 就發一則系統通知（既有 `notifications` 權限，通知 id
  `kc-catch-alert-<大海域>`）。不連發：各大海域的上次通知時刻存 `kc-catch-alert-fired`（規則一換就作廢），
  之後只有最近 X 小時內的條數曾掉到 N 以下（逐一檢查上次通知後每條魚滿 X 小時、不再計入的時刻）再回到 N 才再通知；
  上次通知超過 7 天就不追查、當成已離開；該場沒撈到目標道具就不檢查。子頁在沒選截止日、且起始日不晚於時窗開頭時，
  於已達條件的大海域標「達到提醒」。
  文案只說「達到自訂條件」，不說枯竭。面板沒開就沒有紀錄，也不會通知。
- 測試：`tests/item-catch-stats.test.ts`、`tests/saury-chain.test.ts`、`tests/catch-alert.test.ts`、`tests/catch-season.test.ts`、
  `tests/sortie-drop.test.ts`、`tests/overview-routes.test.ts`；
  離線預覽 `tools/preview/item-catch.ts`。

## 打撈紀錄／建造紀錄的 CSV 匯出入（`utils/csv.ts`＋`drop-log-import.ts`＋`build-log-import.ts`）

**CSV 契約**：打撈紀錄（`db.sorties` 中有掉落的列）與建造紀錄（`db.factory` 的 `build`／
`speedup`）提供 CSV 匯出入，以便搬移與備份還原前保留資料；格式相容「航海日誌拡張版」
（Nishisonic/logbook，MIT，同 `map-node-kind.ts` 引用的
上游）匯出的戦績／ドロップ報告書、建造報告書。

**匯出格式刻意不跟隨「畫面顯示什麼就匯出什麼」的既有慣例**（ships.ts／equipment.ts）：
那兩區是唯讀報表，這兩區的匯出是**可重新匯入的資料交換格式**，故改用固定欄位集合、
英文小寫識別碼當表頭（`ts,map,node,boss,rank,drop,dropMst` /
`ts,kind,shipMst,shipName,fuel,ammo,steel,bauxite,devmat,torch,secretary,secretaryName,hqLv`），
不受目前欄位開關或語言影響——語言切換不能讓自己匯出的檔案變成自己讀不回來。

**`db.sorties`／`db.factory` 是 provider-contract 的 derived tables，正常只能經
`EventProjector` 投影寫入**（AGENTS.md 硬約束 3）。CSV 匯入沿用 `utils/sortie-import.ts` 已建立的
例外路徑：event ID 向 events key generator 借（`add`→`delete`，只前進不回頭），確保匯入列
不會與未來擷取的 raw event 撞號，但**不寫任何 raw event**；每一列匯入都標 `imported: true`
（`SortieLogRow`／`FactoryLogRow` 的 optional 欄位，無索引故不需升 schema 版本），UI 顯示徽章與 `sl-flag.imported`／`sortie-log.ts` 同一套視覺語意。

**去重刻意不是「整批要嘛全進要嘛全退」**（與 `importSortie()` 不同）：CSV 批量匯入的常見
情境是「這份清單裡有一半我已經有了」，故逐列比對，重複的跳過並計入「重複」，其餘新列照常
寫入，交易只在單一列的 DB 寫入層級失敗時才整個 rollback。打撈紀錄的去重鍵是「同海域＋時間
±10 分鐘＋（有 master id 就比對它否則比對名稱）」；建造紀錄故意收窄到 ±2 分鐘**並要求投入
資材完全相同**——建造事件比掉落密集得多（常見「同時間排開好幾艘同配方」），寬鬆的時間窗
會把兩艘不同的船誤判成同一筆重複。

**相容「航海日誌拡張版」的匯出**：該工具的「CSV」其實是 **Tab 分隔＋CRLF、不做欄位跳脫**
（來源：`logbook/gui/logic/CreateReportLogic.writeCsv()`——`StringUtils.join(header, '\t')`），
`parseDelimitedText()`（`utils/csv.ts`）靠表頭那一行 tab 數 vs 逗號數自動判斷分隔符，兩種
來源共用同一支解析器。逐欄語意皆依原始碼（`CreateReportLogic`／`BattleResultDto`／
`MapCellDto`）轉寫、非猜測，但**沒有實機樣本佐證**，故解析器對任何不符預期的列一律跳過並
記錄原因（`skipped: {line, reason}[]`），不猜一個可能錯誤的值（同 `map-node-kind.ts` 的
「沒有樣本佐證的一律不猜」）：

- 戦績／ドロップ報告書的「マス」欄（`MapCellDto.getReportString()`）格式為
  `"マップ:{area}-{mapNo} セル:{cell}"`（或啟用字母化設定時多帶 `-{字母}`），是唯一能可靠
  取出 `world-mapnum` 的欄位——「海域」欄實際是 `getQuestName()`（作戰文字，非數字編號），
  **不能拿來解析 map**。セル／字母是該工具自己的格子概念，與本專案的 edge id 不是同一種東西
  （見 [maps.md](maps.md)「節點字母」），故 CSV 匯入的 `node` 一律當不可考（`0`，UI 顯示 `?`），只取到海域。
- 「ランク」欄（`ResultRank.toString()`）可能是簡寫 `S` 或完整文字如「完全勝利!!S」「敗北E」
  ——兩種形式恰好都以 rank 字母結尾，故一律取尾字元，不需要分支處理兩種格式。
- 「ドロップ艦娘」為空或等於「※空きなし」代表沒有掉落，這種列**靜默跳過、不計入
  `skipped`**（不是解析錯誤，是「這場沒有掉落」的正常情況，同本機擷取只收「有掉落」列的
  既有規則）。「ドロップアイテム」（裝備掉落）本專案不記錄，忽略。
- 建造報告書的「名前」／「秘書艦」是**艦名字串、不是 master id**，只能靠目前 master 反查
  （`reverseShipLookup()`：對 `GameState.master` 建一次性「艦名→id」表，第一個符合的優先）。
  查不到時存進 optional 欄位 `importedShipName`／`importedSecretaryName`讓 UI 至少能顯示原始名字，**不假裝知道是哪個 master id**、也不得回頭當
  `shipMst`／`secretary` 使用。建造報告書沒有「高速建造材」欄，故其匯入列 `used[4]` 固定
  為 0、`kind` 固定為 `'build'`（航海日誌沒有另外記錄「高速完工」事件）。
- 日期一律是 `yyyy-MM-dd HH:mm:ss`（`AppConstants.DATE_FORMAT`），**無時區資訊，只能當本地
  時間解析**——與封包擷取的絕對時間戳不同源，屬已知的精度限制而非臆測。

**打撈紀錄提供「新船／非新船」篩選**，判準與面板 Drop 晶片相同：打撈當下鎮守府沒有這條艦線
（以基礎形態比對）就算新船，拆解、餵掉或轟沈後再撈到也算；同一次出擊撈到兩艘同艦線時，
第二艘起不算（撈到的船回港才進名冊，`GameState` 另記本次出擊已撈到的艦線）。結算當下的結論
存進 `SortieLogRow.dropNew`，`utils/drop-new-ship.ts` 直接照用。缺這個欄位的舊紀錄與匯入列
無法還原當時名冊，改依 `shipObtained` 的首次自動入手觀測推算第一次入手的那一撈；拆解後再撈到的
舊紀錄推不出來，當非新船。各筆掉落以 `SortieLogRow.eventId` 區分。打撈與建造紀錄共用分頁、關鍵字及時間篩選行為。

**測試**：`tests/csv.test.ts`（分隔符偵測／跳脫／往返）、`tests/drop-log-import.test.ts`、
`tests/build-log-import.test.ts`（自家格式往返、航海日誌相容解析、去重與 event ID 借號皆以
node 純函式＋`fake-indexeddb` 驗證，同 `sortie-import.test.ts` 的手法）。

## 改修日程（`utils/akashi-schedule.ts`＋`akashi-schedule-data.ts`＋`tools/akashi-schedule/`）

回答「今天能改修什麼、要用哪艘改修秘書艦」。改修工廠只有明石／明石改當第一艦隊旗艦時開得起來，
可改修的裝備由**第一艦隊第 2 位的艦（介面稱「改修秘書艦」，日文 2番艦）**與星期共同決定，
清單在 JST 00:00 換表（與任務的 05:00 不同，`jstWeekday()` 因此自己算 UTC+9）。

- **資料來源**：產生器 `tools/akashi-schedule/generate.py` 以 wikiwiki 改修表為主、KC3Kai
  `src/data/akashi.json` 交叉比對，產出 `utils/akashi-schedule-data.ts`（376 件裝備，二番艦已展開
  改造形態）。兩個來源與授權見 `THIRD-PARTY-NOTICES.md` 第 12 節。產生物勿手改。
- **展開規則**：來源表列出的艦名含其之後的所有改造形態（含改裝換型），但同一件裝備另外單獨列出
  某個形態時以較具體者為準（例：某日「能代」◯ 而「能代改二」×，該日只到能代改）。來源的例外註記
  （「○○は不可」「○○以降は不可」等）由產生器逐條解析，遇到沒見過的寫法會中止而不是略過。
- **明石單獨**：`AKASHI_SOLO`（二番艦 id 0）代表該日不需要改修秘書艦。KC3Kai 以「明石／明石改」
  出現在清單內表示同一件事，產生器逐日核對一致後換成這個標記。
- **未確認**：`AKASHI_UNCONFIRMED` 是來源有收錄、但星期旗標尚未確認的裝備（目前 4 件）。持有時面板
  標「資料待確認」，不猜。整張表查不到的裝備多半根本不能改修，不標成資料漏收。
- **改修上限**：wiki 改修表把有上限的裝備寫成「初期～★4」，產生器記進 `AKASHI_MAX_LEVEL`。`remodel_slotlist`
  各配方的 `api_max_level` 是改修上限星數，`-1` 為無上限（KC3Kai `natsuiro.js` 改修選單據此改顯示上限；
  尚無本專案樣本）。`GameState.remodelMaxLevel()` 以裝備 master id 記下見過的上限（無上限記 10）：同一份
  選單取最寬，未出現在選單的裝備保留先前所見。`akashiMaxLevel()` 以選單所見優先、沒見過用資料表，因為
  遊戲更新可能先於 wiki；選單所見高於資料表時，面板「今日改修」與總括一週總表標 `≤★N↑`（解除則 `★max↑`），
  否則上限低於 ★10 才標 `≤★N`。★10 是共通上限，不另提示。
- **紀錄彙總的限制**：成功率只由改修段階（★）與秘書艦是明石或明石改決定，改修秘書艦不影響成敗，
  故彙總不按改修秘書艦分組；`db.factory` 也沒有記錄它（記了對成功率沒有解釋力）。
- **大類分組與排序**：`utils/akashi-categories.ts` 依 `api_type[2]` 將可改修裝備分為 9 個互斥大類
  （主砲／副砲・對空・砲彈／魚雷・潛水裝備／艦載機／水上機・哨戒機／基地航空隊／電探／對潛／上陸・夜戰・其他，
  未知類別歸「其他」）；面板與總括兩邊一律依圖鑑順（`api_sortno`，缺值退回 master id）排序，
  總括一週總表以持有在前為第一鍵。
- **釘選同步**：`utils/improve-pins.ts` 以 `localStorage` 鍵 `kc-improve-pins` 記錄釘選裝備的
  master id 陣列，面板與總括每列皆可切換並以 `storage` 事件雙向同步，並隨完整備份檔頂層選填欄位
  `improvePins` 往返（`BACKUP_SCHEMA_VERSION = 17`，見 [backup.md](backup.md)）；面板上次選中的大類另存
  `kc-panel-improve-cat`（不進備份）。
- **面板與總括篩選結構**：面板「今日改修」在標頭下方放固定 10 顆圖示分類鈕（📌＋9 大類，單選、0 件停用、
  搜尋時忽略大類並改計命中數），清單依原始裝備類別插小段標題（📌 檢視不插）；總括「工廠 › 改修日程」一週總表
  提供三段範圍（可立即改修／只看持有／全部）與裝備圖示篩選架（📌＋實際出現的裝備圖示多選聯集），
  表格固定依 9 大類分 `<tbody>` 並以實測表頭高度黏附分段標題。
- **目前二番艦（C1）**：`currentHelperMasterId()` 取第一艦隊第 2 位的艦 master id，`groupHelpers()`
  精確比對改造形態並將目前二番艦排至首位；面板「今日改修」以 `--sparkle`＋底線高亮（不加 `✓`），
  總括右欄「今日可用的改修秘書艦」未手動指定時預設選中目前二番艦，一週總表今日欄對應 `○` 亦加 `--sparkle`＋底線；
  面板與總括的秘書艦 hover 皆以 `helperHoverName()` 寫成「當前語言名稱（日文原名）」（括號依語系本地化，不分大小寫相同時省略括號）。
- **全滿星裝備（C2）**：`allHeldMaxedGears()` 找出持有實例全數達改修上限（優先取 `remodel_slotlist`
  見過上限，否則取資料表，預設 ★10）的裝備；面板各小段（含 📌 檢視）與總括總表各段／秘書艦反查清單
  皆將全滿星排至持有層段尾並淡化，改掛 `akashiMaxedHtml()` 的「全滿」標記（不與 `★max↑` 混用；
  上限低於 ★10 時不再並排顯示 `≤★N`，改將上限星數寫進全滿標記的 hover 說明）。只沉底、不提供隱藏：
  ★10 的裝備常還能改修更新成上位裝備，而 `AKASHI_SCHEDULE` 沒有更新鏈，隱藏會把仍有用的列一併藏掉。
  C1 同理只做標示、不做篩選，不多佔高度也不多一個篩選狀態。

## 改修試算（`utils/akashi-cost.ts`＋`akashi-cost-data.ts`＋`sections/akashi-calc*.ts`）

回答「點選目標裝備，鎮守府現有的資源與裝備離完成還差多少」。只讀本機狀態做當下試算，不寫 DB、
不預留庫存、不推算到達日。設計依據見 [`docs/akashi-cost-plan.md`](../akashi-cost-plan.md)。

- **資料來源**：日程產生器同一次執行另由 `tools/akashi-schedule/cost.py` 產出 `utils/akashi-cost-data.ts`，
  每個 wiki「初期」子區塊一筆（逐段資材的一般／確實化兩組值、消耗品、四資源、普通改修與各更新分支的
  二番艦與曜日、更新目標與產出星級）。外層以「初期」切子區塊、內層以最右更新欄配對 ★max；未配對名稱或
  配對歧義非零時產生器以非零碼結束。曜日 `?` 進 `unknownDays`，不當開放或關閉；「※」與「更新不可」
  提示只排除本分支當日的更新，不禁止普通改修。報告另列語意未明的更新欄 tooltip（例如 15.5cm三連装副砲改
  依大和型形態的更新去向），配方只採有效目標本身。配方表只由工廠分區靜態匯入。
- **純函式**：主線四個——`pickDefaultBody()`（預設本體）、`rankRoutes()`（目標選擇器路線排序，路線由
  `routesTo()` 列舉）、`resolveSegments()`（各段二番艦組合）、`computeCost()`（步驟、需求、可用、缺口）；一層自製另有
  `makeRecipes()`（配方）、`makeOptions()`（可自製的列）、`applySelfMade()`（合併需求與缺口）。
  持有艦、裝備實例與庫存由介面層從 `GameState` 整理後傳入，函式不碰 state、i18n 與 DOM。
- **預設本體**：直接升星取未達上限中星級最高的實例（全數達上限取最高並標達標）；更新取得取星級最高者
  （含 ★MAX，更新前必須先改到上限）；未持有或裝備庫未載入用假設 ★0。同為 ★0 時已鎖定或使用中者優先，
  把可消耗的同型留在材料池。介面記錄本體來源：自動選定的本體在套用捷徑、換起點、試算目的改變與裝備庫
  首次載入時重挑；玩家手動指定的保留，只在實例失效時要求重選。
- **路線排序**：同一目標依「可執行優先」分四類——已持有目標直接升星、已持有前身經更新、未持有前身但有
  更新配方、假設已持有目標直接升星；類內依剩餘改修＋更新次數、再依跳數。第四類在有取得配方時不排第一，
  避免假設本體掩蓋取得成本。次數只用於排序與提示，不代表材料多寡。
- **二番艦組合按段選**：每次改修只看當下二番艦與星期，同一裝備的多個子區塊就是不同組合，所以普通段
  （依各子區塊段階邊界聯集切段）與每次更新各自選組。只比本次策略下實際採用的費率與實際步數；簽章相同
  合併。多組時依序：先限縮到至少持有一艘符合形態二番艦的組（全部不符才比全部並標缺少）→ 只剩一組或某組
  每欄都不多於其他組就自動選它並標依據 → 其餘在右欄提問，選定前不顯示合計。今日星期不參與。更新的產出
  星級不明時整段視同缺配方，合計標不完整，不以 ★0 補。
- **庫存扣抵**：消耗裝備只計 ★0、未鎖定、未使用且非本體的實例；使用中依 `prepFacts()` 範圍（一般槽、
  補強增設、基地航空隊）。候選實例鎖定狀態不明時該列不可考。假設本體另列「起始本體」列：持有 0 件或最高
  星級低於假設星級即為缺口；同型時持有件數先抵起始本體，剩餘才算可用消耗量。零步驟只有持有本體才顯示達標。
  含一般步驟時以一次成功計（最低消耗），不推估失敗次數；特殊道具的失敗扣抵見 [`docs/remodel-useitem-task.md`](../remodel-useitem-task.md)。
- **上限**：`akashiMaxLevel(mst, state.remodelMaxLevel(mst))?.cap ?? 10`。配方涵蓋不到的星級標「配方不可考」，
  已知部分只列小計。上限低於 ★10 的裝備（例如流星改(熟練) ★4）的直接升星只算到上限。
- **一層自製**：只有主線直接缺少、且缺口數量確定的消耗裝備可切換「直接補齊／自製」。配方是一跳路線：
  本體 ★0 改到上限後更新一次，產出必須是 ★0；帶星或星級未載明的產出不能當消耗材料，不列入。多條配方時
  每條一顆按鈕由玩家選；策略沿用主線；二番艦組合自動決定，仍無法決定的配方不列入。製作件數等於主線缺口，
  單件配方（含本體 ★0 一件）乘件數後併入主線需求，再與主線共用同一套可用量規則一起扣抵，同一件不重扣。
  只展開一層：子材料不足直接列缺口，即使子材料也被選為自製，其件數仍只依主線缺口。被製作的列標「待製作」
  並計入標題計數（列數），不算已入庫；有追加量的列註明主線與自製各多少。左欄主線步驟後附各成品的追加摘要，
  單件明細收在 `<details>`，展開狀態依成品型號保留，收合不影響計算。選擇存在試算狀態：同一路線保留，
  換路線或日程捷徑清空；該列不再短缺時選擇暫不生效，再次短缺時恢復。以一次成功計，不寫 DB、不改實際庫存。
- **介面整合**：工廠第四個子分頁 `calc`（建造｜開發｜改修日程｜改修試算｜改造）。日程裝備格的試算鈕不改
  hash：overview 的 `hashchange` 會整個重繪分區而丟掉日程篩選與捲動，所以由 factory 提供子頁間的控制介面
  切到試算頁，網址以 `replaceState` 更新；直接開 `#/factory?sub=calc&gear=<mst>` 時讀一次即移除 `gear`。
  狀態更新只重畫步驟、缺口表與計數；選擇器開啟時不重建對話框。確實化策略（預設 ★6 起確實化含更新）與
  「顯示步驟」存 `localStorage` 鍵 `kc-factory-calc`，不進備份。選擇器的「只看持有」「釘選」只在本次開啟有效；
  在選擇器換起點使原目標星級低於新下限時，先顯示調整值，確認後才套用。
- **離線預覽**：`tools/preview/akashi-calc.ts`（三語、窄版、1366×768、高對比、強制色彩、減少動態、一層自製）。

## 工廠紀錄（`db.factory`）

- 開發（`createitem`）與裝備改修（`remodel_slot`，含成功／確実化／失敗）的回應與請求欄位皆已用
  真封包驗證。
- 開發消耗（`used`）優先取請求的單次配方 `api_item1`～`api_item4` × 試行次數（`api_get_items.length`），
  開發資材只在成功時每件消耗 1 顆、失敗不消耗（wikiwiki「開発」、KC3Kai `Kcsapi.js`、ElectronicObserver
  `DevelopmentData.cs`）；缺請求配方時才以 `api_material` 餘額差回退基本資源。裝備改修優先取先前
  `remodel_slotlist`（基本資源）與同配方同裝備的 `remodel_slotlist_detail`（一般／確実化的開發與改修資材），
  缺席時才退回 `api_after_material` 餘額差。如此改造、入渠或自然回復等前置餘額變動不會混入工廠紀錄。
- 建造以 `api_get_member/kdock` 快照比對取得：每個渠自帶 `api_item1`～`api_item5` 的實際投入量，
  不從 `createship` 請求推測（曾猜測的 `api_large_flag`／`api_highspeed` 不在這個資料源）。
- `createship_speedchange`（高速建造材完工）的消耗依使用者提供之遊戲設定：普通 1 個、大型 10 個；
  大型判定是投入量達 `LARGE_BUILD_MIN`（1500／1500／2000／1000，`utils/state.ts`），屬固定常數而非
  封包驗證。`db.factory` 維持 `build` 與 `speedup` 各自獨立一筆（離散資材分帳須依實際消耗時刻歸入所屬期間）；
  建造紀錄分區（`sections/build-log.ts`）與 CSV 匯出入由 `mergeBuildRows()`（`utils/build-log-import.ts`）
  把同建造渠、同艦、12 小時內緊接的 `speedup` 併回原 `build` 列的 `used[4]`（時間、旗艦與司令部等級沿用
  建造發起當下），呈現與匯出為同一筆建造，未配對的孤立 `speedup` 保留原列。
- 工廠記錄與改修日程合併成情報總括的「工廠」分區（`sections/factory.ts`，子分頁建造｜開發｜改修｜改造，
  預設改修、選擇存 localStorage），對齊面板工廠看板的結構。「改造」子分頁（`sections/remodel-log.ts`）與
  面板看板的「最新改造」卡不另開資料表，直接讀既有 `db.materialUse` 的 `remodel` 列與 `GameState.lastRemodel`，
  以 `remodelStep()` 解析確定消耗（彈藥、鋼材與設計圖等 7 種道具）與推算消耗（開發資材、高速建造材、
  改修資材與砲熕等，介面加 `≈`），查不到時顯示不可考。合併前的舊網址
  `#/build-log`、`#/dev-log`、`#/improve-plan` 由 `entrypoints/overview/routes.ts` 轉成
  `#/factory?sub=…`（`replaceState`，舊網址自帶的其他參數保留），書籤不會壞。
- `db.factory` 一次開發只存一筆（三連開發的 `used` 是三次總和、`results` 有三件）。開發紀錄子分頁把每件成果拆成一列，
  每列只顯示該次試行的消耗（`attemptUsed()`）：四項資源為總和 ÷ 試行次數；開發資材在總和等於成功件數時逐件記 1／0，
  否則（現行規則之前的舊列）平均分攤，各列加總仍等於原紀錄。
- 開發紀錄子分頁（`sections/dev-log.ts`）工具列的「欄位」旁提供單顆「編輯／取消」切換鈕，修正與刪除共用同一個
  編輯模式，按「儲存（N）」才於單一交易寫回 `db.factory`（不經投影、不動 raw events）。商店版使用者無法改備份檔，
  被前置餘額變動污染的舊紀錄只能在這裡修。
  - **修正**：每次開發第一列的燃／彈／鋼／鋁換成單次配方輸入框（預設為消耗 ÷ 試行次數，除不盡保留小數），
    儲存時依現行規則重算——四項資源＝配方 × 試行次數、開發資材＝成功件數。配方須為 10～300 的整數（遊戲開發畫面的
    範圍），不合範圍的框以 `:invalid` 標出，被改過且不合範圍時不能儲存；沒改的舊列不擋儲存。
  - **刪除**：勾選列首方框刪除整次開發，三連開發的三列共用同一個 `eventId` 一起勾選。開發確實花了資源，
    刪除會讓資材帳本少記這筆消耗，所以不提供只刪三連開發其中幾件。同一筆既刪除又修正時以刪除為準。
- 改修列的 `secretary` 是第一艦隊旗艦（明石／明石改），不是改修秘書艦；繁中介面因此把建造與開發
  的該欄標為「旗艦」，避免與改修秘書艦混淆。
