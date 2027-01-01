import fs from 'fs'
import path from 'path'
import assert from 'assert'
import { fileURLToPath } from 'url'
import { execSync, execFileSync } from 'child_process'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'
import ensureBinsOwn from '../src/ensureBins.mjs'
import * as nsMain from '../src/WCanvas.mjs'
import { pinnedVersion, manifestOf, nameAssetOf } from './tools/pinned.mjs'


//規格: 外部執行檔之存放下載校驗與離線(制式規格) S1、S3、S5、M1、M2、M3、M6、D1、D5、E2、O5、§8 T1; 清單為官方預建檔(廠商檔, 釘選版本標籤)之檔案組canvas
//版本、檔數、壓縮檔名與大小皆不寫死: 釘選版本取自package.json之optionalDependencies.canvas, 清單取自bin/manifest.json(單一來源見tools/pinned.mjs, 清單在it內讀, 缺清單時單案失敗而非整檔載入失敗)
describe(`bin/manifest.json`, function() {
    this.timeout(180000)

    let fdt = './test/_tmp/binManifest'
    let fdDecoy = './bin-cache/__decoy__'
    let fpDecoyBin = './bin/__decoy__.dll'

    let pkgOf = () => {
        return JSON.parse(fs.readFileSync('package.json', 'utf8'))
    }

    after(function() {
        fs.rmSync(fdt, { recursive: true, force: true })
        fs.rmSync(fdDecoy, { recursive: true, force: true })
        fs.rmSync(fpDecoyBin, { force: true })

        //誘餌檔可能使bin-cache/被建立: 空夾才移除(開發機已有快取時不動)
        try {
            fs.rmdirSync('./bin-cache')
        }
        catch (err) {} // eslint-disable-line no-empty
        try {
            fs.rmdirSync('./test/_tmp')
        }
        catch (err) {} // eslint-disable-line no-empty
    })

    //M1、M2、M6、S3
    it(`should declare the pinned manifest of this package with one bundle of the official asset, tagged with the version of canvas (M1, M2, M6, S3)`, function() {
        let manifest = manifestOf()
        let version = pinnedVersion()
        assert.strict.equal(manifest.schema, 1)
        assert.strict.equal(manifest.pkg, 'w-canvas')
        assert.strict.equal(manifest.mode, 'pinned')
        assert.strict.equal(manifest.repo, 'yuda-lyu/w-canvas')
        assert.strict.equal(manifest.commit, undefined) //只有廠商檔, 無repo內之檔, 不需釘選提交
        assert.strict.equal(manifest.files, undefined)

        //清單頂層version為內附預建檔之版本, 須同package.json釘選之canvas版本(預建檔須與canvas之JS同版)
        assert.strict.equal(/^\d+\.\d+\.\d+$/.test(version), true, `canvas must be pinned to an exact version: ${version}`)
        assert.strict.equal(manifest.version, version)

        assert.strict.equal(manifest.bundles.length, 1)
        let b = manifest.bundles[0]
        assert.strict.equal(b.name, 'canvas')
        assert.strict.equal(b.archives.length, 1)
        let a = b.archives[0]

        //S3: 廠商檔不鏡像, 網址為版本標籤之資產網址(非releases/latest)
        assert.strict.equal(a.url, `https://github.com/Automattic/node-canvas/releases/download/v${version}/${nameAssetOf(version)}`)
        assert.strict.equal(/^[0-9a-f]{64}$/.test(a.sha256), true)
        assert.strict.equal(Number.isInteger(a.size) && a.size > 0, true)
        assert.strict.equal(a.extract.type, 'tgz')
        assert.strict.equal(typeof a.note, 'string') //M3: 雜湊來源之說明
    })

    //①: 清單只列執行需要之檔(canvas.node與其dll), 皆在build/Release、各附sha256與大小; 建置中繼檔不列
    //斷言為不變式而非檔數: 每檔皆在build/Release、canvas.node恰一個、其餘皆為dll、不分大小寫不重複、不含建置中繼檔(binding.sln、canvas.vcxproj、canvas.vcxproj.filters、config.gypi)、清單之version等於釘選版本、壓縮檔網址之版本標籤與檔名皆含該版本
    //(檔數隨官方預建檔之版本而變, 由真實預建檔實際載入canvas並出圖之api-WCanvas.test.mjs證明此組足以執行, 不在此寫死)
    it(`should list only the runtime files of build/Release (one canvas.node and the dll it needs), each with sha256 and size, none of the build files, and tag the asset with the pinned version`, function() {
        let manifest = manifestOf()
        let version = pinnedVersion()
        let a = manifest.bundles[0].archives[0]
        let files = a.extract.files
        let paths = files.map((v) => v.path)
        assert.strict.equal(files.length >= 2, true, 'canvas.node and at least one dll') //canvas.node加其相依之dll
        assert.strict.equal(new Set(paths.map((v) => v.toLowerCase())).size, files.length) //不分大小寫不重複
        for (let f of files) {
            assert.strict.equal(/^build\/Release\/[A-Za-z0-9._+-]+$/.test(f.path), true, f.path) //皆在build/Release之直接下層
            assert.strict.equal(/^[0-9a-f]{64}$/.test(f.sha256), true, f.path)
            assert.strict.equal(Number.isInteger(f.size) && f.size > 0, true, f.path)
            assert.strict.equal(/\.(sln|vcxproj|filters|gypi)$/i.test(f.path), false, f.path) //建置中繼檔與執行無關
        }
        let names = paths.map((v) => path.posix.basename(v).toLowerCase())
        for (let n of ['binding.sln', 'canvas.vcxproj', 'canvas.vcxproj.filters', 'config.gypi']) {
            assert.strict.equal(names.includes(n), false, `${n} is a build file, not a runtime file`)
        }
        assert.strict.deepStrictEqual(paths.filter((v) => v.endsWith('.node')), ['build/Release/canvas.node']) //canvas.node恰一個
        assert.strict.equal(paths.filter((v) => !v.endsWith('.node') && !v.endsWith('.dll')).length, 0) //其餘皆為dll
        assert.strict.equal(files.find((v) => v.path.endsWith('canvas.node')).size > 100000, true)

        //組內之檔須能組成同一組(canvas.node與其dll相鄰, 規格M6): 同一資料夾
        assert.strict.equal(new Set(paths.map((v) => path.posix.dirname(v))).size, 1)

        //版本: 清單之version等於釘選版本; 壓縮檔網址之版本標籤與檔名皆含該版本(預建檔與canvas之JS同版)
        assert.strict.equal(manifest.version, version)
        assert.strict.equal(a.url.includes(`/download/v${version}/`), true, a.url)
        assert.strict.equal(a.url.endsWith(`/${nameAssetOf(version)}`), true, a.url)
    })

    //M1、M2: 清單通過wsemi之fsEnsureBins之schema檢查; 離線且快取為空時為E_OFFLINE_MISSING(缺檔, 列全組之各檔), 不連網
    it(`should pass the schema check of fsEnsureBins (M1, M2), asking for the bundle canvas as a whole`, async function() {
        let err = null
        try {
            await fsEnsureBins('bin/manifest.json', { pkgRoot: '.', cacheDir: `${fdt}/cache`, mirror: '', offline: true, names: 'canvas' })
        }
        catch (e) {
            err = e
        }
        assert.strict.equal(err && err.code, 'E_OFFLINE_MISSING', err && err.message)
        assert.strict.equal(err.missing.length, 1)
        assert.strict.equal(err.missing[0].name, 'canvas')
        let members = manifestOf().bundles[0].archives[0].extract.files
        assert.strict.equal(err.missing[0].bundle.files.length, members.length) //整組須備妥: 缺之檔列全組, 與清單之成員逐一相同
        assert.strict.deepStrictEqual(err.missing[0].bundle.files.map((v) => v.path).sort(), members.map((v) => v.path).sort())
        assert.strict.equal(fs.existsSync(`${fdt}/cache`), false) //離線缺檔不留空夾
    })

    //預建檔須與canvas之JS同版: package.json釘選確切版本(非範圍), 已安裝者亦同版
    it(`should pin canvas to the exact version of the prebuilt files, and the installed canvas has that version`, function() {
        let pkg = pkgOf()
        let pinned = pkg.optionalDependencies.canvas
        assert.strict.equal(/^\d+\.\d+\.\d+$/.test(pinned), true, pinned)
        let installed = JSON.parse(fs.readFileSync('node_modules/canvas/package.json', 'utf8')).version
        assert.strict.equal(installed, pinned)
        assert.strict.equal(installed, manifestOf().version)
    })

    //R-CANVAS-VER-01規則3: canvas之安裝腳本失敗(連不到GitHub)時npm只略過canvas, 不使整個安裝失敗; 列於dependencies者npm一律以失敗收場
    it(`should list canvas in optionalDependencies only, in package.json and in package-lock.json`, function() {
        let pkg = pkgOf()
        let lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'))
        for (let v of [pkg, lock.packages['']]) {
            assert.strict.deepStrictEqual(Object.keys(v.optionalDependencies), ['canvas'])
            assert.strict.equal(['dependencies', 'devDependencies', 'peerDependencies'].some((k) => Object.hasOwn(v[k] ?? {}, 'canvas')), false)
        }
        assert.strict.equal(lock.packages['node_modules/canvas'].optional, true)
    })

    //E4/D5: tgz自wsemi 1.9.38起支援
    it(`should depend on wsemi 1.9.38 or later, the first version whose fsEnsureBins accepts tgz archives (D5)`, function() {
        let pkg = pkgOf()
        let ver = (s) => String(s).replace(/^[^0-9]*/, '').split('.').map((v) => parseInt(v, 10))
        let atLeast = (a, b) => {
            for (let i = 0; i < 3; i++) {
                if (a[i] !== b[i]) {
                    return a[i] > b[i]
                }
            }
            return true
        }
        assert.strict.equal(atLeast(ver(pkg.dependencies.wsemi), [1, 9, 38]), true, pkg.dependencies.wsemi)
        let fpEnsure = fileURLToPath(import.meta.resolve('wsemi/src/fsEnsureBins.mjs'))
        let installed = JSON.parse(fs.readFileSync(path.join(path.dirname(fpEnsure), '..', 'package.json'), 'utf8')).version
        assert.strict.equal(atLeast(ver(installed), [1, 9, 38]), true, installed)

        //src/ensureBins.mjs以fsEnsureBins之opt.callerOpt(wsemi 1.9.114起)一行取代自寫之轉傳; getOptReader之rd.int、rd.num與getDiagBriefErr之format: 'error'亦於此版以內
        assert.strict.equal(atLeast(ver(pkg.dependencies.wsemi), [1, 9, 114]), true, pkg.dependencies.wsemi)
        assert.strict.equal(atLeast(ver(installed), [1, 9, 114]), true, installed)
    })

    //D1: 不得於安裝時下載(npm 12擋下安裝腳本亦不影響本套件)
    it(`should have no install scripts and only the test and deploy scripts (D1)`, function() {
        let pkg = pkgOf()
        for (let k of ['postinstall', 'install', 'preinstall', 'prepare']) {
            assert.strict.equal(Object.prototype.hasOwnProperty.call(pkg.scripts, k), false, k)
        }
        assert.strict.deepStrictEqual(Object.keys(pkg.scripts).sort(), ['deploy', 'test'])
        assert.strict.equal(pkg.scripts.test, 'mocha --parallel "test/*.test.mjs" --timeout 180000')
        assert.strict.equal(pkg.main, 'dist/w-canvas.umd.js')
        assert.strict.equal(pkg.name, 'w-canvas')
        assert.strict.equal(pkg.license, 'MIT')
    })

    //O5
    it(`should document the external files, the npm 12 behaviour, the offline use and the limits in the README (O5)`, function() {
        let c = fs.readFileSync('README.md', 'utf8')
        assert.strict.equal(c.includes('## 外部執行檔'), true)
        let sec = c.slice(c.indexOf('## 外部執行檔'))
        for (let k of ['W_BIN_CACHE', 'W_BIN_MIRROR', 'W_BIN_OFFLINE', 'canvas.node', 'ensureBins', 'bin/manifest.json', 'E_OFFLINE_MISSING', 'E_BIN_LOCKED', 'E_VERSION', 'E_PLATFORM', 'win32-x64', 'build/Release']) {
            assert.strict.equal(sec.includes(k), true, `README section lacks ${k}`)
        }
        assert.strict.equal(/npm 12/.test(c) && /allowScripts|安裝腳本/.test(c), true, 'README must explain that npm 12 blocks the install script of canvas')
        assert.strict.equal(c.includes(pinnedVersion()), true, 'README must name the pinned canvas version')

        //README之外部執行檔一節須與清單一致(版本、壓縮檔網址、大小、檔數皆取自清單, 不寫死): 升版而README仍為舊事實即紅
        let a = manifestOf().bundles[0].archives[0]
        let n = a.extract.files.length
        let nDll = a.extract.files.filter((v) => v.path.endsWith('.dll')).length
        assert.strict.equal(sec.includes(a.url), true, 'README must give the archive url of the manifest')
        assert.strict.equal(sec.includes(`${a.size.toLocaleString('en-US')} 位元組`), true, 'README must give the archive size of the manifest')
        assert.strict.equal(sec.includes(`${nDll} 個 dll,共 ${n} 個檔`), true, 'README must give the dll count and the file count of the manifest')
        assert.strict.equal(sec.includes(`解出 ${n} 個檔`) && sec.includes(`這 ${n} 個檔`) && sec.includes(`${n} 檔皆缺`), true, 'README must give the file count of the manifest wherever it counts the files')
    })

    //S5、M1補充F12、指引文件規則: 快取與測試暫存不入版控, CLAUDE*.md不入版控, sgud/入版控, bin/視為二進位
    it(`should keep the cache, the test temp and CLAUDE*.md out of git, keep sgud/ in git, and treat bin/ as binary (S5, M1 F12)`, function() {
        let ignored = (p) => {
            try {
                execFileSync('git', ['check-ignore', '-q', '--', p], { windowsHide: true })
                return true
            }
            catch (err) {
                return false
            }
        }
        assert.strict.equal(ignored('bin-cache/x/canvas.node'), true)
        assert.strict.equal(ignored('test/_tmp/x/canvas.node'), true)
        assert.strict.equal(ignored('CLAUDE.md'), true)
        assert.strict.equal(ignored('sgud/state/state.md'), false)
        assert.strict.equal(ignored('sgud/rule/rulebook.md'), false)
        assert.strict.equal(ignored('bin/manifest.json'), false)
        let attr = execFileSync('git', ['check-attr', 'binary', '--', 'bin/manifest.json'], { encoding: 'utf8', windowsHide: true })
        assert.strict.equal(attr.trim().endsWith('binary: set'), true, attr)
    })

    //S1、S5、T1; dspec〈自有套件之npm發布範圍〉原則1、原則2〈套件測試之npm包檢查〉①②、原則4:
    //①不得入包只有外部執行檔與壓縮檔、bin/除manifest.json外之檔、CLAUDE*.md、tmp/、test/_tmp/、.env; sgud/、docs/、test/、toolg/、script.txt等git版控內容依原則1隨包, 不斷言其不在
    //②大小上限只計執行期之src/、dist/、bin/; 先放誘餌檔(缺忽略規則時確定性變紅)
    it(`should not pack external executables, archives, bin/ files other than the manifest, CLAUDE*.md, tmp/, test/_tmp/ nor .env, but pack sgud/ and test/tools/, and keep the runtime src/dist/bin small (S1, S5, T1; npm發布範圍 principle 1, principle 2 items 1 and 2, principle 4)`, function() {
        fs.mkdirSync(fdt, { recursive: true })
        fs.writeFileSync(`${fdt}/probe.dll`, 'x')
        fs.mkdirSync(fdDecoy, { recursive: true })
        fs.writeFileSync(`${fdDecoy}/probe.dll`, 'x')
        fs.writeFileSync(fpDecoyBin, 'x')
        let r = null
        try {
            r = JSON.parse(execSync('npm pack --dry-run --json', { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }))
        }
        finally {
            fs.rmSync(fpDecoyBin, { force: true })
        }
        let info = Array.isArray(r) ? r[0] : Object.values(r)[0] //npm 11以前為陣列, npm 12起為以套件名為鍵之物件
        let fps = info.files.map((v) => v.path)
        assert.strict.deepStrictEqual(fps.filter((v) => /\.(exe|dll|node|msi|zip|7z|gz|tgz)$/i.test(v)), [])
        assert.strict.deepStrictEqual(fps.filter((v) => v.startsWith('bin/') || v.startsWith('bin-cache/')), ['bin/manifest.json'])
        assert.strict.deepStrictEqual(fps.filter((v) => v.startsWith('test/_tmp/') || v.startsWith('tmp/') || /^CLAUDE/.test(v) || /(^|\/)\.env$/.test(v)), [])

        //原則1、原則4: 套件檔案、sgud/、test/tools/一律不排除, 隨包發布
        for (let k of ['package.json', 'README.md', 'LICENSE', 'src/WCanvas.mjs', 'src/ensureBins.mjs', 'src/placeBins.mjs', 'bin/manifest.json', 'sgud/state/state.md', 'sgud/rule/rulebook.md']) {
            assert.strict.equal(fps.includes(k), true, `the package must include ${k}`)
        }

        //原則1: npm包＝git版控之內容, sgud/與test/tools/之版控檔須逐一在包內(各至少一個)
        let tracked = execFileSync('git', ['ls-files', '-z', '--', 'sgud', 'test/tools'], { encoding: 'utf8', windowsHide: true }).split('\0').filter((v) => v !== '')
        assert.strict.equal(tracked.some((v) => v.startsWith('sgud/')), true, 'sgud/ must have files tracked by git')
        assert.strict.equal(tracked.some((v) => v.startsWith('test/tools/')), true, 'test/tools/ must have files tracked by git')
        for (let k of tracked) {
            assert.strict.equal(fps.includes(k), true, `the package must include ${k} (tracked by git)`)
        }

        //原則2②: 大小上限只計執行期之src/、dist/、bin/(整包含docs/、test/、sgud/等開發資產, 不計), 門檻: 總和<1MB、單檔<=500KB
        let rt = info.files.filter((v) => /^(src|dist|bin)\//.test(v.path))
        assert.strict.equal(rt.length > 0, true, 'src/, dist/ or bin/ must have files in the package')
        let rtSum = rt.reduce((a, v) => a + v.size, 0)
        let rtMax = Math.max(...rt.map((v) => v.size))
        assert.strict.equal(rtSum < 1024 * 1024, true, `the runtime files (src/, dist/, bin/ only) must stay below 1MB in total: ${rtSum}`) //無大檔入包(預建檔另行下載)
        assert.strict.equal(rtMax <= 500 * 1024, true, `each runtime file (src/, dist/, bin/ only) must stay at most 500KB: ${rtMax}`)
    })

})


//規格 D1、E2: 套件端不得自寫下載, 且不得於postinstall下載
describe(`no self-written download in src/ (D1, E2)`, function() {

    let fdSrc = './src'
    let fps = fs.readdirSync(fdSrc).filter((v) => v.endsWith('.mjs')).map((v) => path.join(fdSrc, v))

    it(`should not import fsDownloadFile, fsMergeFiles nor w-zip, and not fetch anything by itself`, function() {
        assert.strict.equal(fps.length >= 3, true)
        for (let fp of fps) {
            let c = fs.readFileSync(fp, 'utf8')
            assert.strict.equal(/fsDownloadFile(?!Verify)/.test(c), false, `${fp} imports fsDownloadFile`)
            assert.strict.equal(/fsMergeFiles|w-zip|mZip/.test(c), false, `${fp} assembles or extracts by itself`)
            assert.strict.equal(/raw\/refs\/heads|raw\.githubusercontent\.com|\bfetch\s*\(|https?:\/\/github\.com|child_process|tar\.exe/.test(c), false, `${fp} downloads or extracts by itself`)
        }
    })

    //單一擁有者(R-BIN-EXE-01): opt之檢測與取鍵(含不採用之鍵)只在wsemi之fsEnsureBins之callerOpt一處, ensureBins.mjs不自寫展開、刪鍵與無效輸入之處置; 錯誤之cause與詳情經wsemi之getDiagBriefErr、getErrorMessage, 不另有自寫之errCause
    it(`should leave the checks and the key reading of the opt of ensureBins to the callerOpt of fsEnsureBins, and the error words to wsemi (no own forwarding nor errCause)`, function() {
        let c = fs.readFileSync(path.join('./src', 'ensureBins.mjs'), 'utf8')
        assert.strict.equal(/fsEnsureBins\('bin\/manifest\.json', \{ pkgRoot, callerOpt: opt \}\)/.test(c), true, 'ensureBins.mjs must hand the opt as is to callerOpt, reading none of its keys beforehand')
        assert.strict.equal(fs.existsSync('./src/readCacheDir.mjs'), false, 'fsEnsureBins of wsemi rejects a cacheDir of only white space by itself')
        for (let k of ['getOptReader', 'Reflect', 'getOwnPropertyDescriptor', 'defineProperty', 'forwardOpt', 'notForwarded', 'checkOpt', 'floatingManifestUrl:']) {
            assert.strict.equal(c.replace(/\/\*[\s\S]*?\*\//g, '').includes(k), false, `ensureBins.mjs must not contain ${k} outside its documentation`)
        }
        assert.strict.equal(fs.existsSync('./src/errCause.mjs'), false, 'src/errCause.mjs is replaced by getDiagBriefErr and getErrorMessage of wsemi')
        for (let fp of fps) {
            let s = fs.readFileSync(fp, 'utf8')
            assert.strict.equal(/errCause/.test(s), false, `${fp} must not import errCause`)
        }

        //讀取器之站點(各檔恰一處): WCanvas之readOpt、placeBins之opt; opt本身之判定只在checkOpt
        let sites = (re) => Object.fromEntries(fps.map((fp) => [path.basename(fp), (fs.readFileSync(fp, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').match(re) || []).length]).filter(([, n]) => n > 0))
        assert.strict.deepStrictEqual(sites(/getOptReader\(/g), { 'WCanvas.mjs': 1, 'placeBins.mjs': 1 })
        assert.strict.deepStrictEqual(sites(/isPlainObj\(/g), { 'checkOpt.mjs': 1 })

        let cw = fs.readFileSync(path.join('./src', 'WCanvas.mjs'), 'utf8')
        let cp = fs.readFileSync(path.join('./src', 'placeBins.mjs'), 'utf8')
        assert.strict.equal(/getDiagBriefErr\(err, \{ format: 'error' \}\)/.test(cw) && /getErrorMessage\(err\)/.test(cw), true, 'WCanvas.mjs words the E_CANVAS_LOAD cause and detail through wsemi')
        assert.strict.equal(/getDiagBriefErr\(err, \{ format: 'error' \}\)/.test(cp), true, 'placeBins.mjs words the cause of E_BIN_LOCKED and E_COPY through wsemi')
    })

    it(`should export only the default from the main file and attach ensureBins as its static property (E2)`, function() {
        //具名匯出會使rollup UMD改輸出exports.default, 破壞require('w-canvas')之用法
        assert.strict.deepStrictEqual(Object.keys(nsMain), ['default'])
        assert.strict.equal(typeof nsMain.default, 'function')
        assert.strict.equal(nsMain.default.ensureBins, ensureBinsOwn)
    })

})
