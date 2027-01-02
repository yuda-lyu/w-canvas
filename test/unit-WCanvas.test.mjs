import fs from 'fs'
import path from 'path'
import http from 'http'
import assert from 'assert'
import Module from 'module'
import { Readable } from 'stream'
import { pathToFileURL } from 'url'
import { makeFakeBundle, sha256Of } from './tools/fakeBundle.mjs'
import { makeFakePkg } from './tools/fakePkg.mjs'
import { pinnedVersion } from './tools/pinned.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import placeBins from '../src/placeBins.mjs'


//以假檔案組(3檔, tar.gz經System32之tar.exe建立, 本機HTTP伺服器扮GitHub版本標籤之資產網址)與假canvas(不載入原生模組)驗證WCanvas之流程、放置與錯誤碼, 不連外網, 全在行程內
//真實預建檔(全組)與真實載入canvas見api-WCanvas.test.mjs
//假檔案組之清單版本與假canvas之版本預設皆為釘選之canvas版本(package.json之optionalDependencies.canvas, 見tools/pinned.mjs), 測試內不寫死版本; verOther為「已安裝而與清單不同版」之假版本(E_VERSION之案)
describe(`WCanvas (fake bundle)`, function() {
    this.timeout(180000)

    let port = 0 //由系統配發(before內取得), 同機並行時不互撞
    let fdt = path.resolve('./test/_tmp/unit-WCanvas')
    let fb = null
    let server = null
    let hits = []
    let fetched = []
    let fetchOrig = globalThis.fetch
    let seq = 0
    let urlPath = null
    let verPinned = pinnedVersion()
    let verOther = '3.1.0' //與釘選版本不同之假版本(before內斷言其確實不同)
    let ownBefore = null

    //onWin, 本套件之預建檔只有win32-x64, 夾具以System32之tar.exe建立
    let onWin = process.platform === 'win32'

    //fetch守門: 只放行GitHub版本標籤資產網址(改指本機伺服器)與本機網址, 其餘(外網)一律拋錯; 記錄被請求之網址
    let fetchGate = (input, init) => {
        let u = String((input && input.url) || input)
        fetched.push(u)
        if (u.startsWith('https://github.com/')) {
            return fetchOrig(u.replace('https://github.com', `http://127.0.0.1:${port}`), init)
        }
        if (u.startsWith(`http://127.0.0.1:${port}/`)) {
            return fetchOrig(u, init)
        }
        throw new Error(`unexpected network access in test: ${u}`)
    }

    before(async function() {
        if (!onWin) {
            this.skip()
        }
        ownBefore = ownCanvas()
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.mkdirSync(fdt, { recursive: true })
        assert.strict.notEqual(verOther, verPinned, 'verOther must differ from the pinned version')
        fb = makeFakeBundle(path.join(fdt, 'bundle'))
        urlPath = new URL(fb.urlAsset).pathname //本機伺服器服務清單所載資產網址之路徑(fetch守門僅改寫主機)
        server = http.createServer((req, res) => {
            hits.push(req.url)
            if (req.url !== urlPath) {
                res.writeHead(404)
                res.end()
                return
            }
            res.writeHead(200, { 'content-length': String(fb.tgz.length) })
            res.end(fb.tgz)
        })
        await new Promise((resolve, reject) => {
            server.once('error', reject)
            server.listen(0, '127.0.0.1', resolve)
        })
        port = server.address().port
        globalThis.fetch = fetchGate
    })

    after(async function() {
        globalThis.fetch = fetchOrig
        if (server) {
            await new Promise((resolve) => {
                server.close(resolve)
            })
        }
        fs.rmSync(fdt, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
        try {
            fs.rmdirSync(path.resolve('./test/_tmp')) //尚有其他測試之暫存時非空, 略過
        }
        catch (err) {} // eslint-disable-line no-empty
        assert.strict.deepStrictEqual(ownCanvas(), ownBefore, 'the tests must not write into the canvas package of this repo')
    })

    beforeEach(function() {
        hits.length = 0
        fetched.length = 0
    })

    //setup, 建假套件根並匯入其src/WCanvas.mjs(各假套件根之模組實例互相獨立); 回傳{ pkg, W, base, call }
    //base為每次呼叫之基本選項: 明指win32-x64(不隨本機)、快取在假套件根內、不用環境變數之鏡像與離線
    let setup = async(tag, opt = {}) => {
        seq++
        let fdPkg = path.join(fdt, `${tag}-${seq}`)
        let pkg = makeFakePkg(fdPkg, { manifest: fb.manifest, ...opt })
        let W = (await import(pathToFileURL(pkg.fpMod).href)).default
        let base = { platform: 'win32', arch: 'x64', cacheDir: path.join(fdPkg, 'cache'), mirror: '', offline: false }
        let evs = []
        let call = (o = {}) => {
            return W({ ...base, onTrace: (e) => evs.push(e), ...o })
        }
        return { pkg, W, base, call, evs }
    }

    let catchErr = async(fun) => {
        try {
            await fun()
        }
        catch (err) {
            return err
        }
        return null
    }

    let typesOf = (evs) => evs.map((e) => e.type)
    let countOf = (evs, type) => evs.filter((e) => e.type === type).length

    //hashesOf, 資料夾內各一般檔之sha256
    let hashesOf = (fd) => {
        let r = {}
        for (let n of fs.readdirSync(fd).sort()) {
            r[n] = sha256Of(fs.readFileSync(path.join(fd, n)))
        }
        return r
    }
    let want = () => {
        let r = {}
        for (let m of fb.members) {
            r[path.posix.basename(m.path)] = m.sha256
        }
        return r
    }

    //leaksOf, 自建錯誤之訊息中不得出現之內容(輸入參數之檢測機制V20: 訊息不帶路徑、sha256與原生錯誤之message, 其值改由結構欄位提供): 夾具根(含其下之暫存夾、快取與假套件)、磁碟機代號路徑、64位十六進位字串; 回傳命中之種類(不含命中之值)
    let leaksOf = (msg) => {
        let r = []
        let low = String(msg).toLowerCase()
        for (let s of [fdt, fdt.replace(/\\/g, '/')]) {
            if (low.includes(s.toLowerCase())) {
                r.push('fixture folder')
            }
        }
        if (/[a-z]:[\\/]/i.test(String(msg))) {
            r.push('drive path')
        }
        if (/[0-9a-f]{64}/i.test(String(msg))) {
            r.push('sha256')
        }
        return [...new Set(r)]
    }

    //withEnv, 暫時設定環境變數(值為undefined代表刪除), 結束後還原
    let withEnv = async(vars, fun) => {
        let old = {}
        for (let k of Object.keys(vars)) {
            old[k] = process.env[k]
            if (vars[k] === undefined) {
                delete process.env[k]
            }
            else {
                process.env[k] = vars[k]
            }
        }
        try {
            return await fun()
        }
        finally {
            for (let k of Object.keys(vars)) {
                if (old[k] === undefined) {
                    delete process.env[k]
                }
                else {
                    process.env[k] = old[k]
                }
            }
        }
    }

    //withoutCanvas, 執行fun(含其非同步段)期間使canvas套件解析不到: 假套件根位於本套件之內, 只不建node_modules/canvas者會往上層解析到本套件自己之canvas並寫入其build/Release
    let withoutCanvas = async(fun) => {
        let orig = Module._resolveFilename
        Module._resolveFilename = function(request, ...rest) {
            if (request === 'canvas/package.json' || request === 'canvas') {
                let e = new Error(`Cannot find module '${request}'`)
                e.code = 'MODULE_NOT_FOUND'
                throw e
            }
            return orig.call(this, request, ...rest)
        }
        try {
            return await fun()
        }
        finally {
            Module._resolveFilename = orig
        }
    }

    //ownCanvas, 本套件自己之node_modules/canvas/build/Release之內容(檔名與大小; 不存在為null): 各案不得寫入, 於after比對
    let ownCanvas = () => {
        let fd = path.resolve('./node_modules/canvas/build/Release')
        if (!fs.existsSync(fd)) {
            return null
        }
        return fs.readdirSync(fd).sort().map((n) => [n, fs.statSync(path.join(fd, n)).size])
    }

    describe(`opt checks (input-check spec K3, V4, V5, V7)`, function() {

        //K3、V4: opt為undefined或null視為未給({}), 取預設; 預設之快取在假套件根(不隨環境變數), 以環境變數指向假套件根內之快取並移除鏡像與離線; 其餘非一般物件者拒收, 見下一個describe
        it(`should treat an opt that is undefined or null as not given ({}) and not warn`, async function() {
            let t = await setup('optSelf')
            let warns = []
            let warnOrig = console.warn
            console.warn = (m) => {
                warns.push(m)
            }
            try {
                await withEnv({ W_BIN_CACHE: path.join(t.pkg.fdPkg, 'envcache'), W_BIN_MIRROR: undefined, W_BIN_OFFLINE: undefined }, async() => {
                    for (let v of [undefined, null]) {
                        let C = await t.W(v)
                        assert.strict.equal(C.stub, true, String(v))
                    }

                    //WCanvas.ensureBins之opt為undefined、null或未給亦視為{}(取預設, 此處經環境變數W_BIN_CACHE自上面已備妥之快取取得; 轉傳物件為空物件而非undefined)
                    for (let [name, run] of [['undefined', () => t.W.ensureBins(undefined)], ['null', () => t.W.ensureBins(null)], ['no argument', () => t.W.ensureBins()]]) {
                        let bins = await run()
                        assert.strict.equal(bins.canvas, path.join(t.pkg.fdPkg, 'envcache', 'w-canvas', fb.bundleId), `ensureBins with ${name}`)
                    }
                })
            }
            finally {
                console.warn = warnOrig
            }
            assert.strict.deepStrictEqual(warns, [])
            assert.strict.equal(hits.length, 1) //首次下載一次, 之後自快取(W_BIN_CACHE之<套件>/<組識別>/)
            assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'envcache', 'w-canvas', fb.bundleId, 'build', 'Release', 'canvas.node')), true)
        })

        //K3、V5: 本函數自用之鍵(debug、funLog、platform、arch)給了而非預期者視為未給, 取預設; 只在debug為true時警告, 警告不含傳入之值, 同一原因每個行程只警告一次
        it(`should use the defaults for unexpected values of platform, arch, debug and funLog, and warn only when debug is true, without the given values, once per reason`, async function() {
            let t = await setup('optKeys')
            let logs = []
            let funLog = (m) => {
                logs.push(m)
            }
            let C = await t.call({ debug: true, funLog, platform: 123456, arch: '', cacheDir: t.base.cacheDir })
            assert.strict.equal(C.stub, true) //platform與arch取預設(本機為win32-x64)
            assert.strict.deepStrictEqual(logs.map((m) => /opt\.(\w+)/.exec(m)[1]).sort(), ['arch', 'platform'])
            assert.strict.equal(logs.every((m) => m.startsWith('[w-canvas WCanvas]')), true)
            assert.strict.equal(logs.some((m) => m.includes('123456')), false) //警告不含傳入之值

            //同一原因不重複警告
            await t.call({ debug: true, funLog, platform: 123456, arch: '' })
            assert.strict.equal(logs.length, 2)

            //debug非布林視為false: 不警告; funLog非函數視為未給: 改用console.warn
            await t.call({ debug: 'yes', funLog, platform: 654321 })
            assert.strict.equal(logs.length, 2)
            let warns = []
            let warnOrig = console.warn
            console.warn = (m) => {
                warns.push(m)
            }
            try {
                await t.call({ debug: true, funLog: 'x' })
            }
            finally {
                console.warn = warnOrig
            }
            assert.strict.deepStrictEqual(warns.length, 1) //funLog非函數視為未給, 警告改由console.warn輸出
            assert.strict.equal(warns[0].includes('opt.funLog'), true)
        })

        //V7: 未宣告之鍵忽略; 轉傳之回呼型(onProgress、onTrace)給了而非函數視為未給(K3), 函數則轉傳(fetch為安全相關之K3例外, 給了而非函數不視為未給, 見fetch之案)
        it(`should ignore undeclared keys, ignore non-function callbacks and forward the function callbacks to fsEnsureBins`, async function() {
            let t = await setup('optFwd')
            let prog = []
            let fet = []
            let C = await t.W({
                ...t.base,
                foo: 1,
                names: 'not-a-bundle', //不轉傳: 本函數固定只取組canvas
                pkgRoot: path.join(fdt, 'elsewhere'), //不轉傳: 套件根固定為本套件根
                floatingManifestUrl: 'https://raw.githubusercontent.com/x/y/master/bin/manifest.json',
                onTrace: 'x',
                fetch: (u, init) => {
                    fet.push(String(u))
                    return globalThis.fetch(u, init)
                },
                onProgress: (e) => {
                    prog.push(e.step)
                },
            })
            assert.strict.equal(C.stub, true)
            assert.strict.deepStrictEqual(fet, [fb.urlAsset])
            assert.strict.equal(prog.includes('download') && prog.includes('ready'), true, prog.join())
            let C2 = await t.W({ ...t.base, onProgress: 5, onTrace: {} }) //非函數之回呼視為未給, 且快取已有, 不連網
            assert.strict.equal(C2.stub, true)
        })

        //轉傳之非回呼鍵由wsemi之fsEnsureBins檢測: 型別不符為E_ARG(不靜默改用預設: offline給了字串而被忽略會使離線部署誤連網)
        it(`should leave the checks of the forwarded non-callback keys to fsEnsureBins (E_ARG), never silently going online`, async function() {
            let t = await setup('optArg')
            let err = await catchErr(() => t.call({ offline: 'yes' }))
            assert.strict.equal(err && err.code, 'E_ARG', err && err.message)
            assert.strict.deepStrictEqual(hits, [])
            assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
        })

        //setupRec, 建假套件根並把其src/ensureBins.mjs換成只記錄轉傳opt之替身(記錄後即拋E_FWD_STOP, 不取得、不下載、不連網), 用以觀察WCanvas轉傳給wsemi之fsEnsureBins之opt; 回傳{ fwds, call }
        let setupRec = async(tag) => {
            seq++
            let fdPkg = path.join(fdt, `${tag}-${seq}`)
            let pkg = makeFakePkg(fdPkg, { manifest: fb.manifest })
            let key = `__wcanvasFwd_${tag}_${seq}`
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
            let fwds = globalThis[key]
            delete globalThis[key] //替身已於載入時持有同一陣列之參照
            let call = async(o = {}) => {
                let err = await catchErr(() => W({ platform: 'win32', arch: 'x64', ...o }))
                assert.ok(err && err.code === 'E_FWD_STOP', `the recording stub must be reached and stop the flow (no download)`) //固定訊息, 不內插錯誤
                return fwds[fwds.length - 1]
            }
            return { fwds, call, W }
        }

        //opt.cacheDir給了即原樣轉傳(''不另做轉換; wsemi之fsEnsureBins對給了而無效之cacheDir回E_ARG, ''屬無效; dspec輸入參數之檢測機制: 寫入目標之路徑opt給了而無效即拒), 規則帳本R-CANVAS-API-01之6
        it(`should forward opt.cacheDir '' as is to fsEnsureBins (no special case in w-canvas)`, async function() {
            let t = await setupRec('cacheEmpty')
            let f = await t.call({ cacheDir: '' })
            assert.ok(Object.prototype.hasOwnProperty.call(f, 'cacheDir') && f.cacheDir === '', `cacheDir '' must be forwarded as is`)
            assert.strict.equal(f.names, 'canvas')
        })

        //opt.cacheDir之其他給法照舊轉傳(undefined、null為未給不轉傳; 有效路徑與其他字串原樣轉傳; 非字串原樣轉傳由wsemi拒, 不在本套件另判)
        it(`should keep forwarding the other forms of opt.cacheDir unchanged (undefined and null not given, a path and invalid values as is)`, async function() {
            let t = await setupRec('cacheForm')
            let has = (f) => Object.prototype.hasOwnProperty.call(f, 'cacheDir')
            assert.ok(!has(await t.call({})), `cacheDir absent must not be forwarded`)
            assert.ok(!has(await t.call({ cacheDir: undefined })), `cacheDir undefined must not be forwarded`)
            assert.ok(!has(await t.call({ cacheDir: null })), `cacheDir null must not be forwarded`)
            let fd = path.join(fdt, 'some-cache')
            let f1 = await t.call({ cacheDir: fd })
            assert.ok(has(f1) && f1.cacheDir === fd, `a path must be forwarded as is`)
            let f2 = await t.call({ cacheDir: ' ' })
            assert.ok(has(f2) && f2.cacheDir === ' ', `a blank string must be forwarded as is (checked by fsEnsureBins)`)
            let f3 = await t.call({ cacheDir: 123 })
            assert.ok(has(f3) && f3.cacheDir === 123, `a non-string must be forwarded as is (checked by fsEnsureBins)`)
        })

        //同一轉傳迴圈內各鍵之''一律原樣轉傳: mirror之''為不使用鏡像; cacheDir、maxAttempts、totalMs之''由wsemi檢測
        it(`should forward '' of every forwarded key as is (mirror '' means no mirror)`, async function() {
            let t = await setupRec('keysEmpty')
            let f = await t.call({ cacheDir: '', mirror: '', maxAttempts: '', totalMs: '' })
            assert.ok(f.cacheDir === '', `cacheDir '' must be forwarded as is`)
            assert.ok(f.mirror === '', `mirror '' must be forwarded as is`)
            assert.ok(f.maxAttempts === '', `maxAttempts '' must be forwarded as is`)
            assert.ok(f.totalMs === '', `totalMs '' must be forwarded as is`)
        })

        //端對端(真實之fsEnsureBins與本機假伺服器): cacheDir未給(undefined、null)時, 無環境變數用預設位置(套件根之bin-cache/), 有W_BIN_CACHE用其資料夾
        it(`should reach the default cache location (or W_BIN_CACHE) with opt.cacheDir undefined or null end to end`, async function() {
            let envOrig = process.env.W_BIN_CACHE
            try {
                delete process.env.W_BIN_CACHE
                let t = await setup('cacheDefault')
                let C = await t.W({ platform: 'win32', arch: 'x64', cacheDir: undefined, mirror: '', offline: false })
                assert.strict.equal(C.stub, true)
                assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'bin-cache', fb.bundleId)), true) //預設位置

                let fdEnv = path.join(fdt, 'cacheEnv-dir')
                process.env.W_BIN_CACHE = fdEnv
                let t2 = await setup('cacheEnv')
                let C2 = await t2.W({ platform: 'win32', arch: 'x64', cacheDir: null, mirror: '', offline: false })
                assert.strict.equal(C2.stub, true)
                assert.strict.equal(fs.existsSync(path.join(t2.pkg.fdPkg, 'bin-cache')), false) //改走環境變數, 不落預設位置
                assert.strict.equal(fs.readdirSync(fdEnv).length > 0, true)
            }
            finally {
                if (envOrig === undefined) {
                    delete process.env.W_BIN_CACHE
                }
                else {
                    process.env.W_BIN_CACHE = envOrig
                }
            }
        })

        //端對端(真實之fsEnsureBins): cacheDir ''給了而無效, WCanvas與WCanvas.ensureBins皆於入口得wsemi之E_ARG(同碼同訊息), 不連網(fetch與假伺服器皆0次)、不建快取夾、不放置; 有無W_BIN_CACHE皆同(不改走環境變數或預設位置), 規則帳本R-CANVAS-API-01之6
        it(`should reject opt.cacheDir '' with E_ARG of fsEnsureBins at the entrance, the same for WCanvas and WCanvas.ensureBins, with or without W_BIN_CACHE`, async function() {
            let envOrig = process.env.W_BIN_CACHE
            try {
                let fdEnv = path.join(fdt, 'cacheEmptyArg-env')
                for (let env of [undefined, fdEnv]) {
                    if (env === undefined) {
                        delete process.env.W_BIN_CACHE
                    }
                    else {
                        process.env.W_BIN_CACHE = env
                    }
                    let t = await setup('cacheEmptyArg')
                    hits.length = 0
                    fetched.length = 0
                    let errW = await catchErr(() => t.W({ platform: 'win32', arch: 'x64', cacheDir: '', mirror: '', offline: false }))
                    let errE = await catchErr(() => t.W.ensureBins({ cacheDir: '', mirror: '', offline: false }))
                    for (let [name, err] of [['WCanvas', errW], ['WCanvas.ensureBins', errE]]) {
                        assert.ok(err !== null, `${name} must reject cacheDir ''`)
                        assert.strict.equal(err.code, 'E_ARG', `${name}: code`)
                        assert.strict.equal(err.step, 'argument', `${name}: step`)
                        assert.ok(err.message.startsWith('fsEnsureBins: invalid opt.cacheDir:'), `${name}: the message must be the opt.cacheDir message of fsEnsureBins`)
                    }
                    assert.strict.equal(errW.message, errE.message) //兩入口一致
                    assert.strict.deepStrictEqual(fetched, []) //入口即拒: 不連網
                    assert.strict.deepStrictEqual(hits, [])
                    assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'bin-cache')), false) //不改走預設位置
                    assert.strict.equal(fs.existsSync(fdEnv), false) //不改走環境變數
                    assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false) //不放置
                }
            }
            finally {
                if (envOrig === undefined) {
                    delete process.env.W_BIN_CACHE
                }
                else {
                    process.env.W_BIN_CACHE = envOrig
                }
            }
        })

        //opt之讀取經wsemi之getOptReader: 以下各案釘住其語意; 警告之去重表為行程內共用(wsemi), 各案先重設
        describe(`reading by getOptReader (V4, V5, V11, K3, K9)`, function() {

            beforeEach(function() {
                getOptReader.resetWarned()
            })

            //defGetter, 於o定義讀取時呼叫fn之自有存取器屬性(可列舉)
            let defGetter = (o, k, fn) => {
                Object.defineProperty(o, k, {
                    get: fn,
                    enumerable: true,
                })
            }

            //withWarns, 記錄執行期間之console.warn
            let withWarns = async(fun) => {
                let warns = []
                let warnOrig = console.warn
                console.warn = (m) => {
                    warns.push(m)
                }
                try {
                    await fun()
                }
                finally {
                    console.warn = warnOrig
                }
                return warns
            }

            //V4(含K3例外之鍵之入口拒收): opt給了而非一般物件(類別實例、函數、Map、原型非Object.prototype者)時reject E_ARG, 其鍵(含debug)不被讀取, 不警告(此處之全形式矩陣見describe `opt that is not a plain object`)
            it(`should reject an opt that is a class instance, a function, a Map or an object with a foreign prototype (its keys are not read, no warning)`, async function() {
                let t = await setup('optForms')
                class Opts {
                    constructor() {
                        this.platform = 'linux'
                        this.arch = 'arm64'
                        this.debug = true
                    }
                }
                let fn = Object.assign(() => {}, { platform: 'linux', arch: 'arm64', debug: true })
                let forms = [new Opts(), fn, new Map([['platform', 'linux']]), Object.create({ platform: 'linux', arch: 'arm64', debug: true })]
                let warns = await withWarns(async() => {
                    await withEnv({ W_BIN_CACHE: path.join(t.pkg.fdPkg, 'envcache'), W_BIN_MIRROR: undefined, W_BIN_OFFLINE: undefined }, async() => {
                        for (let v of forms) {
                            let err = await catchErr(() => t.W(v))
                            assert.ok(err !== null && err.code === 'E_ARG', `this opt must be rejected with E_ARG: ${err && err.code}`)
                        }
                    })
                })
                assert.strict.deepStrictEqual(warns, [])
                assert.strict.deepStrictEqual(hits, [])
            })

            //K3、V5、K9: platform、arch給了而非非空字串者取預設, debug為true時以固定詞彙警告(不含傳入之值), 交funLog(msg, { fn, reason, key }), 同一鍵每個行程一次
            it(`should warn with fixed wording and without the given value, through funLog(msg, info), once per key per process`, async function() {
                let t = await setup('optWarn')
                let logs = []
                let infos = []
                let funLog = (m, info) => {
                    logs.push(m)
                    infos.push(info)
                }
                let secret = { toString: () => 'SECRET-VALUE' }
                for (let v of [123456, '', {}, [], true, false, 0, NaN, secret]) {
                    await t.call({ debug: true, funLog, platform: v, arch: v })
                }
                assert.strict.deepStrictEqual(logs, [
                    `[w-canvas WCanvas] invalid opt.platform: must be a non-empty string, using default ${process.platform}`,
                    `[w-canvas WCanvas] invalid opt.arch: must be a non-empty string, using default ${process.arch}`,
                ])
                assert.strict.deepStrictEqual(infos.map((v) => ({ ...v })), [
                    { fn: 'w-canvas WCanvas', reason: 'invalid', key: 'platform' },
                    { fn: 'w-canvas WCanvas', reason: 'invalid', key: 'arch' },
                ])
                assert.ok(logs.every((m) => !m.includes('SECRET')), `the warnings must not carry the given value`)
            })

            //V5: debug須恰為true才警告(非布林視為false), 無效值不論debug皆取預設
            it(`should not warn unless debug is exactly true, and still use the defaults`, async function() {
                let t = await setup('optDebug')
                let logs = []
                let funLog = (m) => {
                    logs.push(m)
                }
                for (let d of ['true', 1, 'yes', {}, [], false, null, undefined, 0]) {
                    let C = await t.call({ debug: d, funLog, platform: 123456, arch: '', onProgress: 5 })
                    assert.strict.equal(C.stub, true)
                }
                assert.strict.deepStrictEqual(logs, [])
            })

            //K3: 回呼型鍵(onProgress、onTrace)給了而非函數視為未給(不轉傳), debug為true時警告; fetch為安全相關之K3例外(§10.5): 給了而非函數不視為未給, 原值轉傳(由fsEnsureBins拒收), 本層不警告; funLog給了而非函數視為未給, 警告改由console.warn輸出
            it(`should warn for a callback key given as a non-function (not forwarded) and for a non-function funLog (console.warn), when debug is true, and forward a non-function fetch as given without a warning`, async function() {
                let t = await setupRec('optCb')
                let logs = []
                let f = await t.call({ debug: true, funLog: (m) => logs.push(m), fetch: 'x', onProgress: 5, onTrace: {} })
                for (let k of ['onProgress', 'onTrace']) {
                    assert.ok(!Object.prototype.hasOwnProperty.call(f, k), `${k} must not be forwarded`)
                }
                assert.ok(Object.prototype.hasOwnProperty.call(f, 'fetch') && f.fetch === 'x', `a non-function fetch must be forwarded as given`)
                assert.strict.deepStrictEqual(logs, [
                    `[w-canvas WCanvas] invalid opt.onProgress: must be a function, using default (not set)`,
                    `[w-canvas WCanvas] invalid opt.onTrace: must be a function, using default (not set)`,
                ])
                getOptReader.resetWarned()
                let warns = await withWarns(async() => {
                    await t.call({ debug: true, funLog: 'x' })
                })
                assert.strict.deepStrictEqual(warns, [`[w-canvas WCanvas] invalid opt.funLog: must be a function, using default console.warn`])
            })

            //V11、K3: 每鍵只讀一次(含onTrace: 事件通知與轉傳共用同一次讀取); 讀取拋錯之一般鍵(含回呼型)視為未給取預設, debug為true時警告
            it(`should read each key once, and treat an unreadable general key or callback as not given`, async function() {
                let t = await setupRec('optGetter')
                let reads = {}
                let values = { debug: true, funLog: () => {}, platform: 'win32', arch: 'x64', cacheDir: 'c', mirror: '', offline: false, fetch: () => {}, onProgress: () => {}, onTrace: () => {}, maxAttempts: 3, retryDelayMs: 1, stallMs: 1000, totalMs: 1000 }
                let o = {}
                for (let k of Object.keys(values)) {
                    defGetter(o, k, () => {
                        reads[k] = (reads[k] || 0) + 1
                        return values[k]
                    })
                }
                let err = await catchErr(() => t.W(o))
                assert.ok(err && err.code === 'E_FWD_STOP', `the recording stub must be reached`)
                assert.strict.deepStrictEqual(reads, Object.fromEntries(Object.keys(values).map((k) => [k, 1])))

                //讀取拋錯: platform(一般鍵)取預設並警告, onProgress(回呼型)視為未給(fetch為K3例外, 讀取拋錯為E_ARG, 見下案)
                getOptReader.resetWarned()
                let logs = []
                let infos = []
                let o2 = {
                    debug: true,
                    funLog: (m, info) => {
                        logs.push(m)
                        infos.push({ ...info })
                    },
                }
                for (let k of ['platform', 'onProgress']) {
                    defGetter(o2, k, () => {
                        throw new Error('boom')
                    })
                }
                let n = t.fwds.length
                let err2 = await catchErr(() => t.W(o2))
                assert.ok(err2 && err2.code === 'E_FWD_STOP', `the recording stub must be reached: ${err2 && err2.message}`)
                assert.ok(!Object.prototype.hasOwnProperty.call(t.fwds[n], 'onProgress'), `an unreadable callback must not be forwarded`)
                assert.strict.deepStrictEqual(logs, [
                    `[w-canvas WCanvas] invalid opt.platform: must be a non-empty string, using default ${process.platform}`,
                    `[w-canvas WCanvas] invalid opt.onProgress: must be a function, using default (not set)`,
                ])
                assert.strict.deepStrictEqual(infos.map((v) => v.reason), ['unreadable', 'unreadable'])
            })

            //b/6(V11): 業務鍵先於debug、funLog讀取(存取器彼此影響時, 診斷用之鍵不改變業務鍵之值); WCanvas與placeBins皆然
            it(`should read the keys of its own work before debug and funLog, in WCanvas and in placeBins`, async function() {
                let t = await setupRec('optOrder')
                let keysW = ['platform', 'arch', 'cacheDir', 'mirror', 'offline', 'fetch', 'onProgress', 'onTrace', 'maxAttempts', 'retryDelayMs', 'stallMs', 'totalMs']
                let diag = { debug: true, funLog: () => {} } //debug恰為true時才讀funLog; 其餘鍵皆未給(undefined)
                let order = []
                let o = {}
                for (let k of ['debug', 'funLog', ...keysW]) {
                    defGetter(o, k, () => {
                        order.push(k)
                        return diag[k]
                    })
                }
                let err = await catchErr(() => t.W(o))
                assert.ok(err && err.code === 'E_FWD_STOP', `the recording stub must be reached`)
                assert.strict.deepStrictEqual(order, [...keysW, 'debug', 'funLog'])

                let order2 = []
                let o2 = {}
                for (let k of ['funLog', 'debug', 'delayMs', 'attempts', 'trace']) {
                    defGetter(o2, k, () => {
                        order2.push(k)
                        return diag[k]
                    })
                }
                await placeBins([], fdt, o2)
                assert.strict.deepStrictEqual(order2, ['trace', 'attempts', 'delayMs', 'debug', 'funLog'])
            })

            //a/3、b/1、D1: debug、funLog轉交取得之步驟, 其檢測之鍵(stallMs、totalMs)給了而無效者亦警告; 同一無效值只警告一次(本函數已警告而不轉傳之鍵不再由取得之步驟警告)
            it(`should pass debug and funLog on so that the invalid keys checked by fsEnsureBins are warned about too, once for each key`, async function() {
                let t = await setup('debugFwd')
                let fwdBad = { maxAttempts: 'bad', retryDelayMs: -1, stallMs: 'bad', totalMs: -1 } //由fsEnsureBins檢測而無效時用其預設之四鍵
                let invalid = { arch: 5, onProgress: 'x', ...fwdBad }
                let keysOf = (ms) => ms.map((m) => /opt\.(\w+)/.exec(m)[1]).sort()

                //debug: true且funLog為函數: 全部交funLog
                let logs = []
                let warns = await withWarns(async() => {
                    let C = await t.call({ ...invalid, debug: true, funLog: (m) => logs.push(m) })
                    assert.strict.equal(C.stub, true) //無效者用預設, 結果不變
                })
                assert.strict.deepStrictEqual(keysOf(logs), ['arch', 'maxAttempts', 'onProgress', 'retryDelayMs', 'stallMs', 'totalMs'])
                assert.strict.deepStrictEqual(warns, [])

                //與WCanvas.ensureBins直接給同一無效值所得之警告相同
                getOptReader.resetWarned()
                let logsE = []
                await t.W.ensureBins({ cacheDir: t.base.cacheDir, mirror: '', offline: false, ...fwdBad, debug: true, funLog: (m) => logsE.push(m) })
                assert.strict.equal(logsE.length, 4)
                assert.strict.deepStrictEqual(logsE, logs.filter((m) => /maxAttempts|retryDelayMs|stallMs|totalMs/.test(m)))

                //funLog非函數: 視為未給, 皆由console.warn輸出(funLog本身只由本函數警告一次)
                getOptReader.resetWarned()
                let warns2 = await withWarns(() => t.call({ ...invalid, debug: true, funLog: 'x' }))
                assert.strict.deepStrictEqual(keysOf(warns2), ['arch', 'funLog', 'maxAttempts', 'onProgress', 'retryDelayMs', 'stallMs', 'totalMs'])

                //debug非恰為true: 不警告
                getOptReader.resetWarned()
                let logs3 = []
                for (let v of [false, 'true', 1, undefined]) {
                    await t.call({ ...invalid, debug: v, funLog: (m) => logs3.push(m) })
                }
                assert.strict.deepStrictEqual(logs3, [])
            })

            //轉交之形狀: 只在debug恰為true時轉交debug(true)與有效之funLog, 否則兩鍵皆不轉交
            it(`should forward debug as true and a function funLog only when debug is exactly true`, async function() {
                let t = await setupRec('debugShape')
                let fun = () => {}
                let pick = (f) => ['debug', 'funLog'].filter((k) => Object.prototype.hasOwnProperty.call(f, k)).map((k) => [k, f[k]])
                assert.strict.deepStrictEqual(pick(await t.call({ debug: true, funLog: fun })), [['debug', true], ['funLog', fun]])
                assert.strict.deepStrictEqual(pick(await t.call({ debug: true })), [['debug', true]])
                assert.strict.deepStrictEqual(pick(await t.call({ funLog: fun })), [])
                assert.strict.deepStrictEqual(pick(await t.call({ debug: 1, funLog: fun })), [])
                let warns = await withWarns(async() => {
                    assert.strict.deepStrictEqual(pick(await t.call({ debug: true, funLog: 5 })), [['debug', true]])
                })
                assert.strict.equal(warns.length, 1)
            })

            //K3例外(轉傳給wsemi檢測之非回呼鍵): 讀取拋錯不得當成未給(offline被忽略會使離線部署誤連網), 於入口reject E_ARG(訊息不含原錯誤), 不連網、不取得
            it(`should reject E_ARG at the entrance for an unreadable forwarded non-callback key, without reaching ensureBins`, async function() {
                let t = await setupRec('optGetterArg')
                for (let k of ['cacheDir', 'mirror', 'offline', 'fetch', 'maxAttempts', 'retryDelayMs', 'stallMs', 'totalMs']) {
                    let o = { platform: 'win32', arch: 'x64' }
                    defGetter(o, k, () => {
                        throw new Error('SECRET-BOOM')
                    })
                    let n = t.fwds.length
                    let err = await catchErr(() => t.W(o))
                    assert.ok(err !== null && err.code === 'E_ARG', `${k}: ${err && err.code} ${err && err.message}`)
                    assert.strict.equal(err.step, 'argument', k)
                    assert.strict.equal(err.message, `invalid opt.${k}: must be a readable value`)
                    assert.strict.equal(t.fwds.length, n, `${k}: ensureBins must not be reached`)
                }
            })

            //funLog之副作用不影響本函數: 拋錯與回傳rejection之Promise皆忽略(不成為unhandledRejection)
            it(`should ignore a throwing funLog and a funLog returning a rejected promise (no unhandled rejection)`, async function() {
                let got = []
                let onUnhandled = (r) => {
                    got.push(r)
                }
                process.on('unhandledRejection', onUnhandled)
                try {
                    let t = await setupRec('optFunLog')
                    await t.call({
                        debug: true,
                        funLog: () => {
                            throw new Error('x')
                        },
                        platform: 5,
                    })
                    await t.call({
                        debug: true,
                        funLog: async() => {
                            throw new Error('y')
                        },
                        arch: 5,
                    })
                    await new Promise((resolve) => setImmediate(resolve))
                    await new Promise((resolve) => setImmediate(resolve)) //讓出事件迴圈後才斷言(rejection於其後才被回報)
                }
                finally {
                    process.off('unhandledRejection', onUnhandled)
                }
                assert.ok(got.length === 0, `funLog rejections must be ignored`)
            })

        })

        //V4、V8與K3例外: 本套件之兩個入口(WCanvas、WCanvas.ensureBins)皆讀K3例外之鍵(offline、mirror、cacheDir、fetch等, 其檢測由wsemi之fsEnsureBins負責), 屬「有嚴格鍵」之入口: opt給了(非undefined、null)而非一般物件或不可讀者reject E_ARG(step為argument, 訊息`invalid opt: must be a readable object`), 先於任何載入、下載、通知與放置; 兩入口之判定結果相同(WCanvas經src/checkOpt.mjs, WCanvas.ensureBins經wsemi之fsEnsureBins之callerOpt, 本組以兩入口 x 各形式之矩陣釘住相同之code、step與訊息)
        describe(`opt that is not a plain object (V4, V8): rejected by both entries`, function() {

            //mkForms, 非一般物件之各形式(每次新建; 內含之offline: true等鍵若被讀取即會使結果改變)
            let mkForms = () => {
                class Opts {
                    constructor() {
                        this.offline = true
                        this.mirror = ''
                    }
                }
                let revoked = Proxy.revocable({}, {})
                revoked.revoke()
                let late = Proxy.revocable({}, {
                    getPrototypeOf() {
                        late.revoke()
                        return Object.prototype
                    },
                })
                return {
                    'string': 'abc',
                    'number': 5,
                    'boolean': true,
                    'bigint': 5n,
                    'array': [],
                    'array carrying offline': Object.assign([], { offline: true }),
                    'array with a null prototype': Object.setPrototypeOf(Object.assign([], { offline: true }), null), //原型被改之真陣列: 只看原型者會誤判為一般物件(b/3)
                    'array with Object.prototype': Object.setPrototypeOf(Object.assign([], { offline: true }), Object.prototype),
                    'proxy of an array with a null prototype': new Proxy(Object.setPrototypeOf([], null), {}),
                    'function': Object.assign(() => {}, { offline: true }),
                    'class instance': new Opts(),
                    'map': new Map([['offline', true]]),
                    'foreign prototype': Object.create({ offline: true }),
                    'revoked proxy': revoked.proxy,
                    'proxy revoked while its prototype is read': late.proxy, //取得原型時看似一般物件, 其後即不可讀
                    'proxy throwing at getPrototypeOf': new Proxy({}, {
                        getPrototypeOf() {
                            throw new Error('SECRET-TRAP')
                        },
                    }),
                }
            }

            //envClear, 清除環境變數W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE(不使結果隨本機環境而異)
            let envClear = { W_BIN_CACHE: undefined, W_BIN_MIRROR: undefined, W_BIN_OFFLINE: undefined }

            //noEffects, 未下載、未建快取夾、未放置
            let noEffects = (t, title) => {
                assert.strict.deepStrictEqual(fetched, [], `${title}: no network`)
                assert.strict.deepStrictEqual(hits, [], `${title}: no server hit`)
                assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'bin-cache')), false, `${title}: no cache folder`)
                assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false, `${title}: no placement`)
            }

            //入口拒收之全形式矩陣: 7種以上之非一般物件 × 兩個入口
            it(`should reject E_ARG in WCanvas and WCanvas.ensureBins for every form of opt that is not a plain object or not readable, with the same code, step and message, before any download or placement`, async function() {
                let t = await setup('nonPlain')
                await withEnv(envClear, async() => {
                    for (let [name, v] of Object.entries(mkForms())) {
                        for (let [entry, run] of [['WCanvas', () => t.W(v)], ['WCanvas.ensureBins', () => t.W.ensureBins(v)]]) {
                            let title = `${entry} with ${name}`
                            let p = run()
                            assert.ok(p && typeof p.then === 'function', `${title}: must return a promise (no synchronous throw)`)
                            let err = await catchErr(() => p)
                            assert.ok(err instanceof Error, `${title}: must reject with an Error`)
                            assert.ok(err.code === 'E_ARG' && err.step === 'argument', `${title}: ${err.code} ${err.step} ${err.message}`)
                            assert.ok(err.message === 'invalid opt: must be a readable object', `${title}: ${err.message}`)
                            assert.ok(Object.prototype.propertyIsEnumerable.call(err, 'code') && Object.prototype.propertyIsEnumerable.call(err, 'step'), `${title}: code and step are own enumerable`)
                        }
                    }
                })
                noEffects(t, 'matrix')
                assert.strict.deepStrictEqual(t.evs, [])
            })

            //b/3: 原型被改之真陣列先於任何鍵之讀取即拒(與平台無關: 不支援之平台亦為E_ARG而非E_PLATFORM), 兩入口相同
            it(`should reject an array whose prototype was changed before reading any of its keys, whatever its platform says, in both entries`, async function() {
                let t = await setup('arrayProto')
                await withEnv(envClear, async() => {
                    for (let proto of [null, Object.prototype]) {
                        let reads = []
                        let v = []
                        for (let k of ['platform', 'arch', 'debug', 'cacheDir', 'offline', 'onTrace']) {
                            Object.defineProperty(v, k, {
                                get() {
                                    reads.push(k)
                                    return k === 'platform' ? 'linux' : undefined
                                },
                                enumerable: true,
                            })
                        }
                        Object.setPrototypeOf(v, proto)
                        let e1 = await catchErr(() => t.W(v))
                        let e2 = await catchErr(() => t.W.ensureBins(v))
                        assert.strict.deepStrictEqual([e1 && e1.code, e1 && e1.message], ['E_ARG', 'invalid opt: must be a readable object'])
                        assert.strict.deepStrictEqual([e2 && e2.code, e2 && e2.message], [e1.code, e1.message])
                        assert.strict.deepStrictEqual(reads, [])
                    }
                })
                noEffects(t, 'array with a changed prototype')
            })

            //一個預設之opt(undefined、null)與一般物件不受影響, 其餘合格之形式(原型為null)見後
            //必列之案: 類別實例帶offline: true(1.0.59讀得到而不連網; 前一版之工作樹視為{}而連網)——兩入口皆reject, 不讀其任何鍵(含原型上之存取器), 不通知, 不連網
            it(`should reject a class instance carrying offline: true in both entries instead of reading it or going online, reading none of its keys`, async function() {
                let t = await setup('classOffline')
                let reads = []
                let evs = []
                class Opts {
                    constructor() {
                        this.cacheDir = t.base.cacheDir
                        this.mirror = ''
                        this.platform = 'win32'
                        this.arch = 'x64'
                        this.onTrace = (e) => evs.push(e)
                    }

                    get offline() {
                        reads.push('offline')
                        return true
                    }

                    get debug() {
                        reads.push('debug')
                        return true
                    }
                }
                Object.defineProperty(Opts.prototype, 'funLog', {
                    get() {
                        reads.push('funLog')
                        return () => {}
                    },
                })
                await withEnv(envClear, async() => {
                    for (let [entry, run] of [['WCanvas', (o) => t.W(o)], ['WCanvas.ensureBins', (o) => t.W.ensureBins(o)]]) {
                        let err = await catchErr(() => run(new Opts()))
                        assert.ok(err !== null && err.code === 'E_ARG', `${entry}: ${err && err.code} ${err && err.message}`)
                    }
                })
                assert.strict.deepStrictEqual(reads, [])
                assert.strict.deepStrictEqual(evs, [])
                noEffects(t, 'class instance')
                assert.strict.equal(fs.existsSync(t.base.cacheDir), false, 'the cacheDir of the instance must not be used')
            })

            //V4: 原型為null之opt為一般物件, 兩入口照常可用
            it(`should accept an opt whose prototype is null in both entries`, async function() {
                let t = await setup('nullProto')
                let mk = (o) => Object.assign(Object.create(null), o)
                let C = await t.W(mk({ ...t.base }))
                assert.strict.equal(C.stub, true)
                let bins = await t.W.ensureBins(mk({ cacheDir: t.base.cacheDir, mirror: '', offline: true })) //快取已有: 離線亦可
                assert.strict.equal(bins.canvas, path.join(t.base.cacheDir, fb.bundleId))
                assert.strict.deepStrictEqual(hits, [urlPath]) //只首次下載一次
            })

            //V11: 存取器以原opt為this讀取(依this取值者不失效), 每鍵只讀一次; 以this是否為原opt決定離線, 若以他物為this則會連網
            it(`should read an accessor with the given opt as this, once, in both entries (an accessor that depends on this still gives its value)`, async function() {
                let t = await setup('accessorThis')
                let origin = new WeakSet()
                let reads = { WCanvas: 0, ensureBins: 0 }
                let mk = (tag) => {
                    let o = {
                        platform: 'win32',
                        arch: 'x64',
                        cacheDir: t.base.cacheDir,
                        mirror: '',
                        get offline() {
                            reads[tag]++
                            return origin.has(this) //原opt為this才為離線
                        },
                    }
                    origin.add(o)
                    return o
                }
                let errW = await catchErr(() => t.W(mk('WCanvas')))
                let errE = await catchErr(() => t.W.ensureBins(mk('ensureBins')))
                assert.ok(errW !== null && errW.code === 'E_OFFLINE_MISSING', `WCanvas: ${errW && errW.code} ${errW && errW.message}`)
                assert.ok(errE !== null && errE.code === 'E_OFFLINE_MISSING', `WCanvas.ensureBins: ${errE && errE.code} ${errE && errE.message}`)
                assert.strict.deepStrictEqual(reads, { WCanvas: 1, ensureBins: 1 })
                assert.strict.deepStrictEqual(fetched, [])
                assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
            })

            //V8: floatingManifestUrl會改變清單之信任錨、pkgRoot會改變套件根, 皆不轉傳亦不讀其值(存取器拋錯者不被觸發)
            it(`should neither read nor forward floatingManifestUrl and pkgRoot of opt, in both entries`, async function() {
                let t = await setup('notForwarded')
                let reads = []
                let mk = (o) => {
                    for (let k of ['floatingManifestUrl', 'pkgRoot']) {
                        Object.defineProperty(o, k, {
                            get() {
                                reads.push(k)
                                throw new Error('SECRET-GETTER')
                            },
                            enumerable: true,
                        })
                    }
                    return o
                }
                let bins = await t.W.ensureBins(mk({ cacheDir: t.base.cacheDir, mirror: '', offline: false }))
                assert.strict.equal(bins.canvas, path.join(t.base.cacheDir, fb.bundleId))
                let C = await t.W(mk({ ...t.base }))
                assert.strict.equal(C.stub, true)
                assert.strict.deepStrictEqual(reads, [])
            })

            //V8: callerOpt內不採用之九個鍵(pkgRoot、floatingManifestUrl、callerOpt、path、fs、crypto、Readable、pipeline、spawn; wsemi之fsEnsureBins之規則)於WCanvas.ensureBins皆不讀其值(存取器不執行)、不採用: path、fs等Node內建模組之注入鍵與信任錨只由本套件決定;
            //原版逐鍵轉傳(除floatingManifestUrl、pkgRoot外), 使用者之opt.fs、opt.path等會被採用(經公開之opt注入替身); callerOpt鍵亦被轉傳而於wsemi併入
            it(`should neither read nor adopt the nine keys path, fs, crypto, Readable, pipeline, spawn, callerOpt, pkgRoot and floatingManifestUrl of the opt of WCanvas.ensureBins (no injection through the public opt)`, async function() {
                let t = await setup('ensureNineKeys')
                let keys = ['pkgRoot', 'floatingManifestUrl', 'callerOpt', 'path', 'fs', 'crypto', 'Readable', 'pipeline', 'spawn']
                await withEnv(envClear, async() => {
                    let reads = []
                    let o = { cacheDir: t.base.cacheDir, mirror: '', offline: true }
                    for (let k of keys) {
                        Object.defineProperty(o, k, {
                            get() {
                                reads.push(k)
                                throw new Error('SECRET-GETTER')
                            },
                            enumerable: k !== 'spawn', //spawn為不可列舉(不可列舉之自有鍵亦不讀)
                        })
                    }
                    let err = await catchErr(() => t.W.ensureBins(o))
                    assert.strict.deepStrictEqual(reads, [], 'no value of the nine keys may be read')
                    assert.ok(err !== null && err.code === 'E_OFFLINE_MISSING', `${err && err.code} ${err && err.message}`) //九鍵不影響結果: 離線且快取空
                    noEffects(t, 'nine keys')

                    //值為可用之替身者亦不採用: 以記錄用之fs替身給opt.fs, 其任何成員皆不被取用; callerOpt內之無效值不被讀取(原版併入而E_ARG)
                    let log = []
                    let fsRec = new Proxy(fs, {
                        get(tar, k) {
                            log.push(String(k))
                            return tar[k]
                        },
                    })
                    let pathRec = new Proxy(path, {
                        get(tar, k) {
                            log.push(`path.${String(k)}`)
                            return tar[k]
                        },
                    })
                    let err2 = await catchErr(() => t.W.ensureBins({ cacheDir: t.base.cacheDir, mirror: '', offline: true, fs: fsRec, path: pathRec }))
                    assert.strict.deepStrictEqual(log, [], 'the injected fs and path must not be used')
                    assert.ok(err2 !== null && err2.code === 'E_OFFLINE_MISSING', `${err2 && err2.code} ${err2 && err2.message}`)
                    let err3 = await catchErr(() => t.W.ensureBins({ cacheDir: t.base.cacheDir, offline: true, callerOpt: { mirror: 123 } }))
                    assert.ok(err3 !== null && err3.code === 'E_OFFLINE_MISSING', `${err3 && err3.code} ${err3 && err3.message}`) //callerOpt鍵不被採用(mirror: 123未併入)
                })
                noEffects(t, 'nine keys, replaced')
            })

            //V11: WCanvas.ensureBins之各鍵(含debug、未宣告之鍵)之存取器恰讀一次(原版debug經getOptReader與轉傳各讀一次, 共兩次)
            it(`should read every own key of the opt of WCanvas.ensureBins exactly once (debug, a declared key and an undeclared key)`, async function() {
                let t = await setup('ensureReadOnce')
                await withEnv(envClear, async() => {
                    let reads = {}
                    let o = {}
                    for (let [k, v] of [['cacheDir', t.base.cacheDir], ['mirror', ''], ['offline', true], ['debug', false], ['unknownKey', 7]]) {
                        Object.defineProperty(o, k, {
                            get() {
                                reads[k] = (reads[k] || 0) + 1
                                return v
                            },
                            enumerable: true,
                        })
                    }
                    let err = await catchErr(() => t.W.ensureBins(o))
                    assert.ok(err !== null && err.code === 'E_OFFLINE_MISSING', `${err && err.code} ${err && err.message}`)
                    assert.strict.deepStrictEqual(reads, { cacheDir: 1, mirror: 1, offline: 1, debug: 1, unknownKey: 1 })
                })
            })

            //V11、V16: WCanvas.ensureBins之opt有存取器拋錯(不論哪個鍵)時reject E_ARG(固定訊息, 不含原錯誤), 不連網; 原版為原錯誤直接拋出(無code)
            it(`should reject E_ARG in WCanvas.ensureBins when a key of opt is unreadable, without carrying the original error`, async function() {
                let t = await setup('ensureUnreadable')
                for (let k of ['offline', 'cacheDir', 'unknownKey']) {
                    let o = { cacheDir: t.base.cacheDir, mirror: '', offline: false }
                    Object.defineProperty(o, k, {
                        get() {
                            throw new Error('SECRET-BOOM')
                        },
                        enumerable: true,
                    })
                    let p = t.W.ensureBins(o)
                    assert.ok(p && typeof p.then === 'function', `${k}: a promise`)
                    let err = await catchErr(() => p)
                    assert.ok(err !== null && err.code === 'E_ARG', `${k}: ${err && err.code} ${err && err.message}`)
                    assert.ok(!err.message.includes('SECRET'), `${k}: the message must not carry the original error`)
                }
                noEffects(t, 'unreadable')
            })

            //V4、V8: 原型判定為一般物件而列舉自有鍵(ownKeys陷阱)或取描述子(getOwnPropertyDescriptor陷阱)時拋錯者視為不可讀: WCanvas.ensureBins reject E_ARG(固定訊息, 不含原錯誤), 不以空物件繼續(否則會忽略其offline: true而連網)
            it(`should reject E_ARG in WCanvas.ensureBins when listing the own keys or reading a descriptor of opt throws, without carrying the original error nor continuing with an empty opt`, async function() {
                let t = await setup('ensureTrap')
                await withEnv(envClear, async() => {
                    for (let trap of ['ownKeys', 'getOwnPropertyDescriptor']) {
                        let o = new Proxy({ cacheDir: t.base.cacheDir, mirror: '', offline: true }, {
                            [trap]() {
                                throw new Error('SECRET-TRAP')
                            },
                        })
                        let p = t.W.ensureBins(o)
                        assert.ok(p && typeof p.then === 'function', `${trap}: a promise`)
                        let err = await catchErr(() => p)
                        assert.ok(err !== null && err.code === 'E_ARG' && err.step === 'argument', `${trap}: ${err && err.code} ${err && err.message}`)
                        assert.ok(err.message === 'invalid opt: must be a readable object', `${trap}: ${err.message}`)
                    }
                })
                noEffects(t, 'trap')
            })

            //§10.5: fetch為安全相關opt(決定如何連網), 給了而非函數不視為未給: 原值轉傳, 由fsEnsureBins拒收E_ARG(不改用全域fetch); null、undefined為未給
            it(`should forward a fetch that is not a function as given so that fsEnsureBins rejects it with E_ARG in both entries, and treat null and undefined as not given`, async function() {
                let t = await setup('fetchForms')
                for (let v of ['x', 5, {}, [], true, '', 0, false]) {
                    let errW = await catchErr(() => t.call({ fetch: v }))
                    let errE = await catchErr(() => t.W.ensureBins({ cacheDir: t.base.cacheDir, mirror: '', offline: false, fetch: v }))
                    for (let [entry, err] of [['WCanvas', errW], ['WCanvas.ensureBins', errE]]) {
                        assert.ok(err !== null && err.code === 'E_ARG', `${entry} with fetch ${typeof v}: ${err && err.code} ${err && err.message}`)
                        assert.ok(err.message.startsWith('fsEnsureBins: invalid opt.fetch:'), `${entry}: ${err.message}`)
                    }
                    assert.strict.equal(errW.message, errE.message)
                }
                noEffects(t, 'fetch forms')

                //未給: 用全域fetch(此處為守門之fetch, 連本機假伺服器)
                let C = await t.call({ fetch: null })
                assert.strict.equal(C.stub, true)
                assert.strict.deepStrictEqual(hits, [urlPath])
                let bins = await t.W.ensureBins({ cacheDir: t.base.cacheDir, mirror: '', offline: false, fetch: undefined })
                assert.strict.equal(bins.canvas, path.join(t.base.cacheDir, fb.bundleId))
            })

            //b/8: opt.cacheDir為純空白者(任何空白字元)在各平台一律拒收, 不當成名稱為空白之相對資料夾; 兩入口之code、step與訊息相同, 不建立任何檔案或資料夾
            //以專用之空夾為工作目錄(被當成相對路徑者會落在其內), 離線且無鏡像(修前之版本亦不下載)
            it(`should reject an opt.cacheDir of only white space with E_ARG in both entries on every platform, creating nothing`, async function() {
                let t = await setup('cacheBlank')
                let fdCwd = path.join(t.pkg.fdPkg, 'cwd')
                fs.mkdirSync(fdCwd)
                let cwdOrig = process.cwd()
                process.chdir(fdCwd)
                try {
                    for (let v of [' ', '   ', '\t', '\n', '\r\n', '\u{3000}', '\u{a0}', '\u{feff}', ' \t\u{3000}']) {
                        let title = JSON.stringify(v)
                        let errs = [
                            await catchErr(() => t.W.ensureBins({ cacheDir: v, mirror: '', offline: true })),
                            await catchErr(() => t.call({ cacheDir: v, offline: true })),
                            await catchErr(() => t.call({ cacheDir: v, offline: true, platform: 'linux' })),
                        ]
                        for (let err of errs) {
                            assert.strict.deepStrictEqual([err && err.code, err && err.step, err && err.message], ['E_ARG', 'argument', 'fsEnsureBins: invalid opt.cacheDir: must be a non-empty string'], title)
                        }
                    }
                }
                finally {
                    process.chdir(cwdOrig)
                }
                assert.strict.deepStrictEqual(fs.readdirSync(fdCwd), [])
                noEffects(t, 'blank cacheDir')
            })

            //opt.fetch回傳之本體(body): null視為空內容(大小與清單不符), 非WHATWG ReadableStream者(Node之Readable)才是引數錯誤; 兩入口皆同
            it(`should report E_SIZE_MISMATCH for a fetch whose response has a null body, and E_ARG for a body that is not a ReadableStream, in both entries`, async function() {
                let t = await setup('fetchBody')
                let rows = [
                    [() => new Response(null, { status: 200 }), 'E_SIZE_MISMATCH'],
                    [() => ({ ok: true, status: 200, headers: new Headers(), body: Readable.from([fb.tgz]) }), 'E_ARG'],
                ]
                for (let [fet, code] of rows) {
                    let o = { ...t.base, maxAttempts: 1, fetch: async() => fet() }
                    let { platform, arch, ...oe } = o // eslint-disable-line no-unused-vars
                    for (let call of [() => t.W(o), () => t.W.ensureBins(oe)]) {
                        let err = await catchErr(call)
                        assert.strict.equal(err && err.code, code, err && err.message)
                    }
                }
                assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
            })

            //cacheDir之讀取: 存取器以原opt為this且只讀一次(兩入口), 含空白而非純空白之路徑原樣使用; 讀取拋錯者E_ARG(不含原錯誤)
            it(`should read an accessor cacheDir of WCanvas.ensureBins once with the given opt as this, use a path that contains spaces as given, and reject an unreadable one`, async function() {
                let t = await setup('cacheAccessor')
                let fd = path.join(t.pkg.fdPkg, 'my cache')
                let reads = 0
                let o = { mirror: '', offline: false }
                Object.defineProperty(o, 'cacheDir', {
                    get() {
                        reads++
                        return this === o ? fd : 5
                    },
                    enumerable: false, //不可列舉之自有屬性亦讀
                })
                let bins = await t.W.ensureBins(o)
                assert.strict.equal(bins.canvas, path.join(fd, fb.bundleId))
                assert.strict.equal(reads, 1)
                let n = 0
                let bad = { offline: true }
                Object.defineProperty(bad, 'cacheDir', {
                    get() {
                        n++
                        if (n === 1) {
                            throw new Error('SECRET-GETTER')
                        }
                        return '\t'
                    },
                    enumerable: true,
                })
                let err = await catchErr(() => t.W.ensureBins(bad))
                assert.strict.deepStrictEqual([err && err.code, err && err.step, err && err.message], ['E_ARG', 'argument', 'invalid opt: must be a readable object'])
                assert.strict.equal(n, 1)
            })

            //cacheDir給了undefined(含存取器回傳undefined)者視為未給且只讀一次: 其後即使改回他值亦不採用, 用預設位置(套件根之bin-cache/)
            it(`should take a cacheDir that reads as undefined as not given, reading it only once, in WCanvas.ensureBins`, async function() {
                let t = await setup('cacheUndef')
                let reads = 0
                let o = { mirror: '', offline: true, env: {} }
                Object.defineProperty(o, 'cacheDir', {
                    get() {
                        reads++
                        return reads === 1 ? undefined : path.join(t.pkg.fdPkg, 'second-read')
                    },
                    enumerable: true,
                })
                let err = await catchErr(() => t.W.ensureBins(o))
                assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)
                assert.strict.equal(err.missing[0].cachePath, path.join(t.pkg.fdPkg, 'bin-cache', fb.bundleId))
                assert.strict.equal(reads, 1)
            })

            //b/7: WCanvas.ensureBins之opt.env(環境變數來源物件): 給了而非物件即E_ARG, 物件則取代process.env(其內無W_BIN_*即不採用本機之設定); WCanvas不採用此鍵
            it(`should take opt.env of WCanvas.ensureBins as the source of W_BIN_CACHE, W_BIN_MIRROR and W_BIN_OFFLINE, reject a non-object with E_ARG, and ignore it in WCanvas`, async function() {
                let t = await setup('envKey')
                for (let v of [null, 'x', 5, true]) {
                    let err = await catchErr(() => t.W.ensureBins({ env: v, cacheDir: t.base.cacheDir, offline: true }))
                    assert.strict.deepStrictEqual([err && err.code, err && err.step, err && err.message], ['E_ARG', 'argument', 'fsEnsureBins: invalid opt.env: must be an object'], String(v))
                }
                await withEnv({ W_BIN_CACHE: path.join(t.pkg.fdPkg, 'fromProcess'), W_BIN_MIRROR: undefined, W_BIN_OFFLINE: undefined }, async() => {
                    let fd = path.join(t.pkg.fdPkg, 'fromEnv')
                    let err = await catchErr(() => t.W.ensureBins({ env: { W_BIN_CACHE: fd, W_BIN_OFFLINE: '1' } }))
                    assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)
                    assert.ok(err.missing[0].bundle.files[0].cachePath.startsWith(path.join(fd, 'w-canvas')), 'the cache location must come from opt.env')
                    let err2 = await catchErr(() => t.W({ platform: 'win32', arch: 'x64', env: null, offline: true }))
                    assert.strict.equal(err2 && err2.code, 'E_OFFLINE_MISSING', err2 && err2.message)
                    assert.ok(err2.missing[0].bundle.files[0].cachePath.startsWith(path.join(t.pkg.fdPkg, 'fromProcess', 'w-canvas')), 'WCanvas must keep reading process.env')
                })
            })

            //D2: 嚴格鍵(cacheDir、mirror、offline、fetch)給了而無效者, 於平台判定與尋找canvas之前即拒: 不支援之平台與找不到canvas時亦與WCanvas.ensureBins同一錯誤(code、step、訊息), 不送出任何事件、不連網、不建立資料夾; 有效值之結果不變
            //逐值與WCanvas.ensureBins(names: []空選取, 只做引數檢查)對照: 後者拒者前者以同一錯誤拒, 後者不拒者前者得E_PLATFORM或E_CANVAS_MISSING
            it(`should check cacheDir, mirror, offline and fetch before the platform and the canvas package, with the same result as WCanvas.ensureBins for every value`, async function() {
                let t = await setup('strictFirst')
                let tNone = await setup('strictFirstNone', { canvas: 'none' })
                let fdOk = path.join(t.pkg.fdPkg, 'not-created')
                let values = {
                    cacheDir: [undefined, null, '', '  ', 5, true, {}, [], 'a\0b', 'con', fdOk],
                    mirror: [undefined, null, '', 5, {}, 'ftp://127.0.0.1/x', 'a\0b', fdOk, 'http://127.0.0.1:1/'],
                    offline: [undefined, null, 'yes', 0, 1, {}, true, false],
                    fetch: [undefined, null, 'x', 5, {}, () => {}],
                }
                let rejected = 0
                let accepted = 0
                await withEnv({ W_BIN_CACHE: undefined, W_BIN_MIRROR: 'ftp://127.0.0.1/env', W_BIN_OFFLINE: undefined }, async() => { //環境變數無效不影響此處(只在支援之平台取得時才讀)
                    for (let [k, vs] of Object.entries(values)) {
                        for (let [i, v] of vs.entries()) {
                            let title = `${k}[${i}]`
                            let e0 = await catchErr(() => t.W.ensureBins({ [k]: v, names: [], env: {} }))
                            let evs = []
                            let e1 = await catchErr(() => t.W({ platform: 'linux', arch: 'x64', onTrace: (e) => evs.push(e.type), [k]: v }))
                            let e2 = await withoutCanvas(() => catchErr(() => tNone.W({ platform: 'win32', arch: 'x64', onTrace: (e) => evs.push(e.type), [k]: v })))
                            if (e0 !== null) {
                                rejected++
                                assert.strict.equal(e0.code, 'E_ARG', title)
                                for (let e of [e1, e2]) {
                                    assert.strict.deepStrictEqual([e && e.code, e && e.step, e && e.message], [e0.code, e0.step, e0.message], title)
                                }
                                assert.strict.deepStrictEqual(evs, [], title)
                            }
                            else {
                                accepted++
                                assert.strict.deepStrictEqual([e1 && e1.code, e2 && e2.code], ['E_PLATFORM', 'E_CANVAS_MISSING'], title)
                                assert.strict.deepStrictEqual(evs, ['canvas-platform', 'canvas-platform'], title)
                            }
                        }
                    }
                })
                assert.strict.deepStrictEqual([rejected, accepted], [19, 15])
                assert.strict.equal(fs.existsSync(fdOk), false)
                noEffects(t, 'strict keys')
                noEffects(tNone, 'strict keys without canvas')
            })

            //D2: 先檢只回報引數錯誤: 清單毀損時, 不支援之平台不需預建檔故仍為E_PLATFORM; 引數無效者仍先以E_ARG拒收; 支援之平台由正式之呼叫回報E_MANIFEST
            it(`should report only invalid arguments from the check made before the platform, leaving a damaged manifest to the call that needs it`, async function() {
                let t = await setup('strictManifest')
                fs.writeFileSync(path.join(t.pkg.fdPkg, 'bin', 'manifest.json'), '{')
                let fd = path.join(t.pkg.fdPkg, 'cache')
                let e0 = await catchErr(() => t.W.ensureBins({ cacheDir: fd, names: [], env: {} }))
                assert.strict.equal(e0 && e0.code, 'E_MANIFEST', 'the manifest must be damaged in this case')
                let e1 = await catchErr(() => t.W({ platform: 'linux', arch: 'x64', cacheDir: fd }))
                assert.strict.equal(e1 && e1.code, 'E_PLATFORM', e1 && e1.message)
                let e2 = await catchErr(() => t.W({ platform: 'linux', arch: 'x64', cacheDir: '' }))
                assert.strict.deepStrictEqual([e2 && e2.code, e2 && e2.step, e2 && e2.message], ['E_ARG', 'argument', 'fsEnsureBins: invalid opt.cacheDir: must be a non-empty string'])
                let e3 = await catchErr(() => t.W({ platform: 'win32', arch: 'x64', cacheDir: fd }))
                assert.strict.equal(e3 && e3.code, 'E_MANIFEST', e3 && e3.message)
                noEffects(t, 'damaged manifest')
            })

            //D2: 四鍵皆未給時不做先檢(不讀清單); 給了任一鍵才做
            it(`should skip the check made before the platform when none of cacheDir, mirror, offline and fetch is given`, async function() {
                let t = await setup('strictNone')
                let readOrig = fs.readFileSync
                let nRead = 0
                fs.readFileSync = function(fp, ...rest) {
                    if (path.basename(String(fp)) === 'manifest.json') {
                        nRead++
                    }
                    return readOrig.call(this, fp, ...rest)
                }
                let counts = []
                try {
                    for (let o of [{}, { maxAttempts: 2, stallMs: 5000 }, { cacheDir: null, mirror: undefined }, { mirror: '' }]) {
                        nRead = 0
                        let err = await catchErr(() => t.W({ platform: 'linux', arch: 'x64', ...o }))
                        assert.strict.equal(err && err.code, 'E_PLATFORM')
                        counts.push(nRead)
                    }
                }
                finally {
                    fs.readFileSync = readOrig
                }
                assert.strict.deepStrictEqual(counts, [0, 0, 0, 1])
            })

        })

    })

    describe(`platform branches`, function() {

        //平台檢查: 只支援win32-x64; 其他平台無自行編譯之canvas.node時reject E_PLATFORM, 不下載、不放置
        it(`should reject E_PLATFORM on every platform other than win32-x64 without downloading nor placing, naming the supported platform`, async function() {
            let cases = [['linux', 'x64'], ['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'arm64'], ['win32', 'ia32'], ['linux', 'arm64']]
            for (let [platform, arch] of cases) {
                let t = await setup('plat')
                let err = await catchErr(() => t.call({ platform, arch }))
                assert.strict.equal(err && err.code, 'E_PLATFORM', `${platform}-${arch}: ${err && err.message}`)
                assert.strict.equal(err.message.includes('win32-x64') && err.message.includes(`${platform}-${arch}`), true, err.message)
                assert.strict.equal(err.platform, platform)
                assert.strict.equal(err.arch, arch)
                assert.strict.deepStrictEqual(fetched, [], `${platform}-${arch}`)
                assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
                assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'cache')), false)
                assert.strict.deepStrictEqual(typesOf(t.evs), ['canvas-platform'])
                assert.strict.deepStrictEqual({ ...t.evs[0] }, { type: 'canvas-platform', platform, arch, supported: false })
            }
        })

        //本機自行編譯之canvas.node已存在: 其他平台直接載入, 不下載、不放置、不改動該檔
        it(`should load canvas directly on another platform when canvas has its own build/Release/canvas.node (self-built), without ensureBins nor changing the file`, async function() {
            let t = await setup('self')
            fs.mkdirSync(t.pkg.fdRelease, { recursive: true })
            let fpNode = path.join(t.pkg.fdRelease, 'canvas.node')
            fs.writeFileSync(fpNode, 'SELF-BUILT')
            let C = await t.call({ platform: 'linux', arch: 'x64' })
            assert.strict.equal(C.stub, true)
            assert.strict.equal(C.nodeLength, 10) //載入者即為使用端自行編譯之檔
            assert.strict.equal(fs.readFileSync(fpNode, 'utf8'), 'SELF-BUILT')
            assert.strict.deepStrictEqual(typesOf(t.evs), ['canvas-platform', 'canvas-load'])
            assert.strict.deepStrictEqual(fetched, [])
            assert.strict.equal(fs.existsSync(path.join(t.pkg.fdPkg, 'cache')), false)
            assert.strict.deepStrictEqual(fs.readdirSync(t.pkg.fdRelease), ['canvas.node']) //未放入dll
        })

        //自行編譯之canvas.node之判斷(跟進連結): 連結指向一般檔案者視為存在(以lstat回報連結、stat回報一般檔案模擬, 不依賴建立符號連結之權限); 資料夾與stat失敗(懸空連結)者視為無, reject E_PLATFORM
        it(`should treat a link to a regular file as the own canvas.node (following links), and a folder or a dangling link as absent`, async function() {
            let sameFile = (a, b) => typeof a === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
            let asLink = { isFile: () => false, isSymbolicLink: () => true, isDirectory: () => false, size: 10 }

            //連結→一般檔案: lstat回報連結, stat(真實)為一般檔案 → 視為存在而直接載入
            let t1 = await setup('linkOk')
            fs.mkdirSync(t1.pkg.fdRelease, { recursive: true })
            let fp1 = path.join(t1.pkg.fdRelease, 'canvas.node')
            fs.writeFileSync(fp1, 'SELF-BUILT')
            let lstatOrig = fs.lstatSync
            fs.lstatSync = function(f, ...rest) {
                return sameFile(f, fp1) ? asLink : lstatOrig.call(this, f, ...rest)
            }
            let C = null
            try {
                C = await t1.call({ platform: 'linux', arch: 'x64' })
            }
            finally {
                fs.lstatSync = lstatOrig
            }
            assert.strict.equal(C.stub, true)

            //懸空連結: lstat回報連結而stat拋ENOENT → 視為無
            let t2 = await setup('linkDangling')
            fs.mkdirSync(t2.pkg.fdRelease, { recursive: true })
            let fp2 = path.join(t2.pkg.fdRelease, 'canvas.node')
            fs.writeFileSync(fp2, 'SELF-BUILT')
            let statOrig = fs.statSync
            fs.lstatSync = function(f, ...rest) {
                return sameFile(f, fp2) ? asLink : lstatOrig.call(this, f, ...rest)
            }
            fs.statSync = function(f, ...rest) {
                if (sameFile(f, fp2)) {
                    throw Object.assign(new Error('ENOENT: dangling'), { code: 'ENOENT' })
                }
                return statOrig.call(this, f, ...rest)
            }
            let err2 = null
            try {
                err2 = await catchErr(() => t2.call({ platform: 'linux', arch: 'x64' }))
            }
            finally {
                fs.lstatSync = lstatOrig
                fs.statSync = statOrig
            }
            assert.strict.equal(err2 && err2.code, 'E_PLATFORM', err2 && err2.message)

            //資料夾
            let t3 = await setup('nodeIsFolder')
            fs.mkdirSync(path.join(t3.pkg.fdRelease, 'canvas.node'), { recursive: true })
            let err3 = await catchErr(() => t3.call({ platform: 'linux', arch: 'x64' }))
            assert.strict.equal(err3 && err3.code, 'E_PLATFORM', err3 && err3.message)
            assert.strict.deepStrictEqual(fetched, [])
        })

        //本套件不自寫檔案狀態判斷: WCanvas.mjs不匯入fs、不呼叫statSync, 判斷經wsemi之fsIsFile並跟進連結(followLink: true); 以去除註解後之識別字比對(專案無直接相依之JS解析器), 盲點寫法附自測
        it(`should leave the file check of the own canvas.node to fsIsFile of wsemi with followLink, without importing fs nor calling statSync in WCanvas.mjs`, function() {
            let strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((v) => v.replace(/(^|\s)\/\/.*$/, '')).join('\n')
            let scan = (s) => {
                let c = strip(s)
                let r = []
                if (/(\bfrom\s+|\brequire\s*\(\s*)['"`](node:)?fs(\/promises)?['"`]/.test(c)) {
                    r.push('fs import')
                }
                if (/\b(statSync|lstatSync|fstatSync)\b/.test(c)) {
                    r.push('stat')
                }
                return r
            }

            //盲點自測(掃描器先過): 匯入、具名匯入、解構別名、中括號字串、行註解、區塊註解、CRLF行尾、字串內之//
            assert.strict.deepStrictEqual(scan(`import fs from 'fs'`), ['fs import'])
            assert.strict.deepStrictEqual(scan(`import { statSync } from 'node:fs'`), ['fs import', 'stat'])
            assert.strict.deepStrictEqual(scan(`const fs = require('fs')`), ['fs import'])
            assert.strict.deepStrictEqual(scan(`let { statSync: st } = fs`), ['stat'])
            assert.strict.deepStrictEqual(scan(`fs['statSync'](fp)`), ['stat'])
            assert.strict.deepStrictEqual(scan(`// fs.statSync(fp)\n/* import fs from 'fs' */\nlet a = 1`), [])
            assert.strict.deepStrictEqual(scan(`let a = 1 // statSync\r\nlet b = 2 // import fs from 'fs'\r\n`), [])
            assert.strict.deepStrictEqual(scan(`let u = 'https://x'; fs.statSync(u)`), ['stat'])

            let src = fs.readFileSync(path.resolve('./src/WCanvas.mjs'), 'utf8')
            assert.strict.ok(src.length > 1000, `WCanvas.mjs must be scanned`)
            assert.strict.deepStrictEqual(scan(src), [])
            assert.strict.ok(/import\s+fsIsFile\s+from\s+'wsemi\/src\/fsIsFile\.mjs'/.test(src), `fsIsFile of wsemi must be imported`)
            assert.strict.ok(/\bfsIsFile\([^{}]*,\s*\{\s*followLink:\s*true\s*\}\s*\)/.test(strip(src)), `fsIsFile must be called with followLink: true`)
        })

        //win32-x64之檢查值: 平台與架構皆依字串全等; 取預設時為本機值
        it(`should report supported only for win32 with x64 in the canvas-platform event`, async function() {
            let t = await setup('supported')
            await t.call()
            let e = t.evs.find((v) => v.type === 'canvas-platform')
            assert.strict.deepStrictEqual({ ...e }, { type: 'canvas-platform', platform: 'win32', arch: 'x64', supported: true })
        })

        //canvas套件找不到: 於下載前即reject E_CANVAS_MISSING(不白下載15MB)
        it(`should reject E_CANVAS_MISSING before downloading when the canvas package cannot be resolved`, async function() {
            let t = await setup('missing', { canvas: 'none' })
            let err = await withoutCanvas(() => catchErr(() => t.call()))
            assert.strict.equal(err && err.code, 'E_CANVAS_MISSING', err && err.message)
            assert.strict.deepStrictEqual(fetched, [])
            assert.strict.deepStrictEqual(hits, [])
            for (let s of ['--omit=optional', '--ignore-scripts']) { //對應: README〈外部執行檔〉, canvas未裝上之兩種原因與重裝之作法寫於訊息
                assert.ok(err.message.includes(s), err.message)
            }
        })

    })

    describe(`placement into canvas build/Release`, function() {

        //首次: 取得假組(下載、解出、逐檔校驗), 先放置後才載入canvas(假canvas載入時即讀build/Release), 回傳canvas之匯出原樣
        it(`should download once, place every member into build/Release before loading canvas, and return the exports of canvas as they are`, async function() {
            let t = await setup('first')
            let C = await t.call()
            assert.strict.equal(C.stub, true)
            assert.strict.equal(C.nodeLength, 3000) //載入時canvas.node已在
            assert.strict.deepStrictEqual(C.dlls, ['liba-1.dll', 'libb-2.dll']) //載入時dll已在
            assert.strict.equal(typeof C.createCanvas, 'function')
            assert.strict.equal(typeof C.loadImage, 'function')
            assert.strict.equal(typeof C.registerFont, 'function')
            assert.strict.deepStrictEqual(hashesOf(t.pkg.fdRelease), want())
            assert.strict.equal(fs.existsSync(path.join(t.pkg.fdRelease, 'binding.sln')), false) //不列入清單之建置中繼檔不放置
            assert.strict.deepStrictEqual(hits, [urlPath])

            //事件: 下載、解出、發布於前, 其後才放置(canvas.node最後), 最後載入
            let ts = typesOf(t.evs)
            assert.strict.equal(ts.includes('download') && ts.includes('extract') && ts.includes('publish'), true, ts.join())
            let places = t.evs.filter((e) => e.type === 'canvas-place')
            assert.strict.deepStrictEqual(places.map((e) => [path.posix.basename(e.path), e.result]), [['liba-1.dll', 'copy'], ['libb-2.dll', 'copy'], ['canvas.node', 'copy']])
            assert.strict.equal(ts.indexOf('publish') < ts.indexOf('canvas-place'), true)
            assert.strict.deepStrictEqual({ ...t.evs.find((e) => e.type === 'canvas-placed') }, { type: 'canvas-placed', total: 3, copied: 3, skipped: 0, exists: 0 })
            assert.strict.deepStrictEqual({ ...t.evs[t.evs.length - 1] }, { type: 'canvas-load', ok: true, code: null })
        })

        //回傳canvas之module.exports本身(原樣, 非複本或命名空間)
        it(`should return the module.exports of canvas itself`, async function() {
            let t = await setup('identity')
            let C = await t.call()
            let C2 = (await import('module')).createRequire(import.meta.url)(path.join(t.pkg.fdCanvas, 'index.js'))
            assert.strict.equal(C, C2)
        })

        //放置後載入canvas失敗: E_CANVAS_LOAD(帶cause與canvas-load事件), 修正後同行程再呼叫可成功(不被快取之失敗所困)
        //V20(2026-12-14裁4): 訊息不帶路徑與原生錯誤之message, 載入失敗之原因在結構欄位err.detail(結構欄位不在V20之限), 套件資料夾在err.dir; cause為不含路徑之固定詞彙(只留code)
        it(`should reject E_CANVAS_LOAD when canvas cannot be loaded after the placement, with the reason in err.detail and the folder in err.dir (not in the message), and succeed on a later call in the same process once it can`, async function() {
            let t = await setup('loadFail')
            let err = await withEnv({ W_CANVAS_STUB_FAIL: '1' }, async() => {
                return await catchErr(() => t.call())
            })
            assert.strict.equal(err && err.code, 'E_CANVAS_LOAD', err && err.message)
            assert.strict.equal(err.detail, 'stub load failure')
            assert.strict.equal(err.dir, t.pkg.fdCanvas)
            assert.ok(Object.prototype.propertyIsEnumerable.call(err, 'detail') && Object.prototype.propertyIsEnumerable.call(err, 'dir'), 'detail and dir must be own enumerable fields')
            assert.ok(err.cause instanceof Error && err.cause.message === 'operation failed' && err.cause.code === undefined, 'cause must be the path-free fixed vocabulary')
            assert.ok(!err.message.includes(t.pkg.fdCanvas) && !err.message.includes('stub load failure'), 'the message must carry neither the folder nor the native message')
            assert.strict.deepStrictEqual(leaksOf(err.message), [], err.message)
            assert.strict.deepStrictEqual({ ...t.evs[t.evs.length - 1] }, { type: 'canvas-load', ok: false, code: null })
            assert.strict.deepStrictEqual(hashesOf(t.pkg.fdRelease), want()) //放置已完成(載入失敗與放置無關)
            let C = await t.call()
            assert.strict.equal(C.stub, true)
        })

        //E_CANVAS_LOAD之訊息(V20, 裁4): 括號內為載入錯誤之code(須為英數與底線之固定詞彙, 無code或形狀不合者為'error'), 不帶原生message與路徑; 原生message(非Error之丟出值則為其字串)在err.detail; cause為固定詞彙(有合格code者附code, 否則只有operation failed); canvas-load事件之code(onTrace之欄位不變)仍為原錯誤之code(無則null)
        it(`should word the E_CANVAS_LOAD message with a path-free code only, and carry what the load threw in err.detail (an error with a code, one without, an odd code, a path in the native message, a thrown string, a thrown null)`, async function() {
            let cases = [
                { tag: 'withCode', src: `let e = new Error('dlopen failed here'); e.code = 'ERR_DLOPEN_FAILED'; throw e`, code: 'ERR_DLOPEN_FAILED', detail: () => 'dlopen failed here', evCode: 'ERR_DLOPEN_FAILED', cause: ['operation failed (code ERR_DLOPEN_FAILED)', 'ERR_DLOPEN_FAILED'] },
                { tag: 'noCode', src: `throw new Error('no code here')`, code: 'error', detail: () => 'no code here', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'oddCode', src: `let e = new Error('odd'); e.code = 'C:\\\\secret\\\\x.node'; throw e`, code: 'error', detail: () => 'odd', evCode: 'C:\\secret\\x.node', cause: ['operation failed', undefined] },
                { tag: 'pathInMessage', src: `throw new Error('cannot open ' + __dirname + '/build/Release/canvas.node')`, code: 'error', detail: (t) => `cannot open ${t.pkg.fdCanvas.replace(/\\/g, '/')}/build/Release/canvas.node`, evCode: null, cause: ['operation failed', undefined] },
                { tag: 'thrownString', src: `throw 'plain failure'`, code: 'error', detail: () => 'plain failure', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'thrownNull', src: `throw null`, code: 'error', detail: () => '', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'thrownUndefined', src: `throw undefined`, code: 'error', detail: () => '', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'messageNotString', src: `throw { message: 5 }`, code: 'error', detail: () => '5', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'plainObject', src: `throw {}`, code: 'error', detail: () => '{}', evCode: null, cause: ['operation failed', undefined] },
                { tag: 'moduleNotFound', src: `let e = new Error('cannot find x'); e.code = 'MODULE_NOT_FOUND'; throw e`, code: 'MODULE_NOT_FOUND', detail: () => 'cannot find x', evCode: 'MODULE_NOT_FOUND', cause: ['operation failed (code MODULE_NOT_FOUND)', 'MODULE_NOT_FOUND'] },
                { tag: 'addonsDisabled', src: `let e = new Error('addons disabled'); e.code = 'ERR_DLOPEN_DISABLED'; throw e`, code: 'ERR_DLOPEN_DISABLED', detail: () => 'addons disabled', evCode: 'ERR_DLOPEN_DISABLED', cause: ['operation failed (code ERR_DLOPEN_DISABLED)', 'ERR_DLOPEN_DISABLED'] },
                { tag: 'codeOutsideAllowedSet', src: `let e = new Error('odd load failure'); e.code = 'ERR_WEIRD'; throw e`, code: 'error', detail: () => 'odd load failure', evCode: 'ERR_WEIRD', cause: ['operation failed', undefined] }, //getDiagBriefErr之允許集合外之碼(原為英數底線即放行): 訊息與cause不帶碼, 事件欄位與detail不變
                { tag: 'codeAsGetter', src: `let e = new Error('getter code'); Object.defineProperty(e, 'code', { get() { return 'EPERM' } }); throw e`, code: 'error', detail: () => 'getter code', evCode: 'EPERM', cause: ['operation failed', undefined] }, //存取器之code不執行(原讀取)
            ]
            for (let c of cases) {
                let t = await setup(`loadMsg-${c.tag}`)
                fs.writeFileSync(path.join(t.pkg.fdCanvas, 'index.js'), `'use strict'\n${c.src}\n`)
                let err = await catchErr(() => t.call())
                assert.strict.equal(err && err.code, 'E_CANVAS_LOAD', `${c.tag}: ${err && err.message}`)
                assert.strict.equal(err.message, `w-canvas: canvas could not be loaded (${c.code}). The reason is in err.detail.`)
                assert.strict.deepStrictEqual(leaksOf(err.message), [], `${c.tag}: ${err.message}`)
                assert.ok(String(err.detail).replace(/\\/g, '/') === c.detail(t).replace(/\\/g, '/'), `${c.tag}: detail`)
                assert.strict.equal(err.dir, t.pkg.fdCanvas)
                assert.ok(err.cause instanceof Error && err.cause.message === c.cause[0] && err.cause.code === c.cause[1], `${c.tag}: cause must be the fixed vocabulary`)
                assert.strict.deepStrictEqual({ ...t.evs[t.evs.length - 1] }, { type: 'canvas-load', ok: false, code: c.evCode })
            }
        })

        //a/2、b/4、D3: 載入時丟出任何值(null、字串、讀取code即拋錯之物件、已撤銷之Proxy等), 有無onTrace皆為E_CANVAS_LOAD(不為丟出值本身或讀取時之原生錯誤); canvas-load事件照送, 讀不出之code為null
        it(`should reject E_CANVAS_LOAD whatever the load throws, with and without onTrace, and report a code that cannot be read as null in the canvas-load event`, async function() {
            let cases = [
                { tag: 'thrownNull', src: `throw null`, evCode: null },
                { tag: 'thrownUndefined', src: `throw undefined`, evCode: null },
                { tag: 'thrownString', src: `throw 'plain failure'`, evCode: null },
                { tag: 'thrownNumber', src: `throw 5`, evCode: null },
                { tag: 'codeAccessorThrows', src: `let e = new Error('x'); Object.defineProperty(e, 'code', { get() { throw new Error('SECRET-CODE') } }); throw e`, evCode: null },
                { tag: 'codeAccessorThrowsNull', src: `let e = {}; Object.defineProperty(e, 'code', { get() { throw null } }); throw e`, evCode: null },
                { tag: 'revokedProxy', src: `let r = Proxy.revocable({}, {}); r.revoke(); throw r.proxy`, evCode: null },
                { tag: 'revokedProxyOfFunction', src: `let r = Proxy.revocable(function() {}, {}); r.revoke(); throw r.proxy`, evCode: null },
                { tag: 'codeUndefined', src: `let e = new Error('x'); e.code = undefined; throw e`, evCode: null },
                { tag: 'codeNull', src: `let e = new Error('x'); e.code = null; throw e`, evCode: null },
                { tag: 'codeKept', src: `let e = new Error('x'); e.code = 'ERR_DLOPEN_FAILED'; throw e`, evCode: 'ERR_DLOPEN_FAILED' },
            ]
            for (let c of cases) {
                let t = await setup(`loadAny-${c.tag}`)
                fs.writeFileSync(path.join(t.pkg.fdCanvas, 'index.js'), `'use strict'\n${c.src}\n`)
                for (let withTrace of [true, false]) {
                    let title = `${c.tag}, onTrace ${withTrace}`
                    let err = await catchErr(() => t.call(withTrace ? {} : { onTrace: undefined }))
                    assert.ok(err instanceof Error, `${title}: must reject with an Error`)
                    assert.strict.equal(err.code, 'E_CANVAS_LOAD', title)
                    assert.strict.equal(err.dir, t.pkg.fdCanvas, title)
                    assert.ok(!err.message.includes('SECRET') && !String(err.detail).includes('SECRET'), `${title}: the accessor error must not leak`)
                }
                let evs = t.evs.filter((e) => e.type === 'canvas-load').map((e) => ({ ...e }))
                assert.strict.deepStrictEqual(evs, [{ type: 'canvas-load', ok: false, code: c.evCode }], c.tag)
            }
        })

        //E_CANVAS_LOAD之detail對讀不出之丟出值(原detailOf之固定詞彙unreadable error, 現為wsemi之getErrorMessage之輸出): message之存取器拋錯之Error得[object Error]、已撤銷之Proxy得空字串; 兩者之訊息與cause仍為固定詞彙(不帶存取器所拋錯之內容)且不拋出原錯誤
        it(`should carry the thrown value that cannot be read in err.detail as getErrorMessage words it, with the message and the cause still fixed words (an error whose message accessor throws, a revoked proxy)`, async function() {
            let cases = [
                { tag: 'messageAccessorThrows', src: `let e = new Error('x'); Object.defineProperty(e, 'message', { get() { throw new Error('SECRET-ACCESSOR') } }); throw e`, detail: '[object Error]' },
                { tag: 'revokedProxy', src: `let r = Proxy.revocable({}, {}); r.revoke(); throw r.proxy`, detail: '' },
            ]
            for (let c of cases) {
                let t = await setup(`loadUnreadable-${c.tag}`)
                fs.writeFileSync(path.join(t.pkg.fdCanvas, 'index.js'), `'use strict'\n${c.src}\n`)
                let err = await catchErr(() => t.call())
                assert.strict.equal(err && err.code, 'E_CANVAS_LOAD', `${c.tag}: ${err && err.message}`)
                assert.strict.equal(err.message, `w-canvas: canvas could not be loaded (error). The reason is in err.detail.`, c.tag)
                assert.strict.equal(err.detail, c.detail, c.tag)
                assert.ok(err.cause instanceof Error && err.cause.message === 'operation failed' && err.cause.code === undefined, `${c.tag}: cause must be the fixed vocabulary`)
                assert.ok(!String(err.detail).includes('SECRET') && !err.message.includes('SECRET'), `${c.tag}: the accessor error must not leak`)
            }
        })

        //第二次: 快取命中(不下載、不解出)、放置全略過(各檔仍為同一檔案, 未被重寫)
        it(`should take the second call from the cache without downloading, and skip every file that already matches (not rewritten)`, async function() {
            let t = await setup('second')
            await t.call()
            let ino = {}
            for (let n of fs.readdirSync(t.pkg.fdRelease)) {
                ino[n] = fs.statSync(path.join(t.pkg.fdRelease, n), { bigint: true }).ino
            }
            t.evs.length = 0
            hits.length = 0
            let C = await t.call()
            assert.strict.equal(C.stub, true)
            assert.strict.deepStrictEqual(hits, [])
            let ts = typesOf(t.evs)
            assert.strict.equal(ts.includes('download') || ts.includes('extract') || ts.includes('publish'), false, ts.join())
            assert.strict.deepStrictEqual({ ...t.evs.find((e) => e.type === 'cache') }, { type: 'cache', name: 'canvas', hit: true })
            assert.strict.deepStrictEqual({ ...t.evs.find((e) => e.type === 'canvas-placed') }, { type: 'canvas-placed', total: 3, copied: 0, skipped: 3, exists: 0 })
            for (let n of Object.keys(ino)) {
                assert.strict.equal(fs.statSync(path.join(t.pkg.fdRelease, n), { bigint: true }).ino, ino[n], n)
            }
        })

        //build/Release之檔被竄改或缺漏(⑦): 只補正有問題之檔, 其餘不動, 同夾之他檔不動
        it(`should repair only the files of build/Release that were tampered with or are missing, and leave the others and unrelated files alone`, async function() {
            let cases = [
                ['flip a byte of a dll (same size)', 'liba-1.dll', (fp) => {
                    let b = fs.readFileSync(fp)
                    b[100] = b[100] ^ 0xff
                    fs.writeFileSync(fp, b)
                }],
                ['delete a dll', 'libb-2.dll', (fp) => fs.rmSync(fp)],
                ['truncate canvas.node to 0 bytes', 'canvas.node', (fp) => fs.writeFileSync(fp, '')],
                ['append a byte to a dll', 'liba-1.dll', (fp) => fs.appendFileSync(fp, 'x')],
                ['replace canvas.node by another file of the same size', 'canvas.node', (fp) => fs.writeFileSync(fp, Buffer.alloc(3000, 7))],
            ]
            for (let [title, name, mutate] of cases) {
                let t = await setup('repair')
                await t.call()
                let fpOther = path.join(t.pkg.fdRelease, 'other.txt')
                fs.writeFileSync(fpOther, 'keep')
                let ino = {}
                for (let n of fs.readdirSync(t.pkg.fdRelease)) {
                    ino[n] = fs.statSync(path.join(t.pkg.fdRelease, n), { bigint: true }).ino
                }
                mutate(path.join(t.pkg.fdRelease, name))
                t.evs.length = 0
                await t.call()
                let places = t.evs.filter((e) => e.type === 'canvas-place')
                assert.strict.deepStrictEqual(places.filter((e) => e.result === 'copy').map((e) => path.posix.basename(e.path)), [name], title)
                assert.strict.equal(places.filter((e) => e.result === 'skip').length, 2, title)
                let h = hashesOf(t.pkg.fdRelease)
                assert.strict.equal(h['other.txt'], sha256Of(Buffer.from('keep')), title)
                delete h['other.txt']
                assert.strict.deepStrictEqual(h, want(), title)
                for (let n of Object.keys(ino)) {
                    if (n !== name) {
                        assert.strict.equal(fs.statSync(path.join(t.pkg.fdRelease, n), { bigint: true }).ino, ino[n], `${title}: ${n} must not be rewritten`)
                    }
                }
                assert.strict.equal(fs.readdirSync(t.pkg.fdRelease).some((n) => n.endsWith('.tmp')), false, title)
            }
        })

        //快取中之檔被竄改(⑥): 偵測並自來源重取(整組), 不使用竄改之檔
        it(`should detect a tampered file in the cache and fetch the bundle again`, async function() {
            let t = await setup('cacheTamper')
            await t.call()
            let fpCache = path.join(t.base.cacheDir, fb.bundleId, 'build', 'Release', 'libb-2.dll')
            let b = fs.readFileSync(fpCache)
            b[10] = b[10] ^ 0xff
            fs.writeFileSync(fpCache, b)
            t.evs.length = 0
            hits.length = 0
            await t.call()
            assert.strict.deepStrictEqual({ ...t.evs.find((e) => e.type === 'cache') }, { type: 'cache', name: 'canvas', hit: false })
            assert.strict.deepStrictEqual(hits, [urlPath]) //重取
            assert.strict.equal(sha256Of(fs.readFileSync(fpCache)), fb.members.find((m) => m.path.endsWith('libb-2.dll')).sha256)
            assert.strict.equal(t.evs.find((e) => e.type === 'publish').result, 'replaced')
            assert.strict.deepStrictEqual(hashesOf(t.pkg.fdRelease), want())
        })

        //版本綁定: 預建檔須與canvas之JS同版, 不同版時於放置前reject E_VERSION, build/Release不被寫入
        it(`should reject E_VERSION when the installed canvas differs from the version of the manifest, before placing anything`, async function() {
            let t = await setup('version', { stubVersion: verOther })
            let err = await catchErr(() => t.call())
            assert.strict.equal(err && err.code, 'E_VERSION', err && err.message)
            assert.strict.equal(err.installed, verOther)
            assert.strict.equal(err.expected, fb.manifest.version) //清單所載之版本(假檔案組之清單版本為釘選版本)
            assert.strict.equal(err.expected, verPinned)
            assert.strict.equal(err.message.includes(verOther) && err.message.includes(verPinned), true, err.message)
            //V20(裁4): 訊息保留兩個版本號與處置, 不帶canvas套件資料夾之路徑(改在結構欄位err.dir)
            assert.strict.equal(err.message, `w-canvas: canvas ${verOther} is installed, but the prebuilt files of this w-canvas are for canvas ${verPinned}. Install canvas ${verPinned} exactly (w-canvas pins that version; check overrides, resolutions or a hoisted canvas of another version).`)
            assert.strict.deepStrictEqual(leaksOf(err.message), [], err.message)
            assert.strict.equal(err.dir, t.pkg.fdCanvas)
            assert.ok(Object.prototype.propertyIsEnumerable.call(err, 'dir'), 'dir must be an own enumerable field')
            assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
        })

        //錯誤物件(wsemi之genErr): Error之實例, code與附加欄位為自有可列舉屬性, cause為自有不可列舉屬性(同原生之new Error(msg, { cause }))
        it(`should give the errors the native shape: an Error with own enumerable code and fields, and cause as an own non-enumerable property (E_PLATFORM, E_VERSION, E_CANVAS_LOAD)`, async function() {
            let shape = (err, code, fields, hasCause) => {
                assert.ok(err instanceof Error, `${code}: instance of Error`)
                assert.strict.equal(err.code, code)
                assert.ok(Object.prototype.propertyIsEnumerable.call(err, 'code'), `${code}: code must be enumerable`)
                for (let [k, v] of Object.entries(fields)) {
                    assert.ok(Object.prototype.propertyIsEnumerable.call(err, k) && err[k] === v, `${code}.${k}`)
                }
                assert.strict.equal(Object.prototype.hasOwnProperty.call(err, 'cause'), hasCause, `${code}: own cause`)
                if (hasCause) {
                    assert.ok(!Object.prototype.propertyIsEnumerable.call(err, 'cause'), `${code}: cause must not be enumerable`)
                }
                assert.ok(!Object.keys(err).includes('stack') && !Object.keys(err).includes('message'), `${code}: message and stack stay non-enumerable`)
            }
            let t1 = await setup('shapePlat')
            shape(await catchErr(() => t1.call({ platform: 'linux', arch: 'x64' })), 'E_PLATFORM', { platform: 'linux', arch: 'x64' }, false)
            let t2 = await setup('shapeVer', { stubVersion: verOther })
            shape(await catchErr(() => t2.call()), 'E_VERSION', { installed: verOther, expected: verPinned, dir: t2.pkg.fdCanvas }, false)
            let t3 = await setup('shapeLoad')
            let errLoad = await withEnv({ W_CANVAS_STUB_FAIL: '1' }, async() => {
                return await catchErr(() => t3.call())
            })
            shape(errLoad, 'E_CANVAS_LOAD', { detail: 'stub load failure', dir: t3.pkg.fdCanvas }, true)
            assert.ok(errLoad.cause instanceof Error && errLoad.cause.message === 'operation failed') //固定詞彙(V20)
        })

        //canvas套件之package.json經wsemi之fsReadJson讀取: 無法解析(非JSON、為null)者視為找不到canvas套件, 於下載前reject E_CANVAS_MISSING
        it(`should reject E_CANVAS_MISSING before downloading when the package.json of canvas is not valid JSON or is null`, async function() {
            for (let text of ['{not json', 'null', '']) {
                let t = await setup('badPkgJson')
                fs.writeFileSync(path.join(t.pkg.fdCanvas, 'package.json'), text)
                let err = await catchErr(() => t.call())
                assert.strict.equal(err && err.code, 'E_CANVAS_MISSING', `${JSON.stringify(text)}: ${err && err.message}`)
                assert.strict.deepStrictEqual(fetched, [])
                assert.strict.deepStrictEqual(hits, [])
            }
        })

        //Node自身解析canvas/package.json時會先拒收非物件之內容(ERR_INVALID_PACKAGE_CONFIG, 上案走此路); 本案以替身模擬「解析成功後, fsReadJson讀得之內容不是物件」(檔案於解析後被換掉、截斷或讀取失敗): 一樣視為找不到canvas套件, 於下載前reject E_CANVAS_MISSING, 不當作版本'undefined'繼續
        it(`should reject E_CANVAS_MISSING before downloading when the package.json of canvas resolves but is read as something other than an object (array, number, null, string, broken JSON, read error)`, async function() {
            let readOrig = fs.readFileSync
            let sameFile = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(b).toLowerCase()
            let reads = [['array', '[1]'], ['number', '5'], ['null', 'null'], ['string', '"a"'], ['broken', '{not json'], ['readError', new Error('read failed')]]
            for (let [tag, fake] of reads) {
                let t = await setup(`nonObjPkgJson-${tag}`)
                let fp = path.join(t.pkg.fdCanvas, 'package.json')
                let n = 0
                fs.readFileSync = function(f, ...args) {
                    if (typeof f === 'string' && sameFile(f, fp)) {
                        n++
                        if (fake instanceof Error) {
                            throw fake
                        }
                        return fake
                    }
                    return readOrig.call(this, f, ...args)
                }
                let err = null
                try {
                    err = await catchErr(() => t.call())
                }
                finally {
                    fs.readFileSync = readOrig
                }
                assert.strict.equal(n, 1, `${tag}: the package.json of canvas is read once by fsReadJson`)
                assert.strict.equal(err && err.code, 'E_CANVAS_MISSING', `${tag}: ${err && err.message}`)
                assert.strict.deepStrictEqual(fetched, [])
                assert.strict.deepStrictEqual(hits, [])
            }
        })

        //fsReadJson去除UTF-8之BOM: canvas套件之package.json帶BOM(部分編輯器存檔所致)時照常讀取版本, 不被誤判為找不到canvas套件
        it(`should read the version from a package.json of canvas that starts with a UTF-8 BOM`, async function() {
            let t = await setup('bomPkgJson')
            fs.writeFileSync(path.join(t.pkg.fdCanvas, 'package.json'), `\u{FEFF}${JSON.stringify({ name: 'canvas', version: verPinned, main: 'index.js' })}`)
            let C = await t.call()
            assert.strict.equal(C.stub, true)
        })

        //同行程內同時多次呼叫: 共用同一次放置(每檔只放置一次), 皆成功並得同一匯出
        it(`should share one placement among simultaneous calls in the same process`, async function() {
            let t = await setup('inproc')
            let evs = [[], [], []]
            let rs = await Promise.all(evs.map((es) => t.call({ onTrace: (e) => es.push(e) })))
            assert.strict.equal(rs.every((C) => C === rs[0] && C.stub === true), true)
            assert.strict.equal(evs.reduce((a, es) => a + countOf(es, 'canvas-place'), 0), 3)
            for (let es of evs) {
                assert.strict.deepStrictEqual({ ...es.find((e) => e.type === 'canvas-placed') }, { type: 'canvas-placed', total: 3, copied: 3, skipped: 0, exists: 0 })
            }
            //D4: 加入他人之放置者各得一則固定事件(無其他欄位), 進行放置者沒有
            let joins = evs.map((es) => es.filter((e) => e.type === 'canvas-place-join').map((e) => ({ ...e })))
            assert.strict.deepStrictEqual(joins.map((v) => v.length).sort(), [0, 1, 1])
            assert.strict.deepStrictEqual(joins.flat(), [{ type: 'canvas-place-join' }, { type: 'canvas-place-join' }])
            assert.strict.deepStrictEqual(evs[joins.findIndex((v) => v.length === 0)].filter((e) => e.type === 'canvas-place').length, 3)
            assert.strict.deepStrictEqual(hits, [urlPath])
            assert.strict.deepStrictEqual(hashesOf(t.pkg.fdRelease), want())
        })

        //joinRun, 同時呼叫WCanvas於同一canvas資料夾而快取夾各異之情境: 第一個呼叫進行放置時, 其餘呼叫皆已加入(各送出canvas-place-join)之後才讓放置繼續(事件閘門, 不以等待時間同步)
        //callers為[{ cache(快取夾名), fail(其來源之複製是否失敗), gone(失敗時其快取夾是否已被移除), denied(失敗後是否取不到其快取夾之實際位置) }]; prepare(dirOf)於取得各快取夾之前執行; 回傳{ rs(各呼叫之{ C }或{ err }), evs(各呼叫之事件), copies(各快取夾之第一個檔之複製次數), t }
        let joinRun = async(tag, callers, prepare = () => {}) => {
            let t = await setup(tag)
            let dirOf = (c) => path.join(t.pkg.fdPkg, c)
            prepare(dirOf)
            for (let c of new Set(callers.map((v) => v.cache))) {
                await t.W.ensureBins({ cacheDir: dirOf(c), mirror: '', offline: false })
            }
            let evs = callers.map(() => [])
            let copies = {}
            let open = null
            let gate = new Promise((resolve) => {
                open = resolve
            })
            let reached = null
            let started = new Promise((resolve) => {
                reached = resolve
            })
            let joined = 0
            let timer = setTimeout(open, 15000) //安全上限: 沒有加入事件之版本不致懸置(其後之斷言會失敗)
            let copyOrig = fs.promises.copyFile
            let realOrig = fs.realpathSync.native
            let deny = (fd) => {
                fs.realpathSync.native = (p, ...rest) => {
                    if (String(p).toLowerCase().startsWith(fd.toLowerCase())) {
                        throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
                    }
                    return realOrig.call(fs.realpathSync, p, ...rest)
                }
            }
            fs.promises.copyFile = async(a, b, ...rest) => {
                let c = callers.find((v) => String(a).startsWith(dirOf(v.cache) + path.sep))
                if (String(a).endsWith('liba-1.dll')) {
                    copies[c.cache] = (copies[c.cache] || 0) + 1
                }
                reached()
                await gate
                if (c.fail) {
                    if (c.gone) {
                        fs.rmSync(dirOf(c.cache), { recursive: true, force: true })
                    }
                    if (c.denied) {
                        deny(dirOf(c.cache))
                    }
                    throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
                }
                return copyOrig.call(fs.promises, a, b, ...rest)
            }
            let rs = null
            try {
                let start = (c, i, onJoin = () => {}) => t.W({
                    ...t.base,
                    cacheDir: dirOf(c.cache),
                    onTrace: (e) => {
                        evs[i].push(e)
                        if (e.type === 'canvas-place-join') {
                            onJoin()
                            joined++
                            if (joined === callers.length - 1) {
                                open()
                            }
                        }
                    },
                }).then((C) => ({ C }), (err) => ({ err }))
                let ps = [start(callers[0], 0)]
                await started
                for (let i = 1; i < callers.length; i++) { //前一個加入之後才呼叫下一個, 使加入之先後固定(再試依加入之先後); 沒有加入事件之版本則待其結束
                    await new Promise((resolve) => {
                        let p = start(callers[i], i, resolve)
                        ps.push(p)
                        p.then(resolve)
                    })
                }
                rs = await Promise.all(ps)
            }
            finally {
                clearTimeout(timer)
                open()
                fs.promises.copyFile = copyOrig
                fs.realpathSync.native = realOrig
            }
            return { rs, evs, copies, t }
        }

        //D4: 加入他人之放置而其失敗時, 來源(快取夾)不同者以自己之來源再試, 不因他人之來源而失敗
        it(`should place from its own cache folder when the placement it had joined fails and that one used another cache folder`, async function() {
            let r = await joinRun('joinOther', [{ cache: 'c1', fail: true }, { cache: 'c2', fail: false }])
            assert.strict.equal(r.rs[0].err && r.rs[0].err.code, 'E_COPY')
            assert.strict.equal(r.rs[1].err, undefined, `the caller with a good cache folder must succeed: ${r.rs[1].err && r.rs[1].err.message}`)
            assert.strict.equal(r.rs[1].C.stub, true)
            assert.strict.deepStrictEqual(r.copies, { c1: 1, c2: 1 })
            assert.strict.deepStrictEqual(r.evs.map((es) => countOf(es, 'canvas-place-join')), [0, 1])
            assert.strict.deepStrictEqual(hashesOf(r.t.pkg.fdRelease), want())
        })

        //D4: 來源相同者不重試(再試亦同一結果), 得同一錯誤
        it(`should reject with the same error, without another try, when the joined placement fails and both use the same cache folder`, async function() {
            let r = await joinRun('joinSame', [{ cache: 'c1', fail: true }, { cache: 'c1', fail: true }])
            assert.strict.deepStrictEqual(r.rs.map((v) => v.err && v.err.code), ['E_COPY', 'E_COPY'])
            assert.strict.deepStrictEqual(r.copies, { c1: 1 })
            assert.strict.deepStrictEqual(r.evs.map((es) => countOf(es, 'canvas-place-join')), [0, 1])
        })

        //R-CANVAS-PLACE-01 之 5: 來源是否相同依實際位置判斷(Windows不分大小寫): 同一快取資料夾以不同大小寫或經連結給予者為同一來源, 得同一錯誤而不再試
        it(`should treat the same cache folder given in another letter case (Windows) or through a link as the same source`, async function() {
            let cases = [{
                tag: 'link',
                names: ['c1', 'c2'],
                prepare: (dirOf) => {
                    fs.mkdirSync(dirOf('c1'))
                    fs.symlinkSync(dirOf('c1'), dirOf('c2'), 'junction')
                },
            }]
            if (process.platform === 'win32') {
                cases.push({ tag: 'case', names: ['c1', 'C1'] })
                cases.push({ tag: 'gone', names: ['c1', 'C1'], gone: true }) //快取夾已被移除者, 其段之大小寫依所給之寫法
                cases.push({ tag: 'denied', names: ['c1', 'C1'], denied: true }) //取不到實際位置者以絕對路徑比對
                cases.push({ tag: 'sigma', names: ['ΑΣ', 'ασ'], gone: true }) //字尾為希臘字母Σ者: 於Windows為同一資料夾
            }
            for (let c of cases) {
                let r = await joinRun(`joinAlias-${c.tag}`, c.names.map((cache) => ({ cache, fail: true, gone: c.gone, denied: c.denied })), c.prepare)
                assert.strict.deepStrictEqual(r.rs.map((v) => v.err && v.err.code), ['E_COPY', 'E_COPY'], c.tag)
                assert.ok(r.rs[0].err === r.rs[1].err, `${c.tag}: both callers must get the same error object`)
                assert.strict.deepStrictEqual(r.copies, { [c.names[0]]: 1 }, c.tag)
                assert.strict.deepStrictEqual(r.evs.map((es) => countOf(es, 'canvas-place-join')), [0, 1], c.tag)
            }
        })

        //D4: 三者以上時依序各以自己之來源試一次, 期間仍只有一個放置在進行(其餘再加入)
        it(`should let each waiting caller try its own cache folder at most once, one placement at a time, until one succeeds`, async function() {
            let r = await joinRun('joinChain', [{ cache: 'c1', fail: true }, { cache: 'c2', fail: true }, { cache: 'c3', fail: false }])
            assert.strict.deepStrictEqual(r.rs.map((v) => (v.err ? v.err.code : v.C.stub)), ['E_COPY', 'E_COPY', true])
            assert.strict.deepStrictEqual(r.copies, { c1: 1, c2: 1, c3: 1 })
            assert.strict.deepStrictEqual(r.evs.map((es) => countOf(es, 'canvas-place-join')), [0, 1, 2])
            assert.strict.deepStrictEqual(hashesOf(r.t.pkg.fdRelease), want())
        })

        //離線(④): 無快取、無鏡像時E_OFFLINE_MISSING, 列出全組, 不連網、不放置; 環境變數W_BIN_OFFLINE與選項offline皆可
        //規格 O3、§8 T6(2026-11-18改)與〈輸入參數之檢測機制〉V20: 訊息只列組名與準備方法, 不帶sha256、路徑、成員檔名; 應放之組資料夾與逐成員(path、sha256、size、missing、cachePath、mirrorPath)在結構欄位err.missing[0].bundle(結構欄位屬契約, 不在「訊息」之限)
        it(`should reject E_OFFLINE_MISSING when offline with an empty cache and no mirror, listing the whole bundle in err.missing[] (the message carries no path nor sha256), without network nor placement`, async function() {
            let t = await setup('offline')
            let err = await catchErr(() => t.call({ offline: true }))
            assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)

            //結構欄位: 單一缺項(整組), 組資料夾為應放之快取位置
            let byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
            assert.strict.equal(err.missing.length, 1)
            let m = err.missing[0]
            assert.strict.equal(m.name, 'canvas')
            assert.strict.equal(m.cachePath, path.join(t.base.cacheDir, fb.bundleId))
            assert.strict.equal(m.mirrorPath, null) //未設鏡像
            assert.strict.equal(m.sha256, null) //檔案組無單一sha256
            assert.strict.equal(m.size, fb.members.reduce((a, v) => a + v.size, 0)) //全組總大小
            assert.strict.equal(m.bundle.id, fb.bundleId)
            //全組逐成員: 3檔皆缺, 各檔之sha256、大小與應放之快取位置
            assert.strict.equal(m.bundle.files.length, 3)
            assert.strict.deepStrictEqual(
                [...m.bundle.files].sort(byPath).map((f) => [f.path, f.sha256, f.size, f.missing, f.cachePath, f.mirrorPath]),
                [...fb.members].sort(byPath).map((v) => [v.path, v.sha256, v.size, true, path.join(t.base.cacheDir, fb.bundleId, ...v.path.split('/')), null]),
            )
            //來源為壓縮檔(各檔取自第0個壓縮檔), 壓縮檔之名稱、sha256、大小、網址
            assert.strict.equal(m.bundle.files.every((f) => f.archive === 0), true)
            assert.strict.equal(m.bundle.archives.length, 1)
            assert.strict.deepStrictEqual(
                [m.bundle.archives[0].archive.name, m.bundle.archives[0].archive.sha256, m.bundle.archives[0].archive.size, m.bundle.archives[0].archive.url, m.bundle.archives[0].archive.mirrorPath],
                [fb.nameAsset, fb.manifest.bundles[0].archives[0].sha256, fb.tgz.length, fb.urlAsset, null],
            )

            //訊息: 含組名; 不含組識別、快取路徑、各成員之sha256
            assert.strict.equal(err.message.includes('canvas'), true, err.message)
            assert.strict.equal(err.message.includes(fb.bundleId), false, err.message)
            assert.strict.equal(err.message.includes(t.base.cacheDir), false, err.message)
            for (let v of fb.members) {
                assert.strict.equal(err.message.includes(v.sha256), false, err.message)
            }
            assert.strict.deepStrictEqual(fetched, [])
            assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)

            //環境變數
            let err2 = await withEnv({ W_BIN_OFFLINE: '1' }, async() => {
                return await catchErr(() => t.call({ offline: undefined }))
            })
            assert.strict.equal(err2 && err2.code, 'E_OFFLINE_MISSING', err2 && err2.message)
            assert.strict.equal(err2.missing[0].cachePath, path.join(t.base.cacheDir, fb.bundleId))
            assert.strict.equal(err2.message.includes(t.base.cacheDir), false, err2.message)
            assert.strict.deepStrictEqual(fetched, [])
        })

        //離線且設了鏡像(空資料夾): 組與各成員、壓縮檔之鏡像位置在結構欄位(未設鏡像時為null, 故上案驗不到), 訊息不帶該位置
        it(`should give the mirror paths of the bundle, its files and its archive in err.missing[] and not in the message when offline with a mirror that lacks them`, async function() {
            let t = await setup('offlineMirrorPaths')
            let mirror = path.join(t.pkg.fdPkg, 'mirror-empty')
            fs.mkdirSync(mirror, { recursive: true })
            let err = await catchErr(() => t.call({ mirror, offline: true }))
            assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)
            let byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
            let m = err.missing[0]
            assert.strict.equal(m.mirrorPath, path.join(mirror, 'w-canvas', fb.bundleId))
            assert.strict.deepStrictEqual(
                [...m.bundle.files].sort(byPath).map((f) => [f.path, f.mirrorPath]),
                [...fb.members].sort(byPath).map((v) => [v.path, path.join(mirror, 'w-canvas', fb.bundleId, ...v.path.split('/'))]),
            )
            assert.strict.equal(m.bundle.archives[0].archive.mirrorPath, path.join(mirror, 'w-canvas', fb.manifest.bundles[0].archives[0].sha256, fb.nameAsset))
            assert.strict.equal(err.message.includes(mirror), false, err.message)
            assert.strict.deepStrictEqual(fetched, [])
            assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
        })

        //鏡像(O1)可放壓縮檔: <鏡像>/<套件>/<壓縮檔之sha256>/<壓縮檔名>(README之手備鏡像說明), 離線時自其解出並逐檔校驗
        it(`should take the official archive from a hand-made mirror (<mirror>/w-canvas/<sha256 of the archive>/<file name>) offline, as the README says`, async function() {
            let t = await setup('mirrorArchive')
            let mirror = path.join(t.pkg.fdPkg, 'mirror')
            let fd = path.join(mirror, 'w-canvas', fb.manifest.bundles[0].archives[0].sha256)
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(path.join(fd, fb.nameAsset), fb.tgz)
            let C = await t.call({ mirror, offline: true })
            assert.strict.equal(C.stub, true)
            assert.strict.deepStrictEqual(fetched, [])
            assert.strict.deepStrictEqual(hits, [])
            let ts = typesOf(t.evs)
            assert.strict.equal(ts.includes('mirror') && ts.includes('extract') && !ts.includes('download'), true, ts.join())
            assert.strict.deepStrictEqual(hashesOf(t.pkg.fdRelease), want())

            //鏡像之壓縮檔被改: 拒用(整包以清單之雜湊校驗), 離線時E_OFFLINE_MISSING
            let t2 = await setup('mirrorArchiveBad')
            let mirror2 = path.join(t2.pkg.fdPkg, 'mirror')
            let fd2 = path.join(mirror2, 'w-canvas', fb.manifest.bundles[0].archives[0].sha256)
            fs.mkdirSync(fd2, { recursive: true })
            let bad = Buffer.from(fb.tgz)
            bad[bad.length - 20] = bad[bad.length - 20] ^ 0xff
            fs.writeFileSync(path.join(fd2, fb.nameAsset), bad)
            let err = await catchErr(() => t2.call({ mirror: mirror2, offline: true }))
            assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)
            assert.strict.equal(fs.existsSync(t2.pkg.fdRelease), false)
        })

        //WCanvas.ensureBins(部署前預取): 只取得至快取並回傳組路徑, 不放置到canvas套件, 不檢查作業系統
        it(`should prefetch only into the cache with WCanvas.ensureBins, not placing into canvas, whatever the platform`, async function() {
            let t = await setup('prefetch')
            //floatingManifestUrl會改變清單之信任錨, 不轉傳: 傳無效值仍成功(若轉傳, 無效之網址會被fsEnsureBins拒收)
            let bins = await t.W.ensureBins({ cacheDir: t.base.cacheDir, mirror: '', offline: false, floatingManifestUrl: 'ftp://not-allowed.invalid/x' })
            assert.strict.equal(bins.canvas, path.join(t.base.cacheDir, fb.bundleId))
            assert.strict.deepStrictEqual(Object.keys(bins.bundles.canvas.files).sort(), fb.members.map((m) => m.path).sort())
            for (let m of fb.members) {
                assert.strict.equal(sha256Of(fs.readFileSync(bins.bundles.canvas.files[m.path])), m.sha256)
            }
            assert.strict.equal(fs.existsSync(t.pkg.fdRelease), false)
            assert.strict.deepStrictEqual(Object.keys({ ...(await import(pathToFileURL(t.pkg.fpMod).href)) }), ['default'])
        })

    })

    describe(`placeBins (the copy step)`, function() {

        let mk = (tag) => {
            seq++
            let fd = path.join(fdt, `${tag}-${seq}`)
            let fdSrc = path.join(fd, 'src')
            let fdTar = path.join(fd, 'canvas')
            fs.mkdirSync(fdSrc, { recursive: true })
            fs.mkdirSync(fdTar, { recursive: true })
            let files = fb.members.map((m) => {
                let from = path.join(fdSrc, path.posix.basename(m.path))
                fs.writeFileSync(from, m.bytes)
                return { path: m.path, sha256: m.sha256, size: m.size, from }
            })
            return { fd, fdTar, files, fdRelease: path.join(fdTar, 'build', 'Release') }
        }

        //msgCopy, E_COPY之訊息: 依失敗之步驟寫明原因與處置(對照表見規則帳本R-CANVAS-PLACE-01), code為cause之code(無則error)
        let msgCopy = (step, name, code) => {
            let hintWrite = `The canvas package folder must be writable at the first call (or copy canvas.node and the dlls into it beforehand).`
            let hintOther = `Check that no other program, such as security software, holds or removes it, then retry.`
            let words = {
                folder: `its folder could not be created. ${hintWrite}`,
                source: `the verified file in the cache could not be read. Check that the cache folder is readable (the file is in err.source), then retry.`,
                copy: `it could not be written into the canvas package folder. ${hintWrite}`,
                temp: `the file just written into the canvas package folder could not be read back. ${hintOther}`,
                rename: `the file just written could not be moved into place. ${hintWrite}`,
                placed: `it could not be read back after it was moved into place. ${hintOther}`,
            }
            return `w-canvas: cannot place ${name} (${code}): ${words[step]}`
        }

        //寫入以暫存檔(同資料夾)＋更名, 不直接寫目標(防讀到半檔): 目標只出現在更名之目的, 暫存檔經驗證才更名
        it(`should write each file through a temp file in the same folder and rename it over the target, never writing the target directly`, async function() {
            let m = mk('viaTemp')
            let copies = []
            let renames = []
            let copyOrig = fs.promises.copyFile
            let renameOrig = fs.promises.rename
            fs.promises.copyFile = async(a, b, ...rest) => {
                copies.push([a, b])
                return copyOrig.call(fs.promises, a, b, ...rest)
            }
            fs.promises.rename = async(a, b) => {
                renames.push([a, b])
                return renameOrig.call(fs.promises, a, b)
            }
            try {
                await placeBins(m.files, m.fdTar)
            }
            finally {
                fs.promises.copyFile = copyOrig
                fs.promises.rename = renameOrig
            }
            let targets = m.files.map((f) => path.join(m.fdTar, ...f.path.split('/')))
            assert.strict.equal(copies.length, 3)
            assert.strict.equal(copies.every(([, dst]) => !targets.includes(dst) && dst.endsWith('.tmp') && path.dirname(dst) === m.fdRelease), true)
            assert.strict.deepStrictEqual(renames.map(([, b]) => b), [targets[1], targets[2], targets[0]]) //dll之後才canvas.node
            assert.strict.equal(renames.every(([a]) => a.endsWith('.tmp') && path.dirname(a) === m.fdRelease), true)
            assert.strict.deepStrictEqual(renames.map(([a]) => a), copies.map(([, b]) => b)) //更名者即寫入並驗證之暫存檔
        })

        //canvas.node最後放置: 中途失敗時不留下「有canvas.node而缺dll」之狀態
        it(`should place canvas.node last`, async function() {
            let m = mk('nodeLast')
            let order = []
            await placeBins(m.files, m.fdTar, { trace: (type, info) => order.push(path.posix.basename(info.path)) })
            assert.strict.deepStrictEqual(order, ['liba-1.dll', 'libb-2.dll', 'canvas.node'])
        })

        //複製後驗證暫存檔(即將發布者)之內容: 來源與清單不符(校驗後被改)時E_HASH_MISMATCH, 目標不被改、不留暫存檔
        it(`should reject E_HASH_MISMATCH when the source differs from the expected hash, leaving the target untouched and no temp file`, async function() {
            let m = mk('mismatch')
            await placeBins(m.files, m.fdTar)
            let fpDll = path.join(m.fdRelease, 'liba-1.dll')
            fs.writeFileSync(fpDll, 'old-content') //目標與清單不符, 需要重寫
            let bad = m.files.map((f) => ({ ...f }))
            fs.writeFileSync(bad[1].from, Buffer.alloc(bad[1].size, 9)) //來源被改(同大小)
            let err = await catchErr(() => placeBins(bad, m.fdTar))
            assert.strict.equal(err && err.code, 'E_HASH_MISMATCH', err && err.message)
            assert.strict.equal(fs.readFileSync(fpDll, 'utf8'), 'old-content')
            assert.strict.equal(fs.readdirSync(m.fdRelease).some((n) => n.endsWith('.tmp')), false)

            //大小不同者亦同, 實得之大小在actual.size
            fs.writeFileSync(bad[1].from, 'short')
            let err2 = await catchErr(() => placeBins(bad, m.fdTar))
            assert.strict.deepStrictEqual([err2 && err2.code, err2.actual], ['E_HASH_MISMATCH', { sha256: sha256Of(Buffer.from('short')), size: 5 }])
        })

        //更名被拒(目標已被他程序載入, 或他程序剛放妥)時: 目標此時已是期望內容(多程序同時首次呼叫)視為成功, 不誤報E_BIN_LOCKED
        it(`should treat a refused rename as success when another process has just put the expected content`, async function() {
            let m = mk('exists')
            await placeBins(m.files, m.fdTar)
            let fpDll = path.join(m.fdRelease, 'libb-2.dll')
            fs.writeFileSync(fpDll, 'stale') //目標不符
            let renameOrig = fs.promises.rename
            fs.promises.rename = async(a, b) => {
                //他程序於此刻放妥期望內容並載入(更名因而被拒)
                fs.writeFileSync(b, fb.members.find((v) => v.path.endsWith('libb-2.dll')).bytes)
                let err = new Error('EPERM: operation not permitted, rename')
                err.code = 'EPERM'
                throw err
            }
            let r = null
            try {
                r = await placeBins(m.files, m.fdTar, { attempts: 2, delayMs: 1 })
            }
            finally {
                fs.promises.rename = renameOrig
            }
            assert.strict.deepStrictEqual(r, { total: 3, copied: 0, skipped: 2, exists: 1 })
            assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want())
            assert.strict.equal(fs.readdirSync(m.fdRelease).some((n) => n.endsWith('.tmp')), false)
        })

        //目標與期望不符又無法覆蓋(Windows下被載入之DLL; 此以唯讀檔模擬同一錯誤碼)時E_BIN_LOCKED, 訊息寫明原因與處置, 目標不被改
        it(`should reject E_BIN_LOCKED naming the file, the reason and what to do when a differing target cannot be replaced`, async function() {
            let m = mk('locked')
            await placeBins(m.files, m.fdTar)
            let fpDll = path.join(m.fdRelease, 'liba-1.dll')
            fs.writeFileSync(fpDll, 'old-version')
            fs.chmodSync(fpDll, 0o444) //Windows之唯讀屬性: 更名覆蓋回報EPERM
            let err = null
            try {
                err = await catchErr(() => placeBins(m.files, m.fdTar, { attempts: 3, delayMs: 1 }))
            }
            finally {
                fs.chmodSync(fpDll, 0o666)
            }
            assert.strict.equal(err && err.code, 'E_BIN_LOCKED', err && err.message)
            assert.strict.equal(err.target, fpDll) //路徑在結構欄位, 不在訊息(V20, 裁4)
            assert.strict.equal(err.file, 'build/Release/liba-1.dll')
            assert.strict.equal(/EPERM|EACCES|EBUSY/.test(err.message), true, err.message)
            assert.ok(/in use/.test(err.message) && /Stop every process that has loaded canvas/.test(err.message), 'the reason and what to do must stay in the message')
            assert.ok(err.message.includes(err.file), 'the group-relative path stays in the message')
            assert.ok(!err.message.includes(fpDll), 'the message must not carry the target path')
            assert.strict.deepStrictEqual(leaksOf(err.message), [], err.message)
            assert.strict.equal(fs.readFileSync(fpDll, 'utf8'), 'old-version')
            assert.strict.equal(fs.readdirSync(m.fdRelease).some((n) => n.endsWith('.tmp')), false)
        })

        //被占用類錯誤先重試: 暫時被占用(如防毒掃描新檔)後釋放者最終成功
        it(`should retry a busy rename and succeed once it is released`, async function() {
            let m = mk('retry')
            let n = 0
            let renameOrig = fs.promises.rename
            fs.promises.rename = async(a, b) => {
                n++
                if (n <= 2) {
                    let err = new Error('EBUSY: resource busy or locked, rename')
                    err.code = 'EBUSY'
                    throw err
                }
                return renameOrig.call(fs.promises, a, b)
            }
            let r = null
            try {
                r = await placeBins(m.files, m.fdTar, { attempts: 5, delayMs: 1 })
            }
            finally {
                fs.promises.rename = renameOrig
            }
            assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 })
            assert.strict.equal(n, 5) //第一個檔2次被拒後成功(3次更名), 另兩檔各1次, 共5次
            assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want())
        })

        //無法寫入canvas資料夾(如其位置被檔案占用或唯讀之部署)時E_COPY, 訊息提示須可寫
        it(`should reject E_COPY when the canvas folder cannot be written`, async function() {
            let m = mk('copyFail')
            let fpFile = path.join(m.fd, 'afile')
            fs.writeFileSync(fpFile, 'x')
            let err = await catchErr(() => placeBins(m.files, fpFile)) //目標根為一般檔: 無法於其下建資料夾
            assert.strict.equal(err && err.code, 'E_COPY', err && err.message)
            assert.strict.equal(/writable/.test(err.message), true, err.message)
            assert.strict.equal(err.file !== undefined && err.target !== undefined, true)
            assert.ok(!err.message.includes(err.target) && !err.message.includes(path.dirname(err.target)), 'the message must not carry the target path')
            assert.strict.deepStrictEqual(leaksOf(err.message), [], err.message)
        })

        //各失敗之欄位(契約): code、step、file、target、cause(cause為自有不可列舉), 失敗時不留暫存檔
        it(`should give E_HASH_MISMATCH, E_BIN_LOCKED and E_COPY their step, file, target and cause (cause not enumerable), and leave no temp file`, async function() {
            let noTmp = (fd) => {
                assert.strict.equal(fs.readdirSync(fd).some((n) => n.endsWith('.tmp')), false)
            }
            let idxDll = (files) => files.findIndex((f) => f.path.endsWith('liba-1.dll'))

            //E_HASH_MISMATCH(V20, 裁4): 訊息只寫組內相對路徑, 不帶來源路徑、sha256與大小; 來源路徑在source, 期望值在expected{ sha256, size }, 實得值在actual{ sha256, size }(結構欄位); 無target與cause
            let m1 = mk('fieldsMismatch')
            await placeBins(m1.files, m1.fdTar)
            fs.writeFileSync(path.join(m1.fdRelease, 'liba-1.dll'), 'old')
            let bad = m1.files.map((f) => ({ ...f }))
            let i1 = idxDll(bad)
            fs.writeFileSync(bad[i1].from, Buffer.alloc(bad[i1].size, 7))
            let e1 = await catchErr(() => placeBins(bad, m1.fdTar))
            assert.strict.equal(e1 && e1.code, 'E_HASH_MISMATCH', e1 && e1.message)
            assert.strict.equal(e1.step, 'place')
            assert.strict.equal(e1.file, 'build/Release/liba-1.dll')
            assert.ok(!e1.message.includes(bad[i1].sha256) && !e1.message.includes(bad[i1].from) && !e1.message.includes(`${bad[i1].size} bytes`), 'the message must carry neither the sha256, the size nor the source path')
            assert.strict.equal(e1.message, `w-canvas: the copy of ${bad[i1].path} does not match the manifest (the source changed after it was verified)`)
            assert.strict.deepStrictEqual(leaksOf(e1.message), [], e1.message)
            assert.strict.equal(e1.source, bad[i1].from)
            assert.strict.deepStrictEqual(e1.expected, { sha256: bad[i1].sha256, size: bad[i1].size })
            assert.strict.deepStrictEqual(e1.actual, { sha256: sha256Of(Buffer.alloc(bad[i1].size, 7)), size: bad[i1].size })
            assert.ok(['source', 'expected', 'actual'].every((k) => Object.prototype.propertyIsEnumerable.call(e1, k)), 'source, expected and actual must be own enumerable fields')
            assert.ok(!Object.prototype.hasOwnProperty.call(e1, 'target') && !Object.prototype.hasOwnProperty.call(e1, 'cause'))
            noTmp(m1.fdRelease)

            //E_BIN_LOCKED
            let m2 = mk('fieldsLocked')
            await placeBins(m2.files, m2.fdTar)
            let fpDll = path.join(m2.fdRelease, 'liba-1.dll')
            fs.writeFileSync(fpDll, 'old-version')
            fs.chmodSync(fpDll, 0o444)
            let e2 = null
            try {
                e2 = await catchErr(() => placeBins(m2.files, m2.fdTar, { attempts: 2, delayMs: 1 }))
            }
            finally {
                fs.chmodSync(fpDll, 0o666)
            }
            assert.strict.equal(e2 && e2.code, 'E_BIN_LOCKED', e2 && e2.message)
            assert.strict.deepStrictEqual([e2.step, e2.file, e2.target], ['place', 'build/Release/liba-1.dll', fpDll])
            assert.ok(['EPERM', 'EACCES', 'EBUSY'].includes(e2.cause && e2.cause.code), `cause: ${e2.cause && e2.cause.code}`)
            assert.ok(Object.prototype.hasOwnProperty.call(e2, 'cause') && !Object.prototype.propertyIsEnumerable.call(e2, 'cause'), `cause must be an own non-enumerable property`)
            assert.ok(['code', 'step', 'file', 'target'].every((k) => Object.keys(e2).includes(k)))
            let f2 = m2.files[idxDll(m2.files)]
            assert.ok(e2.message.startsWith(`w-canvas: cannot replace ${f2.path} (${e2.cause.code}): the file differs from the expected one but it is in use or protected. `), e2.message)
            assert.ok(!e2.message.includes(f2.sha256) && !e2.message.includes(fpDll), 'the message must carry neither the sha256 nor the target path')
            assert.strict.deepStrictEqual(leaksOf(e2.message), [], e2.message)
            assert.strict.deepStrictEqual(e2.expected, { sha256: f2.sha256, size: f2.size }) //期望值在結構欄位
            assert.ok(Object.prototype.propertyIsEnumerable.call(e2, 'expected'), 'expected must be an own enumerable field')
            assert.strict.equal(e2.cause.message, `operation failed (code ${e2.cause.code})`) //cause為固定詞彙, 不含路徑
            noTmp(m2.fdRelease)

            //E_COPY: 目標根為一般檔
            let m3 = mk('fieldsCopy')
            let fpFile = path.join(m3.fd, 'afile')
            fs.writeFileSync(fpFile, 'x')
            let e3 = await catchErr(() => placeBins(m3.files, fpFile))
            assert.strict.equal(e3 && e3.code, 'E_COPY', e3 && e3.message)
            assert.strict.deepStrictEqual([e3.step, e3.file], ['place', m3.files[idxDll(m3.files)].path])
            assert.strict.equal(e3.target, path.join(fpFile, ...m3.files[idxDll(m3.files)].path.split('/')))
            assert.ok(e3.cause instanceof Error && typeof e3.cause.code === 'string', `cause: ${e3.cause}`)
            assert.ok(Object.prototype.hasOwnProperty.call(e3, 'cause') && !Object.prototype.propertyIsEnumerable.call(e3, 'cause'), `cause must be an own non-enumerable property`)
            assert.ok(e3.message.includes(e3.cause.code), e3.message)
            let f3 = m3.files[idxDll(m3.files)]
            //V20(裁4): 訊息只有組內相對路徑與code, 不帶目標資料夾之路徑與原錯誤之message; cause為固定詞彙(operation failed加code)
            assert.strict.equal(e3.message, msgCopy('folder', f3.path, e3.cause.code))
            assert.ok(!e3.message.includes(e3.target) && !e3.message.includes(path.dirname(e3.target)), 'the message must not carry the target path')
            assert.strict.deepStrictEqual(leaksOf(e3.message), [], e3.message)
            assert.strict.equal(e3.cause.message, `operation failed (code ${e3.cause.code})`)
        })

        //E_COPY之訊息(V20, 裁4): 原錯誤無code或code不是英數底線之固定詞彙時括號內為'error', 不帶原錯誤之message與路徑; cause為固定詞彙(無合格code者只有operation failed, 無code欄位); 暫存檔複製拋出無code之錯誤(以替身模擬), 目標不被改、不留暫存檔
        it(`should word the E_COPY message with error in place of the code when the original error has none or an odd one, without its message nor any path`, async function() {
            for (let c of [
                { tag: 'noCode', mk: () => new Error('boom without a code') },
                { tag: 'oddCode', mk: () => Object.assign(new Error('boom with an odd code'), { code: 'C:\\secret\\place' }) },
                { tag: 'longCode', mk: () => Object.assign(new Error('boom with a long code'), { code: 'E'.repeat(65) }) },
                { tag: 'numberCode', mk: () => Object.assign(new Error('boom with a number code'), { code: 5 }) },
            ]) {
                let m = mk(`copyNoCode-${c.tag}`)
                let copyOrig = fs.promises.copyFile
                fs.promises.copyFile = async() => {
                    throw c.mk()
                }
                let err = null
                try {
                    err = await catchErr(() => placeBins(m.files, m.fdTar))
                }
                finally {
                    fs.promises.copyFile = copyOrig
                }
                assert.strict.equal(err && err.code, 'E_COPY', `${c.tag}: ${err && err.message}`)
                let f = m.files.find((v) => !v.path.endsWith('.node')) //canvas.node最後放置, 先放之檔即第一個失敗者
                assert.strict.equal(err.file, f.path)
                assert.strict.equal(err.message, msgCopy('copy', f.path, 'error'), c.tag)
                assert.ok(err.cause instanceof Error && err.cause.message === 'operation failed' && err.cause.code === undefined, `${c.tag}: cause must be the fixed vocabulary without a code`)
                assert.ok(!Object.prototype.propertyIsEnumerable.call(err, 'cause'), `${c.tag}: cause must not be enumerable`)
                assert.strict.equal(fs.readdirSync(m.fdRelease).some((n) => n.endsWith('.tmp')), false)
            }
        })

        //E_COPY之碼(經wsemi之getDiagBriefErr之允許集合, 單一來源同fsEnsureBins): 檔案系統類之常見碼入訊息與cause; 集合外者(原為英數底線即放行)訊息為error、cause不帶碼
        //逐碼盤點見修正報告: 本套件放置步驟會遇之fs碼(ENOENT、EPERM、EBUSY、EACCES、EEXIST、EIO、ENOSPC、EMFILE、EROFS、EISDIR、ENOTDIR、ENAMETOOLONG、EXDEV等)皆在集合內; wsemi 1.9.128起集合含Node之全部系統錯誤名(UNKNOWN、EOF、ENXIO、EOVERFLOW)與wsemi自己之固定代碼(如E_ARG), 1.9.136起另含ESTALE、ENETRESET、EDQUOT; 集合外者為自訂之代碼與本套件自己之E_*(後者不會經此路徑)
        it(`should word the E_COPY message and the cause with the code for the file-system codes of the allowed set, and with error and no code for a code outside it`, async function() {
            let inSet = ['ENOENT', 'EPERM', 'EBUSY', 'EACCES', 'EEXIST', 'EIO', 'ENOSPC', 'EMFILE', 'ENFILE', 'EROFS', 'EISDIR', 'ENOTDIR', 'ENAMETOOLONG', 'EXDEV', 'ELOOP', 'ENOTEMPTY', 'ETXTBSY', 'EINVAL', 'ENOMEM', 'UNKNOWN', 'EOF', 'ENXIO', 'EOVERFLOW', 'ESTALE', 'ENETRESET', 'EDQUOT', 'E_ARG']
            let outSet = ['E_COPY', 'E_BIN_LOCKED', 'EWEIRD']
            for (let c of [...inSet, ...outSet]) {
                let m = mk(`copyCode-${c}`)
                let copyOrig = fs.promises.copyFile
                fs.promises.copyFile = async() => {
                    throw Object.assign(new Error(`${c}: boom with SECRET message`), { code: c })
                }
                let err = null
                try {
                    err = await catchErr(() => placeBins(m.files, m.fdTar))
                }
                finally {
                    fs.promises.copyFile = copyOrig
                }
                assert.strict.equal(err && err.code, 'E_COPY', `${c}: ${err && err.message}`)
                let f = m.files.find((v) => !v.path.endsWith('.node'))
                let isIn = inSet.includes(c)
                assert.strict.equal(err.message, msgCopy('copy', f.path, isIn ? c : 'error'), c)
                assert.strict.equal(err.cause.message, isIn ? `operation failed (code ${c})` : 'operation failed', c)
                assert.strict.equal(err.cause.code, isIn ? c : undefined, c)
                assert.strict.equal(Object.prototype.hasOwnProperty.call(err.cause, 'code'), isIn, c)
                assert.ok(!err.message.includes('SECRET') && !err.cause.message.includes('SECRET'), `${c}: the native message must not leak`)
            }
        })

        //code為存取器(原錯誤之code於讀取時才給值)者, 訊息與cause不採其值(getDiagBriefErr只讀自有資料屬性, 不執行存取器; 原codeOf會讀取)
        it(`should not take the code of the original error from an accessor for the message and the cause of E_COPY`, async function() {
            let withGetter = new Error('getter code')
            Object.defineProperty(withGetter, 'code', {
                get() {
                    return 'EIO'
                },
            })
            let m = mk('copyGetterCode')
            let copyOrig = fs.promises.copyFile
            fs.promises.copyFile = async() => {
                throw withGetter
            }
            let err = null
            try {
                err = await catchErr(() => placeBins(m.files, m.fdTar))
            }
            finally {
                fs.promises.copyFile = copyOrig
            }
            let f = m.files.find((v) => !v.path.endsWith('.node'))
            assert.strict.equal(err && err.code, 'E_COPY', err && err.message)
            assert.strict.equal(err.message, msgCopy('copy', f.path, 'error'))
            assert.strict.equal(err.cause.message, 'operation failed')
            assert.strict.equal(Object.prototype.hasOwnProperty.call(err.cause, 'code'), false)
        })

        //busyRun, 目標與期望不符且更名一律回EBUSY: 回傳{ err, renames(更名次數), sleeps(重試前之等待所要求之毫秒序列) }; 計時器改為立即觸發(只記錄所要求之毫秒), 不實際等待
        let busyRun = async(opt) => {
            let m = mk('busyRun')
            await placeBins(m.files, m.fdTar)
            fs.writeFileSync(path.join(m.fdRelease, 'liba-1.dll'), 'old-version')
            let renames = 0
            let sleeps = []
            let renameOrig = fs.promises.rename
            let timeoutOrig = globalThis.setTimeout
            fs.promises.rename = async() => {
                renames++
                if (renames > 300) { //安全上限: 重試次數無界之版本不致使本案懸置(此時以非占用類錯誤中止, 次數斷言隨之失敗)
                    throw Object.assign(new Error('EIO: stop the runaway retry'), { code: 'EIO' })
                }
                let err = new Error('EBUSY: resource busy or locked, rename')
                err.code = 'EBUSY'
                throw err
            }
            globalThis.setTimeout = (fun, ms, ...rest) => {
                if (/_fsStreamDone\.mjs/.test(new Error().stack)) { //wsemi計算雜湊時等候檔案關閉之上限計時器, 非重試之等待: 照原毫秒執行而不記錄
                    return timeoutOrig(fun, ms, ...rest)
                }
                sleeps.push(ms)
                return timeoutOrig(fun, 0, ...rest)
            }
            let err = null
            try {
                err = await catchErr(() => placeBins(m.files, m.fdTar, opt))
            }
            finally {
                fs.promises.rename = renameOrig
                globalThis.setTimeout = timeoutOrig
            }
            return { err, renames, sleeps }
        }

        //attempts(整數, 數字字串轉為數值)與delayMs(有限非負數, 數字字串轉為數值)給了而非預期者取預設5與100; 第n次失敗後等待delayMs乘n毫秒
        it(`should take attempts as an integer of at least 1 and delayMs as a non-negative number (numeric strings converted), otherwise the defaults 5 and 100, sleeping delayMs times the attempt number`, async function() {
            let cases = [
                [{}, 5, [100, 200, 300, 400]],
                [{ attempts: 3, delayMs: 7 }, 3, [7, 14]],
                [{ attempts: '2', delayMs: '150' }, 2, [150]],
                [{ attempts: ' 4 ', delayMs: ' 20.5 ' }, 4, [20.5, 41, 61.5]],
                [{ attempts: 1, delayMs: 0 }, 1, []],
                [{ attempts: 3, delayMs: 0 }, 3, [0, 0]],
                [{ attempts: 3, delayMs: '0' }, 3, [0, 0]],
            ]
            for (let bad of [0, -1, 1.5, true, NaN, 'x', '', [], null, 3n, {}]) {
                cases.push([{ attempts: bad }, 5, [100, 200, 300, 400]])
            }
            for (let bad of [-1, NaN, Infinity, 'x', '', true, [], null, 3n, {}]) {
                cases.push([{ attempts: 3, delayMs: bad }, 3, [100, 200]])
            }
            for (let [opt, renames, sleeps] of cases) {
                let r = await busyRun(opt)
                let title = `${Object.entries(opt).map(([k, v]) => `${k}=${typeof v === 'bigint' ? `${v}n` : JSON.stringify(v)}`).join(',')}`
                assert.strict.equal(r.err && r.err.code, 'E_BIN_LOCKED', `${title}: ${r.err && r.err.message}`)
                assert.strict.equal(r.renames, renames, title)
                assert.strict.deepStrictEqual(r.sleeps, sleeps, title)
            }
        })

        //opt為null視為未給(原為讀取null之屬性而拋原生TypeError); undefined、{}同; 非一般物件(類別實例、陣列等)之鍵不讀, 取預設
        it(`should treat an opt that is null as not given, like undefined and {}, and read no key of an opt that is not a plain object`, async function() {
            for (let [tag, v] of [['null', null], ['undefined', undefined], ['empty', {}]]) {
                let m = mk(`optGiven-${tag}`)
                let r = await placeBins(m.files, m.fdTar, v)
                assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 }, tag)
                assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want(), tag)
            }
            let m2 = mk('optNull2')
            let r2 = await placeBins(m2.files, m2.fdTar) //第3引數省略
            assert.strict.equal(r2.copied, 3)

            //null之下重試仍用預設5次與[100, 200, 300, 400]
            let r = await busyRun(null)
            assert.strict.equal(r.err && r.err.code, 'E_BIN_LOCKED', r.err && r.err.message)
            assert.strict.equal(r.renames, 5)
            assert.strict.deepStrictEqual(r.sleeps, [100, 200, 300, 400])

            //非一般物件: 其attempts、delayMs、trace不讀(類別實例之attempts: 2不採用, 仍為預設5次)
            class Given {
                constructor() {
                    this.attempts = 2
                    this.delayMs = 7
                }
            }
            let r3 = await busyRun(new Given())
            assert.strict.equal(r3.renames, 5)
            assert.strict.deepStrictEqual(r3.sleeps, [100, 200, 300, 400])
            let r4 = await busyRun(Object.assign([], { attempts: 2 }))
            assert.strict.equal(r4.renames, 5)
        })

        //attempts之上限10(重試總等待時間之上限: 第n次失敗後等待delayMs乘n, 共attempts-1次, delayMs至多1000, 故單檔至多1000乘(1+2+...+9)=45秒; 預設5與100為1秒): 超出者(含近乎無限之值)取預設, 不重試到天荒地老; 邊界10為有效
        it(`should accept attempts up to 10 and take the default 5 for a larger one (a bounded total wait), never retrying without limit`, async function() {
            let r10 = await busyRun({ attempts: 10, delayMs: 1 })
            assert.strict.equal(r10.err && r10.err.code, 'E_BIN_LOCKED', r10.err && r10.err.message)
            assert.strict.equal(r10.renames, 10)
            assert.strict.deepStrictEqual(r10.sleeps, [1, 2, 3, 4, 5, 6, 7, 8, 9])
            for (let v of [11, 100, 1e9, 9e15, Number.MAX_SAFE_INTEGER, '11', ' 9e15 ']) {
                let r = await busyRun({ attempts: v, delayMs: 1 })
                let title = `attempts=${JSON.stringify(v)}`
                assert.strict.equal(r.err && r.err.code, 'E_BIN_LOCKED', `${title}: ${r.err && r.err.message}`)
                assert.strict.equal(r.renames, 5, title) //預設5
                assert.strict.deepStrictEqual(r.sleeps, [1, 2, 3, 4], title)
            }
        })

        //delayMs之上限1000: 超出者(含近乎無限之值)取預設100, 不使單次等待過長; 邊界1000與0為有效
        it(`should accept delayMs up to 1000 and take the default 100 for a larger one (a bounded wait), and 0 for no wait`, async function() {
            let r1 = await busyRun({ attempts: 3, delayMs: 1000 })
            assert.strict.equal(r1.err && r1.err.code, 'E_BIN_LOCKED', r1.err && r1.err.message)
            assert.strict.deepStrictEqual(r1.sleeps, [1000, 2000])
            for (let v of [1001, 5000, 1e9, 9e15, Number.MAX_VALUE, '1001', ' 1e9 ']) {
                let r = await busyRun({ attempts: 3, delayMs: v })
                let title = `delayMs=${JSON.stringify(v)}`
                assert.strict.equal(r.err && r.err.code, 'E_BIN_LOCKED', `${title}: ${r.err && r.err.message}`)
                assert.strict.equal(r.renames, 3, title)
                assert.strict.deepStrictEqual(r.sleeps, [100, 200], title) //預設100
            }
            let r0 = await busyRun({ attempts: 3, delayMs: 0 })
            assert.strict.deepStrictEqual(r0.sleeps, [0, 0])
        })

        //每鍵只讀一次(經getOptReader; 原為trace、attempts、delayMs各讀兩次): 存取器之讀取次數成功路徑與重試路徑皆為1; 存取器以原opt為this
        it(`should read each of trace, attempts and delayMs once, with the given opt as this, on the success path and on the retry path`, async function() {
            let mkOpt = (reads, trace) => {
                let o = {}
                for (let [k, v] of [['trace', trace], ['attempts', 3], ['delayMs', 7]]) {
                    Object.defineProperty(o, k, {
                        get() {
                            reads[k] = (reads[k] || 0) + 1
                            return this === o ? v : undefined //原opt為this才給值
                        },
                        enumerable: true,
                    })
                }
                return o
            }

            //成功路徑
            let m = mk('readOnce')
            let reads1 = {}
            let evs = []
            let r = await placeBins(m.files, m.fdTar, mkOpt(reads1, (type, info) => evs.push(info.path)))
            assert.strict.equal(r.copied, 3)
            assert.strict.deepStrictEqual(reads1, { trace: 1, attempts: 1, delayMs: 1 })
            assert.strict.equal(evs.length, 3) //三檔各通知一次(trace以原opt為this取得, 非undefined)

            //重試路徑(attempts: 3、delayMs: 7 實際生效, 讀取仍各一次)
            let reads2 = {}
            let rb = await busyRun(mkOpt(reads2, () => {}))
            assert.strict.deepStrictEqual(reads2, { trace: 1, attempts: 1, delayMs: 1 })
            assert.strict.equal(rb.renames, 3)
            assert.strict.deepStrictEqual(rb.sleeps, [7, 14])
        })

        //讀取拋錯之鍵視為未給取預設(不拋出原錯誤)
        it(`should take the defaults for a key of opt whose reading throws, without throwing the original error`, async function() {
            let o = {}
            for (let k of ['attempts', 'delayMs', 'trace']) {
                Object.defineProperty(o, k, {
                    get() {
                        throw new Error('SECRET-GETTER')
                    },
                    enumerable: true,
                })
            }
            let r = await busyRun(o)
            assert.strict.equal(r.err && r.err.code, 'E_BIN_LOCKED', r.err && r.err.message)
            assert.strict.equal(r.renames, 5)
            assert.strict.deepStrictEqual(r.sleeps, [100, 200, 300, 400])
        })

        //重試前須等待: 下一次更名只在所要求之等待(計時器)觸發後才進行, 不於等待期間提前重試(計時器改為由測試手動放行, 只攔截本案專用之毫秒值, 其餘照常)
        it(`should not retry the rename before the requested wait has elapsed, one wait of delayMs times the attempt number before each next attempt`, async function() {
            let m = mk('busyWait')
            await placeBins(m.files, m.fdTar)
            fs.writeFileSync(path.join(m.fdRelease, 'liba-1.dll'), 'old-version')
            let renames = 0
            let held = []
            let renameOrig = fs.promises.rename
            let timeoutOrig = globalThis.setTimeout
            let pause = (ms) => new Promise((resolve) => {
                timeoutOrig(resolve, ms)
            })
            let until = async(cond) => {
                for (let i = 0; i < 400 && !cond(); i++) {
                    await pause(5)
                }
                assert.ok(cond(), `condition not reached: renames ${renames}, held ${JSON.stringify(held.map((h) => h.ms))}`)
            }
            fs.promises.rename = async() => {
                renames++
                let err = new Error('EBUSY: resource busy or locked, rename')
                err.code = 'EBUSY'
                throw err
            }
            globalThis.setTimeout = (fun, ms, ...rest) => {
                if (ms === 487 || ms === 974) { //本案專用之等待毫秒(delayMs 487 乘第1、2次)
                    held.push({ fun, ms })
                    return { unref() {} }
                }
                return timeoutOrig(fun, ms, ...rest)
            }
            let err = null
            try {
                let run = catchErr(() => placeBins(m.files, m.fdTar, { attempts: 3, delayMs: 487 }))
                await until(() => held.length === 1)
                await pause(60) //等待未放行期間不得再更名
                assert.strict.deepStrictEqual([renames, held.map((h) => h.ms)], [1, [487]])
                held[0].fun()
                await until(() => held.length === 2)
                await pause(60)
                assert.strict.deepStrictEqual([renames, held.map((h) => h.ms)], [2, [487, 974]])
                held[1].fun()
                err = await run
            }
            finally {
                fs.promises.rename = renameOrig
                globalThis.setTimeout = timeoutOrig
                for (let h of held) {
                    h.fun() //放行殘留之等待, 不使測試懸置
                }
            }
            assert.strict.equal(err && err.code, 'E_BIN_LOCKED', err && err.message)
            assert.strict.equal(renames, 3)
        })

        //trace給了而非函數視為未給(不通知、不拋錯)
        it(`should ignore a trace that is not a function`, async function() {
            for (let v of ['x', 5, {}, [], null, true]) {
                let m = mk('traceBad')
                let r = await placeBins(m.files, m.fdTar, { trace: v })
                assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 })
            }
        })

        //debug為true時, trace、attempts、delayMs給了而非預期者各警告一次(交opt.funLog, 同一標籤與鍵每個行程一次, 故本案為唯一對placeBins給debug之案): 訊息帶本函數之標籤、鍵名、可接受之範圍(上限10與1000, 與說明及帳本一致)與所用之預設值, 不含傳入之值
        it(`should warn once per key under debug for a trace, attempts or delayMs that is not as expected, naming the accepted range and the default but not the given value`, async function() {
            getOptReader.resetWarned() //警告每個行程只輸出一次: 先清去重表, 不依賴其他案之先後
            let msgs = []
            let m = mk('optDebug')
            let r = await placeBins(m.files, m.fdTar, { trace: 'TRACE-SECRET', attempts: 11, delayMs: 1001, debug: true, funLog: (msg, info) => msgs.push({ msg, info }) })
            assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 })
            let tag = 'w-canvas placeBins'
            assert.strict.deepStrictEqual(msgs, [
                { msg: `[${tag}] invalid opt.trace: must be a function, using default (not set)`, info: { fn: tag, reason: 'invalid', key: 'trace' } },
                { msg: `[${tag}] invalid opt.attempts: must be an integer from 1 to 10, using default 5`, info: { fn: tag, reason: 'invalid', key: 'attempts' } },
                { msg: `[${tag}] invalid opt.delayMs: must be a number from 0 to 1000, using default 100`, info: { fn: tag, reason: 'invalid', key: 'delayMs' } },
            ])
            assert.ok(!JSON.stringify(msgs).includes('TRACE-SECRET'), 'the given value must not appear in a warning')
        })

        //暫存檔雜湊之讀取失敗: 帶原錯誤碼之cause; 不論何種碼皆E_COPY(失敗者為本次寫入之暫存檔, 不是目標被占用, a/4); 目標不被改、不留暫存檔
        it(`should map a failed read of the temp file for its hash to E_COPY whatever its code, also with a differing target in place, keeping the code in cause`, async function() {
            for (let code of ['EIO', 'ENOENT', 'EBUSY', 'EPERM', 'EACCES']) {
                let m = mk('hashRead')
                await placeBins(m.files, m.fdTar)
                let fpDll = path.join(m.fdRelease, 'liba-1.dll')
                fs.writeFileSync(fpDll, 'old-version')
                let orig = fs.createReadStream
                fs.createReadStream = function(fp, ...rest) {
                    if (String(fp).endsWith('.tmp')) {
                        return new Readable({
                            read() {
                                this.destroy(Object.assign(new Error(`${code}: read failed`), { code }))
                            },
                        })
                    }
                    return orig.call(this, fp, ...rest)
                }
                let err = null
                try {
                    err = await catchErr(() => placeBins(m.files, m.fdTar))
                }
                finally {
                    fs.createReadStream = orig
                }
                assert.strict.equal(err && err.code, 'E_COPY', `${code}: ${err && err.message}`)
                assert.ok(err.cause instanceof Error && err.cause.code === code, `${code}: cause ${err.cause && err.cause.code}`)
                assert.strict.deepStrictEqual([err.step, err.file, err.target], ['place', 'build/Release/liba-1.dll', fpDll], code)
                assert.ok(err.message.includes(code), `${code}: ${err.message}`)
                assert.strict.equal(err.cause.message, `operation failed (code ${code})`, code) //wsemi之固定詞彙(不含路徑), 原樣為cause之message
                //V20(裁4): 訊息只有組內相對路徑與code(括號內), 不帶目標路徑與原錯誤之message
                assert.strict.equal(err.message, msgCopy('temp', err.file, code), code)
                assert.ok(!err.message.includes(fpDll) && !err.message.includes('read failed'), `${code}: the message must carry neither the target path nor the native message`)
                assert.strict.deepStrictEqual(leaksOf(err.message), [], `${code}: ${err.message}`)
                assert.strict.equal(fs.readFileSync(fpDll, 'utf8'), 'old-version', code)
                assert.strict.equal(fs.readdirSync(m.fdRelease).some((n) => n.endsWith('.tmp')), false, code)
            }
        })

        //更名以null、undefined或一般字串拒絕者(不是錯誤物件): 不重試, 仍為帶code之E_COPY, 不留暫存檔
        it(`should reject E_COPY without retrying, and leave no temp file, when the rename is rejected with a value that is not an error`, async function() {
            for (let v of [null, undefined, 'EBUSY']) {
                let m = mk('renameValue')
                let n = 0
                let orig = fs.promises.rename
                fs.promises.rename = async () => {
                    n++
                    throw v
                }
                let err = null
                try {
                    err = await catchErr(() => placeBins(m.files, m.fdTar, { delayMs: 0 }))
                }
                finally {
                    fs.promises.rename = orig
                }
                assert.strict.deepStrictEqual([err && err.code, err && err.step, n], ['E_COPY', 'place', 1], String(v))
                assert.strict.deepStrictEqual(fs.readdirSync(m.fdRelease), [], String(v))
            }
        })

        //errOf, 帶code之Error
        let errOf = (code) => Object.assign(new Error(`${code}: SECRET native message`), { code })

        //withStubs, 暫換fs.promises之數個函數(fns: { 名稱: (原函數) => 替身 }), 結束後還原
        let withStubs = async(fns, fun) => {
            let origs = {}
            for (let k of Object.keys(fns)) {
                origs[k] = fs.promises[k]
                fs.promises[k] = fns[k]((...args) => origs[k].apply(fs.promises, args))
            }
            try {
                return await fun()
            }
            finally {
                for (let k of Object.keys(fns)) {
                    fs.promises[k] = origs[k]
                }
            }
        }

        //mkOld, 已放妥全組後把liba-1.dll換成舊內容(目標存在而與期望不符); 回傳mk之結果加fpDll(該目標)、f(其檔案項)
        let mkOld = async(tag) => {
            let m = mk(tag)
            await placeBins(m.files, m.fdTar)
            let fpDll = path.join(m.fdRelease, 'liba-1.dll')
            fs.writeFileSync(fpDll, 'old-version')
            return { ...m, fpDll, f: m.files.find((v) => v.path.endsWith('liba-1.dll')) }
        }
        let tmpsOf = (fd) => fs.readdirSync(fd).filter((n) => n.endsWith('.tmp'))

        //a/4、b/5(R-CANVAS-PLACE-01之步驟與錯誤碼對照表): 錯誤碼依失敗之步驟與實際原因, 只有更名時目標被占用者為E_BIN_LOCKED; 目標皆為「存在而與期望不符」(修前以此條件加占用類之碼即判E_BIN_LOCKED)
        //各列: 步驟, 失敗之碼, 替身, 預期錯誤碼, 預期source欄位有無
        it(`should choose the error code by the step that failed and its cause: E_BIN_LOCKED only for a refused rename over an existing file, E_COPY with the actual cause for every other step`, async function() {
            let isTmp = (fp) => String(fp).endsWith('.tmp')
            let rows = []
            for (let code of ['EPERM', 'EACCES', 'EBUSY', 'EROFS', 'ENAMETOOLONG']) {
                rows.push({
                    step: 'folder',
                    code,
                    want: 'E_COPY',
                    stubs: () => ({
                        mkdir: () => async() => {
                            throw errOf(code)
                        }
                    })
                })
            }
            for (let code of ['EPERM', 'EACCES', 'EBUSY', 'ENOSPC']) {
                rows.push({
                    step: 'copy',
                    code,
                    want: 'E_COPY',
                    stubs: () => ({
                        copyFile: () => async() => {
                            throw errOf(code)
                        }
                    })
                })
                rows.push({
                    step: 'source',
                    code,
                    want: 'E_COPY',
                    stubs: (m) => ({
                        copyFile: () => async() => {
                            throw errOf(code)
                        },
                        open: (orig) => async(fp, ...rest) => {
                            if (fp === m.f.from) {
                                throw errOf(code)
                            }
                            return orig(fp, ...rest)
                        },
                    })
                })
            }
            for (let code of ['EIO', 'EPERM', 'EBUSY', 'ENOENT']) { //暫存檔之大小讀不到者不是內容不符(E_HASH_MISMATCH)
                rows.push({
                    step: 'temp',
                    code,
                    want: 'E_COPY',
                    stubs: () => ({
                        lstat: (orig) => async(fp, ...rest) => {
                            if (isTmp(fp)) {
                                throw errOf(code)
                            }
                            return orig(fp, ...rest)
                        }
                    })
                })
            }
            for (let code of ['EPERM', 'EBUSY', 'EACCES']) {
                rows.push({
                    step: 'locked',
                    code,
                    want: 'E_BIN_LOCKED',
                    stubs: () => ({
                        rename: () => async() => {
                            throw errOf(code)
                        }
                    })
                })
            }
            for (let code of ['EIO', 'ENOSPC', 'EXDEV', 'ENOENT']) {
                rows.push({
                    step: 'rename',
                    code,
                    want: 'E_COPY',
                    stubs: () => ({
                        rename: () => async() => {
                            throw errOf(code)
                        }
                    })
                })
            }
            for (let row of rows) {
                let title = `${row.step} ${row.code}`
                let m = await mkOld('steps')
                let err = await withStubs(row.stubs(m), () => catchErr(() => placeBins(m.files, m.fdTar, { attempts: 2, delayMs: 0 })))
                assert.strict.equal(err && err.code, row.want, `${title}: ${err && err.message}`)
                assert.strict.deepStrictEqual([err.step, err.file, err.target], ['place', m.f.path, m.fpDll], title)
                assert.strict.deepStrictEqual([err.cause.code, err.cause.message], [row.code, `operation failed (code ${row.code})`], title)
                if (row.want === 'E_COPY') {
                    assert.strict.equal(err.message, msgCopy(row.step, m.f.path, row.code), title)
                }
                else {
                    assert.ok(err.message.startsWith(`w-canvas: cannot replace ${m.f.path} (${row.code}): `), `${title}: ${err.message}`)
                }
                assert.strict.deepStrictEqual(Object.prototype.hasOwnProperty.call(err, 'source') ? err.source : null, row.step === 'source' ? m.f.from : null, title)
                assert.strict.deepStrictEqual(leaksOf(err.message), [], title)
                assert.ok(!err.message.includes('SECRET'), title)
                assert.strict.equal(fs.readFileSync(m.fpDll, 'utf8'), 'old-version', title) //目標不被改
                assert.strict.deepStrictEqual(fs.readdirSync(m.fdRelease).filter(isTmp), [], title)
            }
            assert.strict.equal(rows.length, 24)
        })

        //同一對照表之實際情形(不以替身): 來源不存在、來源為資料夾、目標位置為資料夾
        it(`should give E_COPY with the source for a source that is missing or is a folder, and E_COPY rather than E_BIN_LOCKED when a folder is at the place of the target`, async function() {
            let m1 = await mkOld('srcMissing')
            fs.rmSync(m1.f.from)
            let evs = []
            let e1 = await catchErr(() => placeBins(m1.files, m1.fdTar, { trace: (type) => evs.push(type) }))
            assert.strict.deepStrictEqual([e1 && e1.code, e1.source, e1.cause.code, e1.message], ['E_COPY', m1.f.from, 'ENOENT', msgCopy('source', m1.f.path, 'ENOENT')])
            assert.strict.deepStrictEqual(evs, []) //暫存檔未曾建立: 沒有可刪者不算清理失敗, 不通知

            let m2 = await mkOld('srcFolder')
            fs.rmSync(m2.f.from)
            fs.mkdirSync(m2.f.from)
            let e2 = await catchErr(() => placeBins(m2.files, m2.fdTar))
            assert.strict.deepStrictEqual([e2 && e2.code, e2.source, e2.message], ['E_COPY', m2.f.from, msgCopy('source', m2.f.path, e2.cause.code)])

            let m3 = await mkOld('targetFolder')
            fs.rmSync(m3.fpDll)
            fs.mkdirSync(m3.fpDll)
            let e3 = await catchErr(() => placeBins(m3.files, m3.fdTar, { attempts: 2, delayMs: 0 }))
            assert.strict.deepStrictEqual([e3 && e3.code, e3.target, e3.message], ['E_COPY', m3.fpDll, msgCopy('rename', m3.f.path, e3.cause.code)])
            assert.strict.equal(fs.statSync(m3.fpDll).isDirectory(), true)
            assert.strict.deepStrictEqual(tmpsOf(m3.fdRelease), [])
        })

        //來源是否讀得到之判定: 開啟之來源須關閉後才回報(不留下開著之檔), 關閉失敗不影響所回報之錯誤; 來源讀得到者不附source
        it(`should close the source it opened for checking before it reports, and ignore a failure to close it`, async function() {
            for (let fails of [false, true]) {
                let m = await mkOld('srcClose')
                let closed = 0
                let err = await withStubs({
                    copyFile: () => async() => {
                        throw errOf('EIO')
                    },
                    open: (orig) => async(fp, ...rest) => {
                        let fh = await orig(fp, ...rest)
                        if (fp !== m.f.from) {
                            return fh
                        }
                        return {
                            read: (...args) => fh.read(...args),
                            close: async() => {
                                await fh.close()
                                await new Promise((resolve) => setTimeout(resolve, 100)) //關閉較慢: 不等其完成即回報者, closed仍為0
                                closed++
                                if (fails) {
                                    throw errOf('EIO')
                                }
                            },
                        }
                    },
                }, () => catchErr(() => placeBins(m.files, m.fdTar)))
                assert.strict.deepStrictEqual([err && err.code, err.message, 'source' in err, closed], ['E_COPY', msgCopy('copy', m.f.path, 'EIO'), false, 1])
            }
        })

        //更名被拒而目標不存在: 沒有占用之對象, 為E_COPY
        it(`should give E_COPY for a refused rename when there is no file at the target`, async function() {
            let m = mk('renameNoTarget')
            let err = await withStubs({
                rename: () => async() => {
                    throw errOf('EPERM')
                }
            }, () => catchErr(() => placeBins(m.files, m.fdTar, { attempts: 2, delayMs: 0 })))
            assert.strict.deepStrictEqual([err && err.code, err.message], ['E_COPY', msgCopy('rename', 'build/Release/liba-1.dll', 'EPERM')])
            assert.strict.deepStrictEqual(fs.readdirSync(m.fdRelease), [])
        })

        //swapAfter, 更名完成後(記錄為已驗證之前)以change換掉目標liba-1.dll
        let swapAfter = (change) => ({
            rename: (orig) => async(a, b) => {
                await orig(a, b)
                if (b.endsWith('liba-1.dll')) {
                    change(b)
                }
            }
        })

        //a/1、D5①: 就位之後、記錄「已驗證」之前再核對目標: 期間被換掉者不當成已放妥(E_HASH_MISMATCH, 附target、expected、actual), 亦不記錄, 下一次呼叫即修復
        it(`should verify the target again after the rename, reject E_HASH_MISMATCH when it was changed in between without remembering it, and repair it on the next call`, async function() {
            let garbage = Buffer.alloc(2000, 9) //與liba-1.dll同大小
            let cases = [
                { tag: 'same size', change: (fp) => fs.writeFileSync(fp, garbage), actual: { sha256: sha256Of(garbage), size: 2000 } },
                { tag: 'other size', change: (fp) => fs.writeFileSync(fp, 'short'), actual: { sha256: null, size: 5 } },
                {
                    tag: 'not a file',
                    change: (fp) => {
                        fs.rmSync(fp)
                        fs.mkdirSync(fp)
                    },
                    actual: { sha256: null, size: null }
                },
            ]
            for (let c of cases) {
                let m = mk('swap')
                let f = m.files.find((v) => v.path.endsWith('liba-1.dll'))
                assert.strict.equal(f.size, 2000)
                let fpDll = path.join(m.fdRelease, 'liba-1.dll')
                let evs = []
                let err = await withStubs(swapAfter(c.change), () => catchErr(() => placeBins(m.files, m.fdTar, { trace: (type, info) => evs.push([type, info]) })))
                assert.strict.equal(err && err.code, 'E_HASH_MISMATCH', `${c.tag}: ${err && err.message}`)
                assert.strict.equal(err.message, `w-canvas: ${f.path} does not match the manifest after it was moved into place (something else changed it at the same time). Retry.`, c.tag)
                assert.strict.deepStrictEqual([err.step, err.file, err.target, err.expected, err.actual], ['place', f.path, fpDll, { sha256: f.sha256, size: f.size }, c.actual], c.tag)
                assert.ok(!Object.prototype.hasOwnProperty.call(err, 'cause') && !Object.prototype.hasOwnProperty.call(err, 'source'), c.tag)
                assert.strict.deepStrictEqual(evs, [], c.tag) //未放妥者不通知canvas-place
                assert.strict.equal(fs.existsSync(path.join(m.fdRelease, 'canvas.node')), false, c.tag)
                if (c.tag === 'not a file') {
                    fs.rmdirSync(fpDll)
                }
                let r = await placeBins(m.files, m.fdTar)
                assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 }, c.tag)
                assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want(), c.tag)
            }
        })

        //就位後讀不到目標: 不存在者(如被防護軟體移走)E_COPY帶ENOENT; 占用類之碼依attempts與delayMs重試, 仍讀不到者E_COPY, 期間釋放者成功
        it(`should reject E_COPY with the cause when the target cannot be read back after the rename, retrying a busy read within the same limits`, async function() {
            let m1 = mk('goneAfter')
            let e1 = await withStubs(swapAfter((fp) => fs.rmSync(fp)), () => catchErr(() => placeBins(m1.files, m1.fdTar)))
            assert.strict.deepStrictEqual([e1 && e1.code, e1.target, e1.cause.code, e1.message], ['E_COPY', path.join(m1.fdRelease, 'liba-1.dll'), 'ENOENT', msgCopy('placed', 'build/Release/liba-1.dll', 'ENOENT')])

            //readBusy, 讀取目標liba-1.dll之前n次回報code; 回傳{ err, r, reads, sleeps(重試前之等待所要求之毫秒序列, 計時器改為立即觸發) }
            let readBusy = async(n, code) => {
                let m = mk('busyAfter')
                let reads = 0
                let sleeps = []
                let timeoutOrig = globalThis.setTimeout
                globalThis.setTimeout = (fun, ms, ...rest) => {
                    if (/_fsStreamDone\.mjs/.test(new Error().stack)) { //同busyRun: 非重試之等待
                        return timeoutOrig(fun, ms, ...rest)
                    }
                    sleeps.push(ms)
                    return timeoutOrig(fun, 0, ...rest)
                }
                let orig = fs.createReadStream
                fs.createReadStream = function(fp, ...rest) {
                    if (path.basename(String(fp)) === 'liba-1.dll' && String(fp).startsWith(m.fdRelease)) {
                        reads++
                        if (reads <= n) {
                            return new Readable({
                                read() {
                                    this.destroy(errOf(code))
                                },
                            })
                        }
                    }
                    return orig.call(this, fp, ...rest)
                }
                let r = null
                let err = null
                try {
                    err = await catchErr(async() => {
                        r = await placeBins(m.files, m.fdTar, { attempts: 3, delayMs: 7 })
                    })
                }
                finally {
                    fs.createReadStream = orig
                    globalThis.setTimeout = timeoutOrig
                }
                return { err, r, reads, sleeps }
            }
            for (let code of ['EBUSY', 'EPERM', 'EACCES']) {
                let ok = await readBusy(2, code)
                assert.strict.deepStrictEqual([ok.err, ok.r, ok.reads, ok.sleeps], [null, { total: 3, copied: 3, skipped: 0, exists: 0 }, 3, [7, 14]], code)
                let bad = await readBusy(3, code)
                assert.strict.deepStrictEqual([bad.err && bad.err.code, bad.err.message, bad.reads, bad.sleeps], ['E_COPY', msgCopy('placed', 'build/Release/liba-1.dll', code), 3, [7, 14]], code)
            }
            let once = await readBusy(1, 'EIO') //非占用類不重試
            assert.strict.deepStrictEqual([once.err && once.err.code, once.err.message, once.reads, once.sleeps], ['E_COPY', msgCopy('placed', 'build/Release/liba-1.dll', 'EIO'), 1, []])
        })

        //readsOf, 執行fun期間目標liba-1.dll被讀取(計算雜湊)之次數
        let readsOf = async(m, fun) => {
            let reads = 0
            let orig = fs.createReadStream
            fs.createReadStream = function(fp, ...rest) {
                if (String(fp) === path.join(m.fdRelease, 'liba-1.dll')) {
                    reads++
                }
                return orig.call(this, fp, ...rest)
            }
            try {
                await fun()
            }
            finally {
                fs.createReadStream = orig
            }
            return reads
        }

        //R-CANVAS-PLACE-01 之 2: 就位後之核對只證明計算雜湊當時之內容; 計算之後識別已改變(或已不存在)者, 本次仍為已放妥而不記為已驗證, 下一次呼叫重新核對(被換掉者即修復)
        it(`should not remember a placed file whose identity changed while it was being hashed, and check it again on the next call`, async function() {

            //afterHash, 就位後核對時對目標之第二次lstat(計算雜湊之後)改以change處置
            let afterHash = (m, change) => {
                let fpDll = path.join(m.fdRelease, 'liba-1.dll')
                let renamed = false
                let n = 0
                return {
                    rename: (orig) => async(a, b) => {
                        await orig(a, b)
                        if (b === fpDll) {
                            renamed = true
                        }
                    },
                    lstat: (orig) => async(fp, ...rest) => {
                        if (fp === fpDll && renamed) {
                            n++
                            if (n === 2) {
                                return change(fpDll, () => orig(fp, ...rest))
                            }
                        }
                        return orig(fp, ...rest)
                    },
                }
            }

            //識別已改變、已不存在: 內容實際未變, 下一次呼叫重新計算雜湊後略過
            let cases = [
                {
                    tag: 'changed',
                    change: async(fp, get) => {
                        let st = await get()
                        return Object.assign(Object.create(st), { ino: st.ino + 1n })
                    },
                    reads: 1,
                },
                {
                    tag: 'missing',
                    change: async() => {
                        throw errOf('ENOENT')
                    },
                    reads: 1,
                },
                { tag: 'untouched', change: (fp, get) => get(), reads: 0 }, //對照: 識別未變者記為已驗證, 不再計算
            ]
            for (let c of cases) {
                let m = mk('afterHash')
                let r1 = await withStubs(afterHash(m, c.change), () => placeBins(m.files, m.fdTar))
                assert.strict.deepStrictEqual(r1, { total: 3, copied: 3, skipped: 0, exists: 0 }, c.tag)
                let r2 = null
                let reads = await readsOf(m, async() => {
                    r2 = await placeBins(m.files, m.fdTar)
                })
                assert.strict.deepStrictEqual([r2, reads], [{ total: 3, copied: 0, skipped: 3, exists: 0 }, c.reads], c.tag)
            }

            //真的被換掉(同大小之他檔): 本次已核對過而為已放妥, 下一次呼叫修復
            let m = mk('afterHashSwap')
            let r1 = await withStubs(afterHash(m, (fp, get) => {
                fs.writeFileSync(`${fp}.new`, Buffer.alloc(2000, 9))
                fs.renameSync(`${fp}.new`, fp)
                return get()
            }), () => placeBins(m.files, m.fdTar))
            assert.strict.deepStrictEqual(r1, { total: 3, copied: 3, skipped: 0, exists: 0 })
            assert.strict.notDeepStrictEqual(hashesOf(m.fdRelease), want(), 'the file must have been replaced in this case')
            let r2 = await placeBins(m.files, m.fdTar)
            assert.strict.deepStrictEqual(r2, { total: 3, copied: 1, skipped: 2, exists: 0 })
            assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want())
        })

        //D5②: 已驗證之記錄於目標不存在、非一般檔、大小不符、算不出雜湊時一併刪除(其後即使識別回復原狀亦重新計算雜湊); 皆符合者保留(同一行程內不重複計算)
        it(`should forget a remembered target when it is found missing, not a regular file, of another size or unreadable, and hash it again afterwards`, async function() {
            let cases = [
                {
                    tag: 'missing',
                    lstat: async() => {
                        throw errOf('ENOENT')
                    }
                },
                { tag: 'not a file', lstat: async(st) => Object.assign(Object.create(st), { isFile: () => false }) },
                { tag: 'other size', lstat: async(st) => Object.assign(Object.create(st), { size: st.size + 1n, isFile: () => true }) },
                { tag: 'unreadable', lstat: async(st) => Object.assign(Object.create(st), { ino: st.ino + 1n, isFile: () => true }), unreadable: true },
                { tag: 'untouched', lstat: async(st) => st },
            ]
            for (let c of cases) {
                let m = mk('forget')
                await placeBins(m.files, m.fdTar)
                let fpDll = path.join(m.fdRelease, 'liba-1.dll')
                assert.strict.equal(await readsOf(m, () => placeBins(m.files, m.fdTar)), 0, `${c.tag}: remembered`)

                //期間目標被視為異常, 且複製失敗(故目標未被重寫, 識別不變)
                let orig = fs.createReadStream
                if (c.unreadable) {
                    fs.createReadStream = function(fp, ...rest) {
                        if (String(fp) === fpDll) {
                            return new Readable({
                                read() {
                                    this.destroy(errOf('EIO'))
                                },
                            })
                        }
                        return orig.call(this, fp, ...rest)
                    }
                }
                let err = null
                try {
                    err = await withStubs({
                        lstat: (lstatOrig) => async(fp, ...rest) => {
                            let st = await lstatOrig(fp, ...rest)
                            return fp === fpDll ? c.lstat(st) : st
                        },
                        copyFile: () => async() => {
                            throw errOf('ENOSPC')
                        },
                    }, () => catchErr(() => placeBins(m.files, m.fdTar)))
                }
                finally {
                    fs.createReadStream = orig
                }
                assert.strict.equal(err && err.code, c.tag === 'untouched' ? null : 'E_COPY', c.tag)

                let r = null
                let reads = await readsOf(m, async() => {
                    r = await placeBins(m.files, m.fdTar)
                })
                assert.strict.deepStrictEqual(r, { total: 3, copied: 0, skipped: 3, exists: 0 }, c.tag)
                assert.strict.equal(reads, c.tag === 'untouched' ? 0 : 1, `${c.tag}: hashed again`)
            }
        })

        //a/5: 清理暫存檔失敗不改主要結果(仍為原失敗之錯誤碼與原因), 另送一則固定事件(只有code, 不含路徑); 下一次執行時清掉該暫存檔
        it(`should keep the original error when the temp file cannot be removed, report it by a fixed event without any path, and remove it on the next call`, async function() {
            for (let withTrace of [true, false]) {
                let m = await mkOld('tempKept')
                let evs = []
                let err = await withStubs({
                    rename: () => async() => {
                        throw errOf('EBUSY')
                    },
                    rm: () => async() => {
                        throw errOf('EPERM')
                    },
                }, () => catchErr(() => placeBins(m.files, m.fdTar, { attempts: 1, trace: withTrace ? (type, info) => evs.push({ type, ...info }) : undefined })))
                assert.strict.deepStrictEqual([err && err.code, err.cause.code, err.target], ['E_BIN_LOCKED', 'EBUSY', m.fpDll])
                assert.strict.deepStrictEqual(evs, withTrace ? [{ type: 'canvas-temp-kept', code: 'EPERM' }] : [])
                let left = tmpsOf(m.fdRelease)
                assert.strict.equal(left.length, 1)
                assert.ok(left[0].startsWith(`liba-1.dll.${process.pid}-`), left[0])

                //仍刪不掉時不影響下一次之結果, 其後之呼叫再清
                let r = await withStubs({
                    rm: () => async() => {
                        throw errOf('EPERM')
                    }
                }, () => placeBins(m.files, m.fdTar))
                assert.strict.deepStrictEqual(r, { total: 3, copied: 1, skipped: 2, exists: 0 })
                assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), left)
                let r2 = await placeBins(m.files, m.fdTar)
                assert.strict.deepStrictEqual(r2, { total: 3, copied: 0, skipped: 3, exists: 0 })
                assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), [])
                assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want())

                //已清掉者不再記為殘留: 其後同名之檔視為本行程進行中者, 不動
                fs.writeFileSync(path.join(m.fdRelease, left[0]), 'x')
                await placeBins(m.files, m.fdTar)
                assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), left)
            }
        })

        //leaveTemp, 使m之放置失敗且清不掉其暫存檔, 回傳留下之檔名
        let leaveTemp = async(m) => {
            await withStubs({
                rename: () => async() => {
                    throw errOf('EBUSY')
                },
                rm: () => async() => {
                    throw errOf('EPERM')
                },
            }, () => catchErr(() => placeBins(m.files, m.fdTar, { attempts: 1 })))
            let left = tmpsOf(m.fdRelease)
            assert.strict.equal(left.length, 1)
            return left[0]
        }

        //殘留之記錄只在該檔仍在時有效: 已由他人清掉者, 於下一次執行列出資料夾時移除其記錄, 其後同名之檔視為本行程進行中者, 不動
        it(`should forget a leftover temp file once it is found gone, so that a later file of the same name is not taken for it`, async function() {
            let m = await mkOld('keptGone')
            let fp = path.join(m.fdRelease, await leaveTemp(m))
            fs.rmSync(fp)
            await placeBins(m.files, m.fdTar)
            fs.writeFileSync(fp, 'x')
            await placeBins(m.files, m.fdTar)
            assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), [path.basename(fp)])
        })

        //列不出資料夾者無從得知該檔是否仍在, 對別的資料夾之執行亦與其無關: 記錄照留, 之後列得出時仍清掉
        it(`should keep the record of a leftover temp file when its folder cannot be listed or another folder is being placed`, async function() {
            let m = await mkOld('keptStay')
            let other = await mkOld('keptOther')
            let name = await leaveTemp(m)
            await withStubs({
                readdir: () => async() => {
                    throw errOf('EACCES')
                }
            }, () => placeBins(m.files, m.fdTar))
            await placeBins(other.files, other.fdTar)
            assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), [name])
            await placeBins(m.files, m.fdTar)
            assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), [])
        })

        //清理失敗之錯誤無合格之碼時, 事件之code為null; 未失敗或清得掉者不送此事件
        it(`should report null as the code of the event when the cleanup error has no usable code, and send no such event when the cleanup succeeds`, async function() {
            let m = await mkOld('tempKeptNoCode')
            for (let [rmErr, codes] of [[new Error('SECRET'), [null]], [Object.assign(new Error('x'), { code: 'C:\\secret' }), [null]], [null, []]]) {
                let evs = []
                await withStubs({
                    rename: () => async() => {
                        throw errOf('EIO')
                    },
                    rm: (orig) => async(...args) => {
                        if (rmErr !== null) {
                            throw rmErr
                        }
                        return orig(...args)
                    },
                }, () => catchErr(() => placeBins(m.files, m.fdTar, { trace: (type, info) => evs.push([type, info]) })))
                assert.strict.deepStrictEqual(evs.filter(([type]) => type === 'canvas-temp-kept').map(([, info]) => info), codes.map((code) => ({ code })))
            }
            await placeBins(m.files, m.fdTar)
            assert.strict.deepStrictEqual(tmpsOf(m.fdRelease), [])
        })

        //a/5: 前一個行程留下之暫存檔(名稱為<清單之檔名>.<行程編號>-<8位十六進位>.tmp)於下次執行時清掉; 只清該行程已不存在者, 仍在執行之行程(可能正在寫入)與名稱不合者(不是本套件所建)一律不動
        it(`should remove at the start the temp files left by processes that no longer exist, and leave those of running processes and every other file alone`, async function() {
            let m = mk('sweep')
            await placeBins(m.files, m.fdTar)
            let gone = 987654320
            let live = 987654324
            let killOrig = process.kill
            let pidMax = 2147483647 //行程編號之上限, 仍為有效
            let removed = [`liba-1.dll.${gone}-0123abcd.tmp`, `canvas.node.${gone}-ffffffff.tmp`, `liba-1.dll.${pidMax}-0123abcd.tmp`]
            let kept = [
                `liba-1.dll.${live}-0123abcd.tmp`, //行程仍在
                `liba-1.dll.${process.pid}-0123abcd.tmp`, //本行程而非本模組記為殘留者(可能為進行中)
                `other.dll.${gone}-0123abcd.tmp`, //不是清單之檔
                `liba-1.dll.${gone}-0123abc.tmp`, //位數不合
                `liba-1.dll.${gone}-0123abcde.tmp`,
                `liba-1.dll.${gone}-0123ABCE.tmp`, //大寫(數字與應清除者不同: Windows之檔名不分大小寫, 同字母即為同一檔)
                `liba-1.dll.${gone}-0123abcd.tmp.bak`,
                `x-liba-1.dll.${gone}-0123abcd.tmp`,
                `liba-1.dll.0-0123abcd.tmp`, //無效之行程編號: 0、非整數、超過上限(2147483647), 無從判斷其行程是否存在
                `liba-1.dll.1.5-0123abcd.tmp`,
                `liba-1.dll.2147483648-0123abcd.tmp`,
                `liba-1.dll.9999999999-0123abcd.tmp`,
                `liba-1.dll.tmp`,
                `readme.txt`,
            ]
            for (let n of [...removed, ...kept]) {
                fs.writeFileSync(path.join(m.fdRelease, n), n)
            }
            fs.mkdirSync(path.join(m.fdRelease, `libb-2.dll.${gone}-0123abcd.tmp`)) //同名樣式之資料夾: 不動
            process.kill = (pid, sig) => {
                assert.strict.equal(sig, 0) //只探測
                if (pid === gone || pid === pidMax) {
                    throw errOf('ESRCH')
                }
                return true
            }
            let r = null
            try {
                r = await placeBins(m.files, m.fdTar)
            }
            finally {
                process.kill = killOrig
            }
            assert.strict.deepStrictEqual(r, { total: 3, copied: 0, skipped: 3, exists: 0 })
            assert.strict.deepStrictEqual(fs.readdirSync(m.fdRelease).sort(), [...Object.keys(want()), ...kept, `libb-2.dll.${gone}-0123abcd.tmp`].sort())
        })

        it(`should finish removing the leftover temp files before it places any file`, async function() {
            let m = mk('sweepFirst')
            fs.mkdirSync(m.fdRelease, { recursive: true })
            let nOld = 'liba-1.dll.987654320-0123abcd.tmp'
            let killOrig = process.kill
            fs.writeFileSync(path.join(m.fdRelease, nOld), 'x')
            process.kill = () => {
                throw errOf('ESRCH')
            }
            let seen = []
            let r = null
            try {
                r = await withStubs({
                    rm: (orig) => async(...args) => {
                        await new Promise((resolve) => setTimeout(resolve, 100))
                        return orig(...args)
                    },
                    copyFile: (orig) => async(...args) => {
                        seen.push(fs.existsSync(path.join(m.fdRelease, nOld)))
                        return orig(...args)
                    },
                }, () => placeBins(m.files, m.fdTar))
            }
            finally {
                process.kill = killOrig
            }
            assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 })
            assert.strict.deepStrictEqual(seen, [false, false, false])
        })

        //清理之失敗(列不出資料夾)不影響放置之結果
        it(`should ignore a failure to list the folder when looking for leftover temp files`, async function() {
            let m = mk('sweepFail')
            let r = await withStubs({
                readdir: () => async() => {
                    throw errOf('EACCES')
                }
            }, () => placeBins(m.files, m.fdTar))
            assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 })
            assert.strict.deepStrictEqual(hashesOf(m.fdRelease), want())
        })

        //e/1: 目標路徑超過260字元時照樣放置(檔案操作不受作業系統長路徑設定之限), 暫存檔名(目標檔名後加行程編號與亂數)不使其失敗
        it(`should place the files when the target paths, or only the temp paths, are longer than 260 characters`, async function() {
            for (let len of [215, 240, 300]) {
                let m = mk('longPath')
                let fdTar = m.fdTar
                while (fdTar.length < len) {
                    fdTar = path.join(fdTar, 'd'.repeat(Math.max(1, Math.min(40, len - fdTar.length - 1))))
                }
                let r = await placeBins(m.files, fdTar)
                assert.strict.deepStrictEqual(r, { total: 3, copied: 3, skipped: 0, exists: 0 }, String(len))
                assert.strict.deepStrictEqual(hashesOf(path.join(fdTar, 'build', 'Release')), want(), String(len))
            }
        })

    })

})
