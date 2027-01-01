import genErr from 'wsemi/src/genErr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


//errOpt, opt給了而非一般物件或不可讀時之錯誤(輸入參數之檢測機制V4、V8、V19、V20): 訊息同getOptReader之rd.strict(固定詞彙, 不帶傳入之值), code與step同wsemi之fsEnsureBins之引數錯誤
let errOpt = () => {
    return genErr('E_ARG', 'invalid opt: must be a readable object', { step: 'argument' })
}


//isOpt, 是否為一般物件: 判型同wsemi之getOptReader(isPlainObj, 只看原型), 另排除真陣列(原型被改為null或Object.prototype者, 含其Proxy), 與wsemi之fsEnsureBins對callerOpt之判定相同; 判型即拋錯者(已撤銷之Proxy)為否
let isOpt = (opt) => {
    try {
        return isPlainObj(opt) && !Array.isArray(opt)
    }
    catch (err) {
        return false
    }
}


/**
 * WCanvas之opt之判定(WCanvas.ensureBins之opt由wsemi之fsEnsureBins之callerOpt判定, 兩者之結果相同)
 *
 * 本套件之入口轉傳之鍵含wsemi之fsEnsureBins之嚴格鍵(cacheDir、mirror、offline、fetch等, 給了而無效即E_ARG)，屬「有嚴格鍵」之入口：
 * opt給了(非undefined、null)而非一般物件(原型為Object.prototype或null, 且不是陣列)或不可讀者拒收，不靜默視為{}，先於任何讀取、下載與通知(輸入參數之檢測機制V4、V8)
 *
 * @param {*} opt 輸入呼叫端所給之opt(原樣, 於建立讀取器之前判定)
 * @returns {undefined} 合格時無回傳, 不合格時同步丟出E_ARG
 */
let checkOpt = (opt) => {
    if (opt !== undefined && opt !== null && !isOpt(opt)) {
        throw errOpt()
    }
}


export default checkOpt
