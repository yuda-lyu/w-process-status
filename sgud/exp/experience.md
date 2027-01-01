# 經驗

本檔記執行時之累積經驗,留給後續嘗試、執行、判斷.

## 逾時殘留改由 `execProcess` 處理、`opt.timeout` 之警告(kp2068,2027-01-01)

- **`useTmpFolder` 解決的是解壓夾,不含交換 json**:交換 json 由本套件寫入與讀回,位於系統暫存資料夾而不在該專用資料夾內;逾時後未結束之執行檔仍可能在其後寫出輸出檔.故 `src/cleanFiles.mjs` 之背景清除與 `onTrace` 之 `started`、`ended` 仍須保留,不可因殘留問題已解而一併刪除.
- **`execProcess` 之 `exit` 事件不能用來提早停止背景清除**:它只表示父行程結束,單檔執行檔為父子兩行程,子行程仍可能寫檔.
- **替身須真的讀 `TEMP`**:驗逾時後無殘留時,以 node 腳本之替身在 `process.env.TEMP` 下建立 `_MEI*` 並回報後才懸置,才確定[逾時前已解壓];只用真執行檔加很短之時限,可能還沒解壓就被終止而恆綠.
- **逾時後不得於回覆當下斷言「無殘留」**:`execProcess` 於終止後約 3 秒仍未收到結束者先回覆,待執行檔結束才刪除專用資料夾;整機忙碌時終止本身即可能逾 3 秒.逾時之案以 `waitUntil` 等到條件成立才斷言.
- **`rd.read` 換成 `rd.num` 時,取值與警告分開驗**:取值以多種輸入逐值比對改前改後(36 種 0 不同);警告每行程同一鍵只輸出一次,測試須以 `getOptReader.resetWarned()` 重設.判準(大於 0、計時器上限)寫錯時結果不變,因 `execProcess` 亦把 `0`、負數、`2147483648` 視為不限時,只有警告看得出,故逐值斷言警告(去掉判準之變異 4 項原皆存活).
- **改前程式對照真執行檔量測時會留下 `_MEI*`**:逐一記下名稱並核對建立時刻後刪除,不以萬用字元刪(系統暫存資料夾內有他程式之同名夾).

## 手寫碼改用 wsemi 既有函數與診斷輸出整理(ps896,2026-12-14)

- **`maskDiagCtrl` 與 `maskDiagText` 分工**:`maskDiagText` 只遮憑證、**不處理內嵌控制字元**,`maskDiagCtrl` 把 Unicode `Cc`/`Cf`/`Zl`/`Zp` 全換成 `?`(含 C1、雙向控制、零寬、BOM、U+2028/2029,手寫之 C0＋DEL 範圍漏掉這些).整理順序定為「取前 2000 字元 → `\s+` 併單一空白 → `maskDiagCtrl` → `maskDiagText` → trim → `strTruncate(…, { byCodePoint: true })`」:先併空白使換行/tab 為一格空白而非 `?`;先遮控制字元再遮憑證,使控制字元夾在憑證中間時仍遮得到;最後才截斷,使送出者即遮罩後之文字.`\s` 含 U+FEFF、U+2028、U+2029(併為空白),U+0085 不在 `\s` 內(為 `?`).行為差異:C0 非空白控制字元(ESC、NUL 等)原換空白、現為 `?`.
- **`getOptReader` 語意**:只讀一般物件(原型為 `Object.prototype` 或 `null`)之**自有屬性**;類別實例、陣列、函式、繼承而來之鍵一律視為「無此鍵」(不拋錯、不回顯值,dspec K3、K9、V4);自有存取器(getter)只呼叫一次、回傳值照常採用,getter 拋錯視為未給.改前之 `try { opt.timeout } catch` 會採用類別實例與繼承鍵,為行為收緊.須有案釘住「類別實例的 `timeout` 被忽略」「null 原型物件被採用」「getter 只呼叫一次」,否則 `getOptReader` 改回手寫讀取時測試仍綠.第 1 引數 tag 只進警告訊息前綴(須 `opt.debug === true` 且經 `rd(...)`、`rd.warn` 或 `known` 才輸出),本套件只用 `rd.read`,故對該引數之變異(`arg-undef`)必存活,屬等價:以「同一組 `opt` 形狀對兩種 tag 比對讀值、狀態、警告」證明,並以改用會警告之 `rd(...)` 為正向對照確認比對看得到 tag.
- **逐字等價才換**:`JSON.stringify` ＋ `str2b64` → `obj2b64` 以 100,256 筆(固定 16×16 組:中文與空白、空字串、引號、反斜線、換行、NUL、U+2028/2029、孤立代理碼元、emoji、BOM、10 萬字元長字串;另固定種子隨機 10 萬組)比對舊寫法之 base64 逐字相同,0 筆不同;`Array.from` 切 200 個 code point 接 `...` → `strTruncate(…, 200, { byCodePoint: true })` 以 60,003 筆(長度 0~2000、邊界 198~203、代理對、孤立代理、組合字元、ZWJ 序列)比對 0 筆不同.比對腳本先以變異驗工具本身才採信「0 筆不同」:`obj2b64` 側少一欄位、多一空白、改一字元 3/3 判為不同;`strTruncate` 去掉 `byCodePoint`(改以 UTF-16 碼元計)200/200 判為不同(代理對被切開).
- **暫存 json 檔名改由 `genTmpFilePath` 產生(落點本就是 `os.tmpdir()`)**:`genTmpFilePath('json', { prefix })` 回絕對路徑,檔名為「前綴＋pid＋`.`＋8 碼隨機＋`.json`」,故原釘住 `_fpIn.json` 結尾之攔截(令真執行檔自行失敗之測試用)改為以 `path.basename` 比對 `/fpIn/`.`fsReadJson` 回 `{ success }`/`{ error }`、剝 BOM、經共用之 `fs` 物件讀檔(測試可攔截);`fsDeleteFile` 回結果物件、不重試、不拋錯.舊文件曾寫「快取夾亦是暫存 json 落點」,屬過時敘述,已於規則帳本與 README 更正.
- **`Write`/`Edit` 會把 `\uXXXX` 解成字元**:測試檔之雙向控制、零寬字元案在寫入後變成原字元(16 處),語法合法而測試照跑,但原始碼內留有不可見字元.一律寫 `\u{XXXX}`,寫完以 Grep 搜原字元範圍回驗(須 0 筆).
- **變異檢查改檔案本身**:`mutcheck` 以「原地改寫 `src/` 再跑測試、跑完還原」進行,期間讀到之 `src/` 是帶變異之版本(例如 `genTmpFilePath('json', {  })` 缺前綴),不是壞掉;期間不得改 `src/` 與被測之測試檔,文件類(`sgud/`、報告)可並行寫.
- **先紅後綠之取得方式**:先寫新測試、對未改之 `src/` 跑(首次 8 案紅,其一為自寫之錯誤期望——正常執行時執行檔印 `success`,`state` 為 `success` 而非空字串,改正後 7 案紅,皆對應本輪之行為差異),改完才轉綠.

## 離線缺檔訊息改結構欄位(eb1,2026-11-18)

- wsemi 1.9.64 起 `E_OFFLINE_MISSING` 訊息不帶值(V20):原案以訊息驗 sha256、大小、快取路徑,改驗 `err.missing[0]` 之 `sha256`、`size`、`cachePath`、`mirrorPath`(未設鏡像為 `null`)、`url`,訊息只斷言含檔名且不含 sha256 與路徑;未設鏡像之案驗不到鏡像位置,故另有設了(不存在之)鏡像之案驗 `mirrorPath`.`WProcessStatus` 對 `autoDownloadFiles()` 之失敗不攔截,Error 原樣(帶 `code`、`missing`)向上拒絕,無須改碼.

## 外部執行檔改造(bin-procstat,2026-10-28)

- **UMD 主檔不可改為具名匯出**:`main` 為 `dist/w-process-status.umd.js`(rollup UMD,`module.exports = 函數`).為了「匯出 `ensureBins()`」若在 `WProcessStatus.mjs` 加具名 `export { ensureBins }`,rollup 會改輸出 `exports.default`/`exports.ensureBins`,`require('w-process-status')` 之既有用法即壞.作法:`src/ensureBins.mjs` 預設匯出,並於函數上掛 `WProcessStatus.ensureBins`.
- **UMD 內之 `import.meta.url`**:rollup 3.29.5 於 UMD 輸出換為 `require('url').pathToFileURL(__filename).href`,故 `src/ensureBins.mjs` 以 `import.meta.url` 推套件根在 `dist/` 載入時亦正確(`dist/` 與 `src/` 同為套件根之下一層).驗證法:於 `./tmp` 另建 `dist`(不動 repo 之 `dist/`),組一個只含 `dist/*.umd.js` 與 `bin/manifest.json` 之假套件,離線無快取時看錯誤訊息之應放路徑是否為 `<假套件>/bin-cache/…`,再以本地鏡像實跑 `WProcessStatus`.另須把 `url`、`crypto`、`stream`、`stream/promises` 列入 `gDistRollup.mjs` 之 external 與 globals,否則建置有「guessing」警告.
- **測試之外網與落點**:`WProcessStatus.test.mjs` 原直接用 `src/processStatus.exe`,改造後取得會連 GitHub,須於 `before` 設 `W_BIN_CACHE`、`W_BIN_MIRROR`(本地資料夾,結構 `<鏡像>/w-process-status/<sha256>/processStatus.exe`)、`W_BIN_OFFLINE=1` 並於 `after` 還原環境與刪夾具.
- **`npm pack --dry-run` 與平行測試**:mocha `--parallel` 時他檔於 `test/_tmp/` 放之 exe 副本會被打包而使 T1 偶發失敗,故 `.npmignore` 須有 `test/_tmp`,且 T1 測試先放探針檔 `test/_tmp/binManifest/probe.exe` 確保此規則真有被檢查.
- **npm 包檢查之口徑(2026-11-02)**:npm 包＝git 版控之內容,`sgud/`、`docs/`、`test/`、`toolg/` 皆隨包,測試不得斷言其「不在」包內(舊斷言曾要求 `sgud/` 不在包內,`.npmignore` 移除 `sgud` 列後即紅);「不得入包」只列執行檔/壓縮檔等(dspec 自有套件之npm發布範圍 原則 2).驗證測試真有擋力之變異:放假 `src/*.exe`、`dist/*.dll`、`CLAUDE_*.md`(並暫時拿掉 `.npmignore` 之 `CLAUDE*.md`)、`.npmignore` 加 `sgud`／`src/ensureBins.mjs`／`!/bin/processStatus.exe`,皆紅;`.npmignore` 一旦存在 npm 即不讀 `.gitignore`,故首段須完整抄 `.gitignore`.
- **npm 12 `npm i` 副作用**:`npm i wsemi@1.9.27` 會把 `package-lock.json` 之 `resolved` 欄全部移除(Verdaccio 環境)、補 `package.json` 檔尾換行、並把鎖檔 root 之 version 同步為 package.json 之 1.0.27;非本輪所改,屬 npm 行為.移除 `postinstall` 後 root 之 `hasInstallScript` 須一併由鎖檔移除.
- **等測試鎖**:`quiet-run --lock` 於他套件持鎖時會等數分鐘(本輪第一次等 4 分鐘);把等待中之背景指令與「不影響該測試之文件撰寫」並行,但不可在等鎖期間改動會影響該次測試之 src.

## 清單補 exe、ppid、parentAlive 與 opt.timeout、state(Gitea #55,pr55,2026-11-03)

- **`Process.parent()` 的三個陷阱**(讀 psutil 7.2.2 `__init__.py` 的 `parent()` 與 `_pswindows.py` 並實測):①`parent()` 開頭 `if self.pid == lowest_pid: return None`,Windows 最小 pid 為 0,故 `System Idle Process` 的 `parent() is not None` 為 `False`——草案(`parentAlive = proc.parent() is not None`)會把它判為孤兒;②System(pid 4)的 ppid 為 0,而 pid 0、4 的 `create_time()` 皆為 0.0,`parent.create_time() <= proc_ctime` 成立,故 `parent()` 回 Idle 而得 `True`,是杜撰的父子關係,本案兩者皆 `null`;③`<=` 使「建立時間相同」視為存活,邊界以 mock 驗證(相同、差 ±1 微秒).草案的 `except Exception: None` 對 AccessDenied 確實得 `null` 而非 `false`(mock 驗證;真實系統 264 個行程未出現 `parent()` 拋例外,只有 `exe()` 對 Idle 拋 AccessDenied).
- **pid 重用可實測**:Windows 的 pid 約 2600～3100 次短命行程啟動後會回到已結束行程的 pid(`tmp` 探測腳本:殺中介行程、以 `cmd /c set /p x=` 反覆起行程至 pid 相符,當下新行程存活),此時 `psutil.pid_exists(ppid)` 為 `True`(使用端若只用 `process.kill(ppid, 0)` 會判存活)而 `parentAlive` 為 `false`(新行程建立時間晚於孫行程).不放入 JS 測試(耗時且不確定),證據在報告.父行程已被 TerminateProcess 但他處仍握有其 handle 時,psutil 亦判不存在(`NoSuchProcess`),`parentAlive` 為 `false`.
- **`parent()` 太慢,改自行實作等價判定**:`Process.ppid()` 在 Windows 每次呼叫 `ppid_map()`(全系統行程快照約 5 ms),`parent()` 每行程合計約 9 ms,94 個 `svchost.exe` 使查詢多約 0.77 秒;改為一次 `psutil._psplatform.ppid_map()`、同一 ppid 之父行程建立時間只查一次,多 67～179 ms(兩輪;剩餘部分為服務行程之 `create_time()` 走慢路徑,每個約 1.8 ms).自行實作須與 `parent()` 全行程逐一比對(兩輪各 264、262 個 0 筆不一致).
- **Python 3.14 的 `codecs.open` 棄用警告進了 `state`**:當時工具鏈(3.14.3)建出之執行檔每次執行於 stderr 印 `DeprecationWarning: codecs.open() is deprecated`,`execProcess` 合併 stdout 與 stderr,故失敗原因前面多一行雜訊並占掉 200 字元上限;1.0.33 官方舊檔(內嵌 `python311.dll`)無此警告.改 `open(..., newline='')`(`codecs.open` 為二進位模式、不轉換換行).pr55b 起執行檔改 3.13 建置,該警告不再出現,`open` 仍保留(3.13、3.14 皆可用).
- **逾時強制結束會留 `_MEI*`**:PyInstaller 單檔執行檔啟動時解壓到 `%TEMP%\_MEI*`,被 `taskkill /T /F` 結束則不會清除,實測每次逾時留一個(3.14 建置 13～17 MB;pr55b 以 3.13 建置重測為 14.1～14.8 MB,限制不變).測試把 `TEMP`/`TMP` 導到 `test/_tmp/WProcessStatus/tmp`(`os.tmpdir()` 與子行程皆跟著走),由 `after` 刪夾具即清掉;對使用端只能文件註明.(2027-01-01 起改以 `execProcess` 之 `useTmpFolder` 處理,不再殘留,見 kp2068 一節.)
- **讓真執行檔自己失敗以測 `state`**:執行檔內部失敗時離開碼仍為 0,原因只印 stdout.測試攔截 `fs.writeFileSync`,對檔名結尾 `_fpIn.json` 的寫入改成損壞內容(`{`)或不寫,執行檔即回報 `error: ...`(json 錯誤或 `[Errno 2]`);長度上限用「`TEMP` 補長到 150 字元」讓路徑類錯誤超過 200 字元,斷言只依 `TEMP` 長度,不能假設套件所在路徑長短(變異副本放在更深處時曾因此誤紅).
- **建置**:`./tmp/pr55/venv` 裝 `psutil==7.2.2`(2026-01-28 發布)、`pyinstaller==6.22.3`(2026-09-12);`python -m PyInstaller --noconfirm --distpath <tmp> --workpath <tmp> srcPython/processStatus.spec` 約 7～10 秒.同一原始碼重建所得雜湊不同(PyInstaller 非可重現建置),故先定稿原始碼再建置、建置後才寫清單.`build.bat` 之 `-F` 會覆寫 spec,且第二行 `build.spec` 檔名不符,不要直接跑.PyInstaller 分析不會寫 `srcPython/__pycache__`,但以 `importlib` 載入 `srcPython/processStatus.py` 做探測會(須 `-B`/`sys.dont_write_bytecode`).
- **清單釘選提交與代理不得提交之衝突**:換執行檔後清單 `sha256`/`size` 可由代理更新,`commit` 欄須為含新檔之提交,代理做不到;`unit-binManifest` 的「pinned commit」一案必紅直到主控兩步提交(先提交執行檔,再 `genBinManifest --commit`).
- **Git Bash 的坑**:`tasklist /FI ...` 被轉換成 `C:/Program Files/Git/FI`(路徑轉換),須 `MSYS_NO_PATHCONV=1` 或用 `execFile`;GNU `tar -xf C:\...` 把 `C:` 當遠端主機,用相對路徑 + `-C`.

## 執行檔改以 Python 3.13 重建(pr55b,2026-11-03)

- **為何 3.13**:業主部署含 Windows Server 2016.docs.python.org 3.13 的 Windows 頁載明「Python 3.13 supports Windows 8.1 and newer」,3.14 載明「Python 3.14 supports Windows 10 and newer」(並稱 Windows Server 2019 是唯一不支援 MSIX 的受支援 Windows),Server 2016 在 3.14 下不明確;使用者定「用 3.13」,只重建、不做雙版本或自動降級.3.13 頁另有一句「Microsoft Store 版需 Windows 10 以上」,是指商店版,不是 CPython 本身.3.13 安全修補維護至 2029-10(PEP 719),屆時再評估.
- **取得無安裝之 Python 3.13**:python.org 的 Windows 安裝檔會寫登錄檔,不用;官方 NuGet 套件 `python`(發布者 Python Software Foundation)解壓即得完整 `tools/`(含 `Lib`、`DLLs`,可 `-m venv` 與 `ensurepip`):`https://api.nuget.org/v3-flatcontainer/python/3.13.17/python.3.13.17.nupkg`(14.8 MB).3.13.17(2026-10-21)為 3.13 最後一個附 Windows 建置之版本(PEP 719:「exceptionally with binary installers」,其後僅原始碼).
- **核對來源**:①NuGet 目錄(`https://api.nuget.org/v3/catalog0/data/<時間>/python.3.13.17.json`)之 `packageHash`(SHA-512,base64)＝以 `openssl dgst -sha512 -binary | openssl base64 -A` 算得者;②套件內 `python.exe`、`pythonw.exe`、`python313.dll`、`python3.dll`、`vcruntime140*.dll` 與 python.org 之 `python-3.13.17-embed-amd64.zip` 內同名檔 SHA-256 全同;③該 zip 之 `.asc` 以 GPG 驗為 Steve Dower(Python Release Signing)之 Good signature(金鑰 `7ED1 0B65 31D7 C8E1 BC29 6021 FC62 4643 4870 34E5`,keys.openpgp.org 會因缺使用者 ID 略過匯入,改取 `keyserver.ubuntu.com` 的 `pks/lookup?op=get&search=0x<keyid>`;金鑰指紋未另與 python.org 頁面交叉,屬信任鏈缺口).NuGet 包內的 `.signature.p7s`(作者簽章)未驗(無 dotnet/nuget).
- **解壓**:Git for Windows 的 GNU tar 不認 zip／nupkg,用 `C:\Windows\System32\tar.exe`(bsdtar)並以相對路徑 + `-C`;nupkg 內有 `.signature.p7s` 隱藏檔,`ls` 要加 `-a` 才見.
- **確認執行檔內為 3.13 的三個證據**:①建置 log 的 `Python: 3.13.17` 與 `Using Python shared library: …python313.dll`;②`pyi-archive_viewer -l -r processStatus.exe` 列出之打包內容只有 `python313.dll`、`python3.dll`;③實跑時(TEMP 導向 `./tmp`)輪詢 `_MEI*/python313.dll` 出現即樹狀終止,其 SHA-256＝官方包之 `python313.dll`.`tasklist /M` 在行程 0.3 秒內抓不到載入模組(`null`),不能當證據.
- **3.13 與 3.14 的差別**:同一原始碼、同一 PyInstaller／psutil 版本,3.13 建出之執行檔 7,824,932 位元組(3.14 為 8,681,283);3.13.17 的 `codecs.open` 無棄用警告(`-W error::DeprecationWarning` 實測;3.14.3 同法會拋 `DeprecationWarning: codecs.open() is deprecated`);逾時殘留 `_MEI*` 兩版皆實測存在(3.14 為 13～17 MB,3.13 為 14.1～14.8 MB).
- **量測受本機負載影響**:同機他套件測試並行時,單次執行 1.1～2.5 秒(空閒時約 0.77 秒),新舊檔差在雜訊內(±53 ms 以內);要比較只能取多次中位數並交錯執行,或在空閒時量.
- **PyInstaller 輸出非可重現**:同一原始碼、同一環境重建所得雜湊不同,故清單 `sha256` 必須取自最終要放進 `bin/` 的那一份;本輪建置一次、複製兩份、`cmp` 確認 `bin/`＝`src/`.

## 外審發現之處置與重建執行檔(pr1817,2026-12-30)

- **`psutil.process_iter(attrs)` 只擋一部分例外**:`NoSuchProcess` 使該行程略過、`AccessDenied` 使該欄為 `None`,其餘 `OSError` 直接拋出而中斷整個列舉,拋出者是名稱不相符之行程亦然.本機掃描全部 86 個行程名稱(399 項)時 `memory_info` 無一為 `None`,只看真實資料會誤以為此路徑不會發生,須以替身重現.
- **替身要換在正確之層**:`Process.memory_info`、`Process.ppid` 於公開層經包裝(記憶化),換公開方法得 `cache_deactivate` 之錯誤或沒有作用,須換 `psutil._psplatform.Process`;Windows 之 `ppid()` 本身即以 `ppid_map()` 取值,故「快照不可用」之替身要換本套件之 `getPpidMap`,換 `ppid_map` 會使兩條路同時失敗.
- **`System Idle Process` 之 `username` 有值**:psutil 對 pid 0 與 4 固定回 `NT AUTHORITY\SYSTEM`,為 `null` 者只有 `exe` 與 `parentAlive`;`username` 為 `null` 的是 `csrss.exe`、`services.exe` 等未提升權限而無法查詢之系統行程.
- **PyInstaller 執行檔之標準輸出**:導向管線時用系統 ANSI 字碼頁(繁體中文為 cp950),中文、日文成亂碼,表情符號使 `print` 拋 `UnicodeEncodeError` 而離開碼為 1.套件路徑本身含中文時,任何讀檔失敗之 `state` 都會是亂碼.以 `reconfigure(encoding='utf-8', errors='backslashreplace')` 處理,呼叫端不必改.
- **要重現「檔案被占用而刪不掉」,不能用 node 開檔**:libuv 開檔時允許他人刪除,`unlink` 照樣成功.改以 `cmd /c "node x.cjs < 檔"`(輸入重導不允許刪除),且於攔截之同步 `fs` 函數內以 `spawn` 加 `Atomics.wait` 輪詢,可在「第一次刪除失敗」之後才放開,不靠時間猜.
- **要重現「逾時後行程仍在」**:令 `taskkill` 之替身失敗,`execProcess` 於 3 秒後強制落定(`settle` 事件之 `code` 為 `null`);此時只知父行程之 pid,單檔執行檔之子行程仍可能寫檔,故以固定期限之背景清除處理,不以 pid 判定結束.
- **`getOptReader` 之 `debug`、`funLog` 會被讀取而無作用**:只用 `rd.read` 時對無效值與讀取拋錯皆不輸出.說明文件寫「會讀取、無作用」,不寫成有診斷輸出.(2027-01-01 起 `timeout` 改用 `rd.num`,兩者已有作用,見 kp2068 一節.)
- **寫檔失敗而無系統錯誤碼**:暫存夾路徑含 Windows 保留名(如 `con`)時,`fsWriteJson` 回說明字串而非 `Error`,故帶 `code` 與否須分兩支.
- **重建**:環境依 R-BIN-EXE-01 之流程備妥(下載與安裝合計不到 10 分鐘),建置約 7 秒.NuGet 之 `.sha512` 網址得 404,改由註冊頁取目錄(catalog)之 `packageHash` 比對.新舊執行檔以同一時刻並行查詢對拍(12 個名稱、279 項),鍵、順序、型別與 `name`、`username`、`exe`、`ppid`、`parentAlive` 之值 0 處不同.
