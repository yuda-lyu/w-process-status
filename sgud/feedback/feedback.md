# 回饋

本檔記任務中發現之自有套件、全域技能、全域設定之調整與抽提提案,一條一列,欄位:日期、類別、對象、內容、依據.只增不改:處置結果(已通報、已修、不採納)另記一列,寫明承接哪一列.回饋是紀錄與提案,實際修改仍走全域設定之通報管道.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2027-01-01 | 處置 | 承接 #3 | wsemi 已於 `opt.onTrace` 提供 `exit` 事件.本套件查證後仍保留 30 秒之背景清除:該事件只表示父行程結束,單檔執行檔為父子兩行程,子行程仍可能於其後寫出輸出檔;解壓夾則改由 `useTmpFolder` 處理,不再殘留 | `src/cleanFiles.mjs`、`src/WProcessStatus.mjs`;規則帳本 R-PS-LIST-01 規則 10 |
| 2026-12-30 | 自有套件 | wsemi | #3 建議 `execProcess` 於逾時而強制落定之後,仍於子行程之 `close` 發生時通知一次(例如 `opt.onTrace` 之 `exit` 事件).現於強制落定後不再有任何事件,呼叫端無從得知該行程何時結束,只能以固定期限輪詢清除其後才寫出之檔 | wsemi 1.9.131 `src/execProcess.mjs` 之 `close` 監聽器於 `bStuck` 時直接返回;本套件 `src/cleanFiles.mjs` 因此於背景清除 30 秒 |
| 2026-12-15 | 處置 | wsemi | 次列(外來文字整理之單一函數)已由 wsemi 1.9.114 之 `maskDiagText` 三鍵(`maxInput`、`oneline`、`maxLen`)提供,本套件已改用 | `src/fmtState.mjs` |
| 2026-12-14 | 自有套件 | wsemi | 建議新增單一函數,把「外來文字(外部程序輸出、外部回報之字串)」整理為可嵌入 reject 訊息之片段:取前 N 字元 → 連續空白併為一個空白 → `maskDiagCtrl` → `maskDiagText` → trim → `strTruncate`(`byCodePoint`).現須各套件自行組合,且順序有講究(先遮控制字元再遮憑證,使被控制字元夾住之憑證仍遮得到;先併空白使換行成一格空白而非 `?`;最後才截斷,使送出之文字即遮罩後之文字),組錯順序測試未必紅.`maskDiagText` 無併空白或截斷之選項,`getDiag` 之 `diag.mask` 亦只遮罩,故無現成單一實作可用(診斷輸出與遮罩 D1 要求單一實作) | 本套件 `src/fmtState.mjs`(五步組合,`test/WProcessStatus.test.mjs` 之 fmtState 案釘住順序:控制字元夾住憑證仍遮、2000 字元視窗、200 code point 上限);wsemi `maskDiagText.mjs` 之選項只有 `patterns`、`credPatterns` |
