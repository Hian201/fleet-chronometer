# 艦娘、裝備與譯名

## 艦名／裝備名譯名表（`utils/gamedata-i18n.ts`）

`localizeShip()`/`localizeGear()` 是名稱本地化唯一入口：`SHIP_NAMES`/`GEAR_NAMES`（master id
→ 各語言譯名，型別 `NameTable`）查表命中即回譯名，缺譯（id 不在表裡，或該語言欄未填）一律
回退封包原始日文名——因此「未填 = 顯示日文」，任何時候都能上線、不會出現空白。

**`state.ts` 怎麼取用**：`utils/state.ts` 不直接匯入 `gamedata-i18n.ts` 與 `ui-i18n.ts`，而是經
`utils/state-format.ts` 的注入點呼叫 `t()`、`localizeShip()` 等；真正的實作由
`utils/state-display.ts` 在載入時註冊，擴充頁面經 `utils/ui-prefs.ts` 匯入到它，離線預覽腳本與
斷言顯示名稱的測試各自匯入。沒安裝時 localize 系列回退封包原名、`t()` 回傳 key（看得見的錯，
不是靜默錯譯）。理由：`entrypoints/background.ts` 匯入 `GameState` 只為了排士氣通知，自己不呼叫
`t()`；照舊直接匯入會把介面字串表與譯名表（實測約 499 kB）帶進 service worker，而 service
worker 會頻繁休眠重啟、反覆付解析成本。**註冊不得搬回 `ui-i18n.ts`**：模組載入副作用會讓打包器
無法剪掉該模組，連 `bridge`／`interceptor` 也會各帶一份（實測各多約 500 kB）。
`tests/state-format.test.ts` 以靜態追蹤遞移匯入把關。

**跨語言搜尋（`utils/name-search.ts`）**：艦娘與裝備的搜尋一律走 `shipMatchesQuery()`／`gearMatchesQuery()`，
不比對目前顯示的名稱。一艘艦可被搜尋的名稱是譯名表（`SHIP_NAMES`／`GEAR_NAMES`）裡的每一種語言（新增語言欄就自動能搜）、日文原名與讀音
（`utils/name-search-data.ts`，同一個產生器從 CSV 的 `name_ja`／`yomi_ja` 產生，與 start2 的 `api_name`／`api_yomi`
逐筆一致），再加上呼叫端手上的名稱（封包原名、顯示名，新艦尚未進 CSV 時靠它們），與介面語言無關。
所以華語介面輸入 yahagi、やはぎ、ヤハギ 都找得到矢矧；外國艦的日文原名是拉丁字母（Warspite），也能用片假名讀音找到。
深海棲艦只收有英文名的（華語介面顯示日文原名，有英文名才三語都搜得到），只有原名、沒有讀音（CSV 的讀音欄對深海棲艦是 elite／flagship）。
`searchKey()`（`utils/search-key.ts`，不匯入資料表，背景頁經任務模組匯入也不會帶進艦名索引）是兩邊共用的正規化：全形＝半形、去拉丁變音符號、小寫、片假名轉平假名、去空白與標點、羅馬字長音
不分寫法（ou→o、uu→u、oo→o），所以 Yuudachi／yudachi、I-168／i168、Samuel B.Roberts／samuelbroberts 都視為相同。
艦型搜尋（`utils/ship-class.ts`）、道具搜尋（`utils/item-catalog.ts`）、任務導覽搜尋（`normalizeQuestSearch()`）與遠征紀錄搜尋用同一個正規化；艦型另比對代表艦（艦型中図鑑番號最小者，`GameState.classRepresentativeId()`）的三語名稱與讀音，所以「あがの」找得到阿賀野型。讀音索引只給搜尋用、獨立成檔，
顯示名稱不經過它。

**資料來源與產生流程**：`samples/i18n/*.csv` 是人工整理的來源（三份，玩家艦娘／深海棲艦／
裝備），`master_id` 對到真實封包（`samples/start2-master.json`）。英文名取自 kancollewiki
（Ship list／Enemy_Sortable／Equipment List 頁面，使用者另存 HTML 後用 `master_id` 精確比對，
**原始 HTML 不進版控**，只有整理後的 CSV 進 `samples/i18n/`）。**翻譯範圍**：艦娘用台灣華語在地名稱；
深海棲艦與深海側裝備（id ≥ 1500）不翻譯，`name_tw` 留空，華語介面顯示日文原名；玩家裝備的名稱只有漢字
或英文就沿用（只換繁體字形）。玩家艦娘與玩家裝備的繁體中文分兩層：(1) 人工翻譯
（沿用 `samples/ship-debut-dates.json` 既有的 `tw` 欄，332 艘艦娘基礎形態）；(2)
`tools/gamedata-names/fill-mechanical-tw.py` 機械規則補完——**日文原名含假名（ひらがな／
カタカナ）是唯一真例外**，其餘一律可機械處理：全漢字（含數字／半形全形括號／cm・mm 等
單位字母／Mk.II 等型號）用 OpenCC `jp2t`（日文新字體→繁體）轉字形，非漢字部分原樣通過；
改造形態沿用基礎形態的 `name_tw` 接同規律字尾：漢字字尾（改／改二丙…）比照上述轉字形；
外語**序數詞**字尾（德文 zwei/drei、法文 Deux/Trois、義大利文 due/tre、瑞典文
andra/tredje、俄文 два/три——這些在遊戲裡功能上就是該艦娘專屬的「改二／改三」）直接轉寫
成「改二／改三」，不音譯不沿用外語；Mk.II/Mod.2/Flight II 等**型號 designation**（跟
nuovo/amélioration 這類無法歸類的艦線自創字尾）不在此規則自動處理範圍，原樣沿用外語，跟
wiki 英文名同慣例。含假名的名稱由人工翻譯並經開發者逐一審查：有華語定譯的詞照譯
（レーダー→雷達、バルジ→防雷突出部）；代號或專名翻了意思不清的（カ号、オ号、イ号、キ96、チハ、
Pugliese、Pom-pom），假名比照英文名改寫成羅馬拼音（Ka號、I號、Ki-96、Chi-Ha）。目前玩家艦娘
870/870、玩家裝備 585/585 全覆蓋。**新增列後（例如翻譯缺漏匯出抓到的新內容）先重跑
`fill-mechanical-tw.py` 補機械部分，人工只需處理含假名的殘餘**。**`utils/gamedata-names.ts` 為產生物、勿手改**——改 CSV 後重跑
`tools/gamedata-names/generate.py`。只寫「有值」的語言欄，缺譯的 id 完全不出現在表裡，靠
`localizeShip`/`localizeGear` 既有 fallback 顯示日文，產生器不補空字串、不猜值。

**翻譯缺漏偵測**（鎮守府情報總括 LLM 分區「翻譯對照缺漏匯出」）：`samples/i18n/*.csv` 只是
某次整理當下的快照，遊戲更新後的新艦娘/新深海棲艦/新裝備不會自動反映。`utils/
gamedata-known-ids.ts`（`tools/gamedata-coverage/generate.py` 產生，同一份 CSV 來源，只存
id 不存名稱）記錄該快照涵蓋的 id；`utils/gamedata-coverage.ts` 的 `findUnknownShips`/
`findUnknownGears` 拿目前封包實際載入的 `GameState.master`/`masterGears` 跟它做差集，UI
匯出「對照表沒有」的 id+日文名 CSV，供之後重新下載 wiki 頁面、重新整理對照表時知道該補哪些。

## 鎮守府全船篩選（`utils/ship-filter.ts`）

活動作戰板與艦娘全覽共用。**可裝備篩選的規則已用真實完整 start2 驗證**（使用者提供備份，
master 表已併入 `samples/start2-master.json`，該檔現有 12 張表）：

- **`api_mst_equip_ship` 是「完整覆蓋」不是「追加」**：key＝艦 master id，有條目就以它為準。
  以皐月改二(418)／睦月改二(434)／大潮改二(199) 逐一核對——其類別集合恆為「駆逐艦 stype 的
  17 個預設 ∪ 例外類別」，**從不少於預設**。故 `GameState.equipTypesOf()` 的規則是
  「有例外條目就用它，否則回退 `api_mst_stype[].api_equip_type` 中值為 1 者」。
- **絕不能只看艦種**：`api_mst_stype[2].api_equip_type['24']` 是 **0**（駆逐艦不能裝上陸用舟艇），
  但遊戲裡有 **41 艘驅逐艦**裝得了大發系（皐月改二／睦月改二／大潮改二…）。只看艦種會把
  「大發驅逐」整批誤判成不可裝——而那正是輸送作戰的核心編成。
- 類別 id（`api_mst_slotitem_equiptype` 實測）：**24 上陸用舟艇（大發系）／34 司令部施設／
  45 水上戦闘機／46 特型内火艇**。type 24 的值實測**全部是 null**（整個類別可裝），
  尚無「僅限特定裝備」的實例，故篩選忽略 `null` 與 `[ids]` 的差別。
- **七選項下拉＝兩個布林的組合**，已對全 1755 艦驗算（2026-10-14 start2）且與獨立的 Python 統計完全一致：
  大發系 96／內火 199／二者皆可 62／僅大發 34／僅內火 137／二者任一 233／皆不可 1518。
- **航速**：`api_ship.api_soku`，427 艘實測分佈 `{10: 300, 5: 127}`＝高速／低速。
  15 高速+／20 最速**未見於樣本**，故篩選一律用「>= 門檻」比較、不列舉數值。
- **「高速戦艦」不是艦種**：`api_mst_stype` 的 8 與 9 都叫「戦艦」，高速/低速要靠 `api_soku`
  合判，故做成航速 × 艦種的組合，不另立艦種。另有使用者清單未列的 **12 超弩級戦艦**。
- **補強增設**：`api_slot_ex` 三態實測 `0`=無孔(289)／`-1`=有孔未裝(137)／`>0`=已裝(1)。
  完整 start2 另有 `api_mst_equip_exslot`／`equip_exslot_ship`／`equip_limit_exslot` 三張表
  （已存進 fixture）。目前已解讀並使用 `api_mst_equip_exslot_ship` 的艦娘／艦種／艦型／等級
  條件；其餘補強增設限制表仍未解讀，不得擴大支援範圍。
- **同值次序對齊遊戲（`compareGameOrder`）**：主排序鍵同值時依 master 的 `api_sort_id`，再以艦實例
  id。遊戲只有降冪，同值時 `api_sort_id` 由小到大；升冪視為整串反轉。`samples/start2-master.json`
  核對：金剛改二丙 1017 < 比叡改二丙 1027 < … < 長門改二 1096，與遊戲畫面次序一致。遊戲的
  「艦種」排序就是 `api_sort_id` 升冪，不比等級、也不依 stype 分組（實機：霧島 Lv1 在霧島改二丙
  Lv99 前；扶桑〔stype 9〕在扶桑改二〔stype 10〕前），所以 `filterShips`／`sortRoster` 的艦種
  排序只看 `api_sort_id`。值為 0 或缺席時不可考，不論方向都排最後。艦娘全覽、面板調度表與
  LLM 報告的艦娘清單共用。

## 艦娘全覽（詳細清單）：`utils/ship-roster.ts`＋`sections/ships.ts`

版面參照 `samples/kanmusu_filter.png`（KC3Kai 風格的艦娘一覽篩選面板），**條件全數涵蓋但
刻意不照抄版面**：參照圖把二十幾組「全部／是／否」常駐攤開，要捲過半個畫面才看得到第一
艘船。版面採三層——**常駐工具列**（關鍵字／每頁筆數／欄位開關／篩選抽屜開關／匯出）＋
**可收合抽屜**（全部條件）＋**生效條件 chip 列常駐**（只列非預設值、每個可單獨 ×）。
第三層是關鍵：抽屜收起來時仍一眼看得出「現在被什麼篩著」，不必展開整面牆去找那顆亮起來
的選項。參照圖裡「顯示滾動條／提示框／鎖定圖示／分頁 顯示隱藏」這類純顯示開關**不照做**
（交給瀏覽器／直接畫在艦名旁／改成使用者要的 10・20・50・100・全部）。

**排序欄位二十個**（表頭可點，數值欄第一次點由大到小）：ID、図鑑番号、艦種、艦型、國籍、艦名、Lv、
士氣、血量、火力、雷裝、對空、裝甲、對潛、迴避、索敵、運、夜戰（＝火力＋雷裝）、
Released（實裝日）、Joined（上任日）。**缺值一律排最後、不論升冪降冪**——「沒有図鑑番号／
日期不可考」是資訊缺席，不是「很小的值」，混進大小比較會讓排序看起來壞掉。艦型欄預設關閉（同國籍欄），
排序主鍵採**該艦型的最小図鑑番号**（`GameState.classMinBookNo()`），同艦型內沿用 `compareGameOrder`，
讓三語排序結果一致並貼近遊戲圖鑑順序。國籍欄與 CSV 顯示所有篩選國籍標籤（中／日文以 `／`、英文以 `/` 分隔），
排序仍依第一層基本國籍。

**艦型篩選與多面向收斂**：艦娘全覽（多選）與面板調度（單選）共用 `utils/ship-class.ts`。一個 `ctype`
就是一個選項、**不合併同級的不同 `ctype`**（例：春日丸 `75`／大鷹型 `76`、IXC型U艇 `57`／呂號潛水艦 `86`、
Courageous級 `134`／Glorious級 `135`），因為補強增設 `api_ctypes`、任務條件與先制對潛都直接以 `ctype` 判定。
系別（特型、特 I/II/III 型、甲型、乙型、丙型、丁型等）不建第三層介面，只放進 `aliases` 供搜尋框命中；
艦娘全覽在搜尋有字時提供「全選目前篩出／取消全選」加入既有選擇。艦型選項的艘數只依「艦型以外的其他條件」
計算（多面向收斂，艦種與國籍抽屜維持固定清單不跳動）；已選中但在其他條件下變 0 艘的艦型**保留並標 0**、
不自動清除，結果為空顯示「沒有符合」。未收錄的新 `ctype` 以 `GameState.classRepresentative()` 退回
`#編號（代表艦名）`。
裝備欄用圖示，**一律畫滿該艦的真實槽數、空槽畫虛線空框**（「這格空著」與「沒有這一格」
是兩件事）；補強增設無孔時整格不畫，才分得出「沒開孔」與「開了孔沒裝」。

**同名艦種標籤**在 `utils/stype-label.ts`：stype 8／9 都叫「戰艦」時，篩選 checkbox 以該群
名冊多數航速加註「高速戰艦」，低速側維持「戰艦」；列上用該艦自己的 `api_soku`。id 不能當
航速捷徑（stype 8 有低速 Гангут 線、stype 9 有高速深海戰艦棲姫改）。

**為此擴充的 `OwnedShipView` 欄位皆為封包事實**（真封包／完整 start2 核對，見 state.ts
逐欄註解）：八項顯示素質 `stats`（`api_karyoku` 等的 `[0]`，**已含裝備加成**）與 `statsMax`
（`[1]`）、`kyouka`／`kyoukaMax`、`remodelDone`、`exSlotOpen`、`exSlotSpecials`、`leng`、
`ctype`、`exp`、補給量。**近代化改修上限＝master 的 (最大−初期)**：叢雲改二 420 逐項核對
（houg[14,57] 差 43＝kyouka[0]、raig 差 57、tyku 差 47、souk 差 37，四項全中），故「改修
已滿」是精確判定而非近似。

**改修餘量**（素質顯示模式「改修餘量」，`modernCap`／`modernRemain`）：七格與 `api_kyouka` 同序，
餘量＝上限−已加量，0 顯示 ✓、上限為 0 顯示「—」（不可改修）、master 未載入顯示「?」；排序時
不可改修與不可考排最後。迴避、索敵、夜戰不可改修，該模式下淡化保留原值。
- 運：上限＝master `api_luck[1]−api_luck[0]`。`samples/slot_to_port.json` 427 艘（含結婚艦）皆符合
  `api_lucky[0]＝api_luck[0]＋api_kyouka[4]`、`api_lucky[1]＝api_luck[1]`。
- 耐久：+2 封頂，再受 `api_taik[1]` 限制；結婚後的基礎耐久依初期耐久加 4–9（`modernHpCap()`）。
  427 艘的 `api_maxhp` 全部符合此公式。
- 對潛：`api_taisen[1]`（結婚前上限）大於 0 才可改修，上限 +9。
- +2／+9 與結婚增量表依 ElectronicObserver `Data/ShipDataMaster.cs` 與 KC3Kai
  `src/library/objects/Ship.js`，兩者一致。

**補強增設「特殊」類別（`GameState.exSlotSpecialTypes`）**：`api_mst_equip_exslot_ship` 的
**key 是裝備 master id 而非類別 id**（已實證：413＝「精鋭水雷戦隊 司令部」、45＝「三式爆雷
投射機」），值以 `api_ship_ids`／`api_stypes`／`api_ctypes` 三種方式指定對象——**故 master
必須存 `ctype`**，否則艦級條件全部漏判。全艦通用清單 `api_mst_equip_exslot`（實測
[16,21,23,27,28,36,39,43,44]）裡的類別**刻意不列進回傳值**：人人都能放，拿來篩選沒有鑑別度。
已對真實 master 全 862 艘図鑑內艦驗算，UI 的七個選項（副砲 77／小型電探 164／大型電探 33／
爆雷 142／登陸艇 2／司令部 120／強化爐 6）皆非空桶，測試常駐把關。

**素質「不含裝備」是估算，UI 已標示**：裸值＝顯示值減去各裝備 master 的自身加成，但遊戲的
**裝備ボーナス**（特定艦×特定裝備的隱藏加成，例 大和型＋51cm）已計入顯示值卻不在裝備資料
裡，相減後會偏高。不要把它當精確值使用。

**先制對潛是推算值**（`utils/opening-asw.ts` `openingAswEligible()`；艦娘全覽的 `isOpeningAsw()`
與面板編成的 ASW 標籤共用）——遊戲**不送這個旗標**。條件依 wikiwiki「対潜攻撃」發動條件表
轉寫（2026-10-01 核對），艦與裝備 id 以 `samples/start2-master.json` 核對：

- **無條件**：五十鈴改二、龍田改二、夕張改二丁、吹雪改三護(六式)、J級改（Jervis改／Janus改／
  Javelin改）、Samuel B.Roberts改／Mk.II、Visby／改，以及 Fletcher 級（ctype 91；未改裝的
  Heywood L.E.／Richard P.Leary 除外）。Samuel B.Roberts 未改裝形態不適用，因此不再以 John
  C.Butler 級（ctype 87）整級豁免。
- **加賀改二護、大鷹型改／改二**：只需對潛 ≥1 的艦攻／艦爆、對潛哨戒機或回轉翼機其一。
- **日向改二**：S-51J／改 1 架，或カ号／オ号改／改二 2 架。
- **海防艦**：顯示對潛 60＋聲納，或顯示對潛 75＋裝備原始對潛合計 ≥4（含補強增設）。
- **其他輕空母／護衛空母**：對潛 50＋聲納＋（原始對潛 ≥7 的艦攻、對潛哨戒機或回轉翼機；鈴谷／
  熊野航改二不適用此條）、對潛 65＋同上機種，或對潛 100＋聲納＋對潛 ≥1 的艦攻／艦爆。
- **神州丸改、大和改二重／熊野丸系／扶桑・山城改二系**：對潛 100＋聲納＋各自指定的機種或爆雷。
- **驅逐、輕巡、雷巡、練巡、補給艦（含宗谷、山汐丸、しまね丸改）**：對潛 100＋聲納；山汐丸改／
  しまね丸改只帶對潛 0 的航空攻擊機時不成立。表中沒有的艦（如あきつ丸）一律不標。
- 對潛值用 `api_taisen[0]`（含裝備加成的顯示值，與遊戲畫面一致）。有裝備的 master 未載入、無法
  確認類別時（`aswEquipmentKnown === false`）不標，避免誤報；無條件艦不受此限。
- **情境**：已退避、開幕夜戰與連合艦隊第一艦隊不成立（連合艦隊只有第二艦隊能發動）；中破／大破
  不影響。標籤只表示編成能力，不預測敵方是否有潛艦或實際攻擊；介面提示只寫條件與限制，不寫來源
  （版面見 `docs/design-guidelines.md` §7）。規則會隨改版變動，需人工跟進並同步
  `tests/opening-asw.test.ts`。

對照之下**開幕雷擊是事實**：裝備了特殊潜航艇（類別 22）即成立。

**艦型與國籍（兩層規則，鍵為 `ctype`）**（`utils/ship-class.ts`＋`utils/ship-nationality.ts`）。
遊戲 API 不提供艦型名稱與國籍。`SHIP_CLASSES` 完整列舉真實 start2 全部 140 個図鑑內 `ctype` 的三語名稱、
搜尋別名與基本國籍，**不設「未列出一律日本」預設**；兩支模組皆不得出現在 service worker／content script
的匯入鏈（`tests/state-format.test.ts` 把關）。

- **第一層：艦型基本國籍（`nationOf(ctype)`，每艦型一國）**：依該艦型**就役時所屬海軍**判定（金剛於英國建造
  但就役日本海軍→`jp`；神威於美國建造→`jp`；Thonburi 於日本建造但就役泰國海軍→`th`）。用途為國籍欄排序鍵與
  配裝參考的國別加成。`ctype 86` 呂號潛水艦（呂500）原為德國海軍 U-511，故歸 `de`（與 KC3Kai 單欄標日本刻意
  不同）；`ctype 80` Guglielmo Marconi級（伊504）與 `ctype 124` Marcello級（伊503）歸 `it`；Верный（曉型
  `5`）歸 `jp`；General Belgrano（Brooklyn級 `110`）與 Leonardo da Vinci（Gato級 `114`）歸 `us`。
  `ctype` 為 0 或未收錄的新艦型一律回傳 `null`（不可考），配裝參考的 `nationToBonusCountry()` 亦回傳 `''`、
  不回退成日本。收錄國家共 12：日美英德義法蘇荷澳瑞挪泰（**沒有丹麥**，遊戲目前無丹麥艦）；篩選晶片只列
  名冊裡實際有船的國家，不做空選項。
- **第二層：篩選國籍標籤（`nationsOf(masterId, ctype)`，逐艦可多國）**：活動倍率同時計入兩國的移交改名形態
  掛載雙標籤——`147` Верный（`jp`＋`su`）、`436` 呂500（`de`＋`jp`）、`530` 伊504（`it`＋`jp`）、`940` 伊503
  （`it`＋`jp`）；U-511、Luigi Torelli、UIT-25、C.Cappellini、UIT-24 維持單國。調度、艦娘全覽與活動配船板的
  國籍篩選及艦娘全覽國籍欄／CSV 讀這一層；配裝參考只讀第一層。

**測試**：`tests/ship-nationality.test.ts` 鎖定 `samples/start2-master.json` 全部 140 個図鑑內 `ctype`
在 `SHIP_CLASSES` 一對一覆蓋、呂500 第一層為 `de`、四艘雙國籍艦與非改名形態的 `nationsOf()`、未知 `ctype`
回 `null`、系別搜尋別名與多面向收斂；另 `tests/ship-roster.test.ts` 以 `samples/start2-master.json` 建 GameState 後餵
`ownedShips()`，不手捏 master；`tests/ships-overview.test.ts` 涵蓋表格 HTML escape、
空槽佔位、艦型欄與雙國籍 CSV 匯出。vitest 需 `@` 別名才能載入用 `@/…` 的 entrypoint 模組，已補進
`vitest.config.ts`（WXT 建置時自帶，vitest 不經過 WXT）。

## 裝備全覽：`utils/gear-inventory.ts`＋`sections/equipment.ts`

**主導覽是那排裝備圖示，不是類別下拉**。裝備和艦娘不一樣：玩家心裡的第一層
分類是「圖示長什麼樣」（主砲／魚雷／電探／艦戰…），那也是遊戲裡挑裝備時唯一的視覺線索，
而本專案已有原創裝備圖示。故 `.eq-rail` 一顆圖示一個可切換的篩選鈕（多選＝聯集）、
右下角疊持有件數。**只列實際持有的圖示**——全 master 共 59 個圖示 id，全排出來會讓
「我有什麼」這個第一眼問題淹沒在一整面沒有的東西裡。

**母集合是實例、呈現是種類**：遊戲的裝備庫是一顆一顆的實例（各自有 ★、熟練度、裝在誰身上），
但玩家問的幾乎都是種類層級的問題（「我有幾個 41cm？改修到幾星？哪幾顆閒著？」）。故
`groupGears()` 依 master id 彙總成 `GearGroup`，同時**保留 `instances` 原件**供展開列顯示
——彙總答不了「是哪一顆閒著」。

**展開列再疊一層**（`stackInstances()`）：**改修★＋熟練度＋持有者**三者全同的實例合成一行
並計數（★0 閒置 ×18）。逐顆列會讓常見裝備變成一整片一模一樣的方塊——二三十顆「★0 閒置」
佔滿畫面卻只表達了一件事；疊起來後讀法與「改修星數」欄一致。**持有者要連 `ex`（補強增設）
一起比**——同一艘艦的一般槽與增設槽是兩個不同的位置，合成一疊就答不出「這顆在哪一格」。
`count === 1` 時不畫 `×1`（每行掛一個只是雜訊）。usage／improve 兩個篩選是**群組層級**判定（有任一顆符合就
保留整組）：把組拆開只留符合的實例會讓「數量」欄與實際持有量不一致（篩「閒置」時 41cm
顯示 ×1 但其實有 3 顆），比看到整組更難讀。

**兩種模式共用同一組篩選、排序與欄位開關**（切模式不重置，那會讓人以為東西不見了）。
**預設是詳細清單**（使用者指定）——這個分區要回答的是「我有幾個、改修到哪、哪個素質最高」，
那是逐欄比較的問題，表格一次看得到十幾種；圖磚一次只看得到幾張卡，適合瀏覽而非比較。
圖磚上唯一的圖形化編碼是**裝備中／閒置比例條**——「有幾顆閒著可以拿去改修／配基地」是這張表
最常被問的問題，長度比例一眼可比。

**「裝備中艦娘」是可開的欄位，但預設關閉**：同一種裝備動輒裝在十幾艘船上，
塞進一格只能截斷成幾個名字——既答不出完整名單，又把本來就要橫捲的表撐得更寬，平常看展開列
即可。**但 CSV 沒有「展開」這個動作**，要在試算表裡回答「這顆裝在誰身上」就把該欄打開：
**匯出跟著顯示欄位走**（同 ships.ts 的規則；欄位開關若不影響匯出，使用者關掉一堆欄位後匯出
仍是滿滿一片，會覺得開關沒作用）。欄位開關存 localStorage，`name` 欄標 `always` 不可關閉
（它同時是識別與展開鈕，關掉整張表就沒有主詞了）。

**長裝備名在圖磚要換行、在表格要截斷**——兩者刻意不同：卡片有縱向空間，截斷後
「九七式艦攻改(熟練) 試製三号戊型…」這種名字全都長一樣、分不出是哪一顆；表格則要列高一致
才好橫向掃描。裝備名多為日文全形連寫、沒有可斷點，故卡片需 `overflow-wrap: anywhere`，
且 `.eq-name`／`.eq-title` 都要 `min-width: 0`（flex 項目預設不得縮到比內容窄，否則撐破卡片）。

**展開／收合是就地插入 DOM，不重繪整個內容區**（`toggleExpand()`）。詳細清單的捲動容器與
圖磚位置必須保持穩定，否則插入內容會使 `scrollTop` 歸零並讓剛點的卡片移位。排序／升降冪／
切模式的重繪走 `draw(true)` 保留捲動
位置（集合沒變，只是換個排法）；**篩選變更則刻意不保留**——集合都換了，停在原位沒有意義。

**素質是 master 基礎值，未含改修 ★ 加成**（UI 已標示，`ov.eqStatNote`）。改修加成的公式依
裝備類別與戰鬥情境（晝戰／夜戰／對潛…）而異，本專案不自行推導未經封包驗證的公式
（驗證原則）；只呈現遊戲直接給的數字。**與「艦娘全覽」的裸素質是相反方向的取捨**：那邊是
拿顯示值減裝備加成（估算、會偏高），這邊是根本不算。

**表格顯示的欄位皆為封包事實**，已用 `samples/start2-master.json` 全 741 顆核對：十項素質欄
（`api_houg` 火力／`api_houm` 命中／`api_leng` 射程／`api_houk` 迴避／`api_baku` 爆裝／
`api_raig` 雷裝／`api_saku` 索敵／`api_tais` 對潛／`api_tyku` 對空／`api_souk` 裝甲）**每一顆都有值、非可選欄位**；
`api_luck` 保留在共用素質模型供艦娘計算，但不列入裝備全覽表格；`api_sortno`＝裝備圖鑑順（預設瀏覽順序用它，
拿 master id 排會把改修版本散到各處）；類別名來自 `api_mst_slotitem_equiptype`（62 筆）。

**持有者反查必須含基地航空隊**：`airBases` 的中隊（`api_plane_info[].api_slotid`）吃的是
**同一批裝備實例**，漏掉它會把配置在基地的陸攻整批誤報成「閒置」。補強增設（`api_slot_ex`）
同理要算成裝備中。`GameState.ownedGears()` 三種持有者皆已測試涵蓋。

**消耗品獨立標示與篩選**：`consumableGearIds`（洋上補給・戦闘糧食・応急修理要員…）不計入
`counts()` 的裝備欄上限，故它們在清單裡帶「消耗品」標記，並有獨立的顯示／隱藏／只看三態——
但**不預設隱藏**（藏起來會讓人以為資料漏了）。摘要列同時顯示「篩選結果件數」與遊戲的
「裝備欄 n／max」，兩個數字語意不同，不可混為一談。

## 配裝參考：`utils/equip-ref.ts`＋`sections/equip-ref.ts`

從鎮守府**目前在案艦**指定一艘，列出她裝得上、且有藍字加成或社群主砲適性的**全圖鑑**裝備；
庫存沒有的加「庫存無」，可篩成只看庫存有。艦清單與裝備庫分別吃 `ownedShips()`／`ownedGears()`。
艦種篩選晶片與列上標籤走 `utils/stype-label.ts`（與艦娘全覽同一套）：stype 8／9 同名「戰艦」時，
多數高速的那群才加註「高速」，低速側與逐艦低速艦維持原樣；鍵仍是 stype id，不用名稱當 Map key。
艦清單／裝備區是左右雙欄：只在 `.er` 容器 ≤520px 才改單欄（`docs/design-guidelines.md` §4.7），
**禁止**用 viewport 820px 這類斷點把清單堆到裝備區上面。

**兩份社群表都不是封包驗證**，UI 的 `ov.erNote` 必須明講：

- 藍字：`utils/equip-bonus-table.json`（KC3Kai replay `mst_slotitem_bonus.json`，
  [commit `185eb24a2e233654b7856c2441d028a2f25b329a`](https://github.com/KC3Kai/kancolle-replay/blob/185eb24a2e233654b7856c2441d028a2f25b329a/js/data/mst_slotitem_bonus.json)）。匹配鍵是
  `shipId`／`shipBase`／`shipClass`／`shipType`／`shipCountry` 的**同時成立**（有寫的才檢查）。
  未指定艦娘條件的通用加成列亦適用；只列該艦 `equipTypes` 裝得上的裝備，
  不猜未列的相互條件細節（`requiresEquipList` 只標有條件）。
- 適性：wikiwiki「命中と回避」#BBfit 轉寫。戰艦 A/B 群分界用 master `api_taik[0]`（≥93＝B），
  **不能用實例 maxhp**（結婚會加）。Atlanta／大淀從輕巡標準懲罰排除，避免與個別表疊加。
  主砲（cat 1/2/3/38）獨立成段、適性由高到低、旁標射程。

加成表更新：覆蓋 `utils/equip-bonus-table.json` 後跑 `tests/equip-ref.test.ts`。新活動口徑未進
適性表時不要猜。

589 XF6F-6 的改修加成依上游，以 `shipClass: [69,83,84,105,116,118]` 限定適用艦級。
[wikiwiki 的加成表](https://wikiwiki.jp/kancolle/XF6F-6#bonus)仍標為暫定，改修段位規律待調查；
社群表收錄不代表已用遊戲實際資料驗證。

## 艦娘收藏日誌：兩個日期

「艦隊收藏」的核心是收藏本身，故「艦娘全覽」每艘顯示兩個日期：

| | 意義 | 來源 | 可改 |
|---|---|---|---|
| **date1 官方登場日** | 該艦在遊戲實裝那天 | `utils/ship-debut-data.ts` 參照資料 | 否 |
| **date2 打撈上任日** | 本鎮守府實際入手日 | `db.shipObtained` | 見下 |

**遊戲 API 完全不提供這兩個日期**——艦娘物件只有 `api_id`（艦實例 id＝入手**順序**，
單調遞增不重用，每位玩家不同），沒有任何時間戳。`api_get_member/record`（戰績頁）也
**沒有提督上任日欄位**（已逐欄檢視真實回應確認），故「入手日不得早於上任日」這條下限
**刻意不做**。

**date2 的三種狀態**（`ShipObtainedRow.source`）：`'auto'`＝擴充追蹤期間首次觀測到該
api_id，是確定事實、**唯讀**；`null`＝baseline（擴充開始追蹤時就已擁有，真實日期不可考）；
`'manual'`＝玩家自填。baseline／manual 開放編輯，**下限綁 date1**（不可能早於實裝日），
date1 未收錄時只擋未來日期、不猜測。**手填一律寫 `source='manual'`、不補
`observedEventId`**——`source='auto'` 是 `drop-new-ship.ts` 為缺 `dropNew` 的舊打撈紀錄推算新船的證據
（打撈紀錄篩選與重播保護共用），手填值混入會污染判定。

**只留還用得到的列**：每次回港（`captureShipObtained`）保留港內所有艦（含重複艦）、每條艦線
（基礎形態，以 start2 快照查 `GameState.baseShipId`）的第一筆（`api_id` 最小，給缺
`SortieLogRow.dropNew` 的舊打撈紀錄推算第一次入手）與 `manual` 列，其餘已拆解、餵掉或轟沈的列刪除。
`api_id` 不重複使用，刪掉的艦不會再出現；名冊有任一筆 `api_id` 不合格或沒有 start2 快照時那次不清理。
表的大小因此上限約為「港內艦數＋艦線數」，不隨遊玩時間增長。

**master 三個關鍵欄位（皆已用真實 start2 驗證，見 `samples/start2-master.json`）**：

- **`api_sortno` ＝図鑑番号**。與獨立來源的公開図鑑資料交叉驗證：番号 1–10 依序為
  長門/陸奥/伊勢/日向/雪風/赤城/加賀/蒼龍/飛龍/島風，與 `samples/ship-debut-dates.json`
  的排列完全一致。0/缺＝不在図鑑（深海棲艦等）。
- **`api_aftershipid` 是「字串」**（例 睦月 `'254'`），`'0'` 代表無後續改造。
  **當 number 比對會靜默失效**，務必先 `Number()` 解析。
- **`api_mst_shipupgrade.api_original_ship_id` 才是改造→基礎形態的可靠解法**。只走
  `api_aftershipid` 反向圖覆蓋率僅 **94%**（部分改二不在圖上，例 鈴谷改二 503），
  改以 shipupgrade 直接對應為主、反向圖為備援後達 **100%**（`GameState.baseShipId()`）。
- **可逆轉換改裝會讓 aftershipid 形成「環」，反解必須用帶 visited 的圖搜尋、不能用單鏈**。
  實例：Glorious 可在戦艦／正規空母兩形態間來回改裝且**同名**——
  `1022 Glorious 戦艦(No.612) → 1027 Glorious 正規空母(No.617) → 741 Glorious改 正規空母
  ⇄ 740 Glorious改 戦艦`，其中 740⇄741 互指成環。反解必須收集所有前身、執行圖搜尋，
  再取無前身的根（多根取図鑑番号最小）；四個形態皆可解到 1022。`remodelPrev` 因此存
  `Map<number, number[]>` 而非單一前身。

`utils/ship-debut-data.ts` 是產生物（`tools/ship-debut/generate.py`，來源 `samples/ship-debut-dates.json`
＋`samples/start2-master.json`），鍵是基礎形態 master id。艦名拼法別名（`Samuel B. Roberts`→
`Samuel B.Roberts`、`Kirov`→`Киров`、`島根丸`→`しまね丸` 等）在產生階段解掉，執行期不帶別名表。

**維護 `samples/ship-debut-dates.json` 的注意事項**：**活動艦不可一律套同一個日期**——
活動分前後段開放，分屬不同關卡的新艦登場日不同。實例：Glorious `2025-10-30`（前段）與
Dace `2025-11-10`（後段）屬同一次活動但差 11 天。以「該艦所在關卡的開放日」為準，
不是「活動開始日」。

**為何改造形態要反解到基礎形態**：改造形態沿用本體的登場日，故 `SHIP_DEBUT` 只存基礎
形態一筆。另外**図鑑番号也取基礎形態的**——改造形態自身的 sortno 不可靠（睦月=31、
睦月改=1354、睦月改二=234，落在不同區間），拿它排序會讓改造形態離本體很遠。
