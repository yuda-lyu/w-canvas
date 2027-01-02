# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-12-31 第五批外審發現之修正(fh1951)

- **比對兩個資料夾是否相同不用字串**:同一快取資料夾可由大小寫不同或經目錄連結給入;以 wsemi `fsRealPath` 取實際位置再比,Windows 另轉小寫,與鎖鍵之寫法一致.只在失敗時才需要比對,故放在失敗之分支內計算,正常路徑不多一次檔案存取.
- **「不記錄」之分支要另有案**:核對後判定要不要記為已驗證之條件,結果都是「已放妥」,只看回傳值分不出;以「下次呼叫有沒有重新計算雜湊」為斷言才分得出.
- **只收字串之環境變數**:給 `env` 物件者易寫成布林(`W_BIN_OFFLINE: true`),上游視為未設定而照常連網;屬上游之既有契約,本套件只寫明,不轉換.

## 2026-12-29 四份外審發現之修正(cv1779)

- **假環境找不到相依時,會往上找到真的**:測試與對拍腳本以「假套件根不放 `node_modules/canvas`」造「找不到 canvas」之情境,而假套件根在本套件之 `test/_tmp/` 或 `tmp/` 之下,`createRequire(…).resolve` 往上層尋找,找到本套件自己之 `node_modules/canvas`.對拍腳本因此把 4 個假檔寫進真的 canvas 資料夾(當下以清單逐檔移除,該夾原本不存在 `build/`,已回復).作法:此類情境於**整個**非同步期間改掉模組解析(`test/unit-WCanvas.test.mjs` 之 `withoutCanvas`),並於 `after` 斷言本套件之 `node_modules/canvas/build/Release` 前後相同(`ownCanvas`).
- **只包住同步段之替身會因實作加一個 `await` 而失效**:原 `E_CANVAS_MISSING` 案只在呼叫之同步段改掉模組解析,呼叫一返回即還原;入口多了一次 `await`(嚴格鍵先檢)後,解析發生在還原之後.替身之有效期須涵蓋到 Promise 結束.
- **以空選取借用上游之引數檢查**:wsemi `fsEnsureBins` 之 `names: []` 會做完全部引數檢查,而不讀快取、不連網、不建立資料夾(以記錄檔案與網路呼叫之替身實測);要「先檢查、後執行」時借它即可,不必另寫一套判準.環境變數之檢查以 `env: {}` 排除.
- **長路徑之限制不在複製**:在未開啟長路徑支援之 Windows 11 實測,Node 之 `copyFile`、`rename` 對 236~626 字元之目標皆成功,`require` 於 242、257、312 字元之 `canvas.node` 亦載入成功;真正會失敗者為取得步驟以外部 `tar` 解壓時之工作目錄(子行程之工作目錄達 259 字元即無法啟動).快取資料夾 210 字元以內正常,240 字元時失敗.故不縮短暫存檔名(縮短後認不出是本套件所建,無法安全清理).
- **Windows 檔名不分大小寫**:以 `…0123abcd.tmp`(應清除)與 `…0123ABCD.tmp`(應保留)並列驗證樣式之大小寫,兩者其實是同一檔.此類夾具之名稱須不分大小寫亦相異.
- **「依加入先後」之案須逐一加入**:三個呼叫同時起跑時加入之先後不固定,斷言「第二個失敗、第三個成功」偶發不符(先加入者先試).改為前一個送出 `canvas-place-join` 之後才呼叫下一個.
- **`WCanvas.ensureBins` 之 opt 判定須先於自己之讀取**:外審只指出 `WCanvas` 一側接受原型被改之陣列;修正時 `readCacheDir` 先讀了 `cacheDir` 才由上游拒收,以「不讀任何鍵」之案抓到.兩入口同一案逐項比對(錯誤碼、訊息、讀取次數),不只比錯誤碼.
- **本機快取之版本先核對再引用**:`bin-cache/` 內為 3.2.3 之檔(45 個),不是現行清單 3.2.5(46 個);`api-WCanvas` 首案須自 GitHub 下載,禁止下載之輪次無法跑.替代: 取版控歷史中 3.2.3 之清單與此快取建隔離副本,跑首案以外之 11 案(真實之 DLL 鎖、載入與出圖).
- **測試檔自訂之時限會蓋過命令列**:`test/unit-WCanvas.test.mjs` 以 `this.timeout(180000)` 自訂時限,故以命令列縮短時限無效;使重試永不停止之變異等不到紅案,只會以整個行程逾時收場.要確認有案抓得到,於副本把該時限改為數秒並加 `--exit` 單跑該案.放置類之案排在檔案最後,只驗 `src/placeBins.mjs` 時先以 `--grep placeBins` 縮小範圍,存活者再以全部案定案.

## 2026-12-15 改接 wsemi 既有函數第二批(cv1221b;承前一位 agent 之半成品)

- **接手半成品**:前一位 agent 因額度用盡而中止,工作樹之改動是半成品;先以 `git diff` 與新增檔逐項讀完、確認屬實,再沿用接續,不重做、不還原.本輪只改正兩處:`src/checkOpt.mjs` 留下之孤兒匯出 `errOpt`(已無使用者)、`test/unit-WCanvas.test.mjs` 之舊註解(仍稱 `checkOpt` 為兩入口唯一之判定).
- **`callerOpt` 之語意**(wsemi ≥ 1.9.114;`fsEnsureBins` 之 JSDoc 為準):自有字串鍵(含不可列舉者)併入,存取器以呼叫端之 opt 為 `this`、每鍵讀一次;`pkgRoot`、`floatingManifestUrl`、`callerOpt` 與模組注入鍵 `path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 九鍵不讀不採用;非一般物件或不可讀之 opt 為 `E_ARG`、`step: 'argument'`、訊息固定 `invalid opt: must be a readable object`(無前綴、無 `cause`).故 `src/ensureBins.mjs` 一行即可,`forwardOpt` 與 `notForwarded` 皆不需要;兩入口之 opt 判定現為兩條路徑(`WCanvas` 經 `checkOpt`,`WCanvas.ensureBins` 經 `callerOpt`),以兩入口 × 12 形式之矩陣釘住結果相同,不以「共用同一函數」為前提.
- **`getDiagBriefErr` 之允許代碼集合以實跑核對,不以讀碼推論**:`codes` 選項只收具名集合(`sqlstate`、`sqlite`、`mysql`、`mssql`、`mongo`、`mongoServer`、`lmdb`、`level`),使用端無法補單一代碼;其系統集合不含 libuv 之 `UNKNOWN`、`EOF`、`ENXIO`、`EOVERFLOW`、`ESTALE`、`ENETRESET`、`EDQUOT`,Node 之 `ERR_REQUIRE_ESM` 等 7 個載入類代碼亦不在(逐項表見規則帳本 R-CANVAS-API-01 之 5a).核對之作法:以真實觸發之錯誤(ENOENT/EEXIST/ENOTDIR/EPERM、NUL 路徑、`MODULE_NOT_FOUND`、`ERR_DLOPEN_FAILED`、語法錯誤、模組拋出)先比改前改後逐位,再以合成代碼補全集;自有 `E_*` 不會經過它(`placeBins` 之 try 區塊只丟檔案系統錯誤與 `E_HASH_MISMATCH`,後者於建 `cause` 前即重丟).
- **`getErrorMessage` 之邊界**:`null`、`undefined` 為 `''`(原為字串 `'null'`、`'undefined'`);`{ message: 5 }` 為 `'5'`(原 `'[object Object]'`);`{}` 為 `'{}'`(原 `'[object Object]'`);`message` 存取器拋錯之 Error 為 `'[object Error]'`、已撤銷之 Proxy 為 `''`(原皆為 `'unreadable error'`).後二者以專案測試釘住(不拋、不洩漏).
- **`rd.int`／`rd.num` 之簽章**為 `(key, def, spec, desc)`,`spec` 為 `{ min, max }`,有效之數字字串轉為數值;超出範圍或非預期者取 `def`,`debug: true` 時警告一次(同一標籤與鍵每個行程一次,測試先 `getOptReader.resetWarned()`).警告文字之各引數(標籤、範圍描述、預設值描述)只在 `debug` 時可見,不釘住即為機械變異之存活區(本輪首次變異 8 項存活全在此,補 1 案後 7 項轉為被殺,餘 `rd('trace', null, …)` 之預設值 `null`→`undefined` 為等價,因 `trace` 只經 `if (trace)` 使用).
- **重試上限之算法**:單檔重試之總等待為 `delayMs`×(1+2+…+(`attempts`−1));上限 `attempts` 10、`delayMs` 1000 為 1000×45=45 秒,預設 5 與 100 為 1 秒.原測試以 `delayMs: 1234` 驗「等待 1234、2468」,超出新上限而取預設,改為 487(487、974).
- **修前紅用鏡像根**:`tmp/<案名>/mirror` 只複製檔案(改前之 `src/` + 現行測試與設定),以該夾為工作目錄跑 mocha;因無 `.git` 與 `node_modules/canvas/package.json`,有 3 案人為失敗(兩案查 `sgud/` 之 git 追蹤、一案查 canvas 套件),改前改後皆有,計紅燈時扣除.另備 `src/` 為現況之對照鏡像,證明這 3 案與改動無關.
- **`mutcheck --rerun` 之 `--out` 須為新夾**(同前次夾則 `輸出夾非空`、離開碼 1);測試只取 `--test-files` 指定者,`--default-fns rd:1,int:1,num:1` 讓 `getOptReader` 之讀取函數之預設值位置被變異.

## 2026-12-14 第二筆:opt 拒收、自組錯誤訊息不帶路徑、`isFile` 改 `fsIsFile`(wc896b)

- **〔2026-12-15 部分已被取代:`WCanvas.ensureBins` 之轉傳與 `src/errCause.mjs` 已刪,見上節;下列第 7、8、10 筆僅存歷史脈絡〕**
- **兩個入口之 opt 判定只寫一處**:`src/checkOpt.mjs` 之 `checkOpt(rd)` 以 `rd.opt === 'invalid' || 'unreadable'` 判定並丟 `E_ARG`,`WCanvas`(經 `readOpt`)與 `WCanvas.ensureBins` 各自 `getOptReader` 後呼叫同一個;測試以「兩入口 × 12 種非一般物件」矩陣驗,不各寫一份斷言.`getOptReader` 之 `rd.opt` 只有 `absent`/`object`/`invalid`/`unreadable` 四值,建構時不讀任何鍵,故拒收前零讀取(類別實例上之 `offline` 存取器計數為 0 可證).
- **`ensureBins` 要寫成 `async function` 才得 rejection**:改前為同步函數(回 `fsEnsureBins` 之 Promise),opt 檢測改為同步丟錯會使 `WCanvas.ensureBins(5)` 同步拋出而非 reject;改為 `async` 後兩入口形狀一致.轉傳依 w-scan-stress 範本:`Reflect.ownKeys` 逐鍵複製描述子,存取器改為 `get.call(opt)`(以呼叫端之 opt 為 `this`),不用展開(`{ ...opt }` 對存取器亦以 opt 為 `this`,但會漏掉不可列舉者且不排除 `floatingManifestUrl` 之讀取——範本於迴圈內 `continue` 跳過,不讀其值).
- **`fetch` 不屬回呼型**:`fetch` 為安全相關之注入點(dspec §10.5),給了而非函數須拒收;改為與 `offline` 等同列於「原樣轉傳、讀取拋錯 `E_ARG`」之鍵,`onProgress`/`onTrace` 才是 K3 之回呼型(視為未給).原測試中以 `fetch: 'x'` 湊「非函數視為未給」者需改用 `onProgress`/`onTrace`.
- **自組錯誤訊息改結構欄位**:訊息只留錯誤碼、組內相對路徑 `f.path`、版本號、平台與處置建議;絕對路徑、sha256、原生 `message` 改為 `dir`、`detail`、`source`、`expected`、`actual`、`target`;`cause` 改為不含路徑之固定詞彙(`src/errCause.mjs`;wsemi 之同功能函數在 `_fsErrMsg`,屬內部模組,依 L0e 不匯入,故自備最小版).`E_CANVAS_LOAD` 括號內之 code 須過 `^[A-Za-z0-9_]{1,64}$`(否則 `error`),但 `canvas-load` 事件之 `code` 欄位依裁示不變(仍為原錯誤之 code),兩者故意不同.
- **測試以 `leaksOf` 掃訊息**:夾具根(含 `/`、`\` 兩種分隔)、磁碟機代號路徑(`[A-Za-z]:[\\/]`)與 64 位十六進位三類,命中只回種類不回值;每個自組錯誤之測試各加一次,並另斷言結構欄位可取得,避免只刪訊息而資訊遺失.
- **`isFile` 改 `fsIsFile(fp, { followLink: true })` 無外顯差異**:兩者於一般檔、連結指向一般檔、資料夾、懸空連結、不存在皆同結果,故無「修前紅」之行為案;修前紅證據為結構守門(去除註解後以識別字比對 `fs` 匯入與 `statSync`,附盲點自測),行為案(以 `fs.lstatSync` 替身令連結被當連結、`statSync` 替身令懸空)用來殺「`followLink` 改 false」之變異.替身須在 `finally` 還原,且只對指定路徑生效.
- **測試檔內寫字元碼用 `String.fromCharCode`**:Write/Edit 會把參數中之 `\uXXXX` 先解碼成字元,測試要放 NUL 或非 ASCII 字元時,以 `String.fromCharCode(0)`、`String.fromCharCode(201)` 組出,不寫 `\u0000`.
- **變異檢查之基準**:工作樹含前一輪未提交之改動時,`mutcheck` 預設以 `HEAD` 為基準會把前輪之改動行一併變異(本輪 276 候選中只有 157 屬本輪);以 `--at <檔:行>` 縮到本輪之改動行,並於跑期間不改 `src/` 與所選測試檔(只改 README、sgud 無妨,工具只比雜湊).`mocha --reporter json` 不印摘要行,`quiet-run` 會警告「未見測試摘要行」,以報告檔之 `stats` 判讀.

## 2026-12-14 改用 wsemi 既有函數(getOptReader、genErr、delay、fsGetFileHash、fsReadJson 等)

- **getOptReader 之警告去重表是 wsemi 行程內共用**(上限 256,鍵為 tag+key):同一 mocha 檔內多案對同一鍵警告時,後案收不到;凡斷言警告之案先 `getOptReader.resetWarned()`(`test/unit-WCanvas.test.mjs` 之 `reading by getOptReader` 於 `beforeEach` 重設).警告斷言須用固定詞彙全文,並斷言不含傳入之值.
- **getOptReader 之 `rd.funLog` 只在 `debug === true` 且為函數時有值**:funLog 給了而非函數時 getOptReader 不警告,須自行 `rd.warn('funLog', 'a function', 'console.warn')`(出口因 funLog 非函數而落到 console.warn).轉傳型非回呼鍵以 `rd.status(k)`(`absent`/`given`/`unreadable`)+`rd.read(k)` 取原值,`unreadable` 自丟 `E_ARG`;回呼型以 `rd(k, null, isfun, 'a function', '(not set)')`.
- **fsGetFileHash 之 reject 是字串**(wsemi 1.9.128 起改為帶 `code` 之 Error,不必再取碼;以下為之前之作法)(`operation failed (code EIO)`,不含路徑),依 `err.code` 判斷占用類之處須自字串取碼並丟帶 `code` 之 Error(`placeBins.mjs` 之 `hashOf`);測試以替換 `fs.createReadStream`(僅對 `.tmp` 路徑回傳會 destroy 之 Readable)模擬讀取失敗,wsemi 與本套件共用同一 `fs` 物件故可行.
- **genErr 之 `code` 最後設定、`cause` 為自有不可列舉**:`Object.keys(err)` 之順序與內容變動(舊版 `code` 在前、`cause` 可列舉);錯誤形狀之測試以 `Object.getOwnPropertyDescriptor`/`propertyIsEnumerable` 斷言,不以 `deepStrictEqual(err, …)`.
- **以記錄計時器取代 `sleep` 斷言重試**:測試把 `globalThis.setTimeout` 暫換為只記錄毫秒數且改為 0 毫秒觸發,即可斷言 `delayMs`×n 之序列([100,200,300,400])而不真等;`delay` 經全域 `setTimeout`(wsemi 之 `pmRetry` 內部亦經 `delay`).持續回 EBUSY 之更名以暫換 `fs.promises.rename` 達成(不碰載入中之 canvas).
- **修前紅之鏡像根**:於 `./tmp/<案名>/mirror-old/` 放改前之 `src/`(自動複本)+現行 `test/`(含 `tools/`)+`bin/manifest.json`+`package.json`,以該夾為工作目錄跑 mocha(測試以 `process.cwd()` 找 repo、以 `../src` 找被測物);裸名匯入經向上解析落到本 repo 之 `node_modules`,不建目錄連結.
- **量「同步阻塞」不能只看 `monitorEventLoopDelay`**(同步段結束後才記一筆,看不出段內阻塞),改以 `setInterval(5ms)` 記錄最大間隔:wsemi `fsCopyFileSafe` 首次放置 45 檔約 130ms 全程阻塞、占用重試約 530ms 全程阻塞,自寫之非同步版最長間隔約 18ms(見規則帳本 R-CANVAS-PLACE-01 之 3a).
- **Node 之 `require.resolve('canvas/package.json')` 先拒收非物件之 package.json**(`ERR_INVALID_PACKAGE_CONFIG`:無法解析、空檔、`null`、陣列、數字、字串皆然,Node v24.22.1 實測;`{}` 則通過):`resolveCanvas` 之「讀得非物件」分支只在「解析之後,`fsReadJson` 讀取時內容不同」(被換掉、截斷、讀取失敗)才走到;測試以暫換 `fs.readFileSync`(只對該路徑,wsemi 與本套件共用同一 `fs` 物件)模擬,只改檔案內容會被 Node 先攔下而測不到該分支.
- **變異存活之補法**: 訊息模板之插值(`${…}`)變異須以逐字全文斷言殺——只斷言 `includes` 片段會漏掉同值出現多次者(如版本號在訊息中出現兩次);刪 `await`(等待後才重試)之變異須以「計時器由測試手動放行」之案殺:只攔截本案專用之毫秒值,斷言放行前更名次數不增;立即觸發之記錄計時器殺不了此類.補案後以 `mutcheck --rerun <前次輸出夾> --status survived` 只重跑存活者(約 1.5 分),結案前仍整體重跑一次.

## 2026-12-01 `opt.cacheDir: ''` 改依規格拒收(cv806b)

- 同日前一輪曾把 `WCanvas(opt)` 之 `cacheDir: ''` 改為「視為未給、不轉傳」,與 dspec〈輸入參數之檢測機制〉「寫入目標之路徑 opt 給了而無效(含空字串)即拒,會寫入之快取夾亦屬之」衝突,且使 `WCanvas` 與直通 wsemi 之 `WCanvas.ensureBins` 不一致,本輪撤回.轉傳給 wsemi 之鍵,其無效值之處置以 wsemi 與 dspec 為準,本套件不在轉傳迴圈內另做轉換;改轉傳語意前先查 dspec 對該鍵之分類(安全相關、寫入目標等 K3 之例外).
- 驗「於入口即拒、不連網」:假檔案組之測試以 `offline: false` 呼叫,斷言 fetch 守門之紀錄(`fetched`)與本機假伺服器之請求(`hits`)皆為空、預設位置之 `bin-cache/` 與 `W_BIN_CACHE` 之資料夾皆未建立;修前版本(未拒收)於同一案會向本機假伺服器取得(不連外網),故可安全跑出修前紅.

## 2026-11-18 離線缺檔訊息改結構欄位(eb1)

- wsemi 1.9.64 起檔案組之 `E_OFFLINE_MISSING` 訊息不帶值(V20,連成員檔名亦不列):原案以訊息驗「應放之組資料夾」「缺之檔名與 sha256」,改驗 `err.missing[0]`——`cachePath`＝組資料夾、`bundle.files[]` 逐成員(與清單比對 path、sha256、size,全部 `missing: true`,`cachePath` 為組資料夾下各成員路徑)、`bundle.archives[0].archive`(壓縮檔之名稱、sha256、大小、網址);未設鏡像時 `mirrorPath` 為 `null`,另以設了空鏡像之假檔案組案驗鏡像位置.真 45 檔案在子行程執行,子行程之 `missing` 投影(`test/tools/childWCanvas.mjs`)原只取頂層欄位,須補 `bundle`.

## 2026-11-01 建立本套件(w-canvas 1.0.0)時之經驗

- **官方預建檔之取得**: GitHub release API(`GET /repos/Automattic/node-canvas/releases/tags/v<版>`)之 `assets[].digest`(`sha256:<64>`)與 `size` 可核對官方資產,`toolg/genBinManifest.mjs` 即用它(規格 M3);官方 `win32-x64` 資產內 49 項,執行所需為 `build/Release/canvas.node` 與 44 個 dll 共 45 項,另 4 個建置中繼檔(`binding.sln`、`canvas.vcxproj`、`.filters`、`config.gypi`)不列入.prebuild-install 預設檔名含 `unknown`(`…-win32-unknown-x64`)者 404,實際資產名為 `…-win32-x64.tar.gz`.〔上列檔數為 3.2.3 之資產;3.2.5 之執行所需為 `canvas.node` 與 45 個 dll 共 46 項,較 3.2.3 多 `libz-1.dll`,檔數隨版本而變,以 `bin/manifest.json` 為準,見下 2026-12-17 筆.〕
- **wsemi `fsEnsureBins` 對檔案組之回傳**(1.9.38): 結果 `{ canvas: <組資料夾> }`,不可列舉屬性 `bundles.canvas.files[組內路徑]` 為各檔絕對路徑、`entries.canvas.archives[].extract.files[]` 為各檔 `{ path, sha256, size }`(本次採用之清單項,放置步驟即以它為雜湊來源)、`manifest.version` 為清單頂層 version;事件 `publish` 之 result 為 `placed`/`replaced`/`exists`.快取位置: 選項 `cacheDir=X` → `X/<組識別>/…`;環境變數 `W_BIN_CACHE=X` → `X/<套件名>/<組識別>/…`(此即鏡像結構,故 `W_BIN_CACHE` 之資料夾可直接作 `W_BIN_MIRROR`).手備鏡像放壓縮檔: `<鏡像>/<套件名>/<壓縮檔 sha256>/<檔名>`(有測試).
- **Windows 之 DLL 鎖(實測)**: 已被行程載入之 `canvas.node` 以 `rename` 覆蓋回報 `EPERM`(真實案:`api-WCanvas` 之 E_BIN_LOCKED 案,持有者結束後即可覆蓋);唯讀屬性之檔 `rename` 覆蓋亦回報 `EPERM`,單元測試以此模擬(`fs.chmodSync(fp, 0o444)`).Windows 下載入過 canvas 之行程不結束,`test/_tmp` 內該假套件根就刪不掉,故真實載入者一律在子行程,持有者以 `release()` 關 stdin 結束.
- **ESM 載入 CommonJS 失敗不重試(實測 Node 24)**: `import(fileUrl)` 載入執行時拋錯之 CJS 檔,修正(補上缺檔)後再 `import()` 同一網址仍得同一個失敗;`require` 則失敗時自模組快取移除、可重試.故 `WCanvas` 以 `createRequire` 載入 canvas(使用者原案寫 `import('canvas')`,此為有意偏離,見規則帳本 R-CANVAS-API-01 第 3 點).
- **子行程與 stdin**: 父行程以管線開著 stdin、子行程只 `process.stdin.pause()` 並不會使其結束(3 行程同時首次呼叫案曾逾時 170 秒);收到放行訊號後須 `process.stdin.destroy()`.以 READY/HOLD 輸出行與 `go()`/`release()` 做事件閘門,不以等待毫秒同步(`test/tools/child.mjs`).
- **測試夾具**: 假套件根(複製 `src/`、清單、`node_modules/canvas`)建在 `test/_tmp/<案名>-<序>/`,位於 repo 之下,裸引入(wsemi、canvas)沿用 repo 之 `node_modules`,不需連接點;真 canvas 之 JS 僅約 500 KB(不含 `build/`)可複製.「canvas 找不到」無法在 repo 之下造出(上層 `node_modules` 會找到),以暫時攔截 `Module._resolveFilename` 模擬(呼叫之同步段即解析,隨即還原).單獨以 `--grep` 跑依賴官方資產快取之 api 案時,由 `ensureSeed()` 連網預取一次.本機環境變數 `W_BIN_*` 可能影響結果,測試一律明給 `cacheDir`/`mirror`/`offline` 或於子行程明設(`undefined` 為自繼承環境移除).
- **建置腳本之測試與 external 之等價變異(2026-11-02)**: 驗建置一律把 `src/`、`toolg/gDistRollup.mjs`、`package.json` 複製到 `test/_tmp/dist/<名>/`,以 `spawnSync` 指定 cwd 執行 `toolg/gDistRollup.mjs`(標準寫法 `'./src'`、`'./dist'` 相對 cwd),再驗該副本之 dist;副本在 repo 之下,裸引入沿用 repo 之 `node_modules`.w-package-tools 1.1.21 之 `rollupFiles` 對 Node 內建模組即使不列 external 也自動外部化:globals/external 刪 `crypto`、`child_process`、`module`、改 `external: []`、`runin` 改 `'browser'` 皆產出與原本逐位元組相同之 dist(等價變異,dist 驗不到也不必驗);名稱含 `/` 之內建(`stream/promises`)被刪則 UMD 全域名變 `promises`,全域名改寫(如 `'crypto': 'cryptoX'`)則全域分支變 `e.cryptoX`,dist 皆改變,故 external 之斷言對 dist 之 `require`、AMD `define`、全域變數三分支逐一驗.sourcemap 之 `sources` 為相對路徑(`../node_modules/…`),副本位置較深則層數不同,比對 dist 位元組須於套件根實跑.
- **npm 包檢查之口徑(2026-11-02)**: `npm pack --dry-run --json` 之 `info.size` 是整包 tarball 大小(含 `docs/` 1.4MB、`test/`、`toolg/`、`sgud/`,本套件約 1.09MB),不是執行期大小;逐檔 `files[].size` 才是各檔未壓縮大小,執行期門檻以 `src/`、`dist/`、`bin/` 之逐檔 `size` 加總(本套件 244103 位元組).npm 12 輸出為以套件名為鍵之物件、舊版為陣列,取法 `Array.isArray(r) ? r[0] : Object.values(r)[0]`.npm 在有 `.npmignore` 時不讀 `.gitignore`,故 `.npmignore` 須自行抄錄;未被忽略之未追蹤檔(誘餌 `.dll`、`.exe`)仍會入包,因此變異證明可在 `src/`、`dist/`、`docs/` 放誘餌檔、或暫時增刪 `.npmignore` 列(單一腳本 `try/finally` 還原並比對 sha256,一次排一個測試鎖).
- **變異證明之作法**: 於 `tmp/wcanvas/mut/<編號>/` 複製 `src/test/bin/toolg` 並套用單一字串替換,以 mocha 跑指定測試檔(副本在 repo 之下,裸引入沿用 repo 之 `node_modules`),不改 repo 之 src;設定類(`.npmignore`、`gDistRollup.mjs`、清單雜湊)以暫時編輯 + 還原後比對 sha256.單組清單下 `names: 'canvas'` 為等價變異(存活),日後清單多組時才有作用.

## 2026-12-17 canvas 升 3.2.5 時之經驗

- **升 canvas 而測試與 README 寫死版本事實則一升即紅**: 主控只改 `package.json`、`bin/manifest.json` 後,全套 92 綠 10 紅,10 案全因測試與文件寫死 3.2.3 之事實(檔數 45、壓縮檔名、`placed` 之 total、README 之釘選版本).改法:版本相關之值一律取自 `package.json` 之 `dependencies.canvas` 與 `bin/manifest.json`(單一來源 `test/tools/pinned.mjs`),假檔案組(`fakeBundle.mjs`)與假 canvas(`fakePkg.mjs`)之版本預設亦取釘選版本;案名不含數字(案名內之數字也是寫死).升版後不改測試而全套仍綠即其實證.
- **檔數斷言改不變式,不改成「清單長度＝清單長度」之循環驗證**: 「清單只列執行需要之檔」之案不再斷言檔數,改斷言每檔皆在 `build/Release`、`canvas.node` 恰一個、其餘皆 dll、不分大小寫不重複、不含建置中繼檔、清單 `version`＝釘選版本、壓縮檔網址之版本標籤與檔名含該版本;「此組足以執行」由 `api-WCanvas` 以真實預建檔實際載入 canvas 並出圖證明.下游斷言(`placed` 之 total、離線缺檔之 `bundle.files` 長度)以清單之成員數為期望,並比對逐成員之路徑.
- **README 之事實也要有案守**: 原 README 案只比對釘選版本,故升版後 README 之網址、dll 數、檔數、壓縮檔大小仍為舊值而無案紅;改為比對清單(網址、`size` 之千分位寫法、`<dll 數> 個 dll,共 <檔數> 個檔`、各處之檔數),README 之寫法一改,案須同步.
- **新斷言之鑑別力實證(2026-12-17)**: 在 `tmp/<案名>/mut/` 複本(只含 `src/`、`package.json`、`bin/manifest.json`、`README.md`、`test/unit-binManifest.test.mjs`、`test/tools/pinned.mjs`,無 `node_modules`,模組自上層 repo 解析)植入 17 項缺陷後只跑清單不變式、釘選與 README 三案:清單加 `binding.sln`／`canvas.vcxproj.filters`／`config.gypi`、加大小寫相異之重複 dll、加第二個 `.node`、加非 dll 檔、刪 `canvas.node`、檔在 `build/Release` 之外、清單 `version` 不同、網址版本標籤不同、網址檔名不同、README 之檔數／dll 數／大小／網址版本／釘選版本為舊值、`package.json` 釘選版本與清單不同,皆至少一案轉紅,未植入者全綠.

## 2027-01-01 外審與盤查發現之修正(sc2072)

- **「先檢再正式呼叫」之間隔會使設定延後讀取**:先以空選取呼叫上游做引數檢查,其 `await` 使正式之呼叫於本函數返回後才執行,上游雖於自己之呼叫當下讀完工作目錄與環境變數,對使用端而言已是「稍後」.凡入口之前段有等待者,交給下游之相對路徑與環境變數須於第一個等待之前取定.
- **先轉絕對再檢測會放行不合之值**:含孤立代理碼元之段與 `..` 相消後即看不出.順序為先檢測,不合者原樣交給下游拒收,合者才轉.網址亦不可轉(去首尾空白後才判得出).
- **下游怎麼判先實跑再寫成期望值**:原以為 `con/../x` 會被拒收而寫成「原樣交出」之案,實際上游先消去 `..` 才判名稱,前後皆接受.以一張表列出各寫法之「檢測結果、原值交下游、轉絕對後交下游」三欄,才知道哪些值真的會因先轉而改變.
- **環境變數之快照是一般物件,鍵分大小寫**:`{ ...process.env }` 在 Windows 失去不分大小寫之特性;由 Git Bash 啟動者名稱為 `SYSTEMROOT`,由其他程式啟動者為 `SystemRoot`.要改寫之鍵自 `process.env` 讀取後以標準名稱寫入;測試比對快照時不得寫死大小寫,否則換一種啟動方式即紅.
- **讀不到不等於不符**:取屬性失敗而以 `null` 帶入比較,會把「讀不到」報成「內容不符」.失敗與不符之處置不同(重試或改設定,對上換來源)者,讀取之失敗須自己拋出.
- **以檔名記住待清理之檔者,須隨實際列表更新**:他人已清掉而紀錄仍在時,其後同名之檔會被當成自己之殘留而刪除.
- **移除只做轉接之檔之前,先以同一批輸入對拍**:以有效值、各種無效值、讀取拋錯、多餘之鍵共 63 種 `opt` 比對錯誤碼、訊息與讀取次數,再以植入一處差異之版本確認工具驗得出.

## 2027-01-02 無效行程編號、改用共用函數

- **判定函數對無效輸入回 `false`,用在「不成立即刪」之站點等於放行**:`isPidAlive` 對 0、小數、超過上限之編號皆回 `false`,看似「行程已不存在」.刪除之前先確認輸入在有效範圍內,無從判斷者保留;測試含上限值本身(有效,刪)與上限加 1(保留).
- **把自寫重試換成共用函數時,`catch` 內讀 `err.code` 之各處一併看**:自寫迴圈對以 `null` 拒絕者會在讀 `code` 時自己拋出 `TypeError`,恰好使外層仍得到一個錯誤物件;換用後 `null` 原樣傳出,外層再讀 `err.code` 即拋出沒有代碼之錯誤.改用 `err?.code` 並補以 `null`、`undefined`、字串拒絕之案.
- **逐字元折疊與整串轉小寫之差只在字尾之 `Σ` 與轉後變長之字元**:造案須令該資料夾尚不存在,已存在者取得實際位置後寫法一致.
- **升 wsemi 後先跑一次全套再動工**:釘住「不在允許集合內之錯誤碼」之案隨 wsemi 擴大集合而轉紅,與本輪改動無關;先分清,才不會誤以為是自己改壞.集合外之例改用不存在之代碼(如 `ERR_WEIRD`),不用真實之代碼.
