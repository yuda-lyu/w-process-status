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
| WProcessStatus | name, [opt], [opt.timeout] | 列出指定程序名稱的pid與狀態之清單 |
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

- 首次使用到 `WProcessStatus` 時自動下載(或預先呼叫 `ensureBins()`)，以 `bin/manifest.json` 所載之 SHA-256 與大小校驗後存於 `<套件根>/bin-cache/<sha256>/`；之後自快取取得(亦校驗，不符即重新取得)。安裝時不下載。快取資料夾須可寫(下載時寫入)。查詢時交換用之暫存 json 寫於作業系統暫存資料夾(`os.tmpdir()`，檔名為 `_wps_fpIn_<pid>.<亂數>.json` 與 `_wps_fpOut_<pid>.<亂數>.json`)，查詢結束即刪除。
- 建置環境：processStatus.exe 以 Python 3.13(3.13.17)、PyInstaller 6.22.3、psutil 7.2.2 建置，原始碼在 `srcPython/`。選 Python 3.13 而非 3.14，是因部署環境含 Windows Server 2016：Python 3.13 官方文件載明支援 Windows 8.1 以上，3.14 載明為 Windows 10 以上，對 Server 2016 不明確。僅提供此一版執行檔，不做雙版本或自動降級。Python 3.13 之安全修補維護至 2029-10，屆時再評估是否改用較新版本重建。
- 環境變數：
  - `W_BIN_CACHE=<資料夾>`：快取改放 `<資料夾>/w-process-status/`(套件所在之 `node_modules` 唯讀時使用，多套件可共用同一資料夾)。
  - `W_BIN_MIRROR=<資料夾或 http(s) 網址>`：內網鏡像，先找鏡像再連 GitHub；結構為 `<鏡像>/w-process-status/<sha256>/processStatus.exe`。鏡像之檔同樣以清單校驗，不符即不用。
  - `W_BIN_OFFLINE=1`：不連網，只用快取與鏡像；缺檔時 reject 帶 `code === 'E_OFFLINE_MISSING'` 之錯誤，其訊息只列缺哪個檔(檔名)與準備方法，不帶路徑與 sha256；缺檔之 sha256、大小、應放之位置(`cachePath` 為快取內之完整路徑，有設鏡像時另有 `mirrorPath`)與來源網址在錯誤物件之 `err.missing[]`(見下)。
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

| 欄位 | 內容 |
|---|---|
| `name`、`pid`、`ram`(KB)、`username`、`status` | 程序名稱、pid、記憶體、使用者、狀態(`running`、`stopped` 等) |
| `exe` | 執行檔路徑；無權限或無路徑(如 `System`)時為 `null` |
| `ppid` | 建立該程序之父行程 pid；無法取得時為 `null`。Windows 不會於父行程結束後更新 `ppid`，其所指行程可能已不存在，或 pid 已被其他行程重用 |
| `parentAlive` | 父行程是否存活：`true` 存活；`false` 父行程已結束，或其 pid 已被其他行程重用(比對 `ppid` 所指行程與本程序之建立時間，判定同 psutil 之 `Process.parent()`)；`null` 無法判定(查詢時發生例外，如無權限)，或本無父行程(`ppid` 為 0 或自身，如 `System`、`System Idle Process`) |

- 回收孤兒程序時，**只有 `parentAlive === false` 才可視為孤兒**，`null` 不可視為孤兒。建議再以 `exe` 限定自家執行檔路徑、必要時以 `status` 交叉確認後才處置。
- 建立時間取自系統時鐘，父子行程建立之間若系統時間被往回調整，存活之父行程可能被誤判為 `false`。
- `exe` 與 `parentAlive` 只對名稱相符之程序查詢，其值與呼叫當下之權限有關。
- `opt.timeout`(毫秒，預設不限時)：執行檔超過時限即關閉(含其子程序)並 reject `timeout[Nms]: ...`。未給或非預期之輸入(0、負數、`Infinity`、`'10s'` 等非數字字串)皆視為不限時；`opt` 須為一般物件(原型為 `Object.prototype` 或 `null`)且只讀其自有屬性 `timeout`，`opt` 為類別實例、陣列、函數、含繼承鍵之物件等非一般物件時，其 `timeout` 不採用(視為不限時)。已知限制：逾時被強制結束時，PyInstaller 單檔執行檔之解壓夾(暫存夾下之 `_MEI*`，每次約 14～15 MB，Python 3.13 建置之執行檔實測仍會殘留)不會自行清除，需由使用端或系統清理暫存夾；正常結束不會殘留。
- 執行檔內部失敗時，reject 訊息帶上其回報之 `state`，例如 `output[] is not an array, state[error: ...]`；`state` 與 `output[...]` 內之原值(執行檔輸出非陣列時)皆來自外部程序，經整理後才帶入：遮憑證(網址帳密、`password=` 類鍵值對、Bearer；儲存路徑不遮)，換行、Tab 等空白類壓成一個空白，其餘控制字元(含 C1 控制字元、雙向覆寫與隔離、零寬字元、BOM)換成 `?`，並限制為最多 200 個 code point(超過接 `...`)。執行檔以非 0 離開碼結束、逾時或無法啟動時，reject 訊息為 `code[N]: ...`、`timeout[Nms]: ...`、`spawn[代碼]: ...`，前綴之後為執行檔之輸出，經同一整理(單行、遮憑證，含前綴最多 200 個 code point)。輸入用之暫存檔無法寫入(如磁碟已滿)時 reject `can not write input file: ...` 並清除該檔，不啟動執行檔。失敗之原因只經 reject 交給使用端，本套件不另輸出至 console。

#### Example 2D:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-process-status/blob/master/g-2d.mjs)]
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

    //逾時設定, 執行檔超過3000毫秒未完成即關閉並reject
    let rs2 = await WProcessStatus(name, { timeout: 3000 })
    console.log('rs2', rs2.length)

}
test()
    .catch((err) => {
        console.log(err)
    })
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-process-status/global.html).
