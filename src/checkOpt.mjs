import genErr from 'wsemi/src/genErr.mjs'


//errOpt, opt給了而非一般物件或不可讀時之錯誤(輸入參數之檢測機制V4、V8、V19、V20): 訊息同getOptReader之rd.strict(固定詞彙, 不帶傳入之值), code與step同wsemi之fsEnsureBins之引數錯誤
let errOpt = () => {
    return genErr('E_ARG', 'invalid opt: must be a readable object', { step: 'argument' })
}


/**
 * opt之判定(WCanvas與WCanvas.ensureBins兩個入口共用, 判定只寫這一處)
 *
 * 本套件之入口轉傳之鍵含wsemi之fsEnsureBins之嚴格鍵(cacheDir、mirror、offline、fetch等, 給了而無效即E_ARG)，屬「有嚴格鍵」之入口：
 * opt給了(非undefined、null)而非一般物件(原型為Object.prototype或null)或不可讀者拒收，不靜默視為{}，先於任何讀取、下載與通知(輸入參數之檢測機制V4、V8)
 *
 * @param {Function} rd 輸入wsemi之getOptReader回傳之讀取器(以其rd.opt判定: 'absent'、'object'為合格, 'invalid'、'unreadable'拒收)
 * @returns {undefined} 合格時無回傳, 不合格時同步丟出E_ARG
 */
let checkOpt = (rd) => {
    if (rd.opt === 'invalid' || rd.opt === 'unreadable') {
        throw errOpt()
    }
}


export { errOpt }
export default checkOpt
