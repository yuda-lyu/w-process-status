import fs from 'fs'
import path from 'path'
import assert from 'assert'
import cpd, { spawn, execFile } from 'child_process'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WProcessStatus from '../src/WProcessStatus.mjs'


function isWindows() {
    return process.platform === 'win32'
}


//waitUntil, 偵測式等待: 輪詢fn至回傳真值或逾時(回傳最後一次之值), 不以固定延時當同步點
async function waitUntil(fn, timeoutMs = 20000, gapMs = 50) {
    let t0 = Date.now()
    while (true) {
        let v = await fn()
        if (v || Date.now() - t0 > timeoutMs) {
            return v
        }
        await new Promise((resolve) => setTimeout(resolve, gapMs))
    }
}


//isAlive, pid是否仍存在(process.kill(pid, 0)只探測不送訊號)
function isAlive(pid) {
    try {
        process.kill(pid, 0)
        return true
    }
    catch (err) {
        return err.code === 'EPERM'
    }
}


//readFirstLine, 以子行程stdout之事件取得其輸出之第一行(子行程先結束則reject)
function readFirstLine(cp) {
    return new Promise((resolve, reject) => {
        let buf = ''
        cp.stdout.on('data', (d) => {
            buf += String(d)
            let i = buf.indexOf('\n')
            if (i >= 0) {
                resolve(buf.slice(0, i).trim())
            }
        })
        cp.once('exit', (code) => {
            reject(new Error(`child exited before output, code[${code}]`))
        })
        cp.once('error', reject)
    })
}


//killAndWait, 結束子行程並等其exit事件
async function killAndWait(cp) {
    if (cp.exitCode === null && cp.signalCode === null) {
        await new Promise((resolve) => {
            cp.once('exit', resolve)
            cp.kill()
        })
    }
}


//listPids, 以tasklist列出指定映像名稱之pid集合
function listPids(imageName) {
    return new Promise((resolve, reject) => {
        execFile('tasklist', ['/FI', `IMAGENAME eq ${imageName}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (err, stdout) => {
            if (err) {
                reject(err)
                return
            }
            let pids = new Set()
            for (let line of String(stdout).split(/\r?\n/)) {
                let m = line.match(/^"([^"]+)","(\d+)"/)
                if (m && m[1].toLowerCase() === imageName.toLowerCase()) {
                    pids.add(Number(m[2]))
                }
            }
            resolve(pids)
        })
    })
}


//sleepSync, 同步等待毫秒(供攔截同步fs函數時使用, 此時事件迴圈不運轉)
function sleepSync(ms) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}


//waitSync, 同步之偵測式等待, 逾時即拋錯
function waitSync(fn, msg, timeoutMs = 20000) {
    let t0 = Date.now()
    while (!fn()) {
        if (Date.now() - t0 > timeoutMs) {
            throw new Error(`timed out: ${msg}`)
        }
        sleepSync(10)
    }
}


//rejectErr, 取得reject之值: 須為Error(未reject或非Error者不通過), 其code須為所給者(null為不帶code)
async function rejectErr(pm, code) {
    let r = await pm.then((v) => ({ v }), (err) => ({ err }))
    assert.strict.ok('err' in r, 'must be rejected')
    assert.strict.ok(r.err instanceof Error, `rejected with a ${typeof r.err}: ${String(r.err)}`)
    assert.strict.deepEqual('code' in r.err ? r.err.code : null, code, r.err.message)
    return r.err
}


describe('WProcessStatus', function() {

    //check
    if (!isWindows()) {
        return
    }

    //外部執行檔processStatus.exe由本機鏡像離線供檔(結構<鏡像>/<套件>/<sha256>/<檔名>), 不連外網
    let fdt = './test/_tmp/WProcessStatus'
    let keys = ['W_BIN_CACHE', 'W_BIN_MIRROR', 'W_BIN_OFFLINE', 'TEMP', 'TMP']
    let bak = {}

    //全域fetch之攔截, 確保不連外網(被呼叫即記錄並拋錯)
    let fetchBak = null
    let netCalls = []

    //暫存夾, 執行時之交換json與PyInstaller單檔執行檔之解壓夾(_MEI*, 位於execProcess所建之wsemi-exec-*內)皆落於os.tmpdir(), 呼叫端行程先結束等情形會留下(README〈已知限制〉), 故導到測試專用夾由after清除
    let fdTmpAbs = path.resolve(fdt, 'tmp')

    before(function() {
        fetchBak = globalThis.fetch
        globalThis.fetch = (url) => {
            netCalls.push(String(url))
            throw new Error(`network access is forbidden in tests: ${url}`)
        }
        let manifest = JSON.parse(fs.readFileSync('bin/manifest.json', 'utf8'))
        let { sha256 } = manifest.files.find((v) => v.name === 'processStatus.exe')
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(`${fdt}/mirror/w-process-status/${sha256}`, { recursive: true })
        fs.mkdirSync(fdTmpAbs, { recursive: true })
        fs.copyFileSync('bin/processStatus.exe', `${fdt}/mirror/w-process-status/${sha256}/processStatus.exe`)
        for (let k of keys) {
            bak[k] = process.env[k]
        }
        process.env.W_BIN_CACHE = `${fdt}/cache`
        process.env.W_BIN_MIRROR = `${fdt}/mirror`
        process.env.W_BIN_OFFLINE = '1'
        process.env.TEMP = fdTmpAbs
        process.env.TMP = fdTmpAbs
    })

    after(function() {
        globalThis.fetch = fetchBak
        for (let k of keys) {
            if (bak[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = bak[k]
            }
        }
        fs.rmSync(fdt, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    })

    it('只列出名稱相符(不分大小寫)之行程: 以專屬名稱之子行程驗其名稱、pid、ppid、parentAlive與exe, 結束後即不在清單, 查無者為空陣列', async function() {

        //複製node.exe為專屬名稱, 使清單恰為本測試所起之行程
        let nameOwn = `wps-own-${process.pid}.exe`
        let fpOwn = path.join(fdTmpAbs, nameOwn)
        fs.copyFileSync(process.execPath, fpOwn)
        assert.strict.deepEqual(await WProcessStatus(nameOwn), []) //對照: 尚未啟動時查無
        assert.strict.deepEqual(netCalls, []) //執行檔自本機鏡像取得, 未連外網

        let cp = spawn(fpOwn, ['-e', `console.log('ready'); setTimeout(() => {}, 120000)`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        try {
            await readFirstLine(cp) //子行程已就緒
            for (let name of [nameOwn, nameOwn.toUpperCase()]) {
                let rs = await WProcessStatus(name)
                assert.strict.deepEqual(rs.length, 1, name)
                let { name: pname, pid, ppid, parentAlive, exe } = rs[0]
                assert.strict.deepEqual({ pname, pid, ppid, parentAlive }, { pname: nameOwn, pid: cp.pid, ppid: process.pid, parentAlive: true })
                assert.strict.deepEqual(exe.toLowerCase(), fpOwn.toLowerCase())
            }
        }
        finally {
            await killAndWait(cp)
        }
        assert.strict.deepEqual(await WProcessStatus(nameOwn), [])
    })

    //以本行程之node.exe造子行程, 不依賴本機是否開著chrome
    let nameNode = path.basename(process.execPath)
    let codeSleep = 'setTimeout(() => {}, 120000)'
    let codeReady = `console.log('ready'); ${codeSleep}`
    let keysAll = ['name', 'pid', 'ram', 'username', 'status', 'exe', 'ppid', 'parentAlive']

    it('各項含exe、ppid, 父行程存活時parentAlive為true, 既有欄位不變(Gitea #55 項1, 驗證建議1)', async function() {
        let cp = spawn(process.execPath, ['-e', codeReady], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        try {
            await readFirstLine(cp) //子行程已就緒
            let rs = await WProcessStatus(nameNode)
            let r = rs.find((v) => v.pid === cp.pid)
            assert.strict.ok(r)

            //exe為執行檔路徑(等於process.execPath), ppid為父行程pid(等於本行程), 父行程存活則parentAlive為true
            assert.strict.deepEqual(path.resolve(r.exe).toLowerCase(), path.resolve(process.execPath).toLowerCase())
            assert.strict.deepEqual(r.ppid, process.pid)
            assert.strict.deepEqual(r.parentAlive, true)

            //既有欄位不變, 僅新增exe、ppid、parentAlive
            assert.strict.deepEqual(Object.keys(r).sort(), [...keysAll].sort())
            assert.strict.deepEqual(r.name.toLowerCase(), nameNode.toLowerCase())
            assert.strict.deepEqual(typeof r.ram, 'number')
            assert.strict.deepEqual(typeof r.username, 'string')
            assert.strict.deepEqual(typeof r.status, 'string')
        }
        finally {
            await killAndWait(cp)
        }
    })

    it('父行程已結束時parentAlive為false, ppid仍為原父行程之pid(Gitea #55 項1, 驗證建議2)', async function() {

        //mid, 中介行程啟動孫行程(detached)後印出其pid; 孫行程之父行程為mid
        let codeMid = `let cp = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(codeSleep)}], { detached: true, stdio: 'ignore', windowsHide: true }); cp.unref(); console.log(cp.pid); ${codeSleep}`
        let mid = spawn(process.execPath, ['-e', codeMid], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        let pidOrphan = null
        try {
            pidOrphan = Number(await readFirstLine(mid))
            assert.strict.ok(pidOrphan > 0)

            //mid存活時, 孫行程之parentAlive為true(對照組: 排除永遠回false)
            let rs0 = await WProcessStatus(nameNode)
            let r0 = rs0.find((v) => v.pid === pidOrphan)
            assert.strict.ok(r0)
            assert.strict.deepEqual(r0.ppid, mid.pid)
            assert.strict.deepEqual(r0.parentAlive, true)

            //只結束mid(TerminateProcess不及子孫), 等其exit事件後孫行程即成孤兒
            await killAndWait(mid)

            let rs = await WProcessStatus(nameNode)
            let r = rs.find((v) => v.pid === pidOrphan)
            assert.strict.ok(r)
            assert.strict.deepEqual(r.ppid, mid.pid)
            assert.strict.deepEqual(r.parentAlive, false)
        }
        finally {
            await killAndWait(mid)
            if (pidOrphan) {
                try {
                    process.kill(pidOrphan)
                }
                catch (err) {}
                await waitUntil(() => !isAlive(pidOrphan))
            }
        }
    })

    it('無路徑且無父行程之行程(System): 查詢不失敗, exe為null, parentAlive為null而非false(Gitea #55 項1, 驗證建議3)', async function() {
        let rs = await WProcessStatus('System')
        let r = rs.find((v) => v.pid === 4)
        assert.strict.ok(r)
        assert.strict.deepEqual(r.exe, null) //無權限或無路徑為null
        assert.strict.deepEqual(r.ppid, 0)
        assert.strict.deepEqual(r.parentAlive, null) //本無父行程者為無法判定(null), 不得為false(使用端只有false才當孤兒處置)
    })

    it('System Idle Process(pid 0): psutil之parent()對最小pid固定回None, 不得因此回報parentAlive為false', async function() {
        let rs = await WProcessStatus('System Idle Process')
        let r = rs.find((v) => v.pid === 0)
        assert.strict.ok(r)
        assert.strict.deepEqual(r.exe, null)
        assert.strict.deepEqual(r.ppid, 0)
        assert.strict.deepEqual(r.parentAlive, null)
    })

    it('各欄何時為null(README〈回傳欄位與選項〉): System Idle Process只有exe與parentAlive為null, 其餘欄位有值', async function() {
        let rs = await WProcessStatus('System Idle Process')
        assert.strict.deepEqual(rs.length, 1)
        let { ram, ...rest } = rs[0]
        assert.strict.deepEqual(rest, {
            name: 'System Idle Process',
            pid: 0,
            username: 'NT AUTHORITY\\SYSTEM',
            status: 'running',
            exe: null,
            ppid: 0,
            parentAlive: null,
        })
        assert.strict.ok(Number.isInteger(ram) && ram >= 0, String(ram))
    })

    it('無權限查詢使用者之系統行程仍列出: username為null(有權限時為字串), 其餘欄位照常', async function() {
        let rs = await WProcessStatus('csrss.exe')
        assert.strict.ok(rs.length > 0)
        for (let r of rs) {
            assert.strict.deepEqual(Object.keys(r).sort(), [...keysAll].sort())
            assert.strict.deepEqual(r.name.toLowerCase(), 'csrss.exe')
            assert.strict.ok(Number.isInteger(r.ram) && r.ram > 0, String(r.ram))
            assert.strict.ok(r.username === null || (typeof r.username === 'string' && r.username !== ''), String(r.username))
            assert.strict.ok(Number.isInteger(r.ppid) && r.ppid > 0, String(r.ppid))
        }
    })

    it('執行檔回報之null欄位原樣回傳, 不因此略過該項或失敗', async function() {
        let items = [
            { name: 'a.exe', pid: 1, ram: null, username: null, status: 'unknown', exe: null, ppid: null, parentAlive: null },
            { name: 'a.exe', pid: 2, ram: 3, username: 'u', status: 'running', exe: 'C:\\a.exe', ppid: 1, parentAlive: true },
        ]
        let readBak = fs.readFileSync
        fs.readFileSync = function(fp, ...rest) {
            if (/fpOut/.test(path.basename(String(fp)))) {
                return JSON.stringify(items)
            }
            return readBak.call(this, fp, ...rest)
        }
        try {
            assert.strict.deepEqual(await WProcessStatus('a.exe'), items)
        }
        finally {
            fs.readFileSync = readBak
        }
    })

    it('name與opt於呼叫當下即讀完: 呼叫後才改動opt者不影響本次查詢', async function() {

        //呼叫後放寬: 仍依呼叫當下之1毫秒逾時
        let opt = { timeout: 1 }
        let pm = WProcessStatus('System', opt)
        opt.timeout = 600000
        let err = await rejectErr(pm, 'E_TIMEOUT')
        assert.strict.match(err.message, /^timeout\[1ms\]/)

        //呼叫後縮短: 仍不逾時
        let opt2 = { timeout: 600000 }
        let pm2 = WProcessStatus('System', opt2)
        opt2.timeout = 1
        assert.strict.ok(Array.isArray(await pm2))

        //讀取時點: 函數返回時已讀過一次, 其後不再讀
        let n = 0
        let pm3 = WProcessStatus('System', {
            get timeout() {
                n++
                return 600000
            },
        })
        assert.strict.deepEqual(n, 1)
        await pm3
        assert.strict.deepEqual(n, 1)
    })

    it('name無效時reject固定訊息之Error(不帶輸入值, 不帶code), 不啟動執行檔(輸入參數之檢測機制 V19)', async function() {
        let spawnBak = cpd.spawn
        let nSpawn = 0
        cpd.spawn = function(...args) {
            nSpawn++
            return spawnBak.apply(this, args)
        }
        try {
            for (let v of ['', null, undefined, 123, true, [], {}, new String('System'), Symbol('x')]) { // eslint-disable-line no-new-wrappers
                let err = await rejectErr(WProcessStatus(v), null)
                assert.strict.deepEqual(err.message, 'invalid name: must be a non-empty string')
            }
        }
        finally {
            cpd.spawn = spawnBak
        }
        assert.strict.deepEqual(nSpawn, 0)
    })

    it('非Windows時reject為Error(不帶code)', async function() {
        let desc = Object.getOwnPropertyDescriptor(process, 'platform')
        let pm = null
        Object.defineProperty(process, 'platform', { ...desc, value: 'linux' })
        try {
            pm = WProcessStatus('System') //作業系統於進入時即判定
        }
        finally {
            Object.defineProperty(process, 'platform', desc)
        }
        let err = await rejectErr(pm, null)
        assert.strict.deepEqual(err.message, 'operating system is not windows')
    })

    it('opt.timeout: 逾時即reject且訊息開頭為timeout[Nms], 逾時後執行檔無殘留(Gitea #55 項2, 驗證建議4)', async function() {
        let pidsBefore = await listPids('processStatus.exe')
        let err = await rejectErr(WProcessStatus(nameNode, { timeout: 1 }), 'E_TIMEOUT')
        assert.strict.match(err.message, /^timeout\[1ms\]/)

        //逾時後本次啟動之processStatus.exe(含PyInstaller單檔之子行程)須皆已結束: 偵測至無新增之pid(他處同時執行者不計)
        let left = []
        let b = await waitUntil(async () => {
            let pids = await listPids('processStatus.exe')
            left = [...pids].filter((v) => !pidsBefore.has(v))
            return left.length === 0
        })
        assert.strict.deepEqual(left, [])
        assert.strict.ok(b)
        await waitUntil(() => extracts().length === 0) //終止後逾3秒仍未結束者(整機忙碌時即可能如此)先回覆, 待其結束才刪除解壓夾, 故等待後才斷言(以下逾時之案同)
        assert.strict.deepEqual(extracts(), []) //解壓夾亦無殘留(R-PS-LIST-01 規則10)
    })

    it('解壓夾: 執行檔解壓於其專用之暫存資料夾(wsemi-exec-*), 正常結束、逾時與內部失敗後暫存夾皆無殘留(R-PS-LIST-01 規則10)', async function() {
        //watch, 呼叫期間持續查看暫存夾, 回傳所見過之解壓夾(其上層與名稱前綴)
        let watch = async (fn) => {
            let seen = new Set()
            let t = setInterval(() => {
                for (let v of extracts()) {
                    seen.add(v.replace(/(_MEI|wsemi-exec-)[^\\/]*/g, '$1'))
                }
            }, 10)
            try {
                await fn()
            }
            finally {
                clearInterval(t)
            }
            return [...seen].sort()
        }
        for (let i = 0; i < 2; i++) {
            let seen = await watch(async () => {
                assert.strict.ok(Array.isArray(await WProcessStatus('System')))
            })
            assert.strict.deepEqual(seen, ['wsemi-exec-', path.join('wsemi-exec-', '_MEI')]) //不直接解壓於暫存夾
            assert.strict.deepEqual(extracts(), [])
        }
        assert.strict.match(await failWithFpIn(() => null), /^output\[\] is not an array/)
        assert.strict.deepEqual(extracts(), [])

        //逾時: 以替身執行檔確定其已建立解壓夾且未自行結束(真執行檔之逾時見上一案)
        let fpMade = path.join(fdTmpAbs, 'extract.made')
        let r = await callWithProg(`
            let fs = require('fs')
            let fd = require('path').join(process.env.TEMP, '_MEI9992')
            fs.mkdirSync(fd)
            fs.writeFileSync(fd + '/base.dll', 'x')
            fs.writeFileSync(${JSON.stringify(fpMade)}, process.env.TEMP + '|' + process.env.TMP)
            setInterval(() => {}, 1000)
        `, 'E_TIMEOUT', { timeout: 3000 })
        assert.strict.deepEqual(r.n, 1)
        let [fdTemp, fdTmp] = fs.readFileSync(fpMade, 'utf8').split('|') //前提: 確已建立
        fs.unlinkSync(fpMade)
        assert.strict.deepEqual([path.dirname(fdTemp).toLowerCase(), fdTmp], [fdTmpAbs.toLowerCase(), fdTemp])
        assert.strict.match(path.basename(fdTemp), /^wsemi-exec-/)
        await waitUntil(() => extracts().length === 0)
        assert.strict.deepEqual(extracts(), [])
    })

    it('解壓夾: 建不出專用之暫存資料夾時reject帶code為E_SPAWN之Error, 不啟動執行檔, 暫存檔已清除', async function() {
        let mkdtempBak = fs.mkdtempSync
        let spawnBak = cpd.spawn
        let n = 0
        fs.mkdtempSync = () => {
            throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
        }
        cpd.spawn = function(...a) {
            n++
            return spawnBak.apply(this, a)
        }
        try {
            let err = await rejectErr(WProcessStatus('System'), 'E_SPAWN')
            assert.strict.deepEqual(err.message, 'tmpFolder[ENOSPC]: can not create a temporary folder for the child process')
        }
        finally {
            fs.mkdtempSync = mkdtempBak
            cpd.spawn = spawnBak
        }
        assert.strict.deepEqual(n, 0)
        assert.strict.deepEqual(leftovers(), [])
    })

    it('opt.debug: 恰為true時timeout給了而非預期者輸出一則警告(不含其值, 每行程一次), 未給或有效者不警告; 結果皆不變(R-PS-LIST-01 規則4)', async function() {
        let secret = 'sec-5d1e'
        let trap = Object.defineProperty({ debug: true }, 'timeout', {
            get: () => {
                throw new Error(secret)
            },
        })
        let msgWarn = '[w-process-status WProcessStatus] invalid opt.timeout: must be a number of milliseconds greater than 0 and at most 2147483647, using default null'
        let warnBak = console.warn
        let warns = []
        let run = async (opt) => {
            warns = []
            console.warn = (...a) => warns.push(a)
            try {
                let rs = await WProcessStatus('System', opt)
                assert.strict.ok(Array.isArray(rs))
            }
            finally {
                console.warn = warnBak
            }
            return warns
        }
        try {
            getOptReader.resetWarned()
            for (let opt of [{ timeout: secret }, { timeout: secret, debug: 1 }, { timeout: secret, debug: 'true' }, { debug: true }, { timeout: null, debug: true }, { timeout: '60000', debug: true }]) {
                assert.strict.deepEqual(await run(opt), [], JSON.stringify(opt))
            }
            assert.strict.deepEqual((await run({ timeout: secret, debug: true })).map((a) => a.length === 1 ? a[0] : a), [msgWarn])
            assert.strict.deepEqual(await run({ timeout: -1, debug: true }), []) //每行程一次

            //數值而超出範圍者(0、負數、超過計時器上限)亦警告: execProcess亦視為不限時, 故只由警告看得出
            for (let timeout of [0, -1, 2147483648]) {
                getOptReader.resetWarned()
                assert.strict.deepEqual(await run({ timeout, debug: true }), [[msgWarn]], String(timeout))
            }

            //讀取拋錯者同; 給了funLog者只經funLog
            getOptReader.resetWarned()
            let logs = []
            trap.funLog = (...a) => logs.push(a)
            assert.strict.deepEqual(await run(trap), [])
            assert.strict.deepEqual(logs.length, 1)
            assert.strict.deepEqual(logs[0][0], msgWarn)
            assert.strict.deepEqual([logs[0][1].fn, logs[0][1].key], ['w-process-status WProcessStatus', 'timeout'])
            assert.strict.ok(!JSON.stringify(logs).includes(secret))
        }
        finally {
            getOptReader.resetWarned()
        }
    })

    it('opt.timeout: 足夠長則正常回傳', async function() {
        let rs = await WProcessStatus('System', { timeout: 600000 })
        assert.strict.ok(Array.isArray(rs))
        assert.strict.ok(rs.length > 0)
    })

    it('opt: 未給或非預期之輸入(timeout非有效計時毫秒, opt非一般物件)視為不限時, 正常回傳(輸入參數之檢測機制 K3、V4)', async function() {
        let trap = {}
        Object.defineProperty(trap, 'timeout', {
            get: () => {
                throw new Error('boom')
            },
        })
        let opts = [undefined, {}, { timeout: '10s' }, { timeout: 0 }, { timeout: -1 }, { timeout: Infinity }, { timeout: null }, { timeout: {} }, null, 'x', 123, [], trap]
        for (let opt of opts) {
            let rs = await WProcessStatus('System', opt).then((v) => v, (e) => e)
            assert.strict.ok(Array.isArray(rs), `opt[${String(opt)}] => ${String(rs)}`)
            assert.strict.deepEqual(rs.find((v) => v.pid === 4).name, 'System')
        }
    })

    //執行檔內部失敗時離開碼仍為0, 原因只印於stdout; 以攔截fs.writeFileSync令輸入json損壞(或缺檔), 由真執行檔自行失敗; fnData接收內容與路徑, 回傳reject之訊息
    async function failWithFpIn(fnData) {
        let writeBak = fs.writeFileSync
        fs.writeFileSync = function(fp, data, ...rest) {
            if (/fpIn/.test(path.basename(String(fp)))) {
                data = fnData(data, String(fp))
                if (data === null) {
                    return //不寫入, 執行檔讀不到輸入
                }
            }
            return writeBak.call(this, fp, data, ...rest)
        }
        try {
            return (await rejectErr(WProcessStatus('System'), 'E_EXEC')).message
        }
        finally {
            fs.writeFileSync = writeBak
        }
    }

    it('state: 執行檔內部失敗時reject訊息帶上state(原因), 不再只剩output[] is not an array(Gitea #55 項3)', async function() {
        let err = await failWithFpIn(() => '{') //損壞之輸入json
        assert.strict.match(err, /^output\[\] is not an array, state\[error: .*line 1 column.*\]$/)
    })

    it('state: 長度有上限(來自外部程序輸出, 超過200字元截斷並接...), 路徑不遮', async function() {
        let envBak = { TEMP: process.env.TEMP, TMP: process.env.TMP }

        //長路徑之暫存夾(補足至150字元; 套件本身已在更深處者不補), 執行檔讀不到輸入時之錯誤訊息含該路徑(連同檔名與跳脫後超過200字元)
        let pad = Math.max(0, 150 - fdTmpAbs.length - 1)
        let fdLong = pad > 0 ? path.join(fdTmpAbs, 'p'.repeat(pad)) : fdTmpAbs
        fs.mkdirSync(fdLong, { recursive: true })
        process.env.TEMP = fdLong
        process.env.TMP = fdLong
        let err = null
        try {
            err = await failWithFpIn(() => null) //缺輸入檔
        }
        finally {
            process.env.TEMP = envBak.TEMP
            process.env.TMP = envBak.TMP
        }
        let m = err.match(/^output\[\] is not an array, state\[(.*)\]$/)
        assert.strict.ok(m, err)
        assert.strict.deepEqual(m[1].length, 203) //200字元+'...'
        assert.strict.ok(m[1].endsWith('...'))

        //儲存路徑不遮(診斷輸出與遮罩 Q3): 原因之後緊接引號與磁碟機代號(python之repr將\跳脫為\\)
        let root = path.parse(fdTmpAbs).root.replace(/\\/g, '\\\\')
        assert.strict.ok(m[1].startsWith(`error: [Errno 2] No such file or directory: '${root}`), m[1])
    })

    //extracts, 執行檔之解壓夾殘留檢查: 暫存夾下之專用暫存資料夾(wsemi-exec-*)與解壓夾(_MEI*, 含位於專用者內), 回傳相對路徑
    function extracts(fd = fdTmpAbs) {
        let ls = (p) => {
            try {
                return fs.readdirSync(p)
            }
            catch (err) {
                return [] //查看當下已被刪除
            }
        }
        return ls(fd).filter((v) => /^(_MEI|wsemi-exec-)/.test(v)).flatMap((v) => [v, ...ls(path.join(fd, v)).filter((k) => /^_MEI/.test(k)).map((k) => path.join(v, k))])
    }

    //暫存檔(交換用json)殘留檢查: 檔名含fpIn或fpOut者(正常與失敗路徑皆須清除)
    function leftovers(fd = fdTmpAbs) {
        return fs.readdirSync(fd).filter((v) => /fpIn|fpOut/.test(v))
    }

    //chkNoBackground, 查詢已落定且執行檔已結束者不再於背景清除: 同名檔於其後出現時不被刪除(觀察時間大於背景清除之間隔0.5秒)
    async function chkNoBackground(fps) {
        for (let fp of fps) {
            fs.writeFileSync(fp, '1')
        }
        await new Promise((resolve) => setTimeout(resolve, 1200))
        let left = fps.filter((fp) => fs.existsSync(fp))
        for (let fp of fps) {
            fs.rmSync(fp, { force: true })
        }
        assert.strict.deepEqual(left, fps)
    }

    //callWithOutput, 令WProcessStatus讀到指定之執行檔輸出文字(攔截fs.readFileSync對fpOut之讀取, 其餘照常), 回傳reject之訊息
    async function callWithOutput(text) {
        let readBak = fs.readFileSync
        fs.readFileSync = function(fp, ...rest) {
            if (/fpOut/.test(path.basename(String(fp)))) {
                return text
            }
            return readBak.call(this, fp, ...rest)
        }
        try {
            return (await rejectErr(WProcessStatus('System'), 'E_EXEC')).message
        }
        finally {
            fs.readFileSync = readBak
        }
    }

    it('暫存檔: 於os.tmpdir()下由genTmpFilePath產生(_wps_fpIn_與_wps_fpOut_前綴, .json), 兩者相異, 呼叫結束後皆已清除', async function() {
        let got = { fpIn: null, fpOut: null }
        let writeBak = fs.writeFileSync
        let readBak = fs.readFileSync
        fs.writeFileSync = function(fp, ...rest) {
            if (/fpIn/.test(path.basename(String(fp)))) {
                got.fpIn = String(fp)
            }
            return writeBak.call(this, fp, ...rest)
        }
        fs.readFileSync = function(fp, ...rest) {
            if (/fpOut/.test(path.basename(String(fp)))) {
                got.fpOut = String(fp)
            }
            return readBak.call(this, fp, ...rest)
        }
        let rs = null
        try {
            rs = await WProcessStatus('System')
        }
        finally {
            fs.writeFileSync = writeBak
            fs.readFileSync = readBak
        }
        assert.strict.ok(Array.isArray(rs))
        assert.strict.ok(got.fpIn && got.fpOut, JSON.stringify(got))
        assert.strict.notEqual(got.fpIn, got.fpOut)

        //位於os.tmpdir()(測試把TEMP導到fdTmpAbs), 檔名為前綴加pid、亂數段與.json
        assert.strict.deepEqual(path.dirname(got.fpIn).toLowerCase(), fdTmpAbs.toLowerCase())
        assert.strict.deepEqual(path.dirname(got.fpOut).toLowerCase(), fdTmpAbs.toLowerCase())
        assert.strict.match(path.basename(got.fpIn), /^_wps_fpIn_\d+\.[0-9A-Za-z]{8}\.json$/)
        assert.strict.match(path.basename(got.fpOut), /^_wps_fpOut_\d+\.[0-9A-Za-z]{8}\.json$/)

        //清除: 兩檔皆不存在, 暫存夾無殘留
        assert.strict.deepEqual(fs.existsSync(got.fpIn), false)
        assert.strict.deepEqual(fs.existsSync(got.fpOut), false)
        assert.strict.deepEqual(leftovers(), [])
        await chkNoBackground([got.fpIn, got.fpOut])
    })

    it('暫存檔: 執行檔內部失敗或輸出非陣列而reject時亦已清除', async function() {
        await failWithFpIn(() => '{')
        assert.strict.deepEqual(leftovers(), [])
        await callWithOutput('"abc"')
        assert.strict.deepEqual(leftovers(), [])
    })

    it('輸入json寫檔失敗時reject帶系統錯誤碼之Error(固定前綴加整理後之原因), 不啟動執行檔, 不殘留寫到一半之暫存檔(R-PS-LIST-01 規則7)', async function() {
        let writeBak = fs.writeFileSync
        let spawnBak = cpd.spawn
        let nSpawn = 0
        let nWrite = 0
        let fpIn = ''
        cpd.spawn = function(...args) {
            nSpawn++
            return spawnBak.apply(this, args)
        }
        fs.writeFileSync = function(fp, data, ...rest) {
            if (/fpIn/.test(path.basename(String(fp)))) {
                nWrite++
                fpIn = String(fp)
                writeBak.call(this, fp, '{"na', ...rest) //寫到一半
                throw Object.assign(new Error(`ENOSPC: no space left on device,\nwrite '${fp}'`), { code: 'ENOSPC' })
            }
            return writeBak.call(this, fp, data, ...rest)
        }
        let err = null
        try {
            err = await rejectErr(WProcessStatus('System'), 'ENOSPC')
        }
        finally {
            fs.writeFileSync = writeBak
            cpd.spawn = spawnBak
        }
        assert.strict.deepEqual(nWrite, 1) //前提: 寫檔確曾失敗
        assert.strict.deepEqual(err.message, 'can not write input file: Error: operation failed (code ENOSPC)') //原因由fsWriteJson提供(原生錯誤只留代碼)
        assert.strict.deepEqual(nSpawn, 0)
        assert.strict.deepEqual(leftovers(), [])
        await chkNoBackground([fpIn])
    })

    it('輸入json寫檔失敗而無系統錯誤碼者(暫存夾名稱為Windows所不允許)reject不帶code之Error, 不啟動執行檔', async function() {
        let envBak = { TEMP: process.env.TEMP, TMP: process.env.TMP }
        let spawnBak = cpd.spawn
        let nSpawn = 0
        cpd.spawn = function(...args) {
            nSpawn++
            return spawnBak.apply(this, args)
        }
        let fdBad = path.join(fdTmpAbs, 'con')
        process.env.TEMP = fdBad
        process.env.TMP = fdBad
        let err = null
        try {
            err = await rejectErr(WProcessStatus('System'), null)
        }
        finally {
            process.env.TEMP = envBak.TEMP
            process.env.TMP = envBak.TMP
            cpd.spawn = spawnBak
        }
        assert.strict.match(err.message, /^can not write input file: invalid fp: /)
        assert.strict.deepEqual(nSpawn, 0)
        assert.strict.deepEqual(leftovers(), [])
    })

    //callWithProg, 令執行檔改為指定之node腳本(攔截child_process.spawn, 其餘照常), 回傳reject之訊息(其code須為codeErr)與攔截次數
    async function callWithProg(code, codeErr, opt) {
        let spawnBak = cpd.spawn
        let n = 0
        cpd.spawn = function(prog, args, ...rest) {
            if (/processStatus\.exe$/i.test(String(prog))) {
                n++
                return spawnBak.call(this, process.execPath, ['-e', code], ...rest)
            }
            return spawnBak.call(this, prog, args, ...rest)
        }
        try {
            let err = await rejectErr(WProcessStatus('System', opt), codeErr)
            return { err: err.message, n }
        }
        finally {
            cpd.spawn = spawnBak
        }
    }

    it('執行檔以非0離開碼結束時, reject訊息保留code[N]:前綴, 其後之輸出經整理(遮憑證、單行、長度上限)(R-PS-LIST-01 規則5)', async function() {
        let r = await callWithProg(`process.stdout.write('boot failed password=abc123\\n\\tpostgres://u1:pw1234@db:5432/a \\u202e' + 'x'.repeat(500)); process.exitCode = 3`, 'E_EXEC')
        assert.strict.deepEqual(r.n, 1) //前提: 確由替代之執行檔回報
        assert.strict.ok(r.err.startsWith('code[3]: boot failed password=*** postgres://***@db:5432/a ?xxx'), r.err)
        assert.strict.deepEqual([...r.err].length, 203) //200字元+'...'
        assert.strict.ok(r.err.endsWith('x...'), r.err)
        assert.strict.deepEqual(leftovers(), [])
    })

    it('逾時時, reject訊息保留timeout[Nms]:前綴, 其後之輸出經整理(R-PS-LIST-01 規則5)', async function() {
        let r = await callWithProg(`process.stdout.write('step1\\nBearer tok.en.1 '); setInterval(() => {}, 1000)`, 'E_TIMEOUT', { timeout: 3000 })
        assert.strict.deepEqual(r.n, 1)
        assert.strict.deepEqual(r.err, 'timeout[3000ms]: step1 Bearer ***')
        await waitUntil(() => leftovers().length === 0)
        assert.strict.deepEqual(leftovers(), [])
    })

    it('執行檔無法啟動時reject帶code為E_SPAWN之Error, 訊息保留spawn[代碼]:前綴, 暫存檔已清除且不啟動背景清除', async function() {
        let spawnBak = cpd.spawn
        let writeBak = fs.writeFileSync
        let fpIn = ''
        fs.writeFileSync = function(fp, ...rest) {
            if (/fpIn/.test(path.basename(String(fp)))) {
                fpIn = String(fp)
            }
            return writeBak.call(this, fp, ...rest)
        }
        cpd.spawn = function(prog, ...rest) {
            if (/processStatus\.exe$/i.test(String(prog))) {
                prog = path.join(fdTmpAbs, 'not-exist.exe')
            }
            return spawnBak.call(this, prog, ...rest)
        }
        try {
            let err = await rejectErr(WProcessStatus('System'), 'E_SPAWN')
            assert.strict.match(err.message, /^spawn\[ENOENT\]: /)
        }
        finally {
            cpd.spawn = spawnBak
            fs.writeFileSync = writeBak
        }
        assert.strict.deepEqual(leftovers(), [])
        await chkNoBackground([fpIn])
    })

    it('state: 執行檔回報之系統錯誤原因為中文時可讀, 訊息格式仍為state[...]', async function() {
        let r = await callWithProg(`process.stdout.write(Buffer.from('error: [WinError 5] 存取被拒。\\r\\n', 'utf8'))`, 'E_EXEC')
        assert.strict.deepEqual(r.n, 1)
        assert.strict.deepEqual(r.err, 'output[] is not an array, state[error: [WinError 5] 存取被拒。]')
    })

    for (let [lang, seg] of [['中文', '測試夾'], ['日文', 'テスト'], ['表情符號', '😀夾']]) {
        it(`state: 暫存夾名稱含${lang}時, 真執行檔回報之原因可讀(與系統字碼頁無關), 訊息格式仍為state[...]`, async function() {
            let envBak = { TEMP: process.env.TEMP, TMP: process.env.TMP }
            let fd = path.join(fdTmpAbs, seg)
            fs.mkdirSync(fd, { recursive: true })
            process.env.TEMP = fd
            process.env.TMP = fd
            let fpIn = ''
            let msg = ''
            try {
                msg = await failWithFpIn((data, fp) => {
                    fpIn = fp
                    return null //缺輸入檔
                })
            }
            finally {
                process.env.TEMP = envBak.TEMP
                process.env.TMP = envBak.TMP
            }
            assert.strict.deepEqual(path.basename(path.dirname(fpIn)), seg) //前提: 路徑確含該名稱

            //期望值由路徑獨立組出(python之repr將\跳脫為\\), 超過200個code point者截斷並接...
            let full = [...`error: [Errno 2] No such file or directory: '${fpIn.replace(/\\/g, '\\\\')}'`]
            let state = full.length > 200 ? full.slice(0, 200).join('') + '...' : full.join('')
            assert.strict.deepEqual(msg, `output[] is not an array, state[${state}]`)
            assert.strict.deepEqual(leftovers(fd), [])
        })
    }

    //holdFile, 由另一行程以不允許刪除之方式開啟檔案(cmd之輸入重導), 開啟後才返回; release令其釋放並等其結束(皆為同步, 供攔截同步fs函數時使用)
    let iHold = 0
    function holdFile(fp) {
        iHold++
        let fpReady = path.join(fdTmpAbs, `hold-${iHold}.ready`)
        let fpGate = path.join(fdTmpAbs, `hold-${iHold}.gate`)
        let fpJs = path.join(fdTmpAbs, `hold-${iHold}.cjs`)
        fs.writeFileSync(fpJs, `
            let fs = require('fs')
            fs.writeFileSync(${JSON.stringify(fpReady)}, '1')
            let t0 = Date.now()
            let t = setInterval(() => {
                if (fs.existsSync(${JSON.stringify(fpGate)}) || Date.now() - t0 > 60000) {
                    clearInterval(t)
                }
            }, 10)
        `)
        let cp = spawn('cmd.exe', ['/d', '/s', '/c', `""${process.execPath}" "${fpJs}" < "${fp}""`], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
        waitSync(() => fs.existsSync(fpReady), 'holder is not ready')
        let release = () => {
            fs.writeFileSync(fpGate, '1')
            waitSync(() => !isAlive(cp.pid), 'holder is still alive')
        }
        return { release }
    }

    it('暫存檔: 刪除當下被其他行程開著而稍後釋放者, 重試後仍清除, 不影響回傳', async function() {
        let bak = { write: fs.writeFileSync, read: fs.readFileSync, unlink: fs.unlinkSync }
        let holds = {}
        let nBusy = { fpIn: 0, fpOut: 0 }
        let kind = (fp) => (path.basename(String(fp)).match(/^_wps_(fpIn|fpOut)_/) || [])[1]
        fs.writeFileSync = function(fp, ...rest) {
            let r = bak.write.call(this, fp, ...rest)
            if (kind(fp) === 'fpIn') {
                holds.fpIn = holdFile(fp)
            }
            return r
        }
        fs.readFileSync = function(fp, ...rest) {
            let r = bak.read.call(this, fp, ...rest)
            if (kind(fp) === 'fpOut') {
                holds.fpOut = holdFile(fp)
            }
            return r
        }
        fs.unlinkSync = function(fp, ...rest) {
            try {
                return bak.unlink.call(this, fp, ...rest)
            }
            catch (err) {
                let k = kind(fp)
                if (k && err.code !== 'ENOENT') {
                    nBusy[k]++
                    holds[k].release() //首次刪除失敗後才釋放
                }
                throw err
            }
        }
        let rs = null
        try {
            rs = await WProcessStatus('System')
        }
        finally {
            Object.assign(fs, { writeFileSync: bak.write, readFileSync: bak.read, unlinkSync: bak.unlink })
            for (let h of Object.values(holds)) {
                h.release()
            }
        }
        assert.strict.deepEqual(rs.find((v) => v.pid === 4).name, 'System')
        assert.strict.deepEqual(nBusy, { fpIn: 1, fpOut: 1 }) //前提: 兩檔之首次刪除確曾因占用而失敗
        assert.strict.deepEqual(leftovers(), [])
    })

    it('暫存檔: 始終無法刪除者不影響回傳與reject之原因', async function() {
        let unlinkBak = fs.unlinkSync
        let nTry = 0
        fs.unlinkSync = function(fp, ...rest) {
            if (/^_wps_/.test(path.basename(String(fp)))) {
                nTry++
                throw Object.assign(new Error('EBUSY: resource busy or locked, unlink'), { code: 'EBUSY' })
            }
            return unlinkBak.call(this, fp, ...rest)
        }
        try {
            let rs = await WProcessStatus('System')
            assert.strict.deepEqual(rs.find((v) => v.pid === 4).name, 'System')
            assert.strict.deepEqual(await callWithOutput('123'), 'output[123] is not an array, state[success]')
        }
        finally {
            fs.unlinkSync = unlinkBak
        }
        assert.strict.ok(nTry >= 4, String(nTry)) //前提: 兩次查詢各兩檔之刪除確皆失敗
        assert.strict.deepEqual(leftovers().length, 4)
        for (let v of leftovers()) {
            fs.unlinkSync(path.join(fdTmpAbs, v))
        }
    })

    //codeStuck, 替身執行檔(逾時後仍未結束者): 等fpGate出現後才寫出輸出檔並建立fpDone, 隨即結束
    let codeStuck = (fpGate, fpDone) => `
        let fs = require('fs')
        let inp = JSON.parse(Buffer.from(process.argv[1], 'base64').toString('utf8'))
        process.stdout.on('error', () => {})
        let t0 = Date.now()
        let t = setInterval(() => {
            if (fs.existsSync(${JSON.stringify(fpGate)}) || Date.now() - t0 > 60000) {
                clearInterval(t)
                fs.writeFileSync(inp.fpOut, '[]')
                fs.writeFileSync(${JSON.stringify(fpDone)}, '1')
            }
        }, 20)
    `

    it('暫存檔: 逾時後執行檔未能結束者, reject不因此延後; 其後執行檔才寫出之輸出檔於背景清除', async function() {
        let fpGate = path.join(fdTmpAbs, 'stuck.gate')
        let fpDone = path.join(fdTmpAbs, 'stuck.done')
        let spawnBak = cpd.spawn
        let pid = null
        cpd.spawn = function(prog, args, ...rest) {
            if (/processStatus\.exe$/i.test(String(prog))) {
                let cp = spawnBak.call(this, process.execPath, ['-e', codeStuck(fpGate, fpDone), '--', ...args], ...rest)
                pid = cp.pid
                return cp
            }
            if (/taskkill/i.test(String(prog))) {
                return spawnBak.call(this, process.execPath, ['-e', 'process.exitCode = 1'], ...rest) //結束行程失敗之替身
            }
            return spawnBak.call(this, prog, args, ...rest)
        }
        try {
            let err = await rejectErr(WProcessStatus('System', { timeout: 300 }), 'E_TIMEOUT')
            assert.strict.match(err.message, /^timeout\[300ms\]/)
            assert.strict.ok(isAlive(pid)) //落定時執行檔仍在
            assert.strict.deepEqual(fs.existsSync(fpDone), false)
        }
        finally {
            cpd.spawn = spawnBak
            fs.writeFileSync(fpGate, '1')
        }
        assert.strict.ok(await waitUntil(() => fs.existsSync(fpDone))) //前提: 落定後確曾寫出輸出檔
        assert.strict.ok(await waitUntil(() => leftovers().length === 0), JSON.stringify(leftovers()))
        assert.strict.ok(await waitUntil(() => !isAlive(pid)))
        assert.strict.deepEqual(leftovers(), [])
    })

    it('背景清除不使呼叫端行程延後結束', async function() {
        let fpGate = path.join(fdTmpAbs, 'host.gate')
        let fpDone = path.join(fdTmpAbs, 'host.done')
        let codeHost = `
            import fs from 'fs'
            import cpd from 'child_process'
            import WProcessStatus from './src/WProcessStatus.mjs'
            let spawnBak = cpd.spawn
            cpd.spawn = function(prog, args, ...rest) {
                if (/processStatus\\.exe$/i.test(String(prog))) {
                    return spawnBak.call(this, process.execPath, ['-e', ${JSON.stringify(codeStuck(fpGate, fpDone))}, '--', ...args], ...rest)
                }
                if (/taskkill/i.test(String(prog))) {
                    return spawnBak.call(this, process.execPath, ['-e', 'process.exitCode = 1'], ...rest)
                }
                return spawnBak.call(this, prog, args, ...rest)
            }
            let err = await WProcessStatus('System', { timeout: 300 }).then(() => null, (e) => e)
            console.log(String(err && err.code))
            fs.writeFileSync(${JSON.stringify(fpGate)}, '1')
        `
        let cp = spawn(process.execPath, ['--input-type=module', '-e', codeHost], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        let pmExit = new Promise((resolve) => cp.once('exit', resolve))
        let t = null
        try {
            assert.strict.deepEqual(await readFirstLine(cp), 'E_TIMEOUT')

            //替身執行檔隨即結束, 呼叫端行程已無其他工作, 須於背景清除之期限(30秒)之前自行結束
            let r = await Promise.race([
                pmExit,
                new Promise((resolve) => {
                    t = setTimeout(() => resolve('still running'), 20000)
                }),
            ])
            assert.strict.deepEqual(r, 0)
            assert.strict.ok(fs.existsSync(fpDone))
        }
        finally {
            clearTimeout(t)
            await killAndWait(cp)
            for (let v of leftovers()) {
                fs.rmSync(path.join(fdTmpAbs, v), { force: true }) //呼叫端行程先結束者, 其後之輸出檔留在暫存夾(README〈已知限制〉)
            }
        }
    })

    it('暫存夾路徑含中文與空白時查詢正常(路徑經base64傳給執行檔, 執行檔寫出之json讀回)', async function() {
        let envBak = { TEMP: process.env.TEMP, TMP: process.env.TMP }
        let fdZh = path.join(fdTmpAbs, '測試 中文 資料夾')
        fs.mkdirSync(fdZh, { recursive: true })
        process.env.TEMP = fdZh
        process.env.TMP = fdZh
        let rs = null
        try {
            rs = await WProcessStatus('System')
        }
        finally {
            process.env.TEMP = envBak.TEMP
            process.env.TMP = envBak.TMP
        }
        assert.strict.ok(Array.isArray(rs))
        assert.strict.deepEqual(rs.find((v) => v.pid === 4).name, 'System')
        assert.strict.deepEqual(leftovers(fdZh), [])
    })

    it('opt: 只讀一般物件之自有屬性(輸入參數之檢測機制 V4), 類別實例、繼承之timeout不生效, 無原型之一般物件生效', async function() {
        class Opt {
            constructor() {
                this.timeout = 1
            }
        }
        let inh = Object.create({ timeout: 1 })
        let arr = Object.assign([], { timeout: 1 })
        for (let opt of [new Opt(), inh, arr]) {
            let rs = await WProcessStatus('System', opt).then((v) => v, (e) => e)
            assert.strict.ok(Array.isArray(rs), `opt[${Object.prototype.toString.call(opt)}] => ${String(rs)}`)
        }
        let np = Object.assign(Object.create(null), { timeout: 1 })
        let err = await rejectErr(WProcessStatus('System', np), 'E_TIMEOUT')
        assert.strict.match(err.message, /^timeout\[1ms\]/)

        //自有之存取器(不可列舉)回傳有效值者生效, 且getter只被呼叫一次(每鍵只取一次)
        let n = 0
        let acc = Object.defineProperty({}, 'timeout', {
            enumerable: false,
            get: () => {
                n++
                return 1
            },
        })
        let err2 = await rejectErr(WProcessStatus('System', acc), 'E_TIMEOUT')
        assert.strict.match(err2.message, /^timeout\[1ms\]/)
        assert.strict.deepEqual(n, 1)
    })

    it('逾時等執行檔失敗時不經console輸出外來錯誤原文(診斷輸出與遮罩 D2、D3), 錯誤只經reject交使用端', async function() {
        let names = ['log', 'info', 'warn', 'error', 'debug']
        let bak = {}
        let calls = []
        for (let k of names) {
            bak[k] = console[k]
            console[k] = (...a) => {
                calls.push([k, a.map((v) => String(v)).join(' ')])
            }
        }
        let err = null
        try {
            err = await rejectErr(WProcessStatus('System', { timeout: 1 }), 'E_TIMEOUT')
        }
        finally {
            for (let k of names) {
                console[k] = bak[k]
            }
        }
        assert.strict.match(err.message, /^timeout\[1ms\]/)
        assert.strict.deepEqual(calls, [])
    })

    it('output: 執行檔寫出之json非陣列(含解析失敗, 空檔)時reject, 字串與數字之原值帶入訊息, 物件與null為空', async function() {
        let s = 'is not an array, state[success]' //執行檔正常結束時於stdout印success(state)
        assert.strict.deepEqual(await callWithOutput('"abc"'), `output[abc] ${s}`)
        assert.strict.deepEqual(await callWithOutput('123'), `output[123] ${s}`)
        assert.strict.deepEqual(await callWithOutput('1.5'), `output[1.5] ${s}`)
        assert.strict.deepEqual(await callWithOutput('{"a":1}'), `output[] ${s}`)
        assert.strict.deepEqual(await callWithOutput('null'), `output[] ${s}`)
        assert.strict.deepEqual(await callWithOutput('true'), `output[] ${s}`)
        assert.strict.deepEqual(await callWithOutput('{bad'), `output[] ${s}`)
        assert.strict.deepEqual(await callWithOutput(''), `output[] ${s}`)
    })

    it('output: 非陣列之原值經與state相同之整理(遮憑證, 控制字元, 長度上限200個code point), 路徑不遮', async function() {
        let s = 'is not an array, state[success]'

        //遮憑證(網址帳密, 鍵值對, Bearer), 儲存路徑不遮(Q3)
        let c = 'error: connect postgres://u1:pw1234@db:5432/a failed password=abc123 Bearer tok.en.1 at C:\\Users\\x\\a.json'
        let m = (await callWithOutput(JSON.stringify(c))).match(/^output\[(.*)\] is not an array, state\[success\]$/)
        assert.strict.ok(m)
        for (let v of ['pw1234', 'abc123', 'tok.en.1']) {
            assert.strict.ok(!m[1].includes(v), m[1])
        }
        assert.strict.ok(m[1].includes('postgres://***@db:5432/a'), m[1])
        assert.strict.ok(m[1].endsWith('at C:\\Users\\x\\a.json'), m[1])

        //控制字元: 空白類(換行, U+2028)壓成一個空白, 其餘(C1, 雙向覆寫, 零寬)換成?, 不得外洩可使日誌斷行或隱藏內容之字元
        let t = 'a\u2028b\u202Ec\u0085d\r\ne\u200Bf\u0000g'
        let r = await callWithOutput(JSON.stringify(t))
        assert.strict.deepEqual(r, `output[a b?c?d e?f?g] ${s}`)

        //長度上限: 200個code point, 超過截斷並接...(不切開代理對)
        assert.strict.deepEqual(await callWithOutput(JSON.stringify('x'.repeat(300))), `output[${'x'.repeat(200)}...] ${s}`)
        assert.strict.deepEqual(await callWithOutput(JSON.stringify('😀'.repeat(250))), `output[${'😀'.repeat(200)}...] ${s}`)
        assert.strict.deepEqual(await callWithOutput(JSON.stringify('x'.repeat(200))), `output[${'x'.repeat(200)}] ${s}`)
    })

})


describe('fmtState', function() {

    //state來自外部程序輸出: 限制長度, 遮憑證(診斷輸出與遮罩 D3), 路徑不遮(Q3), 控制字元換成空白, 永不拋錯
    let fmtState = null

    before(async function() {
        fmtState = (await import('../src/fmtState.mjs')).default
    })

    it('長度上限200個字元(以code point計), 超過截斷並接...', function() {
        assert.strict.deepEqual(fmtState('a'.repeat(200)), 'a'.repeat(200))
        assert.strict.deepEqual(fmtState('a'.repeat(201)), 'a'.repeat(200) + '...')
        assert.strict.deepEqual(fmtState('a'.repeat(100000)), 'a'.repeat(200) + '...')
        assert.strict.deepEqual(fmtState('a'.repeat(199) + '😀' + 'b'), 'a'.repeat(199) + '😀...') //不切開代理對
        assert.strict.deepEqual(fmtState('中'.repeat(250)), '中'.repeat(200) + '...')
    })

    it('空白類(換行, Tab等)壓成一個空白並收斂, 頭尾空白去除; 其餘控制字元換成?(maskDiagCtrl)', function() {
        assert.strict.deepEqual(fmtState('  error: a\r\nb\tc\u001b[31md\u0000e  '), 'error: a b c?[31md?e')

        //多行state之可讀性: 各種換行與連續空白皆為一個空白
        assert.strict.deepEqual(fmtState('line1\nline2\r\n\r\nline3\t\tx\vy\fz\rw'), 'line1 line2 line3 x y z w')
        assert.strict.deepEqual(fmtState('\n\n  a  b  \n'), 'a b')
        assert.strict.deepEqual(fmtState(' \t\r\n '), '')
    })

    it('C1控制字元、雙向覆寫與隔離、零寬字元、BOM、U+2028與U+2029不外洩(診斷輸出與遮罩 maskDiagCtrl規則)', function() {
        let table = [
            ['a\u0085b', 'a?b'], //NEL(C1)
            ['a\u009Bb', 'a?b'], //CSI(C1)
            ['a\u0080b\u009Fc', 'a?b?c'], //C1之兩端
            ['a\u{202E}b', 'a?b'], //雙向覆寫(RLO)
            ['a\u{202A}b\u{202C}c\u{2066}d\u{2069}e', 'a?b?c?d?e'], //雙向覆寫與隔離之兩端
            ['a\u{200B}b\u{200C}c\u{200D}d\u{200E}e\u{200F}f', 'a?b?c?d?e?f'], //零寬與方向標記
            ['a\u{AD}b', 'a?b'], //軟連字號
            ['a\u{FEFF}b', 'a b'], //BOM(屬\s, 與空白類同為一個空白)
            ['a\u{2028}b\u{2029}c', 'a b c'], //行分隔與段分隔(屬\s)
            ['a\u007Fb', 'a?b'], //DEL
            ['a\u0001b\u001Fc', 'a?b?c'], //C0
            ['a\u{E0041}b', 'a?b'], //標籤字元(平面14, Cf)
            ['\u{202E}error', '?error'],
        ]
        for (let [v, expected] of table) {
            assert.strict.deepEqual(fmtState(v), expected, JSON.stringify(v))
        }
    })

    it('所有Cc、Cf、Zl、Zp字元皆不殘留於結果(逐一列舉全部碼位)', function() {
        let reBad = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
        let n = 0
        for (let cp = 0; cp <= 0x10FFFF; cp++) {
            if (cp >= 0xD800 && cp <= 0xDFFF) {
                continue
            }
            let c = String.fromCodePoint(cp)
            if (!reBad.test(c)) {
                continue
            }
            n++
            let r = fmtState(`a${c}b`)
            assert.strict.ok(!reBad.test(r), `U+${cp.toString(16).toUpperCase()} => ${JSON.stringify(r)}`)
            assert.strict.ok(/^a[ ?]b$/.test(r), `U+${cp.toString(16).toUpperCase()} => ${JSON.stringify(r)}`)
        }
        assert.strict.ok(n > 150, `n[${n}]`) //列舉到之字元數須合理(空集合即列舉壞了)
    })

    it('遮罩前先取前2000個字元(UTF-16碼元)為視窗, 其後之內容不計', function() {
        assert.strict.deepEqual(fmtState('x' + ' '.repeat(1998) + 'yz'), 'x y') //視窗恰含y(索引1999), 不含z
        assert.strict.deepEqual(fmtState('x' + ' '.repeat(1999) + 'yz'), 'x') //視窗止於空白
    })

    it('憑證跨越視窗(2000字元)之截點時整段遮罩, 不輸出其前段', function() {
        let k = 'k'.repeat(3000)
        assert.strict.deepEqual(fmtState(`error: postgres://u1:${k}@db:5432/a end`), 'error: postgres://***')
        assert.strict.deepEqual(fmtState(`error: password=${k} end`), 'error: password=***')
    })

    it('遮憑證不因其前後有控制字元或換行而失效', function() {
        let s = fmtState('error: password=\u{202E}abc123 and\nBearer\n\ttok.en.1 end')
        assert.strict.ok(!s.includes('abc123'), s)
        assert.strict.ok(!s.includes('tok.en.1'), s)
        assert.strict.deepEqual(s.includes('\n'), false)
        assert.strict.ok(s.startsWith('error: password=***'), s)
        assert.strict.ok(s.includes('Bearer ***'), s)
    })

    it('遮憑證(網址帳密, 鍵值對, Bearer), 儲存路徑不遮', function() {
        let s = fmtState('error: connect postgres://u1:pw1234@db:5432/a failed password=abc123 Bearer tok.en.1')
        assert.strict.ok(!s.includes('pw1234'), s)
        assert.strict.ok(!s.includes('abc123'), s)
        assert.strict.ok(!s.includes('tok.en.1'), s)
        assert.strict.ok(s.includes('postgres://***@db:5432/a'), s)
        let p = 'error: [Errno 2] No such file or directory: \'C:\\Users\\x\\AppData\\Local\\Temp\\_id_fpIn.json\''
        assert.strict.deepEqual(fmtState(p), p)
    })

    it('非字串之輸入不拋錯', function() {
        for (let v of [undefined, null, 0, 12, true, {}, [], () => {}, Symbol('x')]) {
            assert.strict.deepEqual(typeof fmtState(v), 'string')
        }
        assert.strict.deepEqual(fmtState(undefined), '')
        assert.strict.deepEqual(fmtState(null), '')
    })

})
