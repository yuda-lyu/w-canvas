import path from 'path'
import { createRequire } from 'module'
import get from 'lodash-es/get.js'
import pick from 'lodash-es/pick.js'
import isobj from 'wsemi/src/isobj.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import chkPath from 'wsemi/src/chkPath.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import foldFileName from 'wsemi/src/foldFileName.mjs'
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


//keysStrict, 其中給了而無效即拒(E_ARG)之鍵(cacheDir決定寫入之位置, mirror、offline、fetch決定是否連網與下載來源): 於平台判定與尋找canvas之前先檢查, 見checkStrict
let keysStrict = ['cacheDir', 'mirror', 'offline', 'fetch']


//nameBundle, 清單中檔案組之名稱(bin/manifest.json)
let nameBundle = 'canvas'


//inflight, 同行程內同一canvas資料夾之放置共用同一次進行(鍵為canvas資料夾絕對路徑, 值為{ job, src }: 進行中之Promise與其來源之組資料夾)
let inflight = new Map()


//fixCacheDir、fixMirror, 相對之快取資料夾與鏡像資料夾於呼叫當下以wsemi fsGetAbsPath轉絕對路徑(規則帳本R-CANVAS-API-01之6d): 正式取得在checkStrict之等待之後, 其間切換工作目錄者不得改到他處
//  不合檢測者(非字串、純空白、含NUL; cacheDir另含Windows不允許之名稱與孤立代理碼元)原樣交回, 由fsEnsureBins拒收: 先轉則含孤立代理碼元之段與..相消即看不出而被放行
//  mirror為網址者原樣交回(去首尾空白後判定: 網址之前帶空白者由fsEnsureBins拒收, 不當成資料夾)
let fixDir = (v, optChk) => (chkPath(v, 'value', optChk) !== '' || v.trim() === '' ? v : fsGetAbsPath(v))
let fixCacheDir = (v) => fixDir(v, { winName: true, wellFormed: true })
let reUrl = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//
let fixMirror = (v) => (isstr(v) && reUrl.test(v.trim()) ? v : fixDir(v))


//snapEnv, 環境變數於呼叫當下之快照, 供正式取得使用(同上: 其間改變環境變數者不得影響已進行之呼叫); W_BIN_CACHE與W_BIN_MIRROR同上轉絕對路徑(去首尾空白後判定, 同fsEnsureBins之讀法)
//  兩者自process.env讀取: Windows之名稱不分大小寫, 快照物件之鍵則分
let snapEnv = () => {
    let env = { ...process.env }
    for (let [k, fix] of [['W_BIN_CACHE', fixCacheDir], ['W_BIN_MIRROR', fixMirror]]) {
        let v = process.env[k]
        if (isstr(v)) {
            env[k] = fix(v.trim())
        }
    }
    return env
}


//readOpt, opt之讀取(輸入參數之檢測機制K3、V4、V5、V7、V8、V11、K9)經wsemi之getOptReader: opt給了(非undefined、null)而非一般物件或不可讀者拒收E_ARG(與WCanvas.ensureBins同一判定, 見checkOpt.mjs), 先於任何讀取、下載與通知;
//一般物件只讀自有屬性且每鍵只讀一次(業務鍵先讀, debug與funLog最後), 本函數自用之鍵(platform、arch、debug、funLog)與回呼型鍵(onProgress、onTrace)給了而非預期(含讀取拋錯)者視為未給改用預設, opt.debug恰為true時才警告(固定詞彙, 不含傳入之值, 同一鍵每個行程一次, 出口為opt.funLog(msg, { fn, reason, key })或console.warn)
//轉傳給wsemi之fsEnsureBins之非回呼鍵(含fetch)原樣轉傳(其檢測由fsEnsureBins負責, 不靜默改用預設; 只有相對之cacheDir與mirror轉為絕對路徑, 見fixCacheDir、fixMirror), 但讀取拋錯者不得當成未給(例如offline被忽略會使離線部署誤連網), 於入口丟E_ARG(訊息不含原錯誤)
//debug恰為true時, debug與有效之funLog一併轉傳, 使由fsEnsureBins檢測之鍵(如stallMs、totalMs)無效時亦警告; 本函數已警告之回呼型鍵不轉傳, 故同一無效值只警告一次
let readOpt = (opt) => {
    checkOpt(opt)
    let rd = getOptReader('w-canvas WCanvas', opt, { keys: ['platform', 'arch', ...keysFwd] }) //keys: 依序先讀, debug與funLog最後(V11)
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
    for (let [k, fix] of [['cacheDir', fixCacheDir], ['mirror', fixMirror]]) {
        if (Object.hasOwn(fwd, k)) {
            fwd[k] = fix(fwd[k])
        }
    }
    if (rd.debug) {
        fwd.debug = true
        if (rd.funLog !== null) {
            fwd.funLog = rd.funLog
        }
    }
    return { platform, arch, fwd, env: snapEnv() }
}


//checkStrict, 嚴格鍵給了而無效者即拒(E_ARG), 判準與訊息同WCanvas.ensureBins(同一實作): 以空選取(names: [])呼叫, 只做引數檢查, 不取檔、不連網、不建立資料夾
//env給空物件: 此處只檢查opt, 不涉及環境變數(環境變數之設定只在須取得預建檔時才由ensureBins檢查); 不轉傳debug(警告由正式之呼叫輸出, 不重複)
//引數錯誤以外者(如清單毀損)不在此回報, 由正式之呼叫回報(不支援之平台不需預建檔, 不因此失敗)
let checkStrict = async (fwd) => {
    let strict = pick(fwd, keysStrict)
    if (Object.keys(strict).length === 0) {
        return
    }
    try {
        await ensureBins({ ...strict, names: [], env: {} })
    }
    catch (err) {
        if (err.code === 'E_ARG') {
            throw err
        }
    }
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


//readCode, 讀取載入時丟出之值之code供事件使用, 沒有或讀取即拋錯(存取器拋錯、已撤銷之Proxy)者為null: 依賴可丟出任何值, 讀取之失敗不得取代E_CANVAS_LOAD
let readCode = (err) => {
    try {
        return get(err, 'code', null)
    }
    catch (e) {
        return null
    }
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
            trace('canvas-load', { ok: false, code: readCode(err) })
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


//srcKeyOf, 來源(組資料夾)之比對鍵: 實際位置(解開連結; 取不到者為絕對路徑), Windows不分大小寫(wsemi foldFileName逐字元折疊: 整串轉小寫時, 字尾之希臘字母Σ得到另一字元而與其小寫不同)
let srcKeyOf = (src) => {
    let r = fsRealPath(src)
    let k = r === null ? path.resolve(src) : r
    return process.platform === 'win32' ? foldFileName(k) : k
}


//placeShared, 放置: 同行程內同一canvas資料夾同時只進行一次, 進行中者則加入(送固定事件canvas-place-join)並得同一結果
//加入之放置失敗時, 來源(src, 組資料夾; 是否相同見srcKeyOf)相同者得同一錯誤(再試亦同), 來源不同者以自己之來源再試一次(他人之快取夾讀不到或內容被改, 不代表自己者亦然); 期間已有另一個在進行者先加入該次
let placeShared = async (files, dir, src, trace) => {
    for (let cur = inflight.get(dir); cur; cur = inflight.get(dir)) {
        if (trace) {
            trace('canvas-place-join', {})
        }
        try {
            return await cur.job
        }
        catch (err) {
            if (srcKeyOf(cur.src) === srcKeyOf(src)) {
                throw err
            }
        }
    }
    let job = placeBins(files, dir, { trace })
        .finally(() => {
            inflight.delete(dir)
        })
    inflight.set(dir, { job, src })
    return job
}


/**
 * 取得可用之node-canvas(官方npm套件canvas)，回傳其匯出(createCanvas、loadImage、registerFont等canvas之全部匯出，原樣)
 *
 * npm 12預設不執行canvas之安裝腳本(prebuild-install)，故安裝後canvas缺少build/Release/canvas.node而無法載入。
 * 本函數於首次調用時，經ensureBins依bin/manifest.json自官方GitHub版本標籤(Automattic/node-canvas)下載預建檔(tar.gz)，以SHA-256與大小逐檔校驗(canvas.node與其相依之dll，檔數依清單)後存於快取，
 * 再把這組檔案複製到canvas套件之build/Release(已存在且雜湊相符者略過，否則寫入同資料夾之暫存檔並驗證後以更名覆蓋，不讀到半檔，就位後對目標再核對一次，多個行程同時首次調用皆可成功)，最後動態載入canvas並回傳其匯出。
 * canvas列為optionalDependencies：其安裝腳本失敗(例如連不到GitHub)時npm只略過canvas而不使整個安裝失敗，此時本函數reject E_CANVAS_MISSING，以npm i --ignore-scripts重裝即可。
 * 之後自快取取得(亦校驗)，安裝時不下載。預建檔須與canvas之JS同版，故本套件釘選canvas確切版本，已安裝之canvas版本與清單所載不同時reject E_VERSION。
 *
 * 本版只支援win32-x64。其他平台若canvas自身之build/Release/canvas.node已存在(例如使用端自行編譯)則直接載入，否則reject E_PLATFORM。
 *
 * 離線與內網之用法(環境變數W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE)見README〈外部執行檔〉，部署前可預先調用WCanvas.ensureBins()取得。
 * 相對路徑(opt.cacheDir、opt.mirror、W_BIN_CACHE、W_BIN_MIRROR)以調用當下之工作目錄為準，環境變數亦取調用當下之值，調用後才改變工作目錄或環境變數者不影響該次調用。
 * 同一行程內同時多次調用時，對同一canvas套件之放置共用同一次進行(加入者之onTrace收到canvas-place-join)，結果相同；該次失敗而加入者之快取資料夾與其不同時(依實際位置判斷，Windows不分大小寫)，加入者以自己之快取資料夾再試一次。
 * Windows下目標檔若被其他行程載入(例如換版時舊版canvas.node仍在執行中)無法覆蓋，reject E_BIN_LOCKED，須先結束載入舊版之行程。
 * 放置失敗時刪除本次之暫存檔，刪不掉者不改變所回報之錯誤(onTrace另收到canvas-temp-kept)，下次調用時再清除。
 *
 * canvas: Automattic/node-canvas(官方預建檔取自其GitHub版本標籤之資產)
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；給了須為一般物件(原型為Object.prototype或null)，非一般物件(字串、數字、陣列[含原型被改者]、函數、類別實例、Map等)或不可讀(已撤銷之Proxy等)時reject帶code為E_ARG之Error(invalid opt: must be a readable object，step為argument)，先於任何讀取、下載與通知；一般物件只讀其自有屬性且每鍵只讀一次，本函數自用之鍵(platform、arch、debug、funLog)與回呼型之鍵(onProgress、onTrace)給了而非預期之型別(含讀取拋錯)視為未給並採用預設，轉傳給wsemi之fsEnsureBins之其餘鍵(cacheDir、mirror、offline、fetch、maxAttempts、retryDelayMs、stallMs、totalMs)由其檢測(cacheDir、mirror、offline、fetch無效即E_ARG，不靜默改用預設，且先於平台判定與尋找canvas套件，不送出任何事件；maxAttempts、retryDelayMs、stallMs、totalMs無效則採用wsemi之預設)，讀取拋錯時亦reject E_ARG，預設{}
 * @param {Boolean} [opt.debug=false] 輸入是否輸出警告，為true時，非預期之platform、arch、funLog、onProgress、onTrace與maxAttempts、retryDelayMs、stallMs、totalMs改用預設會輸出警告(固定詞彙，不含傳入之值，同一鍵每個行程只輸出一次)，並轉傳給wsemi之fsEnsureBins，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，opt.debug為true時有給則交此函數(其拋錯與回傳之rejection皆忽略)，並一併轉傳給wsemi之fsEnsureBins，未給或非函數則用console.warn，預設null
 * @param {String} [opt.platform=process.platform] 輸入作業系統名稱，僅供測試平台分支，預設process.platform
 * @param {String} [opt.arch=process.arch] 輸入處理器架構名稱，僅供測試平台分支，預設process.arch
 * @param {String} [opt.cacheDir=undefined] 輸入快取資料夾(其下為<組識別>/build/Release/...)，給了即優先於環境變數W_BIN_CACHE，未給(undefined、null)為預設位置(環境變數W_BIN_CACHE，再無則套件根之bin-cache/)，給了即由wsemi之fsEnsureBins檢測：''、純空白(各平台一律)、非字串、含NUL字元等無效值皆拒收(E_ARG)，不改走環境變數或預設位置；相對路徑以調用當下之工作目錄為準
 * @param {String} [opt.mirror=undefined] 輸入鏡像(本地資料夾或http(s)基底網址)，給了即優先於環境變數W_BIN_MIRROR(空字串為不使用鏡像)，由wsemi之fsEnsureBins檢測；相對之資料夾以調用當下之工作目錄為準
 * @param {Boolean} [opt.offline=undefined] 輸入是否離線，給了即優先於環境變數W_BIN_OFFLINE，轉傳給wsemi之fsEnsureBins檢測
 * @param {Function} [opt.fetch=undefined] 輸入fetch函數(測試注入或處理認證)，須回傳本體(body)為WHATWG ReadableStream之Response(Node內建之fetch即是；有本體而非此型別者[如Node之Readable]不支援，E_ARG；本體為null者視為內容為空，與清單之大小不符而E_SIZE_MISMATCH)，未給(undefined、null)時用全域fetch，給了而非函數時原樣轉傳給wsemi之fsEnsureBins拒收(E_ARG，fetch為安全相關之注入點，不靜默改用全域fetch)
 * @param {Function} [opt.onProgress=null] 輸入進度通知函數，收到wsemi之fsEnsureBins之進度事件{ pkg, step, name, ... }，其拋錯皆忽略，轉傳給wsemi之fsEnsureBins檢測
 * @param {Function} [opt.onTrace=null] 輸入觀察回調函數，格式為(e)=>{}，e為凍結之事件物件{ type, ... }，於事件發生當下同步呼叫，拋錯皆忽略，供測試以事件同步與診斷；除wsemi之fsEnsureBins之事件(manifest、cache、download、extract、publish、ready等)外，另有本函數之事件：canvas-platform(含platform、arch、supported)、canvas-place-join(加入同一行程內進行中之放置，無其他欄位)、canvas-place(每個檔案放置後，含path與result為skip[已相符]、copy[本次寫入]、exists[寫入時他行程已放妥])、canvas-temp-kept(放置失敗而暫存檔刪不掉，只含code)、canvas-placed(整組放置後，含total、copied、skipped、exists)、canvas-load(載入canvas後，含ok與code)，預設null
 * @param {Integer} [opt.maxAttempts=3] 輸入下載之最多嘗試次數，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.retryDelayMs=1000] 輸入下載之重試間隔基數毫秒，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.stallMs=30000] 輸入下載之停滯毫秒數，轉傳給wsemi之fsEnsureBins檢測
 * @param {Number} [opt.totalMs=600000] 輸入每個檔下載之整體時間上限毫秒數，轉傳給wsemi之fsEnsureBins檢測
 * @returns {Promise} 回傳Promise，resolve回傳canvas之匯出(createCanvas、loadImage、registerFont等)，reject回傳帶code之Error：E_ARG(opt非一般物件或不可讀，或轉傳之鍵無效)、E_PLATFORM(不支援之平台且無自行編譯之canvas.node)、E_CANVAS_MISSING(找不到canvas套件)、E_VERSION(canvas版本與預建檔不同；附installed、expected與dir)、E_BIN_LOCKED(目標檔被其他行程載入或唯讀而無法覆蓋；附step、file、target、expected{ sha256, size }與cause)、E_COPY(因其他原因無法放置：資料夾建不出來、快取之來源檔讀不到、寫入或讀回失敗，原因在訊息，其錯誤碼在cause.code；附step、file、target與cause，來源檔讀不到時另附source)、E_HASH_MISMATCH(複製後之檔與清單不符；附step、file、expected{ sha256, size }、actual{ sha256, size }，以及source[就位前之核對]或target[就位後之核對])、E_CANVAS_LOAD(放置後載入canvas失敗，不論載入時丟出何值；附dir、detail[載入失敗之原因，原生message]與cause)，以及取得預建檔時wsemi之fsEnsureBins之E_OFFLINE_MISSING、E_HASH_MISMATCH、E_SIZE_MISMATCH、E_EXTRACT、E_MANIFEST、E_ARG、E_NETWORK、E_HTTP、E_TIMEOUT等；自建錯誤之訊息只含錯誤碼、組內相對路徑、版本號、平台與處置建議，路徑、sha256與原生錯誤之message改由上列結構欄位提供，cause為不含路徑之固定詞彙(operation failed，有合格code者附code)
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
    let { platform, arch, fwd, env } = readOpt(opt) //env為呼叫當下之快照
    let trace = getTrace({ onTrace: fwd.onTrace }) //只給readOpt已讀取之onTrace(不再經getTrace讀取fwd之其他鍵)

    //嚴格鍵無效者先拒, 不因平台或canvas之有無而異
    await checkStrict(fwd)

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
        throw genErr('E_CANVAS_MISSING', 'w-canvas: the canvas package cannot be resolved from w-canvas (it is an optional dependency of w-canvas: npm leaves it out with --omit=optional, or when its own install script fails, for example because GitHub cannot be reached). Reinstall w-canvas with --ignore-scripts and without --omit=optional: w-canvas does not need that script.')
    }

    //取得預建檔(快取、鏡像或GitHub, 皆依清單校驗), 取不到時維持wsemi之帶code之Error
    let bins = await ensureBins({ ...fwd, env, names: nameBundle })

    //版本: 預建檔須與canvas之JS同版
    let verBin = String(get(bins, 'manifest.version', ''))
    if (cv.version !== verBin) {
        //訊息不帶canvas套件資料夾之路徑(輸入參數之檢測機制V20), 其路徑在結構欄位dir
        throw genErr('E_VERSION', `w-canvas: canvas ${cv.version} is installed, but the prebuilt files of this w-canvas are for canvas ${verBin}. Install canvas ${verBin} exactly (w-canvas pins that version; check overrides, resolutions or a hoisted canvas of another version).`, { installed: cv.version, expected: verBin, dir: cv.dir })
    }

    //放置
    let r = await placeShared(listFiles(bins), cv.dir, bins[nameBundle], trace)
    if (trace) {
        trace('canvas-placed', { total: r.total, copied: r.copied, skipped: r.skipped, exists: r.exists })
    }

    return loadCanvas(cv, trace)
}


//ensureBins, 部署前預先取得官方預建檔至快取, 以靜態屬性掛於主函數(主檔為default匯出, 不加具名匯出)
WCanvas.ensureBins = ensureBins


export default WCanvas
