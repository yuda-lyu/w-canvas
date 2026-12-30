import fs from 'fs'


//測試用: 版本相關之事實(釘選之canvas版本、內附預建檔之清單)之單一來源, 測試與夾具不寫死版本、檔數、壓縮檔名或大小, 一律由此取得:
//①釘選之canvas版本取自package.json之optionalDependencies.canvas(確切版本, 非範圍; 是否為確切版本由unit-binManifest.test.mjs斷言)
//②清單取自bin/manifest.json(版本、壓縮檔網址、檔案組之成員與其雜湊、大小)
//皆以當前工作路徑(套件根)為基準, 與各測試檔讀取package.json、bin/manifest.json之方式一致; 函數於呼叫時才讀, 檔案缺失時只使呼叫之案失敗, 不使整檔載入失敗


/**
 * 取得釘選之canvas版本(package.json之optionalDependencies.canvas)
 * @returns {String} 版本字串, 例如x.y.z
 */
function pinnedVersion() {
    return JSON.parse(fs.readFileSync('package.json', 'utf8')).optionalDependencies.canvas
}


/**
 * 取得內附預建檔之清單(bin/manifest.json)
 * @returns {Object} 清單物件
 */
function manifestOf() {
    return JSON.parse(fs.readFileSync('bin/manifest.json', 'utf8'))
}


/**
 * 取得官方預建檔壓縮檔之檔名(napi-v7 win32-x64, 版本標籤v<版本>): 規格M2、S3之廠商檔命名, 由釘選版本導出, 不取自清單
 * @param {String} [version=pinnedVersion()] 版本
 * @returns {String} 檔名
 */
function nameAssetOf(version = pinnedVersion()) {
    return `canvas-v${version}-napi-v7-win32-x64.tar.gz`
}


export { pinnedVersion, manifestOf, nameAssetOf }
