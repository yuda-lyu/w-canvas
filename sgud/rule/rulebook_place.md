# 規則帳本:放置步驟

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

## R-CANVAS-PLACE-01 放置步驟:把檔案組複製到 canvas 套件之 build/Release(單一擁有者 `src/placeBins.mjs`)

- 依據: canvas 之 `lib/bindings.js` 寫死 `require('../build/Release/canvas.node')`,只從 canvas 套件目錄載入;Windows 下 Node 載入 `.node` 時同資料夾之 dll 可被找到.建議檔 `建議新增w-canvas.md` 之 2(b)①.
- 規則:
  1. 目標為 `<canvas 套件資料夾>/<清單路徑>`(`build/Release/<檔>`),canvas 套件資料夾為 `require.resolve('canvas/package.json')` 所在(以 `src/WCanvas.mjs` 為基準,與載入者同一資料夾:載入用 `require(該資料夾之 index.js 之絕對路徑)`,見 R-CANVAS-API-01 第 3 點).
  2. 每檔: 目標為一般檔案(非連結)且大小與 SHA-256 皆符合者略過(本行程內以檔案識別〔dev、ino、大小、mtime、ctime〕+ sha256 記憶,識別未變不重複雜湊);否則 `copyFile`(`COPYFILE_EXCL`)到同資料夾之 `<目標>.<pid>-<亂數>.tmp`,**驗證該暫存檔(即將發布者)之大小與 SHA-256**(雜湊經 wsemi `fsGetFileHash`;其 reject 為帶 `code` 之 Error〔wsemi 1.9.128 起;訊息為固定詞彙 `operation failed (code X)`〕,原樣上拋,供第 3 點判斷占用類,不自訊息文字取碼),再 `rename` 覆蓋(原子,不讀到半檔),**就位後對目標再核對一次(一般檔案、大小、SHA-256)才記為已驗證**:不符 → `E_HASH_MISMATCH`(附 `target`、`expected`、`actual`,無 `source`),讀不到 → 依第 3 點之次數與間隔重試占用類錯誤後 `E_COPY`,兩者皆不記錄,下次呼叫即修復.記為已驗證之條件為內容相符,且計算雜湊前後之檔案識別相同:核對只證明計算當時之內容,其後之替換任何時點都可能發生,故計算期間識別已改變(或已不存在)者本次仍為已放妥而不記錄,下次呼叫重新核對.記憶於目標不存在、非一般檔案、大小或雜湊不符、讀不到時一併刪除(不設容量上限:鍵為目標路徑,數目以清單檔數為限).失敗時刪除暫存檔(見第 7 點).
  3. `rename` 回報 EPERM/EBUSY/EACCES 時重試(`retryBusy`,以 wsemi `pmRetry` 為之而不自寫迴圈;`attempts` 預設 5 次、`delayMs` 預設 100,第 n 次失敗後等待 `delayMs`×n 毫秒;`attempts` 須為 1~10 之整數、`delayMs` 須為 0~1000 之有效數字,數字字串亦收〔轉為數值〕,超出範圍(含小數、負數、`Infinity`、近乎無限之值)取預設,不重試到天荒地老:單一檔重試之總等待為 `delayMs`×(1+2+…+(`attempts`-1)),上限為 1000×(1+2+…+9)=45000 毫秒(45 秒),足以涵蓋防毒掃描新檔等暫態占用,占用者為長期載入之 DLL 時最久 45 秒後即 `E_BIN_LOCKED`,預設為 100×(1+2+3+4)=1000 毫秒;`opt` 經 wsemi `getOptReader` 讀取(`null`／`undefined` 視為未給,非一般物件視為未給,只讀自有屬性,每鍵 `trace`、`attempts`、`delayMs` 只讀一次,讀取拋錯視為未給;`opt.debug` 恰為 `true` 時,三鍵給了而非預期者各警告一次〔交 `opt.funLog`,未給則 `console.warn`;訊息為 `[w-canvas placeBins] invalid opt.<鍵>: must be <可接受之範圍>, using default <預設值>`,含範圍上限 10 與 1000,不含傳入之值〕);`placeBins` 為內部函數,只由 `src/WCanvas.mjs` 呼叫且只傳 `{ trace }`,未經公開入口,不列於 README);重試後仍被拒:若目標此時已相符(他程序剛放妥並載入)視為成功(`exists`);否則目標存在且不是資料夾 → `E_BIN_LOCKED`(訊息寫明組內相對路徑、錯誤碼〔限 `EPERM`/`EBUSY`/`EACCES`〕、原因〔被其他程序載入之 DLL 鎖,或唯讀〕、處置〔結束載入 canvas 之行程〕);其餘依 3b 之對照表 → `E_COPY`(訊息含組內相對路徑、該步驟之原因與處置,以及錯誤碼〔須在 wsemi `getDiagBriefErr` 之允許集合內(系統錯誤名與 Node 內部代碼),否則 `error`;見 R-CANVAS-API-01 之 5a〕).暫存檔驗證不符 → `E_HASH_MISMATCH`(訊息只含組內相對路徑).**訊息不帶絕對路徑、sha256 與原生錯誤之 `message`(dspec〈輸入參數之檢測機制〉V20,2026-12-14 裁示 B 折衷)**,這些改在結構欄位:`E_BIN_LOCKED` 之 `target` 與 `expected`(`{ sha256, size }`)、`E_COPY` 之 `target`(來源讀不到時另附 `source`)、`E_HASH_MISMATCH` 之 `source`(來源檔絕對路徑;就位後不符者改為 `target`)、`expected` 與 `actual`(皆 `{ sha256, size }`);`cause` 一律經 wsemi `getDiagBriefErr(err, { format: 'error' })` 為不含路徑之固定詞彙 Error(`operation failed`,code 在其允許集合內者為 `operation failed (code X)` 並帶 `code`,與 wsemi `fsEnsureBins` 同一來源;原自寫之 `src/errCause.mjs` 已刪).三者皆為 `step: 'place'` 並帶 `file`(`E_BIN_LOCKED`、`E_COPY` 另帶 `target` 與 `cause`),經 wsemi `genErr` 產生(`code` 與附加欄位為自有可列舉,`cause` 為自有不可列舉).
  3a. 不改用 wsemi `fsCopyFileSafe` 之理由(2026-12-14 評估):該函數為同步(以 `Atomics.wait` 等待重試),首次放置 45 檔(約 36MB)時事件迴圈被阻塞約 130ms、占用重試期間阻塞約 530ms(現行實作最長單次阻塞約 18ms,重試期間迴圈不阻塞);重試間隔固定為第 n 次重試前 50ms×n 而不可設為本套件之 `delayMs`×n;失敗僅回 `operation failed (code X)` 而無 `cause`,驗證失敗回字串,目標為資料夾時另得 `invalid fpTar`,`E_BIN_LOCKED`/`E_COPY` 之 `step/file/target/cause` 與「他程序已放妥相同內容」之 `exists` 須於其外重建;故維持自寫之獨占複製、驗證、更名.wsemi 若提供非同步且可設重試間隔之版本再評估.
  3b. 步驟與錯誤碼之對照(錯誤碼依**失敗之步驟與實際原因**,不只看系統錯誤碼;`cause.code` 一律為實際之系統錯誤碼;每列各有一案):

     | 步驟 | 失敗 | 錯誤碼 | 訊息之原因 |
     | --- | --- | --- | --- |
     | 建立資料夾(`mkdir`) | 任何碼(含 `EPERM`、`EACCES`、`EBUSY`) | `E_COPY` | its folder could not be created |
     | 複製(`copyFile`),來源讀不到(失敗後開啟來源並讀 1 位元組仍失敗;含不存在、為資料夾) | 任何碼 | `E_COPY`,附 `source` | the verified file in the cache could not be read |
     | 複製(`copyFile`),來源讀得到 | 任何碼 | `E_COPY` | it could not be written into the canvas package folder |
     | 讀回暫存檔(取大小或計算雜湊) | 任何碼 | `E_COPY` | the file just written … could not be read back |
     | 核對暫存檔 | 內容不符 | `E_HASH_MISMATCH`,附 `source` | the source changed after it was verified |
     | 更名(`rename`) | `EPERM`、`EBUSY`、`EACCES`(重試後)且目標為既有之非資料夾 | `E_BIN_LOCKED` | in use or protected |
     | 更名(`rename`) | 其餘(其他碼、目標不存在、目標為資料夾) | `E_COPY` | the file just written could not be moved into place |
     | 就位後讀目標 | 任何碼(占用類重試後;不存在為 `ENOENT`) | `E_COPY` | it could not be read back after it was moved into place |
     | 就位後核對目標 | 內容不符或非一般檔案 | `E_HASH_MISMATCH`,附 `target` | does not match the manifest after it was moved into place |

     任一步驟失敗而目標此時已相符者視為成功(`exists`),內容不符之兩列除外.更名被拒而占用者其實是暫存檔(例如防護軟體掃描逾重試時間)時,系統不提供可區分之資訊,仍為 `E_BIN_LOCKED`.
  4. 放置順序: dll 先、`.node` 最後(中途失敗不留下有 canvas.node 而缺 dll 之狀態).
  5. 同行程內同一 canvas 資料夾之併發呼叫共用同一次放置(`src/WCanvas.mjs` 之 `placeShared`、`inflight`),同時至多一個在進行;加入者送固定事件 `canvas-place-join`(無其他欄位)並得同一結果.加入之放置失敗時:來源(組資料夾)相同者得同一錯誤,不同者以自己之來源再試一次(期間已有另一個在進行則先加入該次);來源是否相同以 `srcKeyOf` 比對實際位置(wsemi `fsRealPath`,取不到者為 `path.resolve`;Windows 以 wsemi `foldFileName` 折疊而不分大小寫,同其他自有套件之鎖鍵),只在失敗時計算;跨行程靠暫存檔 + 原子更名 + 第 3 點之「已相符視為成功」.
  6. 不動 build/Release 內清單以外之檔(第 7 點之暫存檔除外).
  7. 暫存檔之清理: 名稱固定為 `<目標檔名>.<pid>-<8 位十六進位小寫>.tmp`(`reTemp`).失敗後刪不掉者**不改變主要結果**,送固定事件 `canvas-temp-kept`(只有 `code`,取自 `getDiagBriefErr` 之允許集合,無則 `null`;不含路徑),並記於本行程之 `kept`.每次執行開始時掃目標資料夾一次,只刪同時符合下列者:名稱合上列樣式且其目標檔名在清單內、為一般檔案、為 `kept` 所記或其 pid 已不存在(`isPidGone`:wsemi `isPidAlive` 對無效值亦回 `false`,故先確認為 1 至 2147483647 之整數;pid 無效者無從判斷其行程是否存在,不刪).所屬行程仍在者可能正在寫入,不動;掃描與刪除之失敗不影響放置.列得出該資料夾時,`kept` 內屬該資料夾而已不在列表者一併移除(2027-01-01;已由他人清掉,留著則其後同名之檔會被當成殘留而刪除);列不出者無從得知,不動.
  8. 路徑長度: 暫存檔名**維持**上列可辨識之形式而不縮短.依據(2026-12-29 實測,作業系統未啟用長路徑):目標 626 字元(暫存檔更長)之複製、更名、雜湊皆成功,`canvas.node` 於 312 字元之路徑可載入,故較長之暫存檔名不會使放置失敗;清單最短之檔名僅 9 字元,縮至其內即無法辨識是否為本套件所建,第 7 點之清理會有誤刪之虞.快取解壓之長度限制屬 wsemi(工作目錄逾 258 字元時解壓程式無法啟動),README 載明快取資料夾以 210 字元以內為限.
- 已知限制: ①換版(清單內容不同)時,舊版 canvas.node 若仍被他行程載入則 `E_BIN_LOCKED`,須先結束之(README 已寫);②行程於複製中途被殺所遺留之暫存檔於下次呼叫時清除,但其 pid 已被另一行程沿用者留待該行程結束後;同一 `canvas` 資料夾由多台主機共用(網路磁碟)時,他主機之 pid 於本機查無,其進行中之暫存檔可能被清掉而使該次放置得 `E_COPY`,重試即可;③本套件不負責還原被覆蓋之自行編譯 canvas.node(win32-x64 下一律以官方預建檔為準).
- 讀不到大小或識別之處置(2027-01-01;盤點:Grep `statOf\(|lstat\(` 於 `placeBins.mjs`):暫存檔步驟直接 `lstat`,讀不到即 `E_COPY`,不得當成內容不符;`statOf`(讀不到回 `null`)只用於兩處讀不到即有明確處置者——`inspect` 之再次核對(不記為已驗證)、更名失敗後判斷目標是否存在(不存在即 `E_COPY`).
- 盤點指令: ①Grep `src/` 搜 `writeFile|copyFile|rename\(|\.rm\(` 確認只有 `placeBins.mjs` 寫入或刪除 canvas 資料夾內之檔(`copyFile`、`rename(` 各 1 處,`.rm(` 2 處:`removeTemp`、`sweepTemps`);②Grep `src/` 搜 `memo\.set` 應只有 `inspect` 內 1 處(記錄前必經核對);③Grep `src/` 搜 `E_BIN_LOCKED'` 應只有 `placeBins.mjs` 1 處,其條件含 `step === 'rename'`.
- 測試: `test/unit-WCanvas.test.mjs`(放置、修補、暫存檔更名、E_HASH_MISMATCH、已相符視為成功、E_BIN_LOCKED〔唯讀檔模擬〕、重試、E_COPY、行程內共用、3b 對照表〔替身 24 列,另有不用替身之來源不存在、來源為資料夾、目標為資料夾〕、就位後核對與修復、就位後讀不到之重試、記憶之刪除、暫存檔刪不掉之事件與下次清理、他行程遺留者之清理與不動者、來源不同之併發各自再試、同一來源之不同寫法〔大小寫、連結〕視為相同、計算雜湊期間識別改變者不記錄、長路徑、`attempts`／`delayMs` 之範圍與預設、`null` opt、各鍵只讀一次、debug 警告),`test/api-WCanvas.test.mjs`(真實預建檔之全組:首次、第二次、build/Release 竄改修補、3 行程同時首次 ×3 輪、真實載入中 canvas.node 之 E_BIN_LOCKED 與結束後可覆蓋).
