import getOptReader from 'wsemi/src/getOptReader.mjs'
import checkOpt, { errOpt } from './checkOpt.mjs'


/**
 * 讀取WCanvas.ensureBins之opt.cacheDir(內部使用), 使純空白之值在各平台一律被拒收
 *
 * 純空白者換成''交wsemi之fsEnsureBins以「須為非空字串」拒收, 其餘原樣交其檢測
 * 待移除: wsemi 1.9.130起之fsEnsureBins於各平台一律拒收純空白之cacheDir, 本處置已無必要; 移除時ensureBins改為只給callerOpt(opt之判定由其完成), 並同步規則帳本R-CANVAS-API-01之6b
 * opt.cacheDir只讀一次(存取器以原opt為this): 讀得之值由呼叫端給在fsEnsureBins之外層opt, 外層已給之鍵wsemi不再讀取callerOpt內之同名鍵
 *
 * @param {*} opt 輸入呼叫端所給之opt(原樣; 非一般物件或不可讀者同步丟出E_ARG, 不讀取其任何鍵, 判定同WCanvas, 見checkOpt.mjs)
 * @returns {Object} 回傳{ cacheDir }, 未給者為null(wsemi視為未給); 讀取拋錯時同步丟出E_ARG(與wsemi對不可讀之opt相同)
 */
let readCacheDir = (opt) => {
    checkOpt(opt)
    let rd = getOptReader('w-canvas ensureBins', opt, { nested: true }) //nested: 不讀debug、funLog(由wsemi讀取, 每鍵只讀一次)
    if (rd.status('cacheDir') === 'unreadable') {
        throw errOpt()
    }
    let v = rd.read('cacheDir')
    if (v === undefined) {
        v = null
    }
    if (typeof v === 'string' && v.trim() === '') {
        v = ''
    }
    return { cacheDir: v }
}


export default readCacheDir
