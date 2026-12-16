import process from 'process'
import genTmpFilePath from 'wsemi/src/genTmpFilePath.mjs'
import obj2b64 from 'wsemi/src/obj2b64.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsWriteJson from 'wsemi/src/fsWriteJson.mjs'
import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import execProcess from 'wsemi/src/execProcess.mjs'
import autoDownloadFiles from './autoDownloadFiles.mjs'
import ensureBins from './ensureBins.mjs'
import fmtState from './fmtState.mjs'


function isWindows() {
    return process.platform === 'win32'
}


/**
 * 列出指定程序名稱的pid與狀態之清單
 *
 * 各項除name、pid、ram、username、status外，另含exe、ppid、parentAlive，供使用端判定可回收之程序(例如限定自家路徑且父行程已死者)：
 * exe為執行檔路徑，無權限或無路徑(如System)時為null；ppid為建立該程序之父行程pid，無法取得時為null，Windows不會於父行程結束後更新ppid，故ppid所指之行程可能已不存在或pid已被其他行程重用；
 * parentAlive為父行程是否存活(判定同psutil之Process.parent()：比對ppid所指行程與本程序之建立時間)，true為存活，false為父行程已結束或其pid已被重用，
 * null為無法判定(查詢時發生例外，如無權限)或本無父行程(ppid為0或自身，如System與System Idle Process)。使用端應只將parentAlive為false者視為孤兒，null不可視為孤兒。
 * 建立時間取自系統時鐘，父子建立之間若系統時間被往回調整，存活之父行程可能被誤判為false，請與exe等條件交叉確認後再處置。
 * exe與parentAlive只對名稱相符者查詢，其值與呼叫當下之權限有關。
 *
 * @param {String} name 輸入程序名稱字串
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {Number} [opt.timeout=null] 輸入執行檔逾時毫秒數，須為有效數字且大於0，逾時即關閉執行檔(含其子程序)並reject`timeout[Nms]:...`，未給或非預期之輸入(0、負數、Infinity、非數字字串等)皆視為不限時；opt須為一般物件(原型為Object.prototype或null)且只讀其自有屬性timeout，opt為類別實例、陣列、函數、含繼承鍵之物件等非一般物件，或讀取timeout拋錯時，視為未給(不限時)，預設null
 * @returns {Promise} 回傳Promise，resolve回傳清單陣列，各項含name、pid、ram、username、status、exe、ppid、parentAlive，reject回傳錯誤訊息；執行檔內部失敗時訊息帶上其回報之state與其輸出之原值(皆為外來值，經整理：遮憑證、控制字元換成?或空白、至多200字元)，例如`output[] is not an array, state[error: ...]`；執行檔以非0離開碼結束、逾時或無法啟動時為`code[N]: ...`、`timeout[Nms]: ...`、`spawn[代碼]: ...`(前綴後之輸出同經整理，含前綴至多200字元)；暫存檔無法寫入時為`can not write input file: ...`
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
 *     //逾時設定, 執行檔超過3000毫秒未完成即關閉並reject
 *     let rs2 = await WProcessStatus(name, { timeout: 3000 })
 *
 * }
 * test()
 *     .catch((err) => {
 *         console.log(err)
 *     })
 *
 */
async function WProcessStatus(name, opt = {}) {
    let errTemp = null
    let state = ''

    //isWindows
    if (!isWindows()) {
        return Promise.reject('operating system is not windows')
    }

    //check
    if (!isestr(name)) {
        return Promise.reject('name is not an effective string')
    }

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

    //save, 寫檔失敗(磁碟已滿、無權限等)時清除可能寫到一半之檔, 並以字串reject(同其他失敗路徑), 不啟動執行檔; 原因由fsWriteJson提供(固定訊息, 原生錯誤只留代碼)
    let rw = fsWriteJson(fpIn, rIn)
    if (rw.error) {
        fsDeleteFile(fpIn)
        return Promise.reject(`can not write input file: ${rw.error.toString()}`)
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

    //timeout, 經getOptReader取自opt(只讀一般物件之自有屬性, 每鍵只取一次), 未給或非預期之輸入(含opt本身不是一般物件, 讀取拋錯)皆為undefined, 其值原樣交execProcess檢測, 未給與非預期者皆視為不限時(輸入參數之檢測機制K3、V4)
    let rdOpt = getOptReader('w-process-status WProcessStatus', opt)
    let timeout = rdOpt.read('timeout')

    //execProcess, 執行檔內部失敗時離開碼仍為0, 原因只印於stdout, 故保留state供錯誤訊息使用
    //  失敗(含逾時)之原因只經reject交使用端, 不另以console輸出: 其內容為外部程序之輸出(外來值), 輸出至console會繞過對外錯誤值之處置(診斷輸出與遮罩D2、D3)
    //  reject之訊息為code[N]:、timeout[Nms]:、spawn[碼]:等前綴加執行檔之輸出, 同屬外來值, 亦經fmtState整理(前綴於最前而不受截斷影響)
    await execProcess(prog, b64Input, { timeout })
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

    //delete, 清除暫存檔, 失敗(如被占用)不影響回傳
    fsDeleteFile(fpIn)
    fsDeleteFile(fpOut)

    //check
    if (errTemp !== null) {
        return Promise.reject(errTemp)
    }

    //check, 輸出之原值為外來值, 與state同經整理(遮憑證、控制字元、長度上限)後才帶入訊息
    if (!isarr(output)) {
        return Promise.reject(`output[${fmtState(output)}] is not an array, state[${state}]`)
    }

    //rs
    let rs = output

    return rs
}


//ensureBins, 供部署前預先取得processStatus.exe(WProcessStatus.ensureBins), 見README〈外部執行檔〉
WProcessStatus.ensureBins = ensureBins


export default WProcessStatus
