import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import { pathToFileURL } from 'url'
import { makeFakeBundle, sha256Of } from './tools/fakeBundle.mjs'
import { makeFakePkg } from './tools/fakePkg.mjs'
import spawnChild from './tools/child.mjs'


//規則帳本R-CANVAS-API-01之6d: 相對之cacheDir與mirror、環境變數W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE, 皆以呼叫當下之工作目錄與環境變數為準
//以假檔案組(不下載, 直接寫成快取與鏡像之版面)與假canvas驗證; 切換工作目錄與環境變數者一律在子行程內進行
describe(`settings taken at the time of the call`, function() {
    this.timeout(180000)

    let fdt = path.resolve('./test/_tmp/unit-callTime')
    let fb = null
    let seq = 0

    before(function() {
        if (process.platform !== 'win32') { //本套件之預建檔只有win32-x64, 夾具以System32之tar.exe建立
            this.skip()
        }
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(fdt, { recursive: true })
        fb = makeFakeBundle(path.join(fdt, 'bundle'))
    })

    after(function() {
        fs.rmSync(fdt, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
        try {
            fs.rmdirSync(path.resolve('./test/_tmp')) //尚有其他測試之暫存時非空, 略過
        }
        catch (err) {} // eslint-disable-line no-empty
    })

    //putBundle, 把假檔案組之各成員寫到fd/<組識別>/之下(opt.cacheDir之版面; W_BIN_CACHE與鏡像另有一層套件名)
    let putBundle = (fd) => {
        for (let m of fb.members) {
            let fp = path.join(fd, fb.bundleId, ...m.path.split('/'))
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            fs.writeFileSync(fp, m.bytes)
        }
    }

    //mkSite, 假套件根與兩個工作目錄: a有備妥之快取(cache、env)與鏡像(mir), b為空
    let mkSite = (tag) => {
        seq++
        let fd = path.join(fdt, `${tag}-${seq}`)
        let pkg = makeFakePkg(path.join(fd, 'pkg'), { manifest: fb.manifest })
        let a = path.join(fd, 'a')
        let b = path.join(fd, 'b')
        fs.mkdirSync(b, { recursive: true })
        putBundle(path.join(a, 'cache'))
        putBundle(path.join(a, 'env', 'w-canvas'))
        putBundle(path.join(a, 'mir', 'w-canvas'))
        return { fd, pkg, a, b, empty: path.join(fd, 'empty') }
    }

    //placed, 放置後之各檔是否皆為清單之內容
    let placed = (pkg) => {
        return fb.members.every((m) => {
            let fp = path.join(pkg.fdCanvas, ...m.path.split('/'))
            return fs.existsSync(fp) && sha256Of(fs.readFileSync(fp)) === m.sha256
        })
    }

    let envNone = { W_BIN_CACHE: undefined, W_BIN_MIRROR: undefined, W_BIN_OFFLINE: undefined }

    //run, 以a為工作目錄之子行程呼叫, 呼叫返回後立即依after改變; 對外fetch由子行程之守門擋下
    let run = async(s, cfg, env) => {
        let c = spawnChild({ mod: s.pkg.fpMod, draw: false, ...cfg }, { cwd: s.a, env: { ...envNone, ...env } })
        let r = await c.done
        assert.ok(r.result !== null && r.timedOut === false, `the child must report a result: ${r.out.slice(-600)}`)
        return r.result
    }

    //rows, 各設定之來源 × 呼叫後改變者(工作目錄、環境變數); opt與env為呼叫當下之設定
    //改前: 工作目錄與環境變數於等待之後才讀, 得到改變後之位置(E_OFFLINE_MISSING)
    let rows = [
        {
            name: 'a relative opt.cacheDir and the working folder',
            make: (s) => ({ opt: { cacheDir: 'cache' }, after: { cwd: s.b } }),
        },
        {
            name: 'a relative opt.mirror and the working folder',
            make: (s) => ({ opt: { cacheDir: s.empty, mirror: './mir' }, after: { cwd: s.b } }),
        },
        {
            name: 'a relative W_BIN_CACHE and the working folder',
            make: (s) => ({ env: { W_BIN_CACHE: 'env' }, after: { cwd: s.b } }),
        },
        {
            name: 'a relative W_BIN_MIRROR between white space and the working folder',
            make: (s) => ({ opt: { cacheDir: s.empty }, env: { W_BIN_MIRROR: '  mir ' }, after: { cwd: s.b } }),
        },
        {
            name: 'W_BIN_CACHE and a change of W_BIN_CACHE',
            make: (s) => ({ env: { W_BIN_CACHE: path.join(s.a, 'env') }, after: { env: { W_BIN_CACHE: path.join(s.b, 'env') } } }),
        },
        {
            name: 'W_BIN_CACHE and its removal',
            make: (s) => ({ env: { W_BIN_CACHE: path.join(s.a, 'env') }, after: { env: { W_BIN_CACHE: null } } }),
        },
        {
            name: 'W_BIN_MIRROR and its removal',
            make: (s) => ({ opt: { cacheDir: s.empty }, env: { W_BIN_MIRROR: path.join(s.a, 'mir') }, after: { env: { W_BIN_MIRROR: null } } }),
        },
        {
            name: 'the default location and a W_BIN_CACHE set afterwards',
            make: (s) => {
                putBundle(path.join(s.pkg.fdPkg, 'bin-cache'))
                return { after: { cwd: s.b, env: { W_BIN_CACHE: path.join(s.b, 'env') } } }
            },
        },
    ]
    for (let row of rows) {
        it(`should use the setting at the time of WCanvas(opt): ${row.name}`, async function() {
            let s = mkSite('at')
            let { opt = {}, env = {}, after = {} } = row.make(s)
            let r = await run(s, { opt: { platform: 'win32', arch: 'x64', offline: true, ...opt }, after }, env)
            assert.equal(r.ok, true, `${r.code}: ${r.message}`)
            assert.equal(r.cwd, after.cwd || s.a) //確實已切換
            assert.equal(placed(s.pkg), true)
            assert.deepEqual(fs.readdirSync(s.b), []) //改變後之位置未被使用
        })
    }

    //W_BIN_OFFLINE於呼叫後移除者, 該次呼叫仍為離線: 快取沒有即E_OFFLINE_MISSING, 不對外請求; 環境變數之名稱於Windows不分大小寫, 小寫者亦同
    for (let key of ['W_BIN_OFFLINE', 'w_bin_offline']) {
        it(`should stay offline when ${key} is removed after the call`, async function() {
            let s = mkSite('offline')
            let r = await run(s, { opt: { platform: 'win32', arch: 'x64', cacheDir: s.empty, maxAttempts: 1 }, after: { env: { [key]: null } } }, { [key]: '1' })
            assert.deepEqual([r.ok, r.code], [false, 'E_OFFLINE_MISSING'], r.message)
            assert.equal(placed(s.pkg), false)
        })
    }

    //WCanvas.ensureBins於呼叫當下即讀完工作目錄與環境變數(wsemi), 結果須與WCanvas(opt)一致
    for (let row of rows.filter((v) => /^a relative/.test(v.name))) {
        it(`should use the setting at the time of WCanvas.ensureBins(opt): ${row.name}`, async function() {
            let s = mkSite('ensure')
            let { opt = {}, env = {}, after = {} } = row.make(s)
            let r = await run(s, { call: 'ensureBins', opt: { offline: true, ...opt }, after }, env)
            assert.equal(r.ok, true, `${r.code}: ${r.message}`)
            assert.equal(r.cwd, s.b)
            assert.equal(path.isAbsolute(r.bins.canvas) && !r.bins.canvas.startsWith(s.b), true)
            assert.deepEqual(fs.readdirSync(s.b), [])
        })
    }

    //setupRec, 把假套件根之src/ensureBins.mjs換成只記錄所收opt之替身(記錄後即拋錯, 不取得、不下載); 回傳call: 呼叫一次而得該次之全部紀錄
    let setupRec = async() => {
        seq++
        let pkg = makeFakePkg(path.join(fdt, `rec-${seq}`), { manifest: fb.manifest })
        let key = `__wcanvasCallTime_${seq}`
        globalThis[key] = []
        fs.writeFileSync(path.join(pkg.fdPkg, 'src', 'ensureBins.mjs'), [
            `let rec = globalThis[${JSON.stringify(key)}]`,
            `export default (opt) => {`,
            `    rec.push(opt)`,
            `    throw Object.assign(new Error('stop'), { code: 'E_FWD_STOP' })`,
            `}`,
            ``,
        ].join('\n'))
        let W = (await import(pathToFileURL(pkg.fpMod).href)).default
        let rec = globalThis[key]
        delete globalThis[key] //替身已於載入時持有同一陣列之參照
        return async(o) => {
            rec.length = 0
            let code = await W({ platform: 'win32', arch: 'x64', ...o }).then(() => null, (err) => err.code)
            assert.equal(code, 'E_FWD_STOP')
            return [...rec]
        }
    }

    //相對路徑轉絕對; 絕對路徑、網址與不合檢測之值原樣(由fsEnsureBins判定, 不因先轉換而放行: 孤立代理碼元所在之段與..相消後即看不出; Windows之名稱則由其以消去..後之結果判定, 轉換前後相同)
    it(`should hand over a relative cacheDir and mirror as absolute paths, and every other value as given`, async function() {
        let call = await setupRec()
        let abs = path.join(fdt, 'x', '..', 'y')
        let same = [abs, '', ' ', '\t', '\u{3000}', 5, true, {}, 'a\0b'] //兩鍵皆原樣者
        let lone = String.fromCharCode(0xd800)
        let cases = {
            cacheDir: [
                ['cache', path.resolve('cache')],
                ['./p/../q', path.resolve('q')],
                [' lead', path.resolve(' lead')], //首尾空白為名稱之一部分
                ['con/../x', path.resolve('x')],
                ...[...same, 'con', './con', 'a.', 'nul/a', 'a?b', lone, `${lone}/../x`].map((v) => [v, v]),
            ],
            mirror: [
                ['mir', path.resolve('mir')],
                ['./p/../q', path.resolve('q')],
                ['con/../x', path.resolve('x')], //鏡像只供讀取, 不檢查Windows之名稱
                ...[...same, 'https://127.0.0.1/a/../b', ' https://127.0.0.1/a', 'ftp://127.0.0.1/a', 'HTTP://127.0.0.1'].map((v) => [v, v]),
            ],
        }
        let n = 0
        for (let [k, list] of Object.entries(cases)) {
            for (let [i, [v, want]] of list.entries()) {
                let rec = await call({ [k]: v })
                assert.equal(rec.length, 2, `${k}[${i}]`) //先檢一次, 正式一次
                assert.ok(rec.every((f) => Object.is(f[k], want)), `${k}[${i}]`)
                n++
            }
        }
        assert.equal(n, 36)
    })

    //環境變數: 正式之呼叫收到快照(其後之改變不反映), 先檢不涉及環境變數({}); W_BIN_CACHE與W_BIN_MIRROR去首尾空白後同上轉換
    it(`should hand over a snapshot of the environment variables with W_BIN_CACHE and W_BIN_MIRROR as absolute paths`, async function() {
        let call = await setupRec()
        let keys = ['W_BIN_CACHE', 'W_BIN_MIRROR', 'W_BIN_OFFLINE', 'W_CANVAS_TEST_OTHER']
        let old = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
        let set = (vars) => {
            for (let k of keys) {
                delete process.env[k]
                if (vars[k] !== undefined) {
                    process.env[k] = vars[k]
                }
            }
        }
        try {
            set({ W_BIN_CACHE: ' env ', W_BIN_MIRROR: 'mir', W_BIN_OFFLINE: '1', W_CANVAS_TEST_OTHER: 'rel' })
            let [chk, run] = await call({ cacheDir: null, offline: true })
            assert.deepEqual(chk.env, {})
            set({ W_BIN_CACHE: 'later', W_BIN_OFFLINE: '0' })
            assert.deepEqual(keys.map((k) => run.env[k]), [path.resolve('env'), path.resolve('mir'), '1', 'rel']) //他鍵原樣
            assert.equal(Object.keys(run.env).length >= Object.keys(process.env).length, true) //含其餘環境變數(SystemRoot等供解壓)
            let roots = Object.keys(run.env).filter((k) => k.toLowerCase() === 'systemroot') //名稱之大小寫依啟動本行程之程式而異(SystemRoot、SYSTEMROOT)
            assert.deepEqual([roots.length, run.env[roots[0]]], [1, process.env.SystemRoot])

            //未設者不加入; 網址與不合檢測者只去首尾空白
            for (let [vars, want] of [
                [{}, [undefined, undefined]],
                [{ W_BIN_CACHE: ' ', W_BIN_MIRROR: ' ' }, ['', '']],
                [{ W_BIN_CACHE: './con', W_BIN_MIRROR: ' https://127.0.0.1/a ' }, ['./con', 'https://127.0.0.1/a']],
                [{ W_BIN_CACHE: path.join(fdt, 'e'), W_BIN_MIRROR: path.join(fdt, 'm') }, [path.join(fdt, 'e'), path.join(fdt, 'm')]],
            ]) {
                set(vars)
                let rec = await call({})
                assert.equal(rec.length, 1) //嚴格鍵皆未給: 不先檢
                assert.deepEqual([rec[0].env.W_BIN_CACHE, rec[0].env.W_BIN_MIRROR], want)
                assert.equal(Object.hasOwn(rec[0].env, 'W_BIN_CACHE'), want[0] !== undefined)
            }
        }
        finally {
            set(old)
        }
    })

})
