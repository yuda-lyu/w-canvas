import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import genErr from 'wsemi/src/genErr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isPidAlive from 'wsemi/src/isPidAlive.mjs'
import pmRetry from 'wsemi/src/pmRetry.mjs'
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


//memo, 已校驗相符之目標檔(鍵為目標檔絕對路徑, 值為檔案識別＋sha256): 識別(裝置、inode、大小、修改與變更時間)未變者, 本行程內不重複雜湊; 其後驗為不符或讀不到者刪除其記錄
let memo = new Map()


//kept, 本行程內清理失敗而留下之暫存檔(絕對路徑), 下一次執行時再清
let kept = new Set()


//codesBusy, 檔案被占用或無權覆蓋時, 作業系統回報之錯誤碼
let codesBusy = ['EPERM', 'EBUSY', 'EACCES']


//reTemp, 本套件所建暫存檔之檔名: <目標檔名>.<行程編號>-<8位十六進位>.tmp(產生見placeOne), 供清理時辨識
let reTemp = /^(.+)\.([1-9]\d{0,9})-[0-9a-f]{8}\.tmp$/


//whys, E_COPY之原因與處置, 鍵為失敗之步驟(對照表見規則帳本R-CANVAS-PLACE-01)
let hintWrite = 'The canvas package folder must be writable at the first call (or copy canvas.node and the dlls into it beforehand).'
let hintOther = 'Check that no other program, such as security software, holds or removes it, then retry.'
let whys = {
    folder: `its folder could not be created. ${hintWrite}`,
    source: 'the verified file in the cache could not be read. Check that the cache folder is readable (the file is in err.source), then retry.',
    copy: `it could not be written into the canvas package folder. ${hintWrite}`,
    temp: `the file just written into the canvas package folder could not be read back. ${hintOther}`,
    rename: `the file just written could not be moved into place. ${hintWrite}`,
    placed: `it could not be read back after it was moved into place. ${hintOther}`,
}


//toTarget, 檔案組之檔(組內相對路徑)於目標根目錄下之絕對路徑
let toTarget = (f, dirTarget) => {
    return path.join(dirTarget, ...f.path.split('/'))
}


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


//hashOf, 檔案之SHA-256(經wsemi之fsGetFileHash); 其reject為帶code之Error(訊息為固定詞彙, 不含路徑), 呼叫端依code判斷是否為占用類
let hashOf = (fp) => {
    return fsGetFileHash(fp, { type: 'sha256' })
}


//inspect, 檢查檔案是否為一般檔案(非連結)且大小與SHA-256皆符合, 回傳{ same, err, actual }: err為讀不到時之原錯誤(含不存在), 讀得到者為null; actual為實得之{ sha256, size }, 未取得者為null(非一般檔案兩者皆null, 大小不符即不算雜湊)
//相符且雜湊期間識別未變才記住, 其餘情形(不存在、非一般檔案、大小或雜湊不符、讀不到)皆刪除既有之記錄
let inspect = async (fp, sha256, size) => {
    let r = { same: false, err: null, actual: { sha256: null, size: null } }
    let id = ''
    try {
        let st = await fs.promises.lstat(fp, { bigint: true })
        if (st.isFile()) {
            r.actual.size = Number(st.size)
            if (st.size === BigInt(size)) {
                id = idOf(st, sha256)
                if (memo.get(fp) === id) {
                    r.same = true
                    return r
                }
                r.actual.sha256 = await hashOf(fp)
                r.same = r.actual.sha256 === sha256
            }
        }
    }
    catch (err) {
        r.err = err
    }
    let st2 = r.same ? await statOf(fp) : null
    if (st2 !== null && idOf(st2, sha256) === id) {
        memo.set(fp, id)
    }
    else {
        memo.delete(fp)
    }
    return r
}


//isSame, 目標檔是否已為期望之內容
let isSame = async (fp, sha256, size) => {
    let r = await inspect(fp, sha256, size)
    return r.same
}


//canRead, 檔案是否讀得到內容(開啟並讀1位元組: 資料夾開得了而讀不了)
let canRead = async (fp) => {
    let fh = null
    try {
        fh = await fs.promises.open(fp, 'r')
        await fh.read(Buffer.alloc(1), 0, 1, 0)
        return true
    }
    catch (err) {
        return false
    }
    finally {
        if (fh !== null) {
            await fh.close().catch(() => {})
        }
    }
}


//retryBusy, 執行fun, 被占用類錯誤(Windows下防毒掃描新檔時亦有)重試(第n次失敗後等待delayMs乘n毫秒), 其他錯誤與逾次數者丟出最後一次錯誤
let retryBusy = (fun, attempts, delayMs) => {
    return pmRetry(fun, {
        maxAttempts: attempts,
        delayMs: (n) => delayMs * n,
        shouldRetry: (r) => r.status === 'rejected' && codesBusy.includes(r.reason?.code),
    })
}


//removeTemp, 刪除放置失敗之暫存檔; 刪不掉者不改變主要結果(不拋錯), 記入kept供下一次執行時再清, 並通知固定事件canvas-temp-kept(只有code, 不含路徑; code取自getDiagBriefErr之允許集合, 無則null)
let removeTemp = async (tmp, trace) => {
    try {
        await fs.promises.rm(tmp, { force: true })
    }
    catch (err) {
        kept.add(tmp)
        if (trace) {
            let { code = null } = getDiagBriefErr(err, { format: 'error' })
            trace('canvas-temp-kept', { code })
        }
    }
}


//pidMax, 行程編號之上限(wsemi isPidAlive之有效範圍為1至此值)
let pidMax = 2147483647


//isPidGone, 暫存檔名內之行程編號(reTemp所取, 為正整數之文字)所指之行程是否確已不存在; 超過上限者不是行程編號, 無從判斷, 不視為已不存在(isPidAlive對無效值回false, 不可據以刪除)
let isPidGone = (pid) => Number(pid) <= pidMax && !isPidAlive(pid)


//sweepTemps, 清掉以前留下之暫存檔: 只限目標檔所在資料夾內, 檔名為「清單之檔名加本套件之暫存檔後綴」之一般檔案, 且為本行程記為殘留者或其行程已不存在者(isPidGone)
//仍在執行之行程所有者可能正在寫入, 不動; 行程編號無效者無從判斷, 亦不動; 列不出資料夾(尚未建立等)或刪不掉者不影響放置
//列出者另移除kept內屬該資料夾而已不在列表者(由他人清掉): 留著則其後同名之檔會被當成殘留; 列不出者無從得知, 不動
let sweepTemps = async (files, dirTarget) => {
    let names = new Map()
    for (let f of files) {
        let to = toTarget(f, dirTarget)
        let fd = path.dirname(to)
        names.set(fd, (names.get(fd) || new Set()).add(path.basename(to)))
    }
    for (let [fd, ns] of names) {
        let ents = await fs.promises.readdir(fd, { withFileTypes: true }).catch(() => null)
        if (ents === null) {
            continue
        }
        let has = new Set(ents.map((ent) => ent.name))
        for (let fp of [...kept]) {
            if (path.dirname(fp) === fd && !has.has(path.basename(fp))) {
                kept.delete(fp)
            }
        }
        for (let ent of ents) {
            let m = reTemp.exec(ent.name)
            if (m === null || !ns.has(m[1]) || !ent.isFile()) {
                continue
            }
            let fp = path.join(fd, ent.name)
            if (kept.has(fp) || isPidGone(m[2])) {
                await fs.promises.rm(fp, { force: true }).then(() => kept.delete(fp), () => {})
            }
        }
    }
}


//errCopy, 放置失敗(E_COPY): 訊息只有組內相對路徑、錯誤碼(cause之code, 無則error)與該步驟之原因及處置, 不帶目標資料夾與原錯誤之message(V20); 目標路徑在target, 來源讀不到時另附source
//cause為wsemi之getDiagBriefErr(format: 'error')之固定詞彙Error(operation failed, 碼在其允許集合內者附(code X)與code, 不含路徑與原生message, 輸入參數之檢測機制V20)
let errCopy = (f, to, step, err, more = {}) => {
    let cause = getDiagBriefErr(err, { format: 'error' })
    return genErr('E_COPY', `w-canvas: cannot place ${f.path} (${cause.code === undefined ? 'error' : cause.code}): ${whys[step]}`, { step: 'place', file: f.path, target: to, ...more, cause })
}


//verifyPlaced, 就位之後對目標再核對一次(一般檔案、大小與雜湊皆符合); 記為已驗證之條件見inspect: 內容相符, 且計算雜湊之前後檔案識別未變
//讀不到者依同一次數與間隔重試占用類錯誤, 仍讀不到者E_COPY; 讀得到而不符者E_HASH_MISMATCH
let verifyPlaced = async (f, to, attempts, delayMs) => {
    let r = null
    try {
        r = await retryBusy(async () => {
            let v = await inspect(to, f.sha256, f.size)
            if (v.err !== null) {
                throw v.err
            }
            return v
        }, attempts, delayMs)
    }
    catch (err) {
        throw errCopy(f, to, 'placed', err)
    }
    if (!r.same) {
        throw genErr('E_HASH_MISMATCH', `w-canvas: ${f.path} does not match the manifest after it was moved into place (something else changed it at the same time). Retry.`, { step: 'place', file: f.path, target: to, expected: { sha256: f.sha256, size: f.size }, actual: r.actual })
    }
}


//placeOne, 放置單一檔, 回傳'skip'(已相符)、'copy'(本次寫入)、'exists'(寫入時他程序已放妥相同內容)
let placeOne = async (f, dirTarget, attempts, delayMs, trace) => {
    let to = toTarget(f, dirTarget)

    //已相符者略過
    if (await isSame(to, f.sha256, f.size)) {
        return 'skip'
    }

    //暫存檔(同資料夾, 以便原子更名), 驗證暫存檔(即將發布者)之內容後才更名, 不讀到半檔; step為進行中之步驟, 失敗時據以決定錯誤碼與訊息
    let tmp = `${to}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`
    let step = 'folder'
    try {
        await fs.promises.mkdir(path.dirname(to), { recursive: true })
        step = 'copy'
        await fs.promises.copyFile(f.from, tmp, fs.constants.COPYFILE_EXCL)
        step = 'temp'
        let st = await fs.promises.lstat(tmp, { bigint: true }) //讀不到大小者不是內容不符: 拋錯而以E_COPY(步驟temp)回報原錯誤碼
        let h = await hashOf(tmp)
        if (st.size !== BigInt(f.size) || h !== f.sha256) {
            //訊息只寫組內相對路徑(輸入參數之檢測機制V20: 不帶來源路徑、sha256與大小); 來源路徑、期望值與實得值在結構欄位
            throw genErr('E_HASH_MISMATCH', `w-canvas: the copy of ${f.path} does not match the manifest (the source changed after it was verified)`, { step: 'place', file: f.path, source: f.from, expected: { sha256: f.sha256, size: f.size }, actual: { sha256: h, size: Number(st.size) } })
        }
        step = 'rename'
        await retryBusy(() => fs.promises.rename(tmp, to), attempts, delayMs)
    }
    catch (err) {
        if (step !== 'folder') { //資料夾建不出來時尚未建立暫存檔
            await removeTemp(tmp, trace)
        }
        if (err?.code === 'E_HASH_MISMATCH') {
            throw err
        }

        //他程序已先放妥相同內容(多程序同時首次呼叫; 其已載入時更名會被拒)視為成功
        if (await isSame(to, f.sha256, f.size)) {
            return 'exists'
        }

        //複製失敗而來源讀不到者, 原因在快取而非canvas套件資料夾
        if (step === 'copy' && !await canRead(f.from)) {
            throw errCopy(f, to, 'source', err, { source: f.from })
        }

        //只有更名被拒且目標為既有之檔案(非資料夾)者才是目標被占用
        let st = await statOf(to)
        if (step === 'rename' && codesBusy.includes(err?.code) && st !== null && !st.isDirectory()) {
            //訊息只有組內相對路徑、錯誤碼(codesBusy之固定詞彙)、原因與處置, 不帶目標路徑與sha256(V20); 目標路徑在target、期望值在expected, cause為不含路徑之固定詞彙
            throw genErr('E_BIN_LOCKED', `w-canvas: cannot replace ${f.path} (${err.code}): the file differs from the expected one but it is in use or protected. On Windows a loaded DLL cannot be replaced, which happens when an older canvas.node is still loaded by another process (for example a node service or pm2 app that has not restarted since the w-canvas version changed). Stop every process that has loaded canvas, then retry. If the file is read-only, make it writable.`, { step: 'place', file: f.path, target: to, expected: { sha256: f.sha256, size: f.size }, cause: getDiagBriefErr(err, { format: 'error' }) })
        }
        throw errCopy(f, to, step, err)
    }

    await verifyPlaced(f, to, attempts, delayMs)
    return 'copy'
}


/**
 * 把檔案組之各檔放置到canvas套件之資料夾(內部使用)
 *
 * 每檔: 目標已存在且大小與SHA-256相符者略過; 否則複製為同資料夾之暫存檔並驗證其內容，再以更名覆蓋目標(原子，不讀到半檔)，就位後對目標再核對一次才記為已驗證。
 * 更名被拒(目標被其他程序載入，Windows之DLL鎖)時，若目標此時已相符(他程序剛放妥)視為成功，否則reject E_BIN_LOCKED。
 * 錯誤碼依失敗之步驟: 資料夾建不出來、來源讀不到(附source)、暫存檔寫不進或讀不回、更名因其他原因失敗、就位後讀不到目標皆為E_COPY(訊息各寫明原因)，暫存檔或就位後之目標與清單不符為E_HASH_MISMATCH，只有更名時目標被占用者為E_BIN_LOCKED。
 * 失敗時刪除暫存檔，刪不掉者不改變主要結果，另通知'canvas-temp-kept'；每次執行時先清掉以前留下之暫存檔(只限本套件所建且其行程已不存在，或本行程記為殘留者)。
 * canvas.node最後放置(中途失敗時不留下有canvas.node而缺dll之狀態)。
 *
 * @param {Array} files 輸入檔案陣列，每項{ path(組內相對路徑，/分隔), sha256, size, from(來源檔之絕對路徑) }
 * @param {String} dirTarget 輸入目標根目錄之絕對路徑(canvas套件資料夾)，各檔放到其下之path
 * @param {Object} [opt] 輸入設定物件，undefined或null視為未給；經wsemi之getOptReader讀取(須為一般物件，非一般物件視為未給，只讀自有屬性，每鍵只讀一次，讀取拋錯視為未給)
 * @param {Function} [opt.trace=null] 輸入通知函數(type, info)，每檔放置後通知'canvas-place'，暫存檔刪不掉時通知'canvas-temp-kept'(只含code)，給了而非函數視為未給，預設null
 * @param {Integer} [opt.attempts=5] 輸入更名(與就位後讀取目標)遇被占用類錯誤時之最多嘗試次數，須為1至10的整數(數字字串亦可，轉為數值)，非預期者(含小於1、大於10、小數)用預設，預設5
 * @param {Number} [opt.delayMs=100] 輸入重試間隔基數毫秒，第n次失敗後等待delayMs乘n毫秒，須為0至1000的有效數字(數字字串亦可，轉為數值)，非預期者(含負數、大於1000、Infinity)用預設，預設100；單一檔之更名(就位後之讀取亦同)重試之總等待至多1000乘(1+2+...+9)=45秒
 * @param {Boolean} [opt.debug=false] 輸入是否輸出非預期鍵之警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給或非函數則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve回傳{ total, copied, skipped, exists }，reject回傳帶code之Error(E_BIN_LOCKED、E_COPY、E_HASH_MISMATCH)；訊息只含錯誤碼、組內相對路徑、原因與處置，目標路徑(target)、來源路徑(source)、期望值(expected)與實得值(actual)在結構欄位，cause為不含路徑之固定詞彙
 */
async function placeBins(files, dirTarget, opt) {
    let rd = getOptReader('w-canvas placeBins', opt, { keys: ['trace', 'attempts', 'delayMs'] }) //keys: 依序先讀, debug與funLog最後(V11)
    let trace = rd('trace', null, isfun, 'a function', '(not set)')
    let attempts = rd.int('attempts', attemptsDef, { min: 1, max: attemptsMax }, `an integer from 1 to ${attemptsMax}`)
    let delayMs = rd.num('delayMs', delayMsDef, { min: 0, max: delayMsMax }, `a number from 0 to ${delayMsMax}`)

    //canvas.node最後
    let isNode = (f) => f.path.endsWith('.node')
    let list = [...files.filter((f) => !isNode(f)), ...files.filter(isNode)]

    await sweepTemps(list, dirTarget)

    let r = { total: list.length, copied: 0, skipped: 0, exists: 0 }
    for (let f of list) {
        let res = await placeOne(f, dirTarget, attempts, delayMs, trace)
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
