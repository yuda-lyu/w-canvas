import path from 'path'
import { createRequire } from 'module'
import get from 'lodash-es/get.js'
import isobj from 'wsemi/src/isobj.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import ensureBins from './ensureBins.mjs'
import placeBins from './placeBins.mjs'
import checkOpt from './checkOpt.mjs'


//keysFwd, 轉傳給wsemi之fsEnsureBins之opt鍵(白名單; 其餘鍵忽略, floatingManifestUrl與pkgRoot等會改變信任錨或套件根者不轉傳), 轉傳之鍵由其檢測(型別不符為E_ARG, 不靜默改用預設: 例如offline給了字串而被忽略會使離線部署誤連網; fetch為安全相關之注入點, 給了而非函數亦由其拒收)
//keysFun, 其中之回呼型: 給了而非函數視為未給(K3), 不影響取得之安全性(onProgress、onTrace為通知用, 不屬安全相關; fetch不在此列)
let keysFwd = ['cacheDir', 'mirror', 'offline', 'fetch', 'onProgress', 'onTrace', 'maxAttempts', 'retryDelayMs', 'stallMs', 'totalMs']
let keysFun = ['onProgress', 'onTrace']


//nameBundle, 清單中檔案組之名稱(bin/manifest.json)
let nameBundle = 'canvas'


//inflight, 同行程內同一canvas資料夾之放置共用同一次進行(鍵為canvas資料夾絕對路徑)
let inflight = new Map()


//readOpt, opt之讀取(輸入參數之檢測機制K3、V4、V5、V7、V8、V11、K9)經wsemi之getOptReader: opt給了(非undefined、null)而非一般物件或不可讀者拒收E_ARG(與WCanvas.ensureBins同一判定, 見checkOpt.mjs), 先於任何讀取、下載與通知;
//一般物件只讀自有屬性且每鍵只讀一次, 本函數自用之鍵(platform、arch、debug、funLog)與回呼型鍵(onProgress、onTrace)給了而非預期(含讀取拋錯)者視為未給改用預設, opt.debug恰為true時才警告(固定詞彙, 不含傳入之值, 同一鍵每個行程一次, 出口為opt.funLog(msg, { fn, reason, key })或console.warn)
//轉傳給wsemi之fsEnsureBins之非回呼鍵(含fetch)原樣轉傳(其檢測由fsEnsureBins負責, 不靜默改用預設), 但讀取拋錯者不得當成未給(例如offline被忽略會使離線部署誤連網), 於入口丟E_ARG(訊息不含原錯誤)
let readOpt = (opt) => {
    let rd = getOptReader('w-canvas WCanvas', opt)
    checkOpt(rd)
    let platform = rd('platform', process.platform, isestr, 'a non-empty string', process.platform)
    let arch = rd('arch', process.arch, isestr, 'a non-empty string', process.arch)

    //funLog給了而非函數(含讀取拋錯)視為未給, 警告改由console.warn輸出(getOptReader只於funLog為函數時採用之)
    if (rd.debug && rd.status('funLog') !== 'absent' && rd.funLog === null) {
        rd.warn('funLog', 'a function', 'console.warn')
    }
    let fwd = {}
    for (let k of keysFwd) {
        if (keysFun.includes(k)) { //回呼型給了而非函數視為未給(K3)
            let fn = rd(k, null, isfun, 'a function', '(not set)')
            if (fn !== null) {
                fwd[k] = fn
            }
            continue
        }
        let st = rd.status(k)
        if (st === 'unreadable') {
            throw genErr('E_ARG', `invalid opt.${k}: must be a readable value`, { step: 'argument' })
        }
        if (st === 'given') {
            fwd[k] = rd.read(k)
        }
    }
    return { platform, arch, fwd }
}


//isSupported, 本版只支援win32-x64(官方預建檔之平台)
let isSupported = (platform, arch) => {
    return platform === 'win32' && arch === 'x64'
}


//resolveCanvas, 找canvas套件(以本檔為基準), 回傳{ dir, main, version, req }, 找不到回傳null; req為以本檔為基準之require(載入用)
let resolveCanvas = () => {
    try {
        let req = createRequire(import.meta.url)
        let fpPkg = req.resolve('canvas/package.json')
        let pkg = fsReadJson(fpPkg).success
        if (!isobj(pkg)) { //讀取失敗、非JSON或非物件(null等)視為找不到
            return null
        }
        return { dir: path.dirname(fpPkg), main: req.resolve('canvas'), version: String(pkg.version), req }
    }
    catch (err) {
        return null
    }
}


//listFiles, 檔案組之各檔{ path, sha256, size, from }: 路徑與雜湊取自本次採用之清單項(entries), 絕對路徑取自bundles
let listFiles = (bins) => {
    let entry = get(bins, ['entries', nameBundle], null)
    let from = get(bins, ['bundles', nameBundle, 'files'], null)
    let r = []
    for (let f of [...get(entry, 'files', []), ...get(entry, 'archives', []).flatMap((a) => get(a, 'extract.files', []))]) {
        r.push({ path: f.path, sha256: f.sha256, size: f.size, from: get(from, [f.path], '') })
    }
    return r
}


//loadCanvas, 以絕對路徑載入canvas(與放置檔案者為同一資料夾), 回傳其匯出(module.exports, 原樣回傳全部匯出)
//canvas為CommonJS, 以require而非import(): 載入失敗(如缺執行階段)時require會自模組快取移除該模組, 修正後同行程內可再呼叫重試; import()則快取失敗之模組記錄, 同行程內無法重試(實測Node 24)
let loadCanvas = async (cv, trace) => {
    let C = null
    try {
        C = cv.req(cv.main)
    }
    catch (err) {
        if (trace) {
            trace('canvas-load', { ok: false, code: get(err, 'code', null) })
        }
        //cause為wsemi之getDiagBriefErr(format: 'error')之固定詞彙Error(operation failed, 碼在其允許集合內者附(code X)與code, 不含路徑與原生message, 輸入參數之檢測機制V20);
        //訊息括號內為cause之code(無則error); 原因(原生message)在結構欄位detail(getErrorMessage), 套件資料夾在dir
        let cause = getDiagBriefErr(err, { format: 'error' })
        throw genErr('E_CANVAS_LOAD', `w-canvas: canvas could not be loaded (${cause.code === undefined ? 'error' : cause.code}). The reason is in err.detail.`, { dir: cv.dir, detail: getErrorMessage(err), cause })
    }
    if (trace) {
        trace('canvas-load', { ok: true, code: null })
    }
    return C
}


/**
 * 取得可用之node-canvas(官方npm套件canvas)，回傳其匯出(createCanvas、loadImage、registerFont等canvas之全部匯出，原樣)
 *
 * npm 12預設不執行canvas之安裝腳本(prebuild-install)，故安裝後canvas缺少build/Release/canvas.node而無法載入。
 * 本函數於首次調用時，經ensureBins依bin/manifest.json自官方GitHub版本標籤(Automattic/node-canvas)下載預建檔(tar.gz)，以SHA-256與大小逐檔校驗(canvas.node與其相依之dll，檔數依清單)後存於快取，
 * 再把這組檔案複製到canvas套件之build/Release(已存在且雜湊相符者略過，否則寫入同資料夾之暫存檔並驗證後以更名覆蓋，不讀到半檔，多個行程同時首次調用皆可成功)，最後動態載入canvas並回傳其匯出。
 * 之後自快取取得(亦校驗)，安裝時不下載。預建檔須與canvas之JS同版，故本套件釘選canvas確切版本，已安裝之canvas版本與清單所載不同時reject E_VERSION。
 *
 * 本版只支援win32-x64。其他平台若canvas自身之build/Release/canvas.node已存在(例如使用端自行編譯)則直接載入，否則reject E_PLATFORM。
 *
 * 離線與內網之用法(環境變數W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE)見README〈外部執行檔〉，部署前可預先調用WCanvas.ensureBins()取得。
 * Windows下目標檔若被其他行程載入(例如換版時舊版canvas.node仍在執行中)無法覆蓋，reject E_BIN_LOCKED，須先結束載入舊版之行程。
 *
 * canvas: Automattic/node-canvas(官方預建檔取自其GitHub版本標籤之資產)
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；給了須為一般物件(原型為Object.prototype或null)，非一般物件(字串、數字、陣列、函數、類別實例、Map等)或不可讀(已撤銷之Proxy等)時reject帶code為E_ARG之Error(invalid opt: must be a readable object，step為argument)，先於任何讀取、下載與通知；一般物件只讀其自有屬性且每鍵只讀一次，本函數自用之鍵(platform、arch、debug、funLog)與回呼型之鍵(onProgress、onTrace)給了而非預期之型別(含讀取拋錯)視為未給並採用預設，轉傳給wsemi之fsEnsureBins之其餘鍵(cacheDir、mirror、offline、fetch、maxAttempts、retryDelayMs、stallMs、totalMs)原樣轉傳由其檢測(cacheDir、mirror、offline、fetch無效即E_ARG，不靜默改用預設；maxAttempts、retryDelayMs、stallMs、totalMs無效則採用wsemi之預設)，讀取拋錯時亦reject E_ARG，預設{}
 * @param {Boolean} [opt.debug=false] 輸入是否輸出警告，為true時，非預期之opt鍵改用預設會輸出警告(固定詞彙，不含傳入之值，同一鍵每個行程只輸出一次)，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，opt.debug為true時有給則交此函數(其拋錯與回傳之rejection皆忽略)，未給或非函數則用console.warn，預設null
 * @param {String} [opt.platform=process.platform] 輸入作業系統名稱，僅供測試平台分支，預設process.platform
 * @param {String} [opt.arch=process.arch] 輸入處理器架構名稱，僅供測試平台分支，預設process.arch
 * @param {String} [opt.cacheDir=undefined] 輸入快取資料夾(其下為<組識別>/build/Release/...)，給了即優先於環境變數W_BIN_CACHE，未給(undefined、null)為預設位置(環境變數W_BIN_CACHE，再無則套件根之bin-cache/)，給了即原樣轉傳給wsemi之fsEnsureBins檢測：''、非字串、含NUL字元等無效值由其拒收(E_ARG)，不改走環境變數或預設位置
 * @param {String} [opt.mirror=undefined] 輸入鏡像(本地資料夾或http(s)基底網址)，給了即優先於環境變數W_BIN_MIRROR(空字串為不使用鏡像)，轉傳給wsemi之fsEnsureBins檢測
 * @param {Boolean} [opt.offline=undefined] 輸入是否離線，給了即優先於環境變數W_BIN_OFFLINE，轉傳給wsemi之fsEnsureBins檢測
 * @param {Function} [opt.fetch=undefined] 輸入fetch函數(測試注入或處理認證)，未給(undefined、null)時用全域fetch，給了而非函數時原樣轉傳給wsemi之fsEnsureBins拒收(E_ARG，fetch為安全相關之注入點，不靜默改用全域fetch)
 * @param {Function} [opt.onProgress=null] 輸入進度通知函數，收到wsemi之fsEnsureBins之進度事件{ pkg, step, name, ... }，其拋錯皆忽略，轉傳給wsemi之fsEnsureBins檢測
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，格式為(e)=>{}，e為凍結之事件物件{ type, ... }，於事件發生當下同步呼叫，拋錯皆忽略，供測試以事件同步與診斷；除wsemi之fsEnsureBins之事件(manifest、cache、download、extract、publish、ready等)外，另有本函數之事件：canvas-platform(含platform、arch、supported)、canvas-place(每個檔案放置後，含path與result為skip[已相符]、copy[本次寫入]、exists[寫入時他行程已放妥])、canvas-placed(整組放置後，含total、copied、skipped、exists)、canvas-load(載入canvas後，含ok與code)，預設null
 * @param {Integer} [opt.maxAttempts=3] 輸入下載之最多嘗試次數，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.retryDelayMs=1000] 輸入下載之重試間隔基數毫秒，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.stallMs=30000] 輸入下載之停滯毫秒數，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.totalMs=600000] 輸入每個檔下載之整體時間上限毫秒數，轉傳給wsemi之fsEnsureBins檢測
 * @returns {Promise} 回傳Promise，resolve回傳canvas之匯出(createCanvas、loadImage、registerFont等)，reject回傳帶code之Error：E_ARG(opt非一般物件或不可讀，或轉傳之鍵無效)、E_PLATFORM(不支援之平台且無自行編譯之canvas.node)、E_CANVAS_MISSING(找不到canvas套件)、E_VERSION(canvas版本與預建檔不同；附installed、expected與dir)、E_BIN_LOCKED(目標檔被其他行程載入而無法覆蓋；附step、file、target、expected{ sha256, size }與cause)、E_COPY(無法寫入canvas套件資料夾；附step、file、target與cause)、E_HASH_MISMATCH(複製後之檔與清單不符；附step、file、source、expected{ sha256, size }與actual{ sha256, size })、E_CANVAS_LOAD(放置後載入canvas失敗；附dir、detail[載入失敗之原因，原生message]與cause)，以及取得預建檔時wsemi之fsEnsureBins之E_OFFLINE_MISSING、E_HASH_MISMATCH、E_SIZE_MISMATCH、E_EXTRACT、E_MANIFEST、E_ARG、E_NETWORK、E_HTTP、E_TIMEOUT等；自建錯誤之訊息只含錯誤碼、組內相對路徑、版本號、平台與處置建議，路徑、sha256與原生錯誤之message改由上列結構欄位提供，cause為不含路徑之固定詞彙(operation failed，有合格code者附code)
 * @example
 * import fs from 'fs'
 * import WCanvas from 'w-canvas'
 *
 * async function test() {
 *
 *     //WCanvas, 首次調用時下載並校驗官方預建檔，複製到canvas套件後載入
 *     let { createCanvas, loadImage, registerFont } = await WCanvas() // eslint-disable-line no-unused-vars
 *
 *     //畫一個藍色矩形與中英文字
 *     let canvas = createCanvas(240, 80)
 *     let ctx = canvas.getContext('2d')
 *     ctx.fillStyle = '#fff'
 *     ctx.fillRect(0, 0, 240, 80)
 *     ctx.fillStyle = '#1976d2'
 *     ctx.fillRect(10, 10, 60, 60)
 *     ctx.fillStyle = '#000'
 *     ctx.font = '24px sans-serif'
 *     ctx.fillText('測試 canvas', 80, 48)
 *
 *     //輸出PNG
 *     let buf = canvas.toBuffer('image/png')
 *     fs.writeFileSync('./test-canvas.png', buf)
 *     console.log('size', buf.length > 0)
 *     // size true
 *
 *     //loadImage
 *     let img = await loadImage(buf)
 *     console.log('wh', img.width, img.height)
 *     // wh 240 80
 *
 *     fs.unlinkSync('./test-canvas.png')
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 *
 */
async function WCanvas(opt = {}) {

    //readOpt
    let { platform, arch, fwd } = readOpt(opt)
    let trace = getTrace({ onTrace: fwd.onTrace }) //只給readOpt已讀取之onTrace(不再經getTrace讀取fwd之其他鍵)

    //platform
    let supported = isSupported(platform, arch)
    if (trace) {
        trace('canvas-platform', { platform, arch, supported })
    }

    //canvas套件
    let cv = resolveCanvas()

    //不支援之平台: 不下載; canvas自身之canvas.node已存在(使用端自行編譯)則直接載入
    if (!supported) {
        if (cv !== null && fsIsFile(path.join(cv.dir, 'build', 'Release', 'canvas.node'), { followLink: true })) { //跟進連結(使用端自行編譯或以連結指向之canvas.node)
            return loadCanvas(cv, trace)
        }
        throw genErr('E_PLATFORM', `w-canvas: ${platform}-${arch} is not supported (this version provides the official prebuilt files for win32-x64 only), and the canvas package has no build/Release/canvas.node of its own. Build canvas from source on this machine (the install script of canvas, npm rebuild canvas with scripts allowed) so that build/Release/canvas.node exists, or use win32-x64.`, { platform, arch })
    }
    if (cv === null) {
        throw genErr('E_CANVAS_MISSING', 'w-canvas: the canvas package cannot be resolved from w-canvas (it is a dependency of w-canvas, pinned to the exact version of the prebuilt files). Reinstall w-canvas.')
    }

    //取得預建檔(快取、鏡像或GitHub, 皆依清單校驗), 取不到時維持wsemi之帶code之Error
    let bins = await ensureBins({ ...fwd, names: nameBundle })

    //版本: 預建檔須與canvas之JS同版
    let verBin = String(get(bins, 'manifest.version', ''))
    if (cv.version !== verBin) {
        //訊息不帶canvas套件資料夾之路徑(輸入參數之檢測機制V20), 其路徑在結構欄位dir
        throw genErr('E_VERSION', `w-canvas: canvas ${cv.version} is installed, but the prebuilt files of this w-canvas are for canvas ${verBin}. Install canvas ${verBin} exactly (w-canvas pins that version; check overrides, resolutions or a hoisted canvas of another version).`, { installed: cv.version, expected: verBin, dir: cv.dir })
    }

    //放置: 同行程內同一canvas資料夾共用同一次進行
    let files = listFiles(bins)
    let job = inflight.get(cv.dir)
    if (!job) {
        job = placeBins(files, cv.dir, { trace })
            .finally(() => {
                inflight.delete(cv.dir)
            })
        inflight.set(cv.dir, job)
    }
    let r = await job
    if (trace) {
        trace('canvas-placed', { total: r.total, copied: r.copied, skipped: r.skipped, exists: r.exists })
    }

    return loadCanvas(cv, trace)
}


//ensureBins, 部署前預先取得官方預建檔至快取, 以靜態屬性掛於主函數(主檔為default匯出, 不加具名匯出)
WCanvas.ensureBins = ensureBins


export default WCanvas
