import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import delay from 'wsemi/src/delay.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import fsGetFileHash from 'wsemi/src/fsGetFileHash.mjs'


//attemptsDef、delayMsDef, opt.attempts與opt.delayMs之預設(第n次失敗後等待delayMs乘n毫秒, 預設重試總等待為100乘(1+2+3+4)=1000毫秒)
let attemptsDef = 5
let delayMsDef = 100


//attemptsMax、delayMsMax, opt.attempts與opt.delayMs之上限(超出者用預設, 不重試到天荒地老): 重試之總等待時間為delayMs乘(1+2+...+(attempts-1)), 於上限下單一檔至多1000乘(1+2+...+9)=45000毫秒(45秒),
//足以涵蓋防毒掃描新檔等暫態占用; 占用者為長期載入之DLL時, 最久45秒後即E_BIN_LOCKED(不無限等待); 預設為1秒
let attemptsMax = 10
let delayMsMax = 1000


//memo, 已校驗相符之目標檔(鍵為目標檔絕對路徑, 值為檔案識別＋sha256): 識別(裝置、inode、大小、修改與變更時間)未變者, 本行程內不重複雜湊
let memo = new Map()


//codesBusy, 目標檔被占用或無權覆蓋時, rename回報之錯誤碼
let codesBusy = ['EPERM', 'EBUSY', 'EACCES']


let statOf = async (fp) => {
    try {
        return await fs.promises.lstat(fp, { bigint: true })
    }
    catch (err) {
        return null
    }
}


let idOf = (st, sha256) => {
    return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}:${sha256}`
}


//hashOf, 檔案之SHA-256(經wsemi之fsGetFileHash); 其reject為固定詞彙字串'operation failed (code EIO)'(不含路徑), 改丟帶code之Error(沿用錯誤碼判斷是否為占用類)
let hashOf = async (fp) => {
    try {
        return await fsGetFileHash(fp, { type: 'sha256' })
    }
    catch (msg) {
        let m = /\(code ([A-Za-z0-9_]+)\)/.exec(String(msg))
        throw Object.assign(new Error(String(msg)), m === null ? {} : { code: m[1] })
    }
}


//isSame, 目標檔是否為一般檔案(非連結)且大小與SHA-256皆符合
let isSame = async (fp, sha256, size) => {
    let st = await statOf(fp)
    if (st === null || !st.isFile() || st.size !== BigInt(size)) {
        return false
    }
    let id = idOf(st, sha256)
    if (memo.get(fp) === id) {
        return true
    }
    let h = ''
    try {
        h = await hashOf(fp)
    }
    catch (err) {
        return false
    }
    if (h !== sha256) {
        memo.delete(fp)
        return false
    }
    let st2 = await statOf(fp)
    if (st2 !== null && idOf(st2, sha256) === id) { //雜湊期間識別未變才記住
        memo.set(fp, id)
    }
    return true
}


//renameRetry, 覆蓋既有檔; 被占用類錯誤(Windows下防毒掃描新檔時亦有)重試(第n次失敗後等待delayMs乘n毫秒), 逾次數丟出最後一次錯誤
let renameRetry = async (from, to, attempts, delayMs) => {
    let last = null
    for (let i = 1; i <= attempts; i++) {
        try {
            await fs.promises.rename(from, to)
            return
        }
        catch (err) {
            last = err
            if (!codesBusy.includes(err.code) || i === attempts) {
                break
            }
            await delay(delayMs * i)
        }
    }
    throw last
}


//placeOne, 放置單一檔, 回傳'skip'(已相符)、'copy'(本次寫入)、'exists'(寫入時他程序已放妥相同內容)
let placeOne = async (f, dirTarget, attempts, delayMs) => {
    let to = path.join(dirTarget, ...f.path.split('/'))

    //已相符者略過
    if (await isSame(to, f.sha256, f.size)) {
        return 'skip'
    }

    //暫存檔(同資料夾, 以便原子更名), 驗證暫存檔(即將發布者)之內容後才更名, 不讀到半檔
    let tmp = `${to}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`
    try {
        await fs.promises.mkdir(path.dirname(to), { recursive: true })
        await fs.promises.copyFile(f.from, tmp, fs.constants.COPYFILE_EXCL)
        let st = await statOf(tmp)
        let h = await hashOf(tmp)
        if (st === null || st.size !== BigInt(f.size) || h !== f.sha256) {
            //訊息只寫組內相對路徑(輸入參數之檢測機制V20: 不帶來源路徑、sha256與大小); 來源路徑、期望值與實得值在結構欄位
            throw genErr('E_HASH_MISMATCH', `w-canvas: the copy of ${f.path} does not match the manifest (the source changed after it was verified)`, { step: 'place', file: f.path, source: f.from, expected: { sha256: f.sha256, size: f.size }, actual: { sha256: h, size: st === null ? null : Number(st.size) } })
        }
        await renameRetry(tmp, to, attempts, delayMs)
    }
    catch (err) {
        await fs.promises.rm(tmp, { force: true }).catch(() => {})

        //他程序已先放妥相同內容(多程序同時首次呼叫; 其已載入時更名會被拒)視為成功
        if (err.code !== 'E_HASH_MISMATCH' && await isSame(to, f.sha256, f.size)) {
            return 'exists'
        }
        if (err.code === 'E_HASH_MISMATCH') {
            throw err
        }

        //cause為wsemi之getDiagBriefErr(format: 'error')之固定詞彙Error(operation failed, 碼在其允許集合內者附(code X)與code, 不含路徑與原生message, 輸入參數之檢測機制V20)
        let cause = getDiagBriefErr(err, { format: 'error' })
        if (codesBusy.includes(err.code) && (await statOf(to)) !== null) {
            //訊息只有組內相對路徑、錯誤碼(codesBusy之固定詞彙)、原因與處置, 不帶目標路徑與sha256(V20); 目標路徑在target、期望值在expected, cause為不含路徑之固定詞彙
            throw genErr('E_BIN_LOCKED', `w-canvas: cannot replace ${f.path} (${err.code}): the file differs from the expected one but it is in use or protected. On Windows a loaded DLL cannot be replaced, which happens when an older canvas.node is still loaded by another process (for example a node service or pm2 app that has not restarted since the w-canvas version changed). Stop every process that has loaded canvas, then retry. If the file is read-only, make it writable.`, { step: 'place', file: f.path, target: to, expected: { sha256: f.sha256, size: f.size }, cause })
        }
        //訊息只有組內相對路徑與錯誤碼(cause之code, 無則error), 不帶目標資料夾與原錯誤之message(V20); 目標路徑在target, cause為不含路徑之固定詞彙
        throw genErr('E_COPY', `w-canvas: cannot place ${f.path} (${cause.code === undefined ? 'error' : cause.code}). The canvas package folder must be writable at the first call (or copy canvas.node and the dlls into it beforehand).`, { step: 'place', file: f.path, target: to, cause })
    }

    //記住剛發布之檔(已驗證其內容, 更名不改內容)
    let st = await statOf(to)
    if (st !== null) {
        memo.set(to, idOf(st, f.sha256))
    }
    return 'copy'
}


/**
 * 把檔案組之各檔放置到canvas套件之資料夾(內部使用)
 *
 * 每檔: 目標已存在且大小與SHA-256相符者略過; 否則複製為同資料夾之暫存檔並驗證其內容，再以更名覆蓋目標(原子，不讀到半檔)。
 * 更名被拒(目標被其他程序載入，Windows之DLL鎖)時，若目標此時已相符(他程序剛放妥)視為成功，否則reject E_BIN_LOCKED。
 * canvas.node最後放置(中途失敗時不留下有canvas.node而缺dll之狀態)。
 *
 * @param {Array} files 輸入檔案陣列，每項{ path(組內相對路徑，/分隔), sha256, size, from(來源檔之絕對路徑) }
 * @param {String} dirTarget 輸入目標根目錄之絕對路徑(canvas套件資料夾)，各檔放到其下之path
 * @param {Object} [opt] 輸入設定物件，undefined或null視為未給；經wsemi之getOptReader讀取(須為一般物件，非一般物件視為未給，只讀自有屬性，每鍵只讀一次，讀取拋錯視為未給)
 * @param {Function} [opt.trace=null] 輸入通知函數(type, info)，每檔放置後通知'canvas-place'，給了而非函數視為未給，預設null
 * @param {Integer} [opt.attempts=5] 輸入更名被占用類錯誤時之最多嘗試次數，須為1至10的整數(數字字串亦可，轉為數值)，非預期者(含小於1、大於10、小數)用預設，預設5
 * @param {Number} [opt.delayMs=100] 輸入重試間隔基數毫秒，第n次失敗後等待delayMs乘n毫秒，須為0至1000的有效數字(數字字串亦可，轉為數值)，非預期者(含負數、大於1000、Infinity)用預設，預設100；單一檔重試之總等待至多1000乘(1+2+...+9)=45秒
 * @param {Boolean} [opt.debug=false] 輸入是否輸出非預期鍵之警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給或非函數則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve回傳{ total, copied, skipped, exists }，reject回傳帶code之Error(E_BIN_LOCKED、E_COPY、E_HASH_MISMATCH)；訊息只含錯誤碼與組內相對路徑，目標路徑(target)、來源路徑(source)、期望值(expected)與實得值(actual)在結構欄位，cause為不含路徑之固定詞彙
 */
async function placeBins(files, dirTarget, opt) {
    let rd = getOptReader('w-canvas placeBins', opt)
    let trace = rd('trace', null, isfun, 'a function', '(not set)')
    let attempts = rd.int('attempts', attemptsDef, { min: 1, max: attemptsMax }, `an integer from 1 to ${attemptsMax}`)
    let delayMs = rd.num('delayMs', delayMsDef, { min: 0, max: delayMsMax }, `a number from 0 to ${delayMsMax}`)

    //canvas.node最後
    let isNode = (f) => f.path.endsWith('.node')
    let list = [...files.filter((f) => !isNode(f)), ...files.filter(isNode)]

    let r = { total: list.length, copied: 0, skipped: 0, exists: 0 }
    for (let f of list) {
        let res = await placeOne(f, dirTarget, attempts, delayMs)
        if (res === 'copy') {
            r.copied++
        }
        else if (res === 'skip') {
            r.skipped++
        }
        else {
            r.exists++
        }
        if (trace) {
            trace('canvas-place', { path: f.path, result: res })
        }
    }
    return r
}


export default placeBins
