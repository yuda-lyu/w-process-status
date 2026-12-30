import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import { mock } from 'node:test'
import cleanFiles from '../src/cleanFiles.mjs'


//cleanFiles(內部函數): 清除交換用暫存檔, 執行檔未確定結束者另於背景定時清除至期限(R-PS-LIST-01 規則7), 以假時鐘驗其間隔與期限
describe('cleanFiles', function() {

    let fdt = './test/_tmp/unit-cleanFiles'
    let fpA = path.resolve(fdt, 'a.json')
    let fpB = path.resolve(fdt, 'b.json')

    beforeEach(function() {
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(fdt, { recursive: true })
        fs.writeFileSync(fpA, '1')
        fs.writeFileSync(fpB, '2')
        mock.timers.enable({ apis: ['setInterval'] })
    })

    afterEach(function() {
        mock.timers.reset()
        fs.rmSync(fdt, { recursive: true, force: true })
    })

    it('立即刪除全部之檔; 執行檔已結束者不再於背景清除', function() {
        cleanFiles([fpA, fpB], true)
        assert.deepEqual(fs.readdirSync(fdt), [])
        fs.writeFileSync(fpB, '3')
        mock.timers.tick(60000)
        assert.deepEqual(fs.readdirSync(fdt), ['b.json'])
    })

    it('執行檔未確定結束者: 立即刪除一次, 其後每0.5秒再刪, 至30秒為止', function() {
        cleanFiles([fpA, fpB], false)
        assert.deepEqual(fs.readdirSync(fdt), [])

        //落定後才寫出者於下一次清除
        fs.writeFileSync(fpA, '3')
        fs.writeFileSync(fpB, '3')
        mock.timers.tick(499)
        assert.deepEqual(fs.readdirSync(fdt), ['a.json', 'b.json'])
        mock.timers.tick(1)
        assert.deepEqual(fs.readdirSync(fdt), [])

        //期限內(第30秒)之最後一次仍清除
        mock.timers.tick(29000)
        fs.writeFileSync(fpB, '4')
        mock.timers.tick(500)
        assert.deepEqual(fs.readdirSync(fdt), [])

        //期限後不再清除
        fs.writeFileSync(fpB, '5')
        mock.timers.tick(60000)
        assert.deepEqual(fs.readdirSync(fdt), ['b.json'])
    })

    it('檔案不存在或無法刪除時不拋錯, 其餘之檔照常清除', function() {
        let fdSub = path.resolve(fdt, 'sub') //資料夾不可當檔案刪除
        fs.mkdirSync(fdSub)
        cleanFiles([path.resolve(fdt, 'none.json'), fdSub, fpA], false)
        mock.timers.tick(500)
        assert.deepEqual(fs.readdirSync(fdt), ['b.json', 'sub'])
    })

})
