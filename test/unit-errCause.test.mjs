import assert from 'assert'
import { codeOf, causeOf, detailOf } from '../src/errCause.mjs'


//自建錯誤之cause與細節之產生(輸入參數之檢測機制V20⑥, 2026-12-14裁4): cause為不含路徑之固定詞彙(operation failed, 有合格code者附code), 同wsemi之fsEnsureBins; 原生錯誤之message不外流, 改由結構欄位(detail)提供
//wsemi之同功能函數(_fsErrMsg)屬內部模組, 依自有套件之使用界線不匯入, 本套件於src/errCause.mjs自備最小版本
describe(`errCause (fixed-vocabulary cause and safe reading of what was thrown)`, function() {

    //revoked, 已撤銷之Proxy(讀取任何屬性即拋錯)
    let revoked = () => {
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        return proxy
    }

    //throwing, 讀取code或message即拋錯之物件(其值之取得不可使本函數拋錯)
    let throwing = (k) => {
        return Object.defineProperty({}, k, {
            get() {
                throw new Error('SECRET getter')
            },
        })
    }

    //codeOf: 只認英數與底線之1~64字(固定詞彙), 其餘(含路徑、空白、換行、過長、非字串)為null
    it(`should accept only a string code of 1 to 64 letters, digits and underscores`, function() {
        for (let c of ['EPERM', 'ERR_DLOPEN_FAILED', 'a1_B2', '_', '0', 'E'.repeat(64)]) {
            assert.strict.equal(codeOf({ code: c }), c, c)
        }
        let nul = String.fromCharCode(0)
        let eacute = String.fromCharCode(201)
        for (let c of ['', 'E'.repeat(65), 'C:\\secret\\x.node', '/etc/passwd', 'a b', 'E-1', 'EPERM\n', '\nEPERM', `${eacute}PERM`, `EPERM${nul}`, 5, 5n, true, null, undefined, {}, ['EPERM'], () => 'EPERM', Symbol('EPERM')]) {
            assert.strict.equal(codeOf({ code: c }), null, typeof c === 'string' ? JSON.stringify(c) : `${typeof c} ${String(c)}`)
        }
    })

    //codeOf: 丟出值不是物件、無code、讀取拋錯時為null, 不拋錯
    it(`should give null for what is not an object, has no code or throws on reading the code, without throwing`, function() {
        for (let v of [undefined, null, 'EPERM', 5, true, {}, [], Object.create(null), revoked(), throwing('code')]) {
            assert.strict.equal(codeOf(v), null)
        }
        assert.strict.equal(codeOf(Object.assign(new Error('x'), { code: 'EBUSY' })), 'EBUSY')
        assert.strict.equal(codeOf(Object.defineProperty({}, 'code', { get: () => 'EIO' })), 'EIO')
    })

    //causeOf: 固定詞彙之Error; 有合格code者其message為operation failed (code X)且帶code, 否則只有operation failed且無code欄位; 原錯誤之message不外流
    it(`should build the cause as an Error of the fixed vocabulary (with the code only when it is a valid one), never carrying the original message`, function() {
        let c1 = causeOf(Object.assign(new Error('SECRET C:\\x\\y.node'), { code: 'EPERM' }))
        assert.ok(c1 instanceof Error)
        assert.strict.equal(c1.message, 'operation failed (code EPERM)')
        assert.strict.equal(c1.code, 'EPERM')
        for (let v of [new Error('SECRET C:\\x\\y.node'), Object.assign(new Error('SECRET'), { code: 'C:\\x' }), 'SECRET string', null, undefined, 5, revoked(), throwing('code'), throwing('message')]) {
            let c = causeOf(v)
            assert.ok(c instanceof Error, 'an Error')
            assert.strict.equal(c.message, 'operation failed')
            assert.strict.equal(Object.prototype.hasOwnProperty.call(c, 'code'), false)
        }
    })

    //detailOf: 結構欄位用之原因文字(結構欄位不在V20之限): Error取其message字串, 其餘丟出值取其字串, 讀取拋錯(已撤銷之Proxy等)為固定詞彙, 不拋錯
    it(`should give what was thrown as text for the structural field: the message of an Error, the string of anything else, and a fixed word when it cannot be read`, function() {
        assert.strict.equal(detailOf(new Error('dlopen failed here')), 'dlopen failed here')
        assert.strict.equal(detailOf(new Error('')), '')
        assert.strict.equal(detailOf('plain failure'), 'plain failure')
        assert.strict.equal(detailOf(null), 'null')
        assert.strict.equal(detailOf(undefined), 'undefined')
        assert.strict.equal(detailOf(5), '5')
        assert.strict.equal(detailOf({ message: 5 }), '[object Object]') //message非字串不當作原因文字
        assert.strict.equal(detailOf(revoked()), 'unreadable error') //message與字串化皆拋錯
        assert.strict.equal(detailOf(Object.create(null)), 'unreadable error') //無可用之字串化
        assert.strict.equal(detailOf(throwing('message')), '[object Object]') //message讀取拋錯, 改取字串化
        let oddMsg = Object.defineProperty({ toString: () => 'fallback' }, 'message', {
            get() {
                throw new Error('x')
            },
        })
        assert.strict.equal(detailOf(oddMsg), 'fallback') //message讀取拋錯而字串化可用
    })

})
