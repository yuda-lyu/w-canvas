# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-12-01 `opt.cacheDir: ''` 改依規格拒收(cv806b)

- 同日前一輪曾把 `WCanvas(opt)` 之 `cacheDir: ''` 改為「視為未給、不轉傳」,與 dspec〈輸入參數之檢測機制〉「寫入目標之路徑 opt 給了而無效(含空字串)即拒,會寫入之快取夾亦屬之」衝突,且使 `WCanvas` 與直通 wsemi 之 `WCanvas.ensureBins` 不一致,本輪撤回.轉傳給 wsemi 之鍵,其無效值之處置以 wsemi 與 dspec 為準,本套件不在轉傳迴圈內另做轉換;改轉傳語意前先查 dspec 對該鍵之分類(安全相關、寫入目標等 K3 之例外).
- 驗「於入口即拒、不連網」:假檔案組之測試以 `offline: false` 呼叫,斷言 fetch 守門之紀錄(`fetched`)與本機假伺服器之請求(`hits`)皆為空、預設位置之 `bin-cache/` 與 `W_BIN_CACHE` 之資料夾皆未建立;修前版本(未拒收)於同一案會向本機假伺服器取得(不連外網),故可安全跑出修前紅.

## 2026-11-18 離線缺檔訊息改結構欄位(eb1)

- wsemi 1.9.64 起檔案組之 `E_OFFLINE_MISSING` 訊息不帶值(V20,連成員檔名亦不列):原案以訊息驗「應放之組資料夾」「缺之檔名與 sha256」,改驗 `err.missing[0]`——`cachePath`＝組資料夾、`bundle.files[]` 逐成員(與清單比對 path、sha256、size,全部 `missing: true`,`cachePath` 為組資料夾下各成員路徑)、`bundle.archives[0].archive`(壓縮檔之名稱、sha256、大小、網址);未設鏡像時 `mirrorPath` 為 `null`,另以設了空鏡像之假檔案組案驗鏡像位置.真 45 檔案在子行程執行,子行程之 `missing` 投影(`test/tools/childWCanvas.mjs`)原只取頂層欄位,須補 `bundle`.

## 2026-11-01 建立本套件(w-canvas 1.0.0)時之經驗

- **官方預建檔之取得**: GitHub release API(`GET /repos/Automattic/node-canvas/releases/tags/v<版>`)之 `assets[].digest`(`sha256:<64>`)與 `size` 可核對官方資產,`toolg/genBinManifest.mjs` 即用它(規格 M3);官方 `win32-x64` 資產內 49 項,執行所需為 `build/Release/canvas.node` 與 44 個 dll 共 45 項,另 4 個建置中繼檔(`binding.sln`、`canvas.vcxproj`、`.filters`、`config.gypi`)不列入.prebuild-install 預設檔名含 `unknown`(`…-win32-unknown-x64`)者 404,實際資產名為 `…-win32-x64.tar.gz`.
- **wsemi `fsEnsureBins` 對檔案組之回傳**(1.9.38): 結果 `{ canvas: <組資料夾> }`,不可列舉屬性 `bundles.canvas.files[組內路徑]` 為各檔絕對路徑、`entries.canvas.archives[].extract.files[]` 為各檔 `{ path, sha256, size }`(本次採用之清單項,放置步驟即以它為雜湊來源)、`manifest.version` 為清單頂層 version;事件 `publish` 之 result 為 `placed`/`replaced`/`exists`.快取位置: 選項 `cacheDir=X` → `X/<組識別>/…`;環境變數 `W_BIN_CACHE=X` → `X/<套件名>/<組識別>/…`(此即鏡像結構,故 `W_BIN_CACHE` 之資料夾可直接作 `W_BIN_MIRROR`).手備鏡像放壓縮檔: `<鏡像>/<套件名>/<壓縮檔 sha256>/<檔名>`(有測試).
- **Windows 之 DLL 鎖(實測)**: 已被行程載入之 `canvas.node` 以 `rename` 覆蓋回報 `EPERM`(真實案:`api-WCanvas` 之 E_BIN_LOCKED 案,持有者結束後即可覆蓋);唯讀屬性之檔 `rename` 覆蓋亦回報 `EPERM`,單元測試以此模擬(`fs.chmodSync(fp, 0o444)`).Windows 下載入過 canvas 之行程不結束,`test/_tmp` 內該假套件根就刪不掉,故真實載入者一律在子行程,持有者以 `release()` 關 stdin 結束.
- **ESM 載入 CommonJS 失敗不重試(實測 Node 24)**: `import(fileUrl)` 載入執行時拋錯之 CJS 檔,修正(補上缺檔)後再 `import()` 同一網址仍得同一個失敗;`require` 則失敗時自模組快取移除、可重試.故 `WCanvas` 以 `createRequire` 載入 canvas(使用者原案寫 `import('canvas')`,此為有意偏離,見規則帳本 R-CANVAS-API-01 第 3 點).
- **子行程與 stdin**: 父行程以管線開著 stdin、子行程只 `process.stdin.pause()` 並不會使其結束(3 行程同時首次呼叫案曾逾時 170 秒);收到放行訊號後須 `process.stdin.destroy()`.以 READY/HOLD 輸出行與 `go()`/`release()` 做事件閘門,不以等待毫秒同步(`test/tools/child.mjs`).
- **測試夾具**: 假套件根(複製 `src/`、清單、`node_modules/canvas`)建在 `test/_tmp/<案名>-<序>/`,位於 repo 之下,裸引入(wsemi、canvas)沿用 repo 之 `node_modules`,不需連接點;真 canvas 之 JS 僅約 500 KB(不含 `build/`)可複製.「canvas 找不到」無法在 repo 之下造出(上層 `node_modules` 會找到),以暫時攔截 `Module._resolveFilename` 模擬(呼叫之同步段即解析,隨即還原).單獨以 `--grep` 跑依賴官方資產快取之 api 案時,由 `ensureSeed()` 連網預取一次.本機環境變數 `W_BIN_*` 可能影響結果,測試一律明給 `cacheDir`/`mirror`/`offline` 或於子行程明設(`undefined` 為自繼承環境移除).
- **建置腳本之測試與 external 之等價變異(2026-11-02)**: 驗建置一律把 `src/`、`toolg/gDistRollup.mjs`、`package.json` 複製到 `test/_tmp/dist/<名>/`,以 `spawnSync` 指定 cwd 執行 `toolg/gDistRollup.mjs`(標準寫法 `'./src'`、`'./dist'` 相對 cwd),再驗該副本之 dist;副本在 repo 之下,裸引入沿用 repo 之 `node_modules`.w-package-tools 1.1.21 之 `rollupFiles` 對 Node 內建模組即使不列 external 也自動外部化:globals/external 刪 `crypto`、`child_process`、`module`、改 `external: []`、`runin` 改 `'browser'` 皆產出與原本逐位元組相同之 dist(等價變異,dist 驗不到也不必驗);名稱含 `/` 之內建(`stream/promises`)被刪則 UMD 全域名變 `promises`,全域名改寫(如 `'crypto': 'cryptoX'`)則全域分支變 `e.cryptoX`,dist 皆改變,故 external 之斷言對 dist 之 `require`、AMD `define`、全域變數三分支逐一驗.sourcemap 之 `sources` 為相對路徑(`../node_modules/…`),副本位置較深則層數不同,比對 dist 位元組須於套件根實跑.
- **npm 包檢查之口徑(2026-11-02)**: `npm pack --dry-run --json` 之 `info.size` 是整包 tarball 大小(含 `docs/` 1.4MB、`test/`、`toolg/`、`sgud/`,本套件約 1.09MB),不是執行期大小;逐檔 `files[].size` 才是各檔未壓縮大小,執行期門檻以 `src/`、`dist/`、`bin/` 之逐檔 `size` 加總(本套件 244103 位元組).npm 12 輸出為以套件名為鍵之物件、舊版為陣列,取法 `Array.isArray(r) ? r[0] : Object.values(r)[0]`.npm 在有 `.npmignore` 時不讀 `.gitignore`,故 `.npmignore` 須自行抄錄;未被忽略之未追蹤檔(誘餌 `.dll`、`.exe`)仍會入包,因此變異證明可在 `src/`、`dist/`、`docs/` 放誘餌檔、或暫時增刪 `.npmignore` 列(單一腳本 `try/finally` 還原並比對 sha256,一次排一個測試鎖).
- **變異證明之作法**: 於 `tmp/wcanvas/mut/<編號>/` 複製 `src/test/bin/toolg` 並套用單一字串替換,以 mocha 跑指定測試檔(副本在 repo 之下,裸引入沿用 repo 之 `node_modules`),不改 repo 之 src;設定類(`.npmignore`、`gDistRollup.mjs`、清單雜湊)以暫時編輯 + 還原後比對 sha256.單組清單下 `names: 'canvas'` 為等價變異(存活),日後清單多組時才有作用.
