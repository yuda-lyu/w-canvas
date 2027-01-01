# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、預建檔之存放取得與校驗、預建檔與 canvas 之 JS 同版、變更紀錄 | R-BIN-EXE-01、R-CANVAS-VER-01、〈變更紀錄〉 |
| `rulebook_place.md` | 把檔案組複製到 canvas 套件之 `build/Release`(`src/placeBins.mjs`:核對、暫存檔更名、占用與重試、行程內共用) | R-CANVAS-PLACE-01 |
| `rulebook_api.md` | 入口 `WCanvas(opt)` 之流程、回傳、錯誤碼與 opt 檢測(含 `cacheDir` 之轉傳) | R-CANVAS-API-01 |

## R-BIN-EXE-01 官方預建檔(檔案組 canvas)之存放、取得、校驗與離線一律依制式規格(廠商檔,釘選版本標籤)

- 依據: 制式規格〈外部執行檔之存放下載校驗與離線〉(以下「規格」,條號 S/M/D/O/E/T 為其條號);使用者 2026-11-01 定案新增本套件(Gitea #32,使用端提出):canvas 3.2.3 之安裝腳本被 npm 12 擋下,`build/Release/canvas.node` 不存在,比照 w-ffmpeg 等於執行階段經 wsemi `fsEnsureBins` 取得並校驗官方預建檔,**載入方式採方案①**(複製到 canvas 套件之 `build/Release` 再載入官方 npm 之 canvas).**規格為上游真理源,本條只記本套件須長成什麼樣**;與規格不一致時以規格為準並回報主控.
- 單一擁有者: 取得一律經 `src/ensureBins.mjs`(一行 `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })`,`pkgRoot` 固定為本套件根;使用者之 `opt` 原樣交 wsemi 之 `callerOpt`,由其一處檢測與取鍵,`pkgRoot`、`floatingManifestUrl`、`callerOpt`、`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 九鍵不讀不採用;套件端不自寫展開、刪鍵與無效輸入之處置,需 wsemi ≥ 1.9.114,本套件為 ^1.9.115);下載、快取、鏡像、校驗、tgz 解出與離線全由 wsemi 負責(需 wsemi ≥ 1.9.38,tgz 自該版起).**套件端不得自寫下載、快取、鏡像、校驗、解壓**(E2).
- 規則:
  1. 清單 `bin/manifest.json`(`mode: "pinned"`、無 `commit`:只有廠商檔,無 repo 內之檔)一律由 `toolg/genBinManifest.mjs` 依官方預建檔之實際內容產生,不手寫 sha256(M1);頂層 `version` 為內附預建檔之版本(= canvas 版本);檔案組 `canvas`(M6)含 1 個壓縮檔(`url` 為官方版本標籤之資產網址,非 `releases/latest`,S3/M2;`extract.type` 為 `tgz`)與其全部成員(現為 46 個:`build/Release/canvas.node` 與 45 個 dll,逐檔 sha256 與大小;檔數隨 canvas 版本而變,以清單為準);**建置中繼檔**(`binding.sln`、`canvas.vcxproj`、`.filters`、`config.gypi`)與執行無關,不列入.壓縮檔之雜湊以 GitHub release API 公告之 asset digest 核對(M3,工具自動核對,取不到才於 note 載明「首次下載自算」).
  2. 預建檔不入 git、不入 npm 包(本套件 repo 不鏡像,S3);npm 包 `bin/` 下只有 `bin/manifest.json`(S1):`.npmignore` 首段完整抄錄 `.gitignore`(含 `CLAUDE*.md`、`test/_tmp`、`/bin-cache/`),其後加註「第 1 條」並只加 `/bin/*`、`!/bin/manifest.json`(依 dspec〈自有套件之npm發布範圍〉原則 2 第 1 條、原則 3,不列 `sgud`:`sgud/` 隨包發布,原則 4);`.gitignore` 含 `/bin-cache/`、`test/_tmp`、`CLAUDE*.md`(不得加 `!CLAUDE.md`,也不得排除 `sgud`);`.gitattributes` 為 `bin/** binary`.
  2a. 套件測試之 npm 包檢查(dspec〈自有套件之npm發布範圍〉原則 2〈套件測試之 npm 包檢查〉①②,2026-11-02 使用者裁示 A):`npm pack --dry-run --json` 之清單①**不得入包**只列外部執行檔與壓縮檔(`.exe`、`.dll`、`.node`、`.msi`、`.zip`、`.7z`、`.gz`、`.tgz`)、`bin/` 除 `manifest.json` 外之檔(含 `bin-cache/`)、`CLAUDE*.md`、`tmp/`、`test/_tmp/`、`.env`;`sgud/`、`docs/`(含 `docs/dist/`)、`test/`、`toolg/`、`script.txt`、開發設定檔依原則 1 隨包,**測試不得斷言其不在**;並斷言 `sgud/`、`test/tools/` 之 git 版控檔逐一在包內(`git ls-files`);②**大小上限只計 `src/`、`dist/`、`bin/`**:總和 < 1MB、單檔 ≤ 500KB(整包含 `docs/` 約 1.1MB tarball,不計).本套件 2026-11-02 實測執行期 6 檔 244103 位元組、最大 114904.
  3. 首次使用時下載(D1);**不得**有 `postinstall`/`install`/`preinstall`/`prepare`.npm 12 擋下 canvas 之安裝腳本為預期,README 已說明,不要求使用端設 `allowScripts`.
  4. 離線與內網依規格 O1~O5:`W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE` 由 wsemi 統一讀取;README〈外部執行檔〉為對使用者之說明(O5).鏡像可放解出後之整組 `<鏡像>/w-canvas/<組識別>/build/Release/<檔>` 或壓縮檔 `<鏡像>/w-canvas/<壓縮檔 sha256>/canvas-v<版>-napi-v7-win32-x64.tar.gz`(兩種皆有測試).
  5. `ensureBins` 為 `src/ensureBins.mjs` 之預設匯出,並掛於 `WCanvas.ensureBins`(主檔 UMD 為 `module.exports = 函數`,不可改為具名匯出);`WCanvas.ensureBins` **只取至快取,不放置,也不檢查作業系統**(連網機器可為離線部署預備鏡像,規格 O4).
  6. UMD 建置:`toolg/gDistRollup.mjs` 依 dspec〈自有套件之發布與建置腳本〉(標準寫法,選項寫於本檔);建出之 dist 須把 `url`、`crypto`、`stream`、`stream/promises`、`child_process`、`module`、`fs`、`path` 列為 external 與 globals(`require`、AMD `define`、全域變數三分支皆帶有);canvas 以絕對路徑動態載入,不經模組名稱,故不列入.測試以副本並指定 cwd 執行 toolg 腳本,驗建出之 dist(`unit-dist`).
  7. 執行期(程式設計,與建置腳本無關):套件根於 `src/ensureBins.mjs` 以 `import.meta.url` 推得,`dist/` 與 `src/` 皆須位於套件根之下一層(裝在專案內時 `dist/w-canvas.umd.js` 位於 `node_modules/w-canvas/dist/`,快取仍取至其套件根之 `bin-cache/`).
- 盤點指令: Grep `src/` 搜 `fsDownloadFile|fsMergeFiles|w-zip|fetch\(|github\.com|child_process|tar\.exe`(應無命中,測試 `unit-binManifest` 內有同判準);`scan-bins` 盤點工具(主控工具,以本套件為範圍,應為 OK);`npm pack --dry-run`(`bin/` 下只見 `bin/manifest.json`).
- 站點全集與判準(2026-11-01): 取得入口只有 `src/ensureBins.mjs` 一處(`src/WCanvas.mjs` 經它).
- 已知限制: ①快取夾(預設 `<套件根>/bin-cache/<組識別>/`)須可寫(首次取得時),`node_modules` 唯讀之部署設 `W_BIN_CACHE`;但放置目標 canvas 套件之 `build/Release` 同樣須在首次呼叫時可寫(見 R-CANVAS-PLACE-01);②信任假設同規格 D6;③清單之 `extract.files` 只列執行所需之檔(現為 46 個),壓縮檔內之建置中繼檔不解出;④本版只有 win32-x64 一組,日後加他平台時於清單新增組(組名須含平台,`WCanvas` 依平台挑組)並調整 R-CANVAS-API-01.
- 測試: `test/unit-binManifest.test.mjs`(M1/M2/M3/M6、成員不變式〔皆在 `build/Release`、`canvas.node` 恰一個、其餘皆 dll、不分大小寫不重複、不含建置中繼檔、版本與壓縮檔網址／檔名含釘選版本;不寫死檔數與版本,見 R-CANVAS-VER-01 之 2〕、fsEnsureBins schema、版本三處同步、D1/E2、README O5〔含 README 之網址、大小、檔數與清單一致〕、S5、T1 先放誘餌檔、規則 2a 之 npm 包檢查案)、`test/api-WCanvas.test.mjs`(真實官方資產:首次下載、第二次快取、離線與鏡像、竄改、預取)、`test/unit-WCanvas.test.mjs`(假組:鏡像壓縮檔)、`test/unit-dist.test.mjs`(規則 6、7:副本並指定 cwd 執行 `toolg/gDistRollup.mjs`,驗 dist 之 external 三分支、匯出、自子資料夾 cwd 取至套件根之 `bin-cache/`).T8(主幹模式)不適用.

## R-CANVAS-VER-01 預建檔與 canvas 之 JS 同版(三處同步)

- 規則 1: `package.json` 之 `optionalDependencies.canvas`(**確切版本**,非範圍)、`bin/manifest.json` 頂層 `version`、清單內壓縮檔網址之版本標籤 `v<版本>` 三者必須相同(`unit-binManifest` 比對);升 canvas 版本時:改 `package.json` → `node toolg/genBinManifest.mjs`(自動核對 GitHub digest,重算全部成員)→ `npm i` → 改 README〈Core〉與〈外部執行檔〉之版本、壓縮檔網址與檔名、dll 數、檔數、壓縮檔大小(README 案比對清單,未改即紅)與 `sgud/` 現況描述 → 全套測試 → 發布;已安裝之 canvas 版本與清單不同時 `E_VERSION`.
- 規則 2(2026-12-17 增)測試與夾具不寫死版本事實: 釘選版本、壓縮檔名、檔數、`placed` 之 total 與 skip 數、壓縮檔大小等隨 canvas 版本而變之值,一律取自 `package.json` 之 `optionalDependencies.canvas` 與 `bin/manifest.json`(單一來源 `test/tools/pinned.mjs`:`pinnedVersion`、`manifestOf`、`nameAssetOf`),測試與夾具內不出現具體版本號(假之「不同版」`verOther` 除外,其於 `before` 斷言不等於釘選版本)或檔數,案名不含數字;清單之成員只斷言不變式(見 R-BIN-EXE-01 之測試),不以檔數斷言代之,避免循環驗證.盤點指令: `git grep -n --untracked -E "\b45\b|\b44\b|3\.2\.[0-9]+" -- test`(預期只命中與版本事實無關者:`unit-WCanvas.test.mjs` 之重試等待算式「45 秒」註解);另可由 `bin/manifest.json` 之版本與檔數換算,於 `package.json` 升版後不改測試而全套仍綠為實證.
- 規則 3(2026-12-31 增)`canvas` 只列於 `optionalDependencies`:其安裝腳本(npm 11 以前預設執行,須連 GitHub)失敗時,npm 只略過它而不使整個安裝失敗;用到才以 `E_CANVAS_MISSING` 報錯,訊息寫明兩種原因(`--omit=optional`、安裝腳本失敗)與補上之作法.升版時以 `npm i canvas@<版本> --save-optional --save-exact`,不得移回 `dependencies`.
- 測試: `test/unit-binManifest.test.mjs`(只列於 `optionalDependencies`、版本三處同步、已安裝版本、成員不變式、README 與清單一致)、`test/unit-WCanvas.test.mjs`(E_VERSION;假檔案組之版本預設為釘選版本)、`test/api-WCanvas.test.mjs`(真實資產之檔數、壓縮檔名取自清單與釘選版本)、`test/tools/pinned.mjs`(單一來源).

## 變更紀錄

- 2026-11-01 新建(w-canvas 1.0.0 工作樹,未發布):`bin/manifest.json`、`src/WCanvas.mjs`、`src/ensureBins.mjs`、`src/placeBins.mjs`、`toolg/`、測試 4 檔與 `test/tools/`、README 等.
- 2026-11-02 依 dspec〈自有套件之發布與建置腳本〉:`toolg/gDistRollup.mjs` 改回標準之 `'./src'`、`'./dist'`(相對 cwd,發布列於套件根執行),撤除原以腳本位置推導路徑之寫法;R-BIN-EXE-01 之 6 改為「依 dspec」並將執行期套件根推得之語句獨立為 7(程式設計,保留);原 `unit-binManifest` 讀 toolg 原文之 external 檢查改在 `unit-dist` 驗建出之 dist.本套件不另立建置腳本之路徑、共用設定或檢查層之規則.

- 2026-12-01 R-CANVAS-API-01 之 6(破壞性;依賴 wsemi 1.9.93):`opt.cacheDir` 一律原樣轉傳,`''` 由原「預設位置」改為 wsemi 拒收(`E_ARG`),非字串、含 NUL 者亦由原「視為未給」改為 `E_ARG`;依 dspec〈輸入參數之檢測機制〉寫入目標之路徑 opt 給了而無效即拒,主函數與 `ensureBins` 一致;JSDoc 之預設由 `''` 改為未給,README 載於〈Breaking changes〉;其他轉傳鍵之語意不變.

- 2026-12-14 R-CANVAS-API-01 之 2、5、6 與 R-CANVAS-PLACE-01 之 2、3、3a(依賴 wsemi ≥ 1.9.113;有外顯變化):①自寫之 `parseOpt` 改為 wsemi `getOptReader`(`readOpt`):opt 為類別實例、函數、Map 等不再讀其鍵(原讀其自有鍵),`funLog` 多收第 2 參數 `{ fn, reason, key }`,警告之去重鍵由訊息字串改為 wsemi 行程內共用之(tag、鍵)表,非回呼型之轉傳鍵讀取拋錯改 `E_ARG`(原拋出原錯誤);②自組之錯誤改經 wsemi `genErr`:`cause` 由可列舉改為自有不可列舉,欄位之列舉順序 `code` 移至最後;③`placeBins` 之 `attempts`/`delayMs` 改以 `iseint`/`isenum` 檢測(數字字串亦收),占用重試之等待改經 `delay`(非同步重試迴圈維持自寫;wsemi 之 `pmRetry` 可替代而未採用),雜湊改經 `fsGetFileHash`(其 reject 之路徑已由固定詞彙取代),canvas 套件之 `package.json` 改經 `fsReadJson`(帶 BOM 者亦可讀);④評估後維持自寫者:放置之獨占複製與更名(R-CANVAS-PLACE-01 之 3a);`isFile`(跟進連結之 `statSync`)原亦評為維持自寫,但已於其後之 2026-12-14 第二筆改為 wsemi `fsIsFile(fp, { followLink: true })`(本筆當時之敘述作廢).

- 2026-12-14(第二筆,破壞性與外顯變化,有裁示):①R-CANVAS-API-01 之 6:`WCanvas(opt)` 與 `WCanvas.ensureBins(opt)` 之 opt 給了而非一般物件或不可讀即 `E_ARG`(`invalid opt: must be a readable object`),不再視為 `{}`;判定集中於 `src/checkOpt.mjs`;`WCanvas.ensureBins` 改為 async 並依 w-scan-stress 範本只轉傳自有屬性(逐鍵複製描述子,存取器仍以原 opt 為 `this`),`floatingManifestUrl`、`pkgRoot` 不讀不轉傳;`fetch` 改為非回呼型(給了而非函數 `E_ARG`,原視為未給);②R-CANVAS-API-01 之 5、R-CANVAS-PLACE-01 之 3:自組錯誤之訊息不再含絕對路徑、sha256、原生 `message`(V20),改在結構欄位(`dir`、`detail`、`source`、`expected`、`actual`、`target`),`cause` 改為不含路徑之固定詞彙(`src/errCause.mjs`);`E_CANVAS_LOAD` 新增結構欄位 `detail`(載入失敗之原因)與 `dir`;`onTrace` 事件欄位不變;③`isFile` 改為 wsemi `fsIsFile(fp, { followLink: true })`,不再匯入 `fs`(行為等價,以結構守門與連結模擬測試守住);④`renameRetry` 維持自寫(裁示).

- 2026-12-15 改接 wsemi 既有函數(第 1221 項②;依賴 wsemi ≥ 1.9.114,`package.json` 為 ^1.9.115;各列為改前／改後):
  ①R-BIN-EXE-01 單一擁有者、R-CANVAS-API-01 之 6(`src/ensureBins.mjs`):改前為自寫 `forwardOpt`(約 35 行,逐鍵複製描述子轉傳,只排除 `floatingManifestUrl`、`pkgRoot`),故 `path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 與 `callerOpt` 會被轉傳而採用(公開之 `opt` 可注入替身,無效值得 `E_ARG`),不可列舉之自有鍵被忽略(`offline: true` 設為不可列舉屬性時連網),`debug` 等存取器讀兩次,存取器拋錯之訊息為 `fsEnsureBins: invalid opt: must be a readable object` 且帶 `cause`;改後為 `fsEnsureBins('bin/manifest.json', { pkgRoot, callerOpt: opt })` 一行,九鍵不讀不採用(無效值亦不報錯),不可列舉之自有鍵採用,每鍵只讀一次,存取器拋錯之訊息為 `invalid opt: must be a readable object` 且無 `cause`;非一般物件(11 種形式)之 `code`、`step`、訊息改前改後相同(以改前程式實跑對照,見修正報告).
  ②R-CANVAS-PLACE-01 之 3(`src/placeBins.mjs` 之 opt;內部函數,只由 `WCanvas.mjs` 呼叫且只傳 `{ trace }`):改前 `opt` 為 `null` 時拋原生 `TypeError`(讀取 `null` 之 `trace`),`attempts`、`delayMs` 無上限(`attempts: 9e15` 近乎無限重試),三鍵各讀兩次,類別實例之 `attempts` 被採用;改後經 `getOptReader`:`null` 視為未給,`attempts` 限 1~10、`delayMs` 限 0~1000(超出者取預設 5、100;單檔重試總等待至多 45 秒),三鍵各讀一次,非一般物件視為未給.
  ③R-CANVAS-PLACE-01 之 3、R-CANVAS-API-01 之 5、5a(錯誤之固定詞彙,刪除 `src/errCause.mjs` 與 `test/unit-errCause.test.mjs`):改前錯誤碼以字面形狀(英數底線 1~64 字)放行、以屬性存取讀取(存取器之 `code` 會被執行與採用)、`detail` 為 `detailOf`(`null` 為 `'null'`、`undefined` 為 `'undefined'`、`{ message: 5 }` 與 `{}` 為 `'[object Object]'`、`message` 存取器拋錯與已撤銷之 Proxy 為 `'unreadable error'`);改後經 `getDiagBriefErr(err, { format: 'error' })` 與 `getErrorMessage`:碼須在其允許集合內(29 碼由有碼變無碼,見 5a),只讀自有資料屬性之 `code`,`detail` 對應為 `''`、`''`、`'5'`、`'{}'`、`'[object Error]'`、`''`;Error 與字串丟出值、集合內之碼、`canvas-load` 事件欄位不變.
  ④R-CANVAS-API-01 之 7(`src/WCanvas.mjs`):改前 `getTrace(fwd)` 傳入整個轉傳物件,改後 `getTrace({ onTrace: fwd.onTrace })`;`getTrace` 只讀 `onTrace`、轉傳物件之 `onTrace` 為資料屬性,故無可觀察之差異(`onTrace` 讀取次數仍為 1,由既有之每鍵只讀一次案釘住).
  ⑤`src/checkOpt.mjs` 不再具名匯出 `errOpt`(原只供已刪之 `forwardOpt` 使用,改後僅檔內使用);預設匯出不變.

- 2026-12-17 canvas 升 3.2.5(排程第 1110 項,使用者已核准;`src/` 未動):R-CANVAS-VER-01 增規則 2「測試與夾具不寫死版本事實」;R-BIN-EXE-01 之清單成員描述由「45 個成員(44 個 dll)」改為「現為 46 個(45 個 dll),以清單為準」,成員之測試由檔數斷言改為不變式斷言;`unit-binManifest` 之 README 案增比對清單之網址、大小、檔數;新增 `test/tools/pinned.mjs`(單一來源).歷史紀錄(R-CANVAS-PLACE-01 之 3a 於 2026-12-14 量測之「首次放置 45 檔」、重試等待之算式「45 秒」)與各舊日期之變更紀錄保留原文.

- 2026-12-26 隨 wsemi 1.9.128(晚於 1.0.68;須同一次升級):①R-CANVAS-PLACE-01 之 2(`src/placeBins.mjs` 之 `hashOf`):`fsGetFileHash` 之 reject 自此為帶 `code` 之 Error,刪去自訊息文字取碼並重建 Error 之段,原樣上拋;②R-CANVAS-API-01 之 5a:允許集合擴大,`UNKNOWN`、`EOF`、`ENXIO`、`EOVERFLOW`、`E_ARG` 由無碼改為有碼(`test/unit-WCanvas.test.mjs` 之 `inSet`、`outSet` 同改).
- 2026-12-29(cv1779,晚於 1.0.70;依四份外審與主控裁示,有外顯變化,見 README〈Breaking changes〉):①R-CANVAS-PLACE-01 之 2:就位後對目標再核對一次才記為已驗證,記憶於不符或讀不到時刪除;②同條 3、3b:錯誤碼依失敗之步驟(原只看系統錯誤碼與目標是否存在,資料夾、來源、寫入之失敗亦會成為 `E_BIN_LOCKED`),`E_COPY` 訊息加原因與處置,來源讀不到附 `source`;③同條 5:加入之放置失敗而來源不同者再試,新增事件 `canvas-place-join`;④同條 7:暫存檔刪不掉送 `canvas-temp-kept`,下次執行時清除,原已知限制②之「不清理」作廢;⑤同條 8:暫存檔名不縮短之依據;⑥R-CANVAS-API-01 之 5:載入時丟出任何值皆 `E_CANVAS_LOAD`;⑦同條 6、6a、6b:原型被改之陣列拒收、業務鍵先讀、`debug` 與 `funLog` 轉傳、嚴格鍵先檢、純空白之 `cacheDir` 各平台一律拒收(新增 `src/readCacheDir.mjs`,`src/checkOpt.mjs` 改收 `opt` 並具名匯出 `errOpt` 供其共用).
- 2026-12-31(fh1951,晚於 1.0.71;依第五批外審與主控裁定):①R-CANVAS-PLACE-01 之 5:等候者與進行者之來源是否相同改以實際位置比對(原為字串比對,有外顯變化,見 README〈Breaking changes〉);②同條 2:補「記為已驗證」之條件(行為不變);③R-CANVAS-API-01 之 6b、新增 6c:`src/readCacheDir.mjs` 註明待移除,`env` 各值須為字串、`fetch` 之回傳本體須為 WHATWG `ReadableStream`(行為不變,只補文件).
- 2027-01-01(sc2072,晚於 1.0.73;依外審與主控裁定,有外顯變化,見 README〈Breaking changes〉):①R-CANVAS-API-01 新增 6d:相對路徑與環境變數於呼叫當下取定;②同條 6:無效而警告之鍵為四鍵;6b:移除 `src/readCacheDir.mjs`(行為不變);6c:`fetch` 之 `body` 為 `null` 者;③R-CANVAS-PLACE-01 之 3b:讀不到暫存檔之大小者為 `E_COPY`;7:`kept` 隨實際列表更新.
