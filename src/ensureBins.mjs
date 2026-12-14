import path from 'path'
import { fileURLToPath } from 'url'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import checkOpt, { errOpt } from './checkOpt.mjs'


//pkgRoot, 本套件根目錄(以本檔位置推得, 不依賴工作目錄; src/與dist/皆位於套件根之下一層)
let pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')


//notForwarded, 不轉傳之鍵(也不讀其值): floatingManifestUrl會改變清單之信任錨(釘選模式不使用), pkgRoot固定為本套件根
let notForwarded = new Set(['floatingManifestUrl', 'pkgRoot'])


//forwardOpt, 取呼叫端opt之自有屬性(不含notForwarded)為新物件(輸入參數之檢測機制V8: 轉傳之鍵由wsemi之fsEnsureBins檢測, 無效即E_ARG, 不靜默改用預設):
//逐鍵複製描述子, 使每個鍵只由下游讀取一次; 存取器仍以呼叫端之opt為this取值(否則依this判斷之值改變, 如離線設定失效); 繼承之鍵不轉傳
let forwardOpt = (rd, opt) => {
    let fwd = {}
    if (rd.opt !== 'object') { //未給(undefined、null)
        return fwd
    }
    try {
        for (let k of Reflect.ownKeys(opt)) {
            if (typeof k !== 'string' || notForwarded.has(k)) {
                continue
            }
            let d = Object.getOwnPropertyDescriptor(opt, k)
            if (d === undefined) {
                continue
            }
            if (d.get !== undefined) {
                let get = d.get
                d.get = () => get.call(opt)
            }
            Object.defineProperty(fwd, k, d)
        }
    }
    catch (err) { //列舉或取描述子時拋錯(已撤銷之Proxy等)視為不可讀
        throw errOpt()
    }
    return fwd
}


/**
 * 取得本套件之外部執行檔: 檔案組canvas(官方預建檔之canvas.node與其44個dll, 共45檔)
 *
 * 首次使用時下載(或自鏡像取得)官方預建檔(tar.gz)，解出後逐檔以bin/manifest.json之SHA-256與大小校驗，整組原子放入快取，之後自快取取得(亦校驗，一檔不符即整組重取)，安裝時不下載
 * 規格: 外部執行檔之存放下載校驗與離線(制式規格)§6、M6; 實作為wsemi之fsEnsureBins, 本套件不另寫下載、快取、鏡像、校驗與解壓
 * 快取預設於本套件根目錄之bin-cache/(與當前工作路徑無關), 環境變數: W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE, 見README〈外部執行檔〉
 *
 * 本函數只負責取得至快取，不把檔案複製到canvas套件之build/Release，也不檢查作業系統(連網機器可為離線部署預備鏡像)，載入canvas請用WCanvas
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；給了須為一般物件(原型為Object.prototype或null)，非一般物件(字串、數字、陣列、函數、類別實例、Map等)或不可讀(已撤銷之Proxy等)時reject帶code為E_ARG之Error(invalid opt: must be a readable object，step為argument)，先於任何下載；其自有屬性(含存取器，以呼叫端之opt為this取值)交wsemi之fsEnsureBins(names、cacheDir、mirror、offline、fetch、onProgress等，由其檢測，無效即E_ARG)，floatingManifestUrl不轉傳亦不讀其值，pkgRoot固定為本套件根
 * @returns {Promise} 回傳Promise, resolve回傳{ canvas: 組資料夾之絕對路徑 }, 另有不可列舉之bundles.canvas.files[組內路徑]為各檔之絕對路徑, reject回傳帶code之Error(E_ARG、E_OFFLINE_MISSING、E_HASH_MISMATCH、E_EXTRACT等)
 * @example
 * import ensureBins from 'w-canvas/src/ensureBins.mjs' //或WCanvas.ensureBins
 *
 * async function test() {
 *
 *     //部署前預先取得(連網機器設W_BIN_CACHE=<資料夾>後執行, 該資料夾即可作為離線鏡像W_BIN_MIRROR)
 *     let bins = await ensureBins()
 *
 *     console.log('bins', bins)
 *     // bins { canvas: 'D:\\xxx\\node_modules\\w-canvas\\bin-cache\\<組識別>' }
 *     console.log(bins.bundles.canvas.files['build/Release/canvas.node'])
 *     // D:\xxx\node_modules\w-canvas\bin-cache\<組識別>\build\Release\canvas.node
 * }
 * test()
 *     .catch((err) => {
 *         console.log('catch', err)
 *     })
 *
 */
async function ensureBins(opt) {
    let rd = getOptReader('w-canvas ensureBins', opt)
    checkOpt(rd)
    let fwd = forwardOpt(rd, opt)
    fwd.pkgRoot = pkgRoot
    return fsEnsureBins('bin/manifest.json', fwd)
}


export default ensureBins
