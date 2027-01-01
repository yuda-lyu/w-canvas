import path from 'path'
import assert from 'assert/strict'
import toAbsPath from '../src/toAbsPath.mjs'


//規則帳本R-CANVAS-API-01之6d: 資料夾路徑於呼叫當下定案; 以path.win32、path.posix指定平台, 不需實際之檔案
describe(`toAbsPath`, function() {

    it(`should return a full Windows path as given, and resolve every other one (including a root or a drive letter only)`, function() {
        let w = path.win32
        for (let fp of ['C:\\a\\..\\b', 'C:/a/b', '\\\\srv\\share\\b', '//srv/share/b', '\\\\?\\C:\\a\\b']) {
            assert.equal(toAbsPath(fp, w), fp)
        }
        for (let fp of ['a\\..\\b', 'b', '\\a\\b', '/a/b', 'C:b', 'x/C:/c']) {
            let r = toAbsPath(fp, w)
            assert.equal(r, w.resolve(fp))
            assert.match(r, /^[A-Za-z]:\\/)
        }
    })

    it(`should only put the working folder in front of a relative path on other platforms, keeping ..`, function() {
        let p = path.posix
        assert.equal(toAbsPath('/a/../b', p), '/a/../b')
        assert.equal(toAbsPath('a/../b', p), `${p.resolve()}/a/../b`)
        assert.equal(toAbsPath('b', p), `${p.resolve()}/b`)
    })

    it(`should return the path as given without throwing when the working folder cannot be read`, function() {
        let bad = {
            ...path.posix,
            resolve: () => {
                throw new Error('ENOENT: uv_cwd')
            },
        }
        assert.equal(toAbsPath('a/b', bad), 'a/b')
        assert.equal(toAbsPath('/a/b', bad), '/a/b')
        assert.equal(toAbsPath('a\\b', { ...bad, sep: '\\' }), 'a\\b')
    })

})
