# w-process-status
A tool for processStatus.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-process-status.svg?style=flat)](https://npmjs.org/package/w-process-status) 
[![license](https://img.shields.io/npm/l/w-process-status.svg?style=flat)](https://npmjs.org/package/w-process-status) 
[![npm download](https://img.shields.io/npm/dt/w-process-status.svg)](https://npmjs.org/package/w-process-status) 
[![npm download](https://img.shields.io/npm/dm/w-process-status.svg)](https://npmjs.org/package/w-process-status) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-process-status.svg)](https://www.jsdelivr.com/package/npm/w-process-status)

## 定位
查詢Windows指定名稱程序之狀態、記憶體與父行程

## 何時用 / 不適用
- 適用:依映像名稱查詢 Windows 程序之 pid、記憶體、使用者、狀態與執行檔路徑
- 適用:以 `parentAlive === false` 搭配路徑條件找出父行程已死之孤兒程序
- 適用:檢查某支程式是否仍在執行
- 不適用:非 Windows 環境
- 不適用:列出本機全部程序或終止程序,請用 `wsemi` 之 `execProcessList`、`execProcessKillPid`
- 不適用:主機整體之 CPU、記憶體與磁碟資訊,請用 `w-sysmonitor`

## API 一覽
<!-- wpt:api:start files=WProcessStatus.mjs,ensureBins.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WProcessStatus | name, [opt], [opt.timeout], [opt.debug], [opt.funLog] | 列出指定程序名稱的pid與狀態之清單 |
| ensureBins | [opt] | 取得本套件之外部執行檔processStatus.exe: 首次使用時下載(或自鏡像取得)並以bin/manifest.json之SHA-256與大小校驗, 之後自快取取得(亦校驗) |

<!-- wpt:api:end -->

## Core
> `w-process-status` is based on the `psutil` in `python`, and only run in `Windows`.

## Installation

### Using npm(ES6 module):
```alias
npm i w-process-status
```

## 用法
僅 Windows;首次使用會自 GitHub 下載 `processStatus.exe`(離線部署見〈外部執行檔〉)。

```alias
import WProcessStatus from 'w-process-status'

let rs = await WProcessStatus('node.exe')
console.log(rs.map((v) => ({ pid: v.pid, ram: v.ram, status: v.status, parentAlive: v.parentAlive })))
// => 各node.exe程序一項, 欄位值隨主機而異
```

## 外部執行檔

本套件執行時需要下列外部執行檔，不含於 npm 包：

| 檔名 | 用途 | 來源 |
|---|---|---|
| processStatus.exe | 列出指定程序名稱之 pid、記憶體、使用者、狀態、執行檔路徑與父行程(僅 Windows) | 本套件 GitHub repo 之 `bin/`(釘選提交，網址見 `bin/manifest.json`) |

- 首次使用到 `WProcessStatus` 時自動下載(或預先呼叫 `ensureBins()`)，以 `bin/manifest.json` 所載之 SHA-256 與大小校驗後存於 `<套件根>/bin-cache/<sha256>/`；之後自快取取得(亦校驗，不符即重新取得)。安裝時不下載。快取資料夾須可寫(下載時寫入)。查詢時交換用之暫存 json 寫於作業系統暫存資料夾(`os.tmpdir()`，檔名為 `_wps_fpIn_<pid>.<亂數>.json` 與 `_wps_fpOut_<pid>.<亂數>.json`)，查詢結束即刪除(例外見〈已知限制〉)。
- 建置環境：processStatus.exe 以 Python 3.13(3.13.17)、PyInstaller 6.22.3、psutil 7.2.2 建置，原始碼在 `srcPython/`。選 Python 3.13 而非 3.14，是因部署環境含 Windows Server 2016：Python 3.13 官方文件載明支援 Windows 8.1 以上，3.14 載明為 Windows 10 以上，對 Server 2016 不明確。僅提供此一版執行檔，不做雙版本或自動降級。Python 3.13 之安全修補維護至 2029-10，屆時再評估是否改用較新版本重建。
- 環境變數：
  - `W_BIN_CACHE=<資料夾>`：快取改放 `<資料夾>/w-process-status/`(套件所在之 `node_modules` 唯讀時使用，多套件可共用同一資料夾)。
  - `W_BIN_MIRROR=<資料夾或 http(s) 網址>`：內網鏡像，先找鏡像再連 GitHub；結構為 `<鏡像>/w-process-status/<sha256>/processStatus.exe`。鏡像之檔同樣以清單校驗，不符即不用。
  - `W_BIN_OFFLINE=1`：不連 GitHub，只用快取與鏡像（鏡像為網址時仍會連到該鏡像）；缺檔時 reject 帶 `code === 'E_OFFLINE_MISSING'` 之錯誤，其訊息只列缺哪個檔(檔名)與準備方法，不帶路徑與 sha256；缺檔之 sha256、大小、應放之位置(`cachePath` 為快取內之完整路徑，有設鏡像時另有 `mirrorPath`)與來源網址在錯誤物件之 `err.missing[]`(見下)。
- 離線部署：
  1. 在可連網之電腦設 `W_BIN_CACHE=<空資料夾>`，執行一次 `ensureBins()`(或使用到 `WProcessStatus` 一次)。
  2. 把該資料夾整個帶到內網電腦，設 `W_BIN_MIRROR=<該資料夾>`(全離線時另設 `W_BIN_OFFLINE=1`)。

```alias
import ensureBins from 'w-process-status/src/ensureBins.mjs'
//import WProcessStatus from 'w-process-status' => WProcessStatus.ensureBins 亦同

//部署前預先取得, resolve回傳{ 'processStatus.exe': 絕對路徑 }
let bins = await ensureBins()
console.log(bins)
```

離線缺檔時之放置位置自 `err.missing[]` 讀取(`WProcessStatus` 取不到執行檔時，reject 之 Error 同樣帶 `code` 與 `missing`)：

```alias
import ensureBins from 'w-process-status/src/ensureBins.mjs'

try {
    await ensureBins()
}
catch (err) {
    if (err.code === 'E_OFFLINE_MISSING') {
        //err.missing[0]: { name, sha256, size, cachePath, mirrorPath, url, ... }，把 processStatus.exe 放在 cachePath(或 mirrorPath)
        console.log(err.missing)
    }
}
```

## 回傳欄位與選項

`WProcessStatus(name, opt)` 回傳名稱為 `name` 之程序清單(名稱不分大小寫)，各項欄位如下：

| 欄位 | 內容 | 何時為 `null` |
|---|---|---|
| `name` | 程序名稱 | 必有值 |
| `pid` | 程序之 pid | 必有值 |
| `ram` | 記憶體用量(KB) | 無法取得時(無權限，或查詢途中該程序已結束) |
| `username` | 執行該程序之使用者 | 無權限時(未提升權限時之多數系統程序，如 `csrss.exe`)，或查詢途中該程序已結束 |
| `status` | 狀態(`running`、`stopped` 等)，無法取得時為 `unknown` | 必有值 |
| `exe` | 執行檔路徑 | 無權限或無路徑時(如 `System`、`System Idle Process`)，或查詢途中該程序已結束 |
| `ppid` | 建立該程序之父行程 pid。Windows 不會於父行程結束後更新 `ppid`，其所指行程可能已不存在，或 pid 已被其他行程重用 | 無法取得時 |
| `parentAlive` | 父行程是否存活：`true` 存活；`false` 父行程已結束，或其 pid 已被其他行程重用(比對 `ppid` 所指行程與本程序之建立時間，判定同 psutil 之 `Process.parent()`) | 無法判定時(查詢時發生例外，如無權限)，或本無父行程(`ppid` 為 0 或自身，如 `System`、`System Idle Process`) |

- 各欄逐一查詢：某程序之某欄無法取得時只有該欄為 `null`，該程序仍列出，其他程序不受影響。`System Idle Process` 只有 `exe` 與 `parentAlive` 為 `null`，其餘欄位有值。查無相符之程序時為空陣列。
- 回收孤兒程序時，**只有 `parentAlive === false` 才可視為孤兒**，`null` 不可視為孤兒。建議再以 `exe` 限定自家執行檔路徑、必要時以 `status` 交叉確認後才處置。
- 建立時間取自系統時鐘，父子行程建立之間若系統時間被往回調整，存活之父行程可能被誤判為 `false`。
- `exe` 與 `parentAlive` 只對名稱相符之程序查詢，其值與呼叫當下之權限有關。
- `name` 與 `opt` 於呼叫當下即讀取完畢，呼叫後再改動 `opt` 不影響本次查詢。
- `opt.timeout`(毫秒，預設不限時)：執行檔超過時限即關閉(含其子程序)並 reject。未給或非預期之輸入(0、負數、`Infinity`、`'10s'` 等非數字字串)皆視為不限時；`opt` 須為一般物件(原型為 `Object.prototype` 或 `null`)且只讀其自有屬性，`opt` 為類別實例、陣列、函數、含繼承鍵之物件等非一般物件時，其 `timeout` 不採用(視為不限時)。
- `opt.debug`(布林值，預設 `false`)：恰為 `true` 時，`timeout` 給了而非預期(含讀取拋錯)者輸出一則警告(不含其值，每個行程只警告一次)，不影響查詢結果；警告以 `console.warn` 輸出，給了 `opt.funLog`(函數，`(msg, { fn, reason, key }) => {}`)者改交該函數。
- `opt` 之其餘鍵不讀取。

### 失敗時之錯誤

reject 之值一律為 `Error`，原因於 `err.message`，可依 `err.code` 分辨：

| 情形 | `err.code` | `err.message` |
|---|---|---|
| 作業系統非 Windows | 無 | `operating system is not windows` |
| `name` 不是非空字串 | 無 | `invalid name: must be a non-empty string` |
| 無法取得執行檔 | `E_OFFLINE_MISSING`、`E_HASH_MISMATCH` 等(見〈外部執行檔〉) | 由取得執行檔之函數提供 |
| 輸入用之暫存檔無法寫入(如磁碟已滿)，此時不啟動執行檔 | 系統錯誤碼(如 `ENOSPC`)，無系統錯誤碼時不帶 | `can not write input file: ...` |
| 執行檔無法啟動 | `E_SPAWN` | `spawn[代碼]: ...`；無法建立執行檔專用之暫存資料夾(如磁碟已滿)而未啟動者為 `tmpFolder[代碼]: ...` |
| 執行檔逾時 | `E_TIMEOUT` | `timeout[Nms]: ...` |
| 執行檔以非 0 離開碼結束 | `E_EXEC` | `code[N]: ...` |
| 執行檔內部失敗，或其輸出不是陣列 | `E_EXEC` | `output[...] is not an array, state[...]`，例如 `output[] is not an array, state[error: ...]` |

- 後四種訊息內來自執行檔之文字(`state[...]` 與 `output[...]` 內之原值，以及 `spawn`、`tmpFolder`、`timeout`、`code` 之整段訊息)經整理後才帶入：遮憑證(網址帳密、`password=` 類鍵值對、Bearer；儲存路徑不遮)，換行、Tab 等空白類壓成一個空白，其餘控制字元(含 C1 控制字元、雙向覆寫與隔離、零寬字元、BOM)換成 `?`，超過 200 個 code point 者截斷並接 `...`(故各至多 203 個 code point)。
- 執行檔回報之原因可含中文、日文等非 ASCII 字元(如暫存夾路徑、作業系統以本地語言提供之錯誤原因)，與系統字碼頁無關。
- 失敗之原因只經 reject 交給使用端，本套件不另輸出至 console(`opt.debug` 之警告只指出 `timeout` 不合，不含失敗之原因)。

### 已知限制

- 執行檔執行時會解壓約 15 MB 至其專用之暫存資料夾(`os.tmpdir()` 下之 `wsemi-exec-*`)，正常結束、失敗與逾時皆於回覆前連同該資料夾刪除；逾時後執行檔約 3 秒內未能結束者(如電腦忙碌時)先 reject，待其結束才刪除。下列情形會留下 `wsemi-exec-*`，不影響查詢結果，相關程序結束後即可刪除：呼叫端行程於查詢期間被強制結束；逾時後執行檔未能被結束，而呼叫端行程先結束；其內之檔被其他行程(如防毒軟體)開著，且重試約 2 秒後仍未釋放。
- 交換用之暫存 json 於下列情形可能殘留於作業系統暫存資料夾(`os.tmpdir()`)，不影響查詢結果；檔名為 `_wps_fpIn_<pid>.<亂數>.json` 與 `_wps_fpOut_<pid>.<亂數>.json`，`<pid>` 為呼叫端行程之 pid，該行程結束後即可刪除：
  - 查詢結束時該檔被其他行程(如防毒軟體)開著，且重試約 0.3 秒後仍未釋放。
  - 逾時後執行檔未能被結束，而於其後才寫出輸出檔：本套件於背景持續清除 30 秒，不延後 reject，亦不使呼叫端行程延後結束；呼叫端行程先結束，或執行檔於 30 秒後才寫出者會殘留。
  - 查詢期間呼叫端行程被強制結束。

#### Example 2D:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-process-status/blob/master/g.mjs)]
```alias
import WProcessStatus from './src/WProcessStatus.mjs'
//import WProcessStatus from 'w-process-status/src/WProcessStatus.mjs'
//import WProcessStatus from 'w-process-status'

async function test() {

    let name = 'chrome.exe'

    let rs = await WProcessStatus(name)
    console.log('rs', rs)
    // rs => [
    //   {
    //     name: 'chrome.exe',
    //     pid: 400,
    //     ram: 169404,
    //     username: '{username}',
    //     status: 'running',
    //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    //     ppid: 5124,
    //     parentAlive: true
    //   },
    //   {
    //     name: 'chrome.exe',
    //     pid: 4984,
    //     ram: 211720,
    //     username: '{username}',
    //     status: 'running',
    //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    //     ppid: 400,
    //     parentAlive: true
    //   },
    //   {
    //     name: 'chrome.exe',
    //     pid: 11648,
    //     ram: 2300,
    //     username: '{username}',
    //     status: 'stopped',
    //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    //     ppid: 7740,
    //     parentAlive: false
    //   }
    //   ...
    // ]

    //只有parentAlive為false才視為孤兒(null不可視為孤兒)
    let orphans = rs.filter((v) => v.parentAlive === false)
    console.log('orphans', orphans.map((v) => v.pid))

    //逾時設定, 執行檔超過3000毫秒未完成即關閉並reject code為E_TIMEOUT之Error
    let rs2 = await WProcessStatus(name, { timeout: 3000 })
    console.log('rs2', rs2.length)

}
test()
    .catch((err) => {
        console.log(err.code, err.message)
    })
```

## Breaking changes

### 晚於 1.0.98
- **暫存資料夾須可建立資料夾**：執行檔改於 `os.tmpdir()` 下之專用資料夾解壓並於結束後刪除(原直接解壓於 `os.tmpdir()`，逾時者留下 `_MEI*`)。無法建立該資料夾時不啟動執行檔，reject 之 `err.code` 為 `E_SPAWN`、訊息為 `tmpFolder[代碼]: ...`。已自行清理 `_MEI*` 者，本套件新產生者不再需要清理；先前版本留下者仍須自行刪除。
- **`opt.debug` 為 `true` 時會輸出警告**：`opt.timeout` 給了而非預期者，原不提示，現輸出一則警告(見〈回傳欄位與選項〉)；未給 `debug` 者不變。

### 晚於 1.0.97
- **reject 之值由字串改為 `Error`**：原為字串(如 `'timeout[3000ms]: ...'`)，現為 `Error`，原文字於 `err.message`，執行檔無法啟動、逾時、執行失敗者另帶 `err.code`(見〈失敗時之錯誤〉)。以字串處理者須改，例如 `err.startsWith('timeout[')` 改為 `err.code === 'E_TIMEOUT'`，`typeof err === 'string'` 之判斷移除，把 `err` 直接併入字串者改用 `err.message`(否則開頭多出 `Error: `)。
- **`name` 無效之訊息**：由 `name is not an effective string` 改為 `invalid name: must be a non-empty string`。比對訊息全文者須改。
- **`ram` 可能為 `null`**：原於某程序之記憶體用量無法取得時整個查詢失敗，現只有該欄為 `null` 而其餘照常列出。以 `ram` 加總或排序者須先排除 `null`。
- **查詢途中結束之程序**：原可能不在清單，現於比對名稱後才結束者仍列出，無法取得之欄位為 `null`、`status` 為 `unknown`。

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-process-status/global.html).
