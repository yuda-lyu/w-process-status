import process from 'process'
import genTmpFilePath from 'wsemi/src/genTmpFilePath.mjs'
import obj2b64 from 'wsemi/src/obj2b64.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsWriteJson from 'wsemi/src/fsWriteJson.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'
import autoDownloadFiles from './autoDownloadFiles.mjs'
import ensureBins from './ensureBins.mjs'
import cleanFiles from './cleanFiles.mjs'
import fmtState from './fmtState.mjs'


//ERR_CODES, 執行檔失敗時所附之code, 鍵為execProcess之settle事件之reason, 其餘(離開碼非0, 未輸出陣列)皆為E_EXEC; tmpFolder為建不出執行檔專用之暫存資料夾而未啟動
let ERR_CODES = {
    timeout: 'E_TIMEOUT',
    spawn: 'E_SPAWN',
    tmpFolder: 'E_SPAWN',
}


function isWindows() {
    return process.platform === 'win32'
}


/**
 * 列出指定程序名稱的pid與狀態之清單
 *
 * 各項除name、pid、ram、username、status外，另含exe、ppid、parentAlive，供使用端判定可回收之程序(例如限定自家路徑且父行程已死者)。
 * 各欄逐一查詢，無法取得者(無權限，或查詢途中該程序已結束)為null(status為'unknown')，不影響同一程序之其他欄位與其他程序：
 * name與pid必有值；ram為記憶體用量(KB)，無法取得時為null；username為執行該程序之使用者，無權限(如未提升權限時之多數系統程序)時為null；
 * exe為執行檔路徑，無權限或無路徑(如System與System Idle Process)時為null；ppid為建立該程序之父行程pid，無法取得時為null，Windows不會於父行程結束後更新ppid，故ppid所指之行程可能已不存在或pid已被其他行程重用；
 * parentAlive為父行程是否存活(判定同psutil之Process.parent()：比對ppid所指行程與本程序之建立時間)，true為存活，false為父行程已結束或其pid已被重用，
 * null為無法判定(查詢時發生例外，如無權限)或本無父行程(ppid為0或自身，如System與System Idle Process)。使用端應只將parentAlive為false者視為孤兒，null不可視為孤兒。
 * 建立時間取自系統時鐘，父子建立之間若系統時間被往回調整，存活之父行程可能被誤判為false，請與exe等條件交叉確認後再處置。
 * exe與parentAlive只對名稱相符者查詢，其值與呼叫當下之權限有關。
 *
 * name與opt於呼叫當下即讀取完畢，呼叫後再改動opt不影響本次查詢。
 *
 * @param {String} name 輸入程序名稱字串，比對時不分大小寫，須為非空字串
 * @param {Object} [opt={}] 輸入設定物件，只讀取timeout與debug，debug為true時另讀funLog，其餘鍵不讀取，預設{}
 * @param {Number} [opt.timeout=null] 輸入執行檔逾時毫秒數，須為有效數字且大於0，逾時即關閉執行檔(含其子程序)並reject code為E_TIMEOUT之Error，未給或非預期之輸入(0、負數、Infinity、非數字字串等)皆視為不限時；opt須為一般物件(原型為Object.prototype或null)且只讀其自有屬性，opt為類別實例、陣列、函數、含繼承鍵之物件等非一般物件，或讀取timeout拋錯時，視為未給(不限時)，預設null
 * @param {Boolean} [opt.debug=false] 輸入是否於timeout給了而非預期(含讀取拋錯)時輸出一則警告(不含其值，每個行程只警告一次)布林值，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，僅opt.debug為true時有用，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve回傳清單陣列，各項含name、pid、ram、username、status、exe、ppid、parentAlive，查無相符者為空陣列，reject一律回傳Error，原因於message：
 * 執行檔內部失敗時code為E_EXEC，message帶上其回報之state與其輸出之原值(皆為外來值，經整理：遮憑證、控制字元換成?或空白、超過200個字元者截斷並接`...`，故各至多203個字元，以Unicode碼位計)，例如`output[] is not an array, state[error: ...]`；
 * 執行檔以非0離開碼結束時code為E_EXEC、逾時為E_TIMEOUT、無法啟動為E_SPAWN，message分別為`code[N]: ...`、`timeout[Nms]: ...`、`spawn[代碼]: ...`(無法建立執行檔專用之暫存資料夾而未啟動者為`tmpFolder[代碼]: ...`；同經整理，含前綴至多203個字元)；
 * 暫存檔無法寫入時code為系統錯誤碼(如ENOSPC)，message為`can not write input file: ...`；無法取得執行檔時為ensureBins之Error(帶code)；
 * 作業系統非Windows時message為`operating system is not windows`，name無效時為`invalid name: must be a non-empty string`，兩者不帶code
 * @example
 *
 * async function test() {
 *
 *     let name = 'chrome.exe'
 *     let opt = {}
 *
 *     let rs = await WProcessStatus(name, opt)
 *     console.log('rs', rs)
 *     // rs => [
 *     //   {
 *     //     name: 'chrome.exe',
 *     //     pid: 400,
 *     //     ram: 169404,
 *     //     username: '{username}',
 *     //     status: 'running',
 *     //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
 *     //     ppid: 5124,
 *     //     parentAlive: true
 *     //   },
 *     //   {
 *     //     name: 'chrome.exe',
 *     //     pid: 11648,
 *     //     ram: 2300,
 *     //     username: '{username}',
 *     //     status: 'stopped',
 *     //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
 *     //     ppid: 7740,
 *     //     parentAlive: false
 *     //   }
 *     //   {
 *     //     name: 'chrome.exe',
 *     //     pid: 4984,
 *     //     ram: 211720,
 *     //     username: '{username}',
 *     //     status: 'running',
 *     //     exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
 *     //     ppid: 400,
 *     //     parentAlive: true
 *     //   },
 *     //   ...
 *     // ]
 *
 *     //逾時設定, 執行檔超過3000毫秒未完成即關閉並reject code為E_TIMEOUT之Error
 *     let rs2 = await WProcessStatus(name, { timeout: 3000 })
 *
 * }
 * test()
 *     .catch((err) => {
 *         console.log(err.code, err.message)
 *     })
 *
 */
async function WProcessStatus(name, opt = {}) {
    let errTemp = null
    let state = ''

    //isWindows
    if (!isWindows()) {
        return Promise.reject(new Error('operating system is not windows'))
    }

    //check
    if (!isestr(name)) {
        return Promise.reject(new Error('invalid name: must be a non-empty string'))
    }

    //timeout, 於任何await之前讀取(呼叫後再改動opt者不影響本次查詢); 經getOptReader取自opt(只讀一般物件之自有屬性, 每鍵只取一次), 有效值同execProcess之opt.timeout, 未給或非預期之輸入(含opt本身不是一般物件, 讀取拋錯)皆為null即不限時(輸入參數之檢測機制K3、V4); opt.debug為true時對非預期之輸入輸出一則警告(不含值)
    let rdOpt = getOptReader('w-process-status WProcessStatus', opt)
    let timeout = rdOpt.num('timeout', null, { gt: 0, use: 'timer' }, 'a number of milliseconds greater than 0 and at most 2147483647')

    //prog, 經ensureBins取得processStatus.exe(依bin/manifest.json校驗, 首次使用時自鏡像或GitHub取得, 之後自快取取得)
    let { fpExe } = await autoDownloadFiles()
    let prog = fpExe
    // console.log('prog', prog)

    //fpIn與fpOut, 暫存json檔路徑由wsemi之genTmpFilePath產生(檔名為前綴加pid與亂數段, 位於作業系統暫存資料夾, 供事後辨識殘留檔之擁有者行程), 不寫prog所在之快取資料夾(快取內容由清單校驗, 且可能為共用或唯讀)
    let fpIn = genTmpFilePath('json', { prefix: '_wps_fpIn_' })
    let fpOut = genTmpFilePath('json', { prefix: '_wps_fpOut_' })

    //rIn
    let rIn = {
        name,
    }

    //save, 寫檔失敗(磁碟已滿、無權限等)時清除可能寫到一半之檔並reject, 不啟動執行檔; 原因由fsWriteJson提供(固定訊息, 原生錯誤只留代碼), 有系統錯誤碼者一併帶為code
    let rw = fsWriteJson(fpIn, rIn)
    if (rw.error) {
        cleanFiles([fpIn], true)
        let msg = `can not write input file: ${rw.error.toString()}`
        return Promise.reject(isestr(rw.error.code) ? genErr(rw.error.code, msg) : new Error(msg))
    }

    //inp
    let inp = {
        fpIn,
        fpOut,
        opt: {},
    }
    // console.log('inp', inp)

    //input to b64
    let b64Input = obj2b64(inp)

    //onTrace, 取execProcess之落定原因(供錯誤之code), 並判定執行檔是否確定已結束: 已啟動而落定時無離開碼者(逾時後無法結束而強制落定, 執行中讀取輸出失敗)仍可能在執行
    let started = false
    let ended = true
    let reason = ''
    let onTrace = (ev) => {
        if (ev.type === 'spawn') {
            started = ev.pid !== null
        }
        if (ev.type === 'settle') {
            reason = ev.reason
            ended = !started || ev.code !== null
        }
    }

    //execProcess, 執行檔內部失敗時離開碼仍為0, 原因只印於stdout, 故保留state供錯誤訊息使用
    //  失敗(含逾時)之原因只經reject交使用端, 不另以console輸出: 其內容為外部程序之輸出(外來值), 輸出至console會繞過對外錯誤值之處置(診斷輸出與遮罩D2、D3)
    //  執行檔之輸出固定為utf-8(srcPython之setUtf8), 與系統字碼頁無關, 故依execProcess之預設解碼
    //  reject之訊息為code[N]:、timeout[Nms]:、spawn[碼]:等前綴加執行檔之輸出, 同屬外來值, 亦經fmtState整理(前綴於最前而不受截斷影響)
    //  useTmpFolder: 執行檔為單檔打包, 執行時解壓約15MB至暫存資料夾, 被終止時不會自刪; 由execProcess給其專用之暫存資料夾, 結束後連同內容刪除才回覆(逾時而終止後約3秒仍未結束者先回覆, 待其結束才刪除)
    await execProcess(prog, b64Input, { timeout, useTmpFolder: true, onTrace })
        .then((res) => {
            state = fmtState(res)
        })
        .catch((err) => {
            errTemp = fmtState(err)
        })

    //read output, 讀取或解析失敗(含檔案不存在)視為無輸出(null)
    let output = null
    let rj = fsReadJson(fpOut)
    if (!rj.error) {
        output = rj.success
    }

    //clean, 清除暫存檔, 失敗(如持續被占用)不影響回傳; 執行檔未確定結束者另於背景清除其後才寫出之檔
    cleanFiles([fpIn, fpOut], ended)

    //check
    if (errTemp !== null) {
        return Promise.reject(genErr(ERR_CODES[reason] || 'E_EXEC', errTemp))
    }

    //check, 輸出之原值為外來值, 與state同經整理(遮憑證、控制字元、長度上限)後才帶入訊息
    if (!isarr(output)) {
        return Promise.reject(genErr('E_EXEC', `output[${fmtState(output)}] is not an array, state[${state}]`))
    }

    //rs
    let rs = output

    return rs
}


//ensureBins, 供部署前預先取得processStatus.exe(WProcessStatus.ensureBins), 見README〈外部執行檔〉
WProcessStatus.ensureBins = ensureBins


export default WProcessStatus
