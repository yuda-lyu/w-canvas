//errCause, 自建錯誤之cause與細節(輸入參數之檢測機制V20⑥): 訊息與cause不帶路徑、sha256與原生錯誤之message, 原因改由固定詞彙加code(cause)與結構欄位(如detail)提供
//wsemi之同功能函數(_fsErrMsg之fsErrCause、fsErrSan)屬wsemi內部模組, 依自有套件之使用界線不匯入, 本檔自備最小版本(固定詞彙同fsEnsureBins: 'operation failed'與'operation failed (code X)')


//reCode, 可入訊息與cause之code: 只認英數與底線之1~64字(固定詞彙; 含路徑、空白、換行、過長者不是)
let reCode = /^[A-Za-z0-9_]{1,64}$/


//codeOf, 錯誤之code(合格之字串), 丟出值不是物件、無code、code不合格或讀取拋錯(已撤銷之Proxy、存取器拋錯)者回傳null, 不拋錯
let codeOf = (err) => {
    try {
        let c = err.code
        if (typeof c === 'string' && reCode.test(c)) {
            return c
        }
    }
    catch (e) {
        //讀取拋錯視為無code
    }
    return null
}


//causeOf, 作為cause之固定詞彙Error: 有合格code者其message為operation failed (code X)且帶code, 否則只有operation failed(無code欄位), 原錯誤之message與堆疊不外流
let causeOf = (err) => {
    let c = codeOf(err)
    if (c === null) {
        return new Error('operation failed')
    }
    return Object.assign(new Error(`operation failed (code ${c})`), { code: c })
}


//detailOf, 結構欄位(detail)用之原因文字(結構欄位不在V20之限): Error(或有字串message者)取其message, 其餘丟出值取其字串, 讀取或字串化拋錯者回傳固定詞彙unreadable error, 不拋錯
let detailOf = (err) => {
    try {
        let m = err.message
        if (typeof m === 'string') {
            return m
        }
    }
    catch (e) {
        //讀取拋錯, 改取字串化
    }
    try {
        return String(err)
    }
    catch (e) {
        return 'unreadable error'
    }
}


export { codeOf, causeOf, detailOf }
