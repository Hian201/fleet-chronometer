# 戰鬥預測

流程：戰鬥封包 → `state.ts` 呼叫 `analyzeBattle()` → `battleInfo` → `renderSortie()`；
`battleresult` 補確定 rank 與掉落。戰後血量寫回 `this.ships`，燃彈依費率表估算。

## 現行遊戲 API 格式

- **血量**：`api_f_nowhps`/`api_f_maxhps`（我方主隊）、`api_e_nowhps`/`api_e_maxhps`
  （敵主隊）、`*_combined`（隨伴）。**皆 0-indexed、無 leading -1**（舊版單一
  `api_nowhps`=`[-1,我1..6,敵1..6]` 已不送）。
- **砲擊/夜戰**（`api_hougeki1/2/3`、`api_hougeki`）：`api_at_eflag[i]` 分攻擊方
  （0=我,1=敵），`api_at_list`/`api_df_list` 索引為各方**局部 0-5（主）/6-11（隨伴）**。
- **雷擊**（`api_raigeki`）：`api_fdam`/`api_edam`=受傷、`api_fydam`/`api_eydam`=造成
  傷害（MVP 用）。damage 可能帶小數，需 floor。
- **航空/基地/噴式**：`api_stage3`=對主隊、`api_stage3_combined`=對隨伴（索引+6 對映）。
  漏算隨伴會 rank 誤判（已用 6-5 封包實證：漏算→A、正確→S）。
- **敵艦 id**：`api_ship_ke`（主）、`api_ship_ke_combined`（隨伴），0-indexed、無 -1。
- **支援傷害陣列**：同樣 0-indexed。單艦隊固定補 0 到 7 格（`61-5-jibun-rengou-node52.json`
  第 1 戰 4 艘敵艦為 `[3, 0.1, 90, 42, 0, 0, 0]`），6 艘敵艦時第 0 格為 0 只表示旗艦未中彈，
  不是佔位；只有 Flash 時期的 leading -1 才位移。
- **階段順序**：晝戰砲擊與雷擊依封包鍵序執行。連合艦隊的雷擊夾在砲擊之間且位置依艦隊型態
  而異（`61-3.json` 第 25 戰 hougeki1→raigeki→hougeki2→hougeki3、第 53 戰
  hougeki1→hougeki2→raigeki→hougeki3），固定順序會讓擊沉歸因與損管時點錯位。
  夜轉日（帶 `api_n_hougeki*`）先跑夜戰支援與夜戰砲擊，再跑全部晝戰階段。
- **演習**：不發動損管，解析時不帶損管狀態。
- **陷阱**：`'...battleresult'.startsWith('...battle')` 為 true——戰鬥分支必須
  `!path.endsWith('result')`，否則結算封包被誤吞、battleInfo 洗空。

## 特殊攻擊的傷害歸屬

`analyzeBattle` 不計算傷害——傷害是伺服器算好包在封包裡的數字，我們只負責**歸屬**
（哪艘打哪艘）與加總。所以命中率/暴擊/裝甲穿透這類公式與我們無關；唯一風險是
「某特殊攻擊把傷害放進一個我們完全沒讀的欄位」，導致漏算。

依 wikiwiki.jp/kancolle 戰鬥機制頁比對：

| 特殊攻擊 | 結構 | 狀態 |
|---------|------|------|
| 對潛先制爆雷 | 跟通常砲擊戰同一種「複數敵→複數傷害陣列」 | ✅ 已涵蓋（`api_opening_taisen` 走 `processHougeki` 通用陣列） |
| 彈著觀測射撃／空母戰爆連合CI／夜戰CI | 倍率已算進最終 `api_damage`，不影響我方讀取 | ✅ 已涵蓋（讀最終數字，不管倍率怎麼來） |
| 噴式強襲 | 跟標準航空戰同公式；基地與空母分別由不同封包欄位提供 | ✅ 已涵蓋（基地：`api_air_base_injection`；空母：`api_injection_kouku`） |
| 支援艦隊（對敵） | `api_support_info.api_support_airatack.api_stage3.api_edam`（航空／對潛系）／`api_support_hourai.api_damage`（砲擊／雷擊系，索引=敵位置） | ✅ 航空／砲擊欄位路徑已以 61-5／61-3 真實封包驗證；`api_support_flag` 1/2/3/4 分類為航空／砲擊／雷擊／對潛，未知值依結構回退 |
| **友軍艦隊** | `api_friendly_battle.api_hougeki`（夜戰封包內獨立 top-level 欄位）；`api_at_eflag` 0=友軍攻擊敵方、1=敵方攻擊友軍（不影響玩家） | ✅ `api_hougeki` 已用 61-3 甲 boss 夜戰驗證（`samples/61-3.json` node53，友軍傷害不計入玩家 MVP）；`api_raigeki` 該樣本未出現，寫法防禦性預留、**未經真封包驗證** |

- **自軍聯合艦隊**：已用真實 61-5 甲自軍水上部隊封包驗證（`samples/61-5-jibun-rengou-*.json`）。
  主隊/隨伴血量歸屬、局部 0-11 索引、MVP `[1,3]` 與 rank `A` 皆與 logger 記錄**完全一致**。
- **聯合艦隊開幕雷擊陷阱**：`api_opening_atack` 的造成傷害欄改叫 `api_fydam_list_items`／
  `api_eydam_list_items`（每格 null 或陣列），**不是** flat 的 `api_fydam`／`api_eydam`。
  傷害/血量走 flat `api_fdam`/`api_edam` 仍正確，但漏讀 `_list_items` 會少算開幕雷擊的
  MVP 貢獻——`processRaigeki` 已補 `creditDmgList`。
- 友軍艦隊出現在活動海域 boss 夜戰：`api_friendly_info`（友軍組成）+
  `api_friendly_battle`（友軍戰鬥行動）為夜戰封包的 top-level 欄位。
  `processFriendlyHougeki` 只扣敵 HP（eflag=0 時 df_list 為敵方位置），
  eflag=1（敵方反擊友軍）不影響玩家艦——已用真封包數字逐筆核對，另用極端值
  （9999 傷害灌進 eflag=1 分支）驗證不會誤傷玩家艦或誤觸大破警告。
  `processFriendlyRaigeki`（僅讀 `api_edam`）尚無真封包樣本，屬防禦性預留。
  友軍砲擊欄位已用樣本驗證，不再列入 `wantedTag`（該函式只留渦潮表外與未知 sally key）。

## 戰術明細（陸航／支援／友軍）與未歸因傷害

`analyzeBattle()` 在同一趟傷害套用中同步彙整面板戰術卡與情報總括共用的結構化明細（型別見 `utils/battle-types.ts`），擊沉標記一律只記在「該次命中讓目標 HP 由 >0 降至 0」的階段，不將前序或後續階段的擊沉重複歸因：

- **基地航空隊（`BattleLbasView`）**：同時納入 `api_air_base_injection`（基地噴式強襲，於 `waves` 標記 `jet: true`）與 `api_air_base_attack`（一般波次）。`sent`／`lost`（stage1＋stage2）／`enemyPlanes`／`enemyLost`／`damage` 與 `targets`（逐敵艦傷害、stage3 `api_ecl_flag === 1` 暴擊、擊沉）皆為兩者合計；兩者皆無時回 `null`。
- **支援艦隊（`BattleSupportView`）**：每次支援出動（日間 `api_support_info`／夜間 `api_n_support_info`）各自保留在 `waves`（含 `phase`、`kind`、`deckId`、`shipIds`、航空／對潛支援的 `air` 機數與逐艦 `targets`），避免同節點不同支援艦隊混計；頂層 `damage` 與 `targets` 為合計。
- **友軍艦隊（`BattleFriendlyView`）**：以是否實際觀測到 `api_friendly_battle` 決定建立與否——僅有 `api_friendly_info` 名單而缺戰鬥資料時維持 `null`（面板沿用名單預覽，不顯示全員 0 傷）；僅有 `api_friendly_battle` 而缺名單時仍建立明細（`ships: []`，保留總傷、照明彈 `api_flare_pos[0] >= 0` 與敵艦承傷，面板標示編成不可考）。
- **敵目標半隊未明與 `unattributedEnemyDamage`**：敵聯合艦隊的夜戰／友軍封包缺少 `api_active_deck[1]` 時，`nightTarget` 與 `friendly.targetFleet` 標為 `'unknown'`。`processHougeki`／`processFriendlyHougeki`／`processFriendlyRaigeki` 不猜測偏移至敵主隊，事件寫為 `defenderIndex: null`（不扣減 `enemyMain`/`enemyEscort` HP，`beforeHp`/`afterHp`/`maxHp` 皆為 `null`），並將受影響的對敵傷害合計記於 `BattleInfoView.unattributedEnemyDamage`。只要 `unattributedEnemyDamage > 0`，`predictRank` 不再輸出可能失真的勝敗猜測，改回傳 `rank: '?'`（結算收到 `api_win_rank` 後照常覆蓋）。
- **交戰識別值（`GameState.battleEngagementId()`）**：每次進入新交戰（晝戰、開幕夜戰 `sp_midnight`、夜轉日 `night_to_day` 或無晝戰基準的孤立夜戰）遞增 `battleSeq`；同一場的夜戰接續與 `battleresult` 沿用同一識別值。面板依此區分同場更新（原地修補戰術卡，保留展開、捲動與焦點）與換場重繪；面板呈現與互動規格見 `docs/design-guidelines.md` §7.8。

## 節點曾遇敵編成（選陣形前的戰況區）

駛入下一點（`api_req_map/start`／`next`）時 `onReqMapNext` 清空前戰 `battleInfo`，面板戰況區在該點戰鬥封包到達前改顯示「這個海域的這個節點過去遇過哪些敵編成」。版面規格見 `docs/design-guidelines.md` §7.8。

- **節點欄位**（`sortieNodeOf()`，`SortieNode`）：
  - `selectCells`：`api_select_route.api_select_cells`，能動分歧的候選節點 edge id。尚無本專案樣本，依 KC3Kai `src/library/objects.js` `KC3Node.defineAsSelector` 與 ElectronicObserver `CompassData.cs` `RouteChoices` 解析；照陣列長度保存，不假設恰好兩個；空陣列或非正整數就不寫。
  - `enemyPreview`：`api_e_deck_info`，遊戲公開的本次敵艦（樣本 `samples/base-air-raid-2.json`、`-3.json`）。`api_kind` 沒有工具解讀，保留原始值。面板只列封包給的艦，不補成 6 艘、不推陣形。
- **出擊紀錄列的選填欄位**（`SortieLogRow`，非索引、不升 DB 版本、舊列不回填）：
  - `enemyFormation`：`battleInfo.formation[1]`，正整數才寫；舊列缺席時卡片不顯示陣形。
  - `gaugeNum`：活動海域每場戰鬥列都寫出擊開始時的量表段數（`gaugeAtStart` 只寫在目標量表 Boss 戰，道中列靠這欄才能依段數過濾）。讀取時取 `gaugeNum ?? gaugeAtStart?.gaugeNum`。
  - 兩欄都在 `utils/backup.ts` 驗證（正整數，缺席維持缺席），否則還原時會被丟掉；契約見 `tests/node-encounter-fields.test.ts`。
- **彙整**（`utils/node-encounters.ts` `summarizeEncounters()`，純函式）：
  - 只讀 `kind === 'battle'` 且非 `catchOnly` 的列；`raid` 是基地空襲敵機，不是該節點的水面敵編成；`enemyIds` 為空的列（CSV 匯入的打撈紀錄沒有敵艦資料）也不計入。
  - 活動海域的難度不另存，以 `sortieKey` 對 `db.sortieBills.difficulty`。退回順序：目前難度 → 無帳單（DB v17 前或未回港結算，標「難度未詳」）→ 全難度；段數：目前段數 → 同難度全段數。退回時畫面標出實際範圍。
  - 以「敵陣形＋主隊 id＋護衛 id」分組，依次數、再依最後遭遇時間排序；卡面內容相同但 master id 不同（深海棲艦大量同名不同 id）時加「形態 N」，每艘的 `title` 附 `#masterId`。
  - 深海棲艦階級取自 `api_mst_ship.api_yomi`（`elite`／`flagship`）；`splitEnemyTier()` 處理英文艦名已含階級的情況，不重複接後綴。
- **非戰鬥點**（資源、渦潮、無事等）只說明節點性質，不預測後續路線：這類點沒有玩家停頓，遊戲隨即送下一次 `map/next`。分岐法則判定器（`utils/route-predict.ts`）只涵蓋常規海域且規則表大，不載入面板。
- **面板讀取**：`db.sorties` 以 `filter` 掃同海域列（`map` 沒有索引），先畫「讀取中」殼再非同步填入；快取鍵含出擊識別、節點序號、候選節點、難度、段數與語言，同鍵重繪時保留既有 DOM（分歧分頁與捲動位置）。

## 大破・損管・退避（`battle.ts` isTaiha／`state.ts` escapedShipIds）

**三種大破訊號語意不同，面板必須分開講**（合成一句會讓人不知道到底能不能進擊）：

| 情況 | 欄位 | 語意 |
|------|------|------|
| 主隊旗艦大破 | `flagshipTaiha` | 遊戲**禁止**進擊＝強制返航 |
| 主隊旗艦帶著未消耗的損管 | `flagshipDamecon`（0/1/2） | 結算後同意使用即可突破「旗艦大破不能前進」 |
| 其餘艦大破 | `isTaiha` | 可以進擊，但**會被轟沈** |

`isTaiha` 刻意排除三種艦：主隊旗艦（改由 `flagshipTaiha` 表達）、隨伴（第二艦隊）旗艦
（機制上不會被擊沉）、已退避艦。**損管必須裝在大破的旗艦自己身上才有效**，裝在其他隊員
身上不保護旗艦，故 `flagshipDamecon` 只讀旗艦那一格。

`GameState.bossEntryTaiha` 記錄**抵達 boss 節點當下**是否已有大破艦，供出擊紀錄與資料分析
使用；它不再決定大破警告的版面。值在 `api_req_map/start`／`next` 抵達 boss 時拍一次，同一次
出擊不再更新；`null`＝沒看到那一步，不能當作「沒有大破」。判定採殘 HP > 0 且 ≤ 25%、未退避
且包含旗艦，刻意不沿用 `isTaiha` 的排除規則：前者回答「進 boss 前是否已有大破」，後者回答
「一般隊員繼續進擊是否有轟沈風險」。契約鎖在 `tests/boss-entry-taiha.test.ts`。

**損管的回復量**：戰鬥中遭受致命傷發動時，応急修理要員＝回復至最大 HP 的 **20%**
（無條件捨去，復活後仍是大破，消耗後無損管故會觸發 `isTaiha`）；応急修理女神＝HP＋**燃料彈藥全快**
（依據 KC3Kai `BattlePrediction/values/Ship.js`、ElectronicObserver 與 wikiwiki「応急修理要員」）。
女神的燃彈補回排在 `battleresult` 套完 `applyConsumption` 之後（`restoreGoddessSupply`），
否則會被同一節點的消耗再扣一次。旗艦大破時帶要員進擊、在下一場開戰時發動才會回復至
最大 HP 的 50%（中破），該回復由伺服器直接反映在下一場戰鬥封包的 `api_f_nowhps`（及 `ship_deck`），
不走 `takeDamage` 的戰鬥中復活分支。

**連合艦隊第二艦隊旗艦不會被擊沉**（使用者提供之遊戲設定）：`BattleShipView.unsinkable`，
致命傷時存活；不會沉就不需要損管，故該艦的損管**不發動、留給後面的節點**。殘 HP 照封包傷害
值計算：KC3Kai `src/library/modules/BattlePrediction/values/Ship.js` 與 ElectronicObserver
`ElectronicObserver/Data/Battle/Phase/PhaseBase.cs` 的扣血都沒有這個特例，表示伺服器送出的傷害值
已含不沉保護。「歸零時改為 1」只是封包異常時的保底，重點在不誤報轟沈（`predictRank` 的 pSunk 與
大破警告都會被牽動）。

**退避（艦隊司令部施設）**：`GameState.escapedShipIds`（艦實例 id），`api_req_map/start`
與 `api_port/port` 清空。退避艦離開艦隊 → 不再參戰、**不再消耗燃彈**、戰鬥封包若仍帶著它
的血量位置也不寫回，且該隊的**等級／制空／索敵／TP 一律按剩下的船重算**（七艘退避一艘就
是六艘繼續進擊，再大破一艘退避就剩五艘）。`fleetSummary`／`combinedSummary`／`airPower`／
`f33`（連 `2×(6-n)` 的艦數修正一起變）／`fleetTP` 全部排除退避艦。**退避的代價**：大破艦
與護衛艦皆燃料歸 0、cond 一律變 22（回港另有 −15＝合計 7，那段由 port 實數覆蓋不模擬）。

**三顆司令部系裝備各自綁定一種編制，不可互換**（使用者提供之遊戲設定；`retreatAvailability()`
回傳 `{ state, kind }`，`kind` 就是成立的編制種類）。272／413 不得合併為「單艦隊用司令部」
清單，否則 272 在六艘一般編成裡也會誤報「可以退避」：

| 裝備 | 適用編制 | 退避形式 |
|------|---------|---------|
| 107 艦隊司令部施設 | 連合艦隊 | **護衛退避**：大破艦＋一艘健康驅逐艦一起離場 |
| 272 遊撃部隊 艦隊司令部 | 遊撃部隊（單艦隊 7 艘） | **單艦退避**：只有大破艦離場，不需要護衛艦 |
| 413 精鋭水雷戦隊 司令部 | 水雷戦隊（輕巡系旗艦帶驅逐艦等小型艦） | **單艦退避**（另有雷裝／命中加值，本專案未計入） |

裝了不對應編制的那一顆＝沒有退避選項（連合帶 272／單艦隊帶 107 皆無效）。判定條件：272 看
**艦數是否為 7**（第七格本身就是這顆開出來的，屬封包事實），413 看旗艦艦種為輕巡系
（`stype` 3／4／21）且其餘皆小型艦（1／2／3／4／21）——**後者是使用者描述的轉寫、未經封包
驗證**，取較寬的讀法（寧可提示成立、由玩家以遊戲畫面確認，也不要漏列艦種而謊報「不能退避」）。
面板文案必須依 `kind` 分開講：把護衛退避的說明套到單艦隊，會讓玩家去找根本不存在的護衛艦。

**連合艦隊的護衛退避規則**（使用者提供之遊戲設定，非封包驗證）：

- 只有**第1艦隊旗艦**裝備 `艦隊司令部施設`(107) 才成立——裝在其他艦上完全無效。
- 大破艦可以在第1或第2艦隊，但**兩隊的旗艦都不能退避**（第2艦隊旗艦大破也不能退避，
  它靠的是轟沈保護）。**一場戰鬥只能退避一艘**，即使同時兩艘以上大破。
- 護衛艦的挑選是**固定順位、由上到下**：第2艦隊 2 號艦起往下，第一艘「損傷未達小破」的
  驅逐艦即是（旗艦拖不了）；**第1艦隊的驅逐艦再健康也不能當護衛艦**。面板預告用
  `canTowEscort()`／`retreatAvailability()`；實際標記比照 KC3Kai 採封包 `tow_idx[0]`。
- ⚠️ **門檻是「損傷未達小破」不是「滿血」**（殘 HP > 最大值的 75%）：かすり傷照樣拖得動。
  若以 `api_nowhp >= api_maxhp` 判定，38/40 的驅逐艦會被誤報為沒人可當護衛艦＝
  `'noEscort'`＝「沒有退避選項」，因此門檻必須維持 75%。
- ⚠️ **「沒出現護衛退避」≠「沒有人大破」**：挑不到護衛艦時遊戲根本不給退避選項。面板
  因此有 `'noEscort'` 這一態並明講出來——把它讀成安全訊號就會大破進擊。
- 除第2艦隊旗艦外，**兩隊的僚艦都會正常轟沈**——別把旗艦保護誤讀成整隊保護。
- 單艦退避（272／413）**沒有 `'noEscort'` 這一態**：不需要護衛艦，全隊都受損也照樣成立。
- **退避之後要按剩下的船重算大破警告**：退避的意義就是「讓剩下的船繼續進擊」，退掉唯一
  那艘大破艦後還掛著警告，等於叫玩家別做他剛做完的事。`goback_port` 之後**不會再有新的
  戰鬥封包**觸發重算，故該分支自己把退避位置標到 `resultFleets` 上再跑一次
  `battle.ts` 的 `taihaFlags()`（那段抽成獨立函式就是為了這裡與 `analyzeBattle` 共用一套
  判定）。位置對映沿用 `shipAtSortiePos`，且只處理它解得出 id 的位置，兩邊不會各自漂移。

> ⚠️ **`api_escape_idx`／`api_tow_idx` 是「可以退避的船」不是「實際退避的船」**（實機
> 回報反推）：某次連合出擊只有朝霜曳航大井退避，面板卻把第2艦隊三艘驅逐艦
> 全標成退避——反推位置集合為 `{8, 10, 11, 12}`＝大破的大井（第2艦隊2號艦）＋**全部三艘
> 未損傷驅逐艦**，正是遊戲護衛退避的候補條件。候補陣列不得整批標記為已退避，否則健康艦
> 也會被設為燃料 0、cond 22，並錯誤剔出制空／索敵／TP。
>
> 收斂比照 KC3Kai `SortieManager.checkFCF`：`api_escape_idx`／`api_tow_idx` **各只取
> [0]**（一場只退一艘大破艦、最多一艘護衛）；索引 1-based、連合時 >6 為隨伴；單艦隊不採
> tow。旗艦位置（1／連合的 7）解不出則不標。`wantedTag` 不再為此抓樣本。
> 契約鎖在 `tests/taiha-escape.test.ts`。

## 勝利判定 `predictRank`（clean-room 重寫，已用真實資料校準）

一般戰鬥：損害率 = (開戰殘HP合計 − 現在殘HP合計) / 開戰殘HP合計。由上而下：

1. 敵全滅＋我無轟沈 → `S`（遊戲對完全勝利也回 S，故**不吐 SS**）
2. 敵全滅（我有轟沈）→ `A`（edge 未實測）
3. 我無轟沈＋**敵數>1**＋敵沉 ≥ `floor(敵數×0.7)` → `A`（**floor 非 ceil**，1-1 boss 實證）
4. 敵損害率 > 我×2.5 → `B`；5. 敵損害率 > 我×0.9 → `C`；6. 其餘 → `D`

空襲戰（`ld_airbattle`）與雷達射擊點（`ld_shooting`）：依 KC3Kai `BattlePrediction/rank/AirRaid.js`／`Rank.js`
採空襲規則，只看我方損害比例：無傷 → `S`、未滿 10% → `A`、未滿 20% → `B`、未滿 50% → `C`、
未滿 80% → `D`、其餘（≥ 80%）→ `E`。已用 5 份真實空襲樣本（`61-3` node 50、`61-4` node 51、`61-5`
nodes 48/37/51）交叉驗證皆與實際 `rating` 一致。

### 夜戰目標 `nightRankTargets`（演習）

日戰結束、夜戰前，假設我方不再受損，依上面同一套規則算出比目前評級高的各級還差多少：S＝再擊沉
剩餘全部、A＝再擊沉到 `floor(敵數×0.7)`、B／C＝敵方再損多少 HP 才讓損害率**大於**門檻。這是門檻
不是預測：夜戰命中與傷害隨機，實際評級以結算為準。我方已有轟沈時不列 S；所需傷害超過敵方剩餘 HP
合計的級別也不列。演習的敵艦會打到 0 HP（`samples/practice-midnight-battle.json`：日戰後敵 6 沉 5），
評級規則與出擊相同。

### 演習對手對應

`api_req_practice/battle` 的 `api_ship_ke[0]` 對清單 `api_enemy_flag_ship`（演習夜戰樣本 369＝清單對手 1；
結算樣本 `api_ship_id[0]` 亦對得上，見 `samples/README.md`）。只有一位未交戰對手符合時才記在該對手，
同旗艦兩位以上不猜、只扣本輪場數。清單之後的結算評價記為本機評價，下一份清單到達時以清單 `api_state`
為準。清單不進母港快照，靠 raw event 重建；換輪（03:00／15:00 JST）後未重開清單即不可考。

清單的 `api_create_kind` 是這輪對手抽自哪一群：0＝演習艦隊【第一群】、1＝【第二群】、2＝舊式【全體】
（KC3Kai `natsuiro.js` `PvPList` 讀此欄，對照字串在 kc3-translations `terms.json` 的 `PvpListCreateType0–2`）。
本專案樣本為 0，但未附擷取當下的遊戲畫面，尚待 live 對照；0–2 以外的值不顯示。`api_selected_kind`
語意未證實，不讀。

## 出擊燃彈消耗費率（日wiki「資材」頁，依 path＋海域套用）

途中封包不帶燃彈實數，按節點類型估算，回港 `api_port/port` 實數校正。
規則：每戰獨立、切捨、**0<x<1 進位為 1**；已用 wiki 睦月型夜戰例驗證。
**寫回時機**：戰鬥封包只暫存費率（`pendingConsumption`），HP 照常即時寫回；燃彈延到
`battleresult`（顯示 rank+掉落時）才一併扣（`applyConsumption`）——途中面板維持戰前油彈，
與遊戲戰鬥畫面一致（油彈餘量影響傷害，過早顯示會誤導）。map/start 與回港會清空 pending。
結婚艦 −15% 是補給折扣、不影響途中油量計，不套用。

**隨伴艦隊的判定必須看封包，不能看 `currentSortieFleetId === 0`**：
第1艦隊「單獨」出擊時 `currentSortieFleetId` 同樣是 0，若據此就把第2艦隊當隨伴，會讓
根本沒出門的第2艦隊被扣燃彈（面板因而跳出未補給提醒）。正解是 `GameState.hasEscortFleet(api)`
——**只有連合艦隊出擊的封包才帶 `api_f_nowhps_combined`**，故以該欄位存在與否為唯一證據；
費率 push 進 `pendingConsumption` 時就一併記下 `hasEscort`（結算時才套用，不能到那時才回頭猜）。
`applyBattleHp` 不需額外判斷——非連合時 `analyzeBattle` 的 `playerEscort` 本來就是空陣列。
**本階段扣血**：`applyBattleHp` 寫回後，`recordBattleHpDelta` 以**當下這包戰鬥封包自己的**
`api_f_nowhps`／`api_f_nowhps_combined` 為起點，只記扣血量 >0、未退避的艦，經 `ShipView.battleHpStart`／
`battleHpPhase` 給面板。夜戰接續整份覆寫（不用重放後的晝戰 `beginHp`），所以夜戰沒再被打的艦與不參戰的
連合主隊會自動清除；`samples/61-3.json` 的連合夜戰封包可證主隊 `api_f_nowhps` 已是晝戰後血量。
`battleresult` 不清；`ship_deck`／`ship3`／`ship2`、`map/next`、`map/start`、`*/goback_port`、`port`、
`practice` 才清，演習與 `practiceRealHp` 同處清除。顯示規則見 design-guidelines §7.4.1。
已用兩份真封包回歸驗證：`samples/6-5-ec_battle.json`（我方單艦隊 vs 敵連合，**無**
`api_f_nowhps_combined`）第2艦隊須完全未動；`samples/61-5-jibun-rengou-node52.json`
（自軍連合，**有**該欄位）第1＋第2艦隊都須扣除。

| 節點 | 判斷 | 油 | 彈 |
|------|------|----|----|
| 普通晝戰 | 其餘 `.../battle`、`ec_battle` | 20% | 20% |
| 夜戰接續 | `battle_midnight/battle` | +0% | 補到 **ceil(晝彈×1.5)** |
| 開幕夜戰 | `sp_midnight` | 10% | 10% |
| 航空戰(雙向) | `airbattle`(非 ld_) | 20% | 20% |
| 空襲戰(單向) | `ld_airbattle`＋6-4/6-5 | 4% | 8% |
| 空襲戰(單向) | `ld_airbattle` 其他(5-2/7-2/活動) | 6% | 4% |
| 雷達射擊點 | `ld_shooting` | 4% | 0% |
| 反潛點 | 敵主隊全潛水(stype13/14)；boss(color=5)與4-1/4-3例外仍20/20 | 8% | 0% |

> 未涵蓋：活動特殊點（PT 4/8・對潛空襲 12/6）按普通處理；
> PT 點可由敵艦組成判定，對潛空襲點目前沒有工具據以辨識。大漩渦見 `utils/maelstrom.ts`。

## 出擊途中的艦載機戰損（`GameState.queuePlaneLoss`／`spreadPlaneLoss`，與燃彈同屬估算）

戰鬥封包的航空戰段**只給整場合計損失機數**（`api_stage1.api_f_lostcount` 制空戰＋
`api_stage2.api_f_lostcount` 對空砲火），**沒有任何逐格殘量欄位**（已逐一檢查 samples/ 的
6-5 ec_battle 與 61-3／61-4／61-5 三份聯合艦隊封包）；`api_onslot` 只在
`api_port/port` 與 `api_req_hokyu/charge` 更新，故出擊途中必須另外處理搭載數變化。

**逐格分攤是永久估算，不是待收斂的暫代**（依 wikiwiki「航空戰」）：
遊戲機制是**逐格獨立亂數**——制空戰
`⌊｛搭載數 ×[A + 制空常數/4]｝/10⌋`（A＝0～制空常數/3；確保時常數＝1），對空砲火亦為
逐攻擊機格獨立判定（艦戰不受對空砲火）。封包只吐各格擲完後的合計，資訊論上無法從合計
反推「哪一格掉幾架」；重跑 wiki 公式也救不了（要重現每一格的亂數與敵方對空分配，被動
觀測做不到，且會與封包已給定的合計打架）。因此不可用「先算合計再分攤」的模型收集樣本；
即使增加樣本也無法收斂逐格亂數的真實結果。

現行做法與燃彈**完全同一個模式**（連寫回時機都一樣）：戰鬥封包只把損失架數累積進
`pendingPlaneLoss`，**結算（`battleresult`）才逐段寫回**，回港 `api_port/port` 以實數校正。
⚠️ **不可改成戰鬥封包當場扣**：那會讓編成的制空在交戰打到一半時就往下掉，但戰鬥中要看的
正是「這一場交戰時的制空是多少」（同 `pendingConsumption` 的理由：途中油彈維持戰前值）。
演習的 `battle_result` 一律丟棄不套用（演習不消耗艦載機），同 `pendingConsumption`。

在可辨識參戰格的搭載總數足夠時，**合計扣除量等於封包給的損失數**（合計是封包事實）；逐格
按目前搭載數比例分攤（大數餘額法補零頭，單格不扣成負數、扣不下的餘額順延）。若封包損失
反而大於可辨識搭載池，代表機種集合／快照／欄位理解至少一項不完整：最多只歸零已知格並輸出
診斷警告，不把未分配量謊稱已分攤。`GearView.countEst` 為 true 時，推估**只在 hover title
標示**（`slotCountTitle` 的「（推估）」）——**不得在 chip／compact 列的搭載數前加 `≈`
之類的前綴符號**：那一格的寬度是釘死的（見 docs/design-guidelines.md §7 的裝備列單行預算），多一個字元就會把
數字推擠、打亂整排對齊，而這種程度的推估不值得付版面代價。
噴式強襲／航空戰／二巡航空戰三段各自累積、結算時逐段套用（一段一段來才與實際
發生順序一致）；只吃當下那一則封包，夜戰接續重放晝戰不會重複扣。已退避艦不分攤。
**`api_plane_from` 刻意不使用**——它的索引基準（連合時主隊／隨伴怎麼編號）沒有真封包佐證，
讀錯會把損失整批攤到錯的艦上。參戰機種清單 `AIR_COMBAT_CATS`（6艦戰/7艦爆/8艦攻/11水爆/
45水戰/56-58噴式）是機制轉寫，偵察機系與對潛機系不分攤。契約鎖在 `tests/plane-loss.test.ts`。

**面板的敵我方機數格**（`sortie-battle.ts` 的 `planeCell`）一律顯示「出擊機數 -損失」
（`238 -23`），結算後也不改成殘存數：結算後仍要能回看這一戰的代價，只剩殘存數就失去戰損資訊。
夜戰接續沒有航空戰、機數不會再變，故整個節點期間維持同一組數字不中途改口。
`殘存/出擊 -損失`（`215/238 -23`）會把三個數字擠在一格，故不採用。駛入下一點後前戰
`battleInfo` 清空，這一格隨戰況區一起換成節點曾遇敵編成（見本檔「節點曾遇敵編成」）。

**熟練度（`api_alv`）連帶問題——制空會顯示偏高的舊值**：擊墜會讓熟練度下降，制空跟著掉
（`airPower()` 的 `BONUS_F`／`EXP_LO`／`EXP_HI` 三項都吃 alv）。但**沒有任何出擊中／回港的
封包帶熟練度**——已逐一查證 `api_port/port`（`samples/slot_to_port.json`：只有 `api_ship`，
無 slotitem）與 `battleresult`（`samples/6-5-ec_result.json`：只有 rank／掉落／經驗／MVP）
皆不帶；`slotItems` 只有 `api_get_member/require_info`（登入）與 `api_get_member/slot_item`
（開裝備畫面等）會整批刷新。故撈完回港後遊戲裡的熟練度已經掉了，本擴充卻還握著出擊前那份。

**制空公式本身沒有問題，缺的是輸入值**（容易誤讀，先講清楚）：`airPower()` 已與遊戲機制
逐項對得上——單格 `floor(對空 × √搭載數 + 機種類型加成 + √(內部熟練度/10))`，小數全程保留、
**只在該格算完才捨去**；`BONUS_F`＝[0,0,2,5,9,14,14,22]（戰鬥機系）、`BONUS_SPB`＝
[0,0,1,1,1,3,3,6]（水爆）、艦攻／艦爆的機種類型加成為 0 但仍吃 √(內部熟練度/10)（故最多
+3）；`EXP_LO`／`EXP_HI` 即 0-7 階的內部熟練度值域，看不到實際值故一律回 min~max 區間。
wiki 例題（對空10、24 搭載、熟練 >>）→ 74 已鎖進 `tests/plane-loss.test.ts`。

⚠️ **機種類型加成必須依正確類別分組**（`AIR_TB_FIGHTER`／`AIR_IMP_FIGHTER`）：56／57 是
噴式戦闘機／噴式戦闘爆撃機，真正的局地戦闘機是 48。若誤把 56／57 當局戦／陸戦，雷電・
紫電改・隼・Spitfire 等 31 種局戦不會計入基地航空隊制空，噴式機反而會多拿最高 +22 的
戰鬥機加成；日 wiki 明載艦攻・艦爆・噴式機的機種類型加成為 0。正確分組：
戰鬥機加成＝艦戦(6)・水戦(45)・局戦/陸戦(48)；水爆(11) 走 `BONUS_SPB`；其餘為 0。
改修★制空補正同組（艦戦/水戦/局戦 +0.2★、艦爆 +0.25★；噴式機的★補正未查證，維持 0.2★）。
契約鎖在 `tests/lbas-status.test.ts`。

**結算時機是「回港那一刻」，不是每場戰鬥**（日wiki：`出撃時の残数と帰投時の残数を比較し、
残数比率によって熟練度が低下する`，發生於母港帰投時）。故**出擊途中手上的 alv 仍然正確、
不可標過時**——在戰鬥當下標會整趟掛著一個當時並不成立的警示。`GameState.snapshotSortieOnslot()`
於 `api_req_map/start` 拍下逐格搭載實數，`settlePlaneProficiency()` 在 `api_port/port`
（`api_ship` 寫入之後）比對結算：

- **全滅（帰投時 0 架）→ 熟練度歸零（帯なし）**。wiki 唯一給出的絕對規則，且兩端搭載數都是
  母港封包實數，故這是**確定值不是估算**：直接寫 `alv = 0` 並解除過時標記。
- **部分損耗 → 依殘數比率下降，但 wiki 明載「低下については要検証」、沒給下降量**（只說
  常時發生，即使制空確保也約 3.5% 損耗）。故只標過時、**不推算**。
- 沒損耗 → 完全不動。

`GameState.alvStaleGears` 記「熟練度可能已過時」的**裝備實例 id**（逐格，不是全域旗標）；
`fleetSummary()`／`combinedSummary()` 以 `airStale` 帶出去，面板把制空值標成估算（虛線＋
說明）。歸零時機**只有** `require_info`／`slot_item`（全量，整批清空）。
⚠️ **不可在 `api_port/port` 歸零**——回港封包不帶裝備資料，歸在那裡等於謊稱已校正。
⚠️ **`ship_deck`／`ship3`／`ship2` 的 `api_slot_data`＝未裝備清單（KC3Kai／EO unsetslot），
不是裝備實例＋alv**——不可拿來消過時標記；那三條路徑只合併帶 `api_ship_id` 的完整艦資料
與 `api_deck_data`。契約鎖在 `tests/plane-loss.test.ts`。
