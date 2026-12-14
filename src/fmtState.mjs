import cstr from 'wsemi/src/cstr.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagCtrl from 'wsemi/src/maskDiagCtrl.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'


//maxChars, 外來字串寫入錯誤訊息時之字元數上限(以code point計, 超過則截斷並接...)
let maxChars = 200

//maxWindow, 遮罩前先取之視窗字元數(僅為限制遮罩成本, 遠大於maxChars, 使遮罩結果之前maxChars字不受截點影響)
let maxWindow = 2000


//fmtState, 整理外來字串(執行檔回報之state、其輸出檔之內容), 供錯誤訊息使用(輸入任意值, 回傳字串, 最長maxChars個字元, 超過則截斷並接...)
//  state來自外部程序(processStatus.exe)之輸出, 屬外來值, 依dspec診斷輸出與遮罩D3: 以wsemi之maskDiagText遮憑證(網址帳密、password=等鍵值對、Bearer), 不另寫等價實作; 儲存路徑不遮(Q3);
//  控制字元依同規格以wsemi之maskDiagCtrl處理(Cc、Cf、Zl、Zp一律換成?, 含C1、雙向覆寫與隔離、零寬字元、BOM; 避免斷行、隱藏內容與日誌注入), 不另寫等價實作;
//  但先把空白類(\s: 換行、Tab、垂直Tab、換頁、U+2028、U+2029、各種空白字元)連續者壓成一個空白, 使多行state之可讀性不退化, 並使遮罩所見即輸出所用之字元;
//  最後限制長度(以code point計, 不切開代理對), 永不拋錯
//  不用JSDoc區塊: jsdoc會收錄src/下全部檔案, 本函數為內部使用, 不列入公開文件
function fmtState(state) {
    let s = ''
    try {
        s = cstr(state).slice(0, maxWindow)
        s = s.replace(/\s+/g, ' ')
        s = maskDiagCtrl(s)
        s = maskDiagText(s, [])
        s = s.trim()
        s = strTruncate(s, maxChars, { byCodePoint: true })
    }
    catch (err) {
        s = ''
    }
    return s
}


export default fmtState
