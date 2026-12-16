import cstr from 'wsemi/src/cstr.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'


//fmtState, 整理外來字串(執行檔回報之state、其輸出檔之內容、execProcess之reject訊息), 供錯誤訊息使用(輸入任意值, 回傳單行字串, 最長200個字元, 超過則截斷並接...)
//  皆來自外部程序(processStatus.exe)之輸出, 屬外來值, 依dspec診斷輸出與遮罩D3: 以wsemi之maskDiagText遮憑證(網址帳密、password=等鍵值對、Bearer), 不另寫等價實作; 儲存路徑不遮(Q3)
//  maxInput: 遮罩前只取前2000字元(限制遮罩成本, 遠大於maxLen); 憑證跨越此截點者整段遮罩, 不輸出其前段
//  oneline: 連續空白類字元(換行、Tab、U+2028等)壓成一個空白, 其餘控制與格式字元(Cc、Cf、Zl、Zp)換成?, 於遮罩之前處理, 使遮罩所見即輸出所用之字元
//  maxLen: 遮罩後以code point計之上限, 不切開代理對; 以上次序由maskDiagText保證, 永不拋錯
//  不用JSDoc區塊: jsdoc會收錄src/下全部檔案, 本函數為內部使用, 不列入公開文件
function fmtState(state) {
    return maskDiagText(cstr(state), [], { maxInput: 2000, oneline: true, maxLen: 200 })
}


export default fmtState
