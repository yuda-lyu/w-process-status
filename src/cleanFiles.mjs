import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'


//GAP_MS, N_MAX, 背景清除之間隔與次數上限(合計30秒)
let GAP_MS = 500
let N_MAX = 60


//cleanFiles, 清除交換用暫存檔, 不拋錯亦不回報結果(清不掉不影響查詢)
//  立即: 各檔以fsDeleteFileSafe刪除, 被其他行程短暫占用者有上限地重試(同步等待, 每檔合計0.3秒)
//  ended為false(執行檔未確定結束, 其後仍可能寫出輸出檔)時, 另於背景定時再刪至期限為止, 每次不等待
//    執行檔為單檔打包, 由父子兩行程組成, 只看父行程之pid無法得知其子行程是否已結束, 故不以pid判定提早停止
//    計時器經unref, 不使呼叫端行程延後結束; 呼叫端先結束或期限後才寫出者會殘留, 見README〈已知限制〉
function cleanFiles(fps, ended) {
    for (let fp of fps) {
        fsDeleteFileSafe(fp)
    }
    if (ended) {
        return
    }
    let n = 0
    let t = setInterval(() => {
        n++
        for (let fp of fps) {
            fsDeleteFile(fp)
        }
        if (n >= N_MAX) {
            clearInterval(t)
        }
    }, GAP_MS)
    t.unref()
}


export default cleanFiles
