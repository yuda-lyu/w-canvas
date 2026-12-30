import path from 'path'
import { fileURLToPath } from 'url'
import fsEnsureBins from 'wsemi/src/fsEnsureBins.mjs'
import readCacheDir from './readCacheDir.mjs'


//pkgRoot, 本套件根目錄(以本檔位置推得, 不依賴工作目錄; src/與dist/皆位於套件根之下一層)
let pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')


/**
 * 取得本套件之外部執行檔: 檔案組canvas(官方預建檔之canvas.node與其相依之dll, 檔數依bin/manifest.json)
 *
 * 首次使用時下載(或自鏡像取得)官方預建檔(tar.gz)，解出後逐檔以bin/manifest.json之SHA-256與大小校驗，整組原子放入快取，之後自快取取得(亦校驗，一檔不符即整組重取)，安裝時不下載
 * 規格: 外部執行檔之存放下載校驗與離線(制式規格)§6、M6; 實作為wsemi之fsEnsureBins, 本套件不另寫下載、快取、鏡像、校驗與解壓
 * 快取預設於本套件根目錄之bin-cache/(與當前工作路徑無關), 環境變數: W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE, 見README〈外部執行檔〉
 *
 * 本函數只負責取得至快取，不把檔案複製到canvas套件之build/Release，也不檢查作業系統(連網機器可為離線部署預備鏡像)，載入canvas請用WCanvas
 *
 * @param {Object} [opt={}] 輸入設定物件，undefined或null視為未給；先判定是否為一般物件並讀取cacheDir一次(給在fsEnsureBins之外層，見readCacheDir)，再把opt原樣交wsemi之fsEnsureBins之callerOpt，由其檢測與讀取其餘之鍵：給了須為一般物件(原型為Object.prototype或null)，非一般物件(字串、數字、陣列、函數、類別實例、Map等)或不可讀(已撤銷之Proxy、取鍵或取值之存取器拋錯)時reject帶code為E_ARG之Error(invalid opt: must be a readable object，step為argument)，先於任何下載；其自有字串鍵屬性(含存取器，以呼叫端之opt為this，每鍵只讀一次；由wsemi檢測：names、cacheDir、mirror、offline、fetch、env無效即E_ARG[cacheDir為純空白者各平台一律E_ARG；env為環境變數之來源物件，其內之W_BIN_CACHE、W_BIN_MIRROR、W_BIN_OFFLINE取代process.env者，未給(undefined)用process.env，null與字串、數字等非物件者E_ARG；其各值須為字串(同process.env)，布林、數字等非字串者視為未設定，故離線須給'1'或'true'，或改用opt.offline: true；wsemi亦自env讀取SystemRoot、COMPUTERNAME與HOSTNAME，只改W_BIN_*者宜給{ ...process.env, W_BIN_CACHE: '<資料夾>' }；fetch須回傳本體(body)為WHATWG ReadableStream之Response(Node內建之fetch即是)，本體為Node之Readable者E_ARG]，onProgress、onTrace與maxAttempts等數值鍵無效則視為未給)視同直接給在fsEnsureBins之opt；pkgRoot、floatingManifestUrl、callerOpt、path、fs、crypto、Readable、pipeline、spawn九個鍵不讀其值、不採用(信任錨與Node內建模組之注入鍵，只由本套件決定)，pkgRoot固定為本套件根
 * @returns {Promise} 回傳Promise, resolve回傳{ canvas: 組資料夾之絕對路徑 }(names給空陣列時為空物件), 另有不可列舉之bundles.canvas.files[組內路徑]為各檔之絕對路徑, reject回傳帶code之Error(E_ARG、E_OFFLINE_MISSING、E_HASH_MISMATCH、E_EXTRACT等)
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

    //readCacheDir先判定opt並讀取cacheDir一次而給在外層(純空白者各平台一律拒收), 其後opt原樣交callerOpt, 由wsemi檢測與讀取其餘之鍵(pkgRoot、floatingManifestUrl與Node內建模組之注入鍵等會改變套件根或清單信任錨者不採用)
    return fsEnsureBins('bin/manifest.json', { pkgRoot, ...readCacheDir(opt), callerOpt: opt })
}


export default ensureBins
