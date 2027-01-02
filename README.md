# w-canvas
A package for node-canvas (the official `canvas` package) that gets its native files on first use.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-canvas.svg?style=flat)](https://npmjs.org/package/w-canvas) 
[![license](https://img.shields.io/npm/l/w-canvas.svg?style=flat)](https://npmjs.org/package/w-canvas) 
[![npm download](https://img.shields.io/npm/dt/w-canvas.svg)](https://npmjs.org/package/w-canvas) 
[![npm download](https://img.shields.io/npm/dm/w-canvas.svg)](https://npmjs.org/package/w-canvas) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-canvas.svg)](https://www.jsdelivr.com/package/npm/w-canvas)

## 定位
免執行安裝腳本即可繪圖之node-canvas封裝套件

## 何時用 / 不適用
- 適用:在Node.js(Windows x64)以canvas API繪圖並輸出圖片,而安裝環境不執行`canvas`之安裝腳本(如npm 12之預設)
- 適用:內網或離線部署,事先備妥原生檔(見〈外部執行檔〉)
- 不適用:把HTML版面轉成圖片請用`w-html2png`;圖片轉檔、縮放、裁切請用`w-image-proc`
- 不適用:由數據直接產製甘特圖或資訊圖請用`w-ganttchart`、`w-infographic`;非Windows x64平台本版不支援

## API 一覽
<!-- wpt:api:start files=WCanvas.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WCanvas | [opt], [opt.debug], [opt.funLog], [opt.platform], [opt.arch], [opt.cacheDir], [opt.mirror], [opt.offline], [opt.fetch], [opt.onProgress], [opt.onTrace], [opt.maxAttempts], [opt.retryDelayMs], [opt.stallMs], [opt.totalMs] | 取得可用之node-canvas(官方npm套件canvas)，回傳其匯出(createCanvas、loadImage、registerFont等canvas之全部匯出，原樣) |

<!-- wpt:api:end -->

## Core
> `w-canvas` runs in `Windows x64` (win32-x64) in this version.

> npm 12 does not run the install script of `canvas` (`prebuild-install`) by default, so after `npm i canvas` the file `build/Release/canvas.node` is missing and `require('canvas')` fails. `npm i w-canvas` therefore shows a warning that the install script of `canvas` is blocked: this is expected and harmless, `w-canvas` does not need that script. On first use `w-canvas` downloads the official prebuilt files of node-canvas from GitHub, verifies them against `bin/manifest.json` (SHA-256 and size of every file), puts them into the `build/Release` folder of the `canvas` package, and then loads `canvas`; see [External files](#外部執行檔).

> The prebuilt files must be of the same version as the JavaScript of `canvas`, so `w-canvas` pins `canvas` to the exact version `3.2.5`. The official `canvas` package is used as it is (not modified, not copied). It is listed in `optionalDependencies`: when its own install script fails (npm 11 and earlier run it, and it needs GitHub), npm leaves `canvas` out and the rest of the installation succeeds; `WCanvas()` then rejects with `E_CANVAS_MISSING`.

## Installation

### Using npm(ES6 module):
```alias
npm i w-canvas
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-canvas/blob/master/g.mjs)]
```alias
import fs from 'fs'
import WCanvas from 'w-canvas/src/WCanvas.mjs'

async function test() {

    //WCanvas, 首次調用時下載並校驗官方預建檔，複製到canvas套件後載入，回傳canvas之匯出
    let { createCanvas, loadImage, registerFont } = await WCanvas() // eslint-disable-line no-unused-vars

    //畫一個藍色矩形與中英文字
    let canvas = createCanvas(240, 80)
    let ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 240, 80)
    ctx.fillStyle = '#1976d2'
    ctx.fillRect(10, 10, 60, 60)
    ctx.fillStyle = '#000'
    ctx.font = '24px sans-serif'
    ctx.fillText('測試 canvas', 80, 48)

    //輸出PNG
    let buf = canvas.toBuffer('image/png')
    fs.writeFileSync('./test-canvas.png', buf)
    console.log('size', buf.length > 0)
    // size true

    //loadImage
    let img = await loadImage(buf)
    console.log('wh', img.width, img.height)
    // wh 240 80

    fs.unlinkSync('./test-canvas.png')
}
test()
    .catch((err) => {
        console.log('catch', err)
    })
```

`WCanvas()` returns the exports of `canvas` as they are, so replace `import { createCanvas, loadImage } from 'canvas'` by `let { createCanvas, loadImage } = await WCanvas()` (top-level `await` is available in `.mjs`). It can be called many times: later calls take the files from the cache and skip the files already in place.

## 用法

首次呼叫`WCanvas()`時下載官方預建檔(約15 MB),須可連GitHub或以`W_BIN_MIRROR`指定鏡像(見〈外部執行檔〉).

```alias
import fs from 'fs'
import WCanvas from 'w-canvas/src/WCanvas.mjs'

let { createCanvas } = await WCanvas()

let canvas = createCanvas(240, 80)
let ctx = canvas.getContext('2d')
ctx.fillStyle = '#1976d2'
ctx.fillRect(10, 10, 60, 60)
fs.writeFileSync('./demo.png', canvas.toBuffer('image/png'))
```

## 外部執行檔

本套件執行時需要下列官方預建檔(node-canvas 之 `canvas.node` 與其相依之 45 個 dll,共 46 個檔,皆為執行所需;不含建置中繼檔),不含於 npm 包:

| 檔案組 | 用途 | 來源 |
|---|---|---|
| canvas(`canvas.node` 與 45 個 dll) | node-canvas 之原生核心(Cairo、Pango、librsvg 等) | `https://github.com/Automattic/node-canvas/releases/download/v3.2.5/canvas-v3.2.5-napi-v7-win32-x64.tar.gz`(官方版本標籤之資產,14,931,867 位元組) |

- 為何要下載:npm 12 預設不執行 `canvas` 之安裝腳本(`prebuild-install -r napi || node-gyp rebuild`),`npm i` 時會警告被擋下(預期如此,與本套件無關,不必也不應為此設定 `allowScripts`),`build/Release/canvas.node` 因而不存在。本套件改在首次使用時依 `bin/manifest.json`(釘選版本標籤網址,逐檔記有 SHA-256 與大小)取得官方預建檔並校驗,安裝時不下載。npm 11 以前之安裝仍會執行 `canvas` 自己之安裝腳本,其所得 `build/Release` 內之檔與清單相符者略過、不符者(如自行編譯所得)會被官方預建檔取代。
- `canvas` 沒有裝上之情形:npm 11 以前而安裝當下連不到 GitHub(其安裝腳本失敗,npm 只略過 `canvas`,安裝仍成功),或安裝時給了 `--omit=optional`。此時 `WCanvas()` reject `E_CANVAS_MISSING`,`w-canvas` 之其他匯出與使用端之其他套件不受影響;於專案資料夾執行 `npm i --ignore-scripts`(不加 `--omit=optional`)即補上,本套件不需要該腳本。
- 首次呼叫 `WCanvas()`(或預先呼叫 `WCanvas.ensureBins()`)時:下載官方預建檔(約 15 MB)→ 解出 46 個檔並逐檔以 SHA-256 與大小校驗 → 整組存於快取 `<套件根>/bin-cache/<組識別>/build/Release/`;`WCanvas()` 再把這 46 個檔複製到 `canvas` 套件(以 `require.resolve('canvas/package.json')` 所在)之 `build/Release`:已存在且雜湊相符者略過,否則先寫入同資料夾之暫存檔、驗證後再更名覆蓋,就位後再核對一次(不會讀到半檔,多個行程同時首次呼叫皆可成功),最後載入 `canvas`。之後自快取取得(亦校驗),`build/Release` 內之檔被竄改或缺漏時下次呼叫即補正。
- 環境變數:
  - `W_BIN_CACHE=<資料夾>`:快取改放 `<資料夾>/w-canvas/`(套件所在之 `node_modules` 唯讀時使用,多套件可共用同一資料夾)。注意複製目標 `canvas` 套件之 `build/Release` 仍須可寫(首次呼叫時);唯讀部署請於建置映像時先呼叫一次。
  - `W_BIN_MIRROR=<資料夾或 http(s) 網址>`:內網鏡像,先找鏡像再連 GitHub;結構為 `<鏡像>/w-canvas/<組識別>/build/Release/<檔>`(或壓縮檔 `<鏡像>/w-canvas/<sha256>/canvas-v3.2.5-napi-v7-win32-x64.tar.gz`)。鏡像之檔同樣以清單校驗,不符即不用。
  - `W_BIN_OFFLINE=1`:不連 GitHub,只用快取與鏡像(鏡像為網址時仍會連到該鏡像);缺檔時 reject 帶 `code === 'E_OFFLINE_MISSING'` 之錯誤,其訊息只列缺之檔案組(組名)與準備方法,不帶路徑、sha256 與成員檔名;整組之應放位置(`cachePath` 為組資料夾,有設鏡像時另有 `mirrorPath`)與逐成員之路徑、sha256、大小、是否缺(`bundle.files[]`)、壓縮檔來源(`bundle.archives[]`)在錯誤物件之 `err.missing[]`(見下)。
- 離線部署:
  1. 在可連網之電腦設 `W_BIN_CACHE=<空資料夾>`,呼叫 `WCanvas.ensureBins()` 一次(只取至快取,不放置;亦不檢查作業系統)。
  2. 把該資料夾整個帶到內網電腦,設 `W_BIN_MIRROR=<該資料夾>`(全離線時另設 `W_BIN_OFFLINE=1`)。
- 離線缺檔時之放置位置自 `err.missing[]` 讀取(整組須備妥,46 檔皆缺或部分缺時皆列全組):

  ```js
  import WCanvas from 'w-canvas'

  try {
      await WCanvas.ensureBins()
  }
  catch (err) {
      if (err.code === 'E_OFFLINE_MISSING') {
          //err.missing[0]: { name: 'canvas', cachePath(組資料夾), mirrorPath, bundle: { id, files: [{ path, sha256, size, missing, cachePath, mirrorPath, url, archive }], archives } }
          //把整組放在 cachePath(或 mirrorPath)之下,各檔之路徑見 bundle.files[].cachePath(或 mirrorPath)
          console.log(err.missing)
      }
  }
  ```
- 支援平台:本版只支援 `win32-x64`,須為 Windows 10 1803 或 Windows Server 2019 以上(下載後以系統內建之 `tar.exe` 解壓)。其他平台若 `canvas` 自身之 `build/Release/canvas.node` 已存在(例如自行編譯),`WCanvas()` 直接載入它(不下載、不放置);否則 reject `E_PLATFORM`。
- 版本綁定:預建檔須與 `canvas` 之 JavaScript 同版,本套件之 `optionalDependencies` 釘選 `canvas` 之確切版本(目前 `3.2.5`),升版時 `canvas`、`bin/manifest.json` 一起改。已安裝之 `canvas` 版本與清單不同(例如專案以 `overrides` 強制其他版本)時 reject `E_VERSION`。
- Windows 換版注意:`canvas.node` 與其 dll 被行程載入後無法覆蓋。本套件換版(清單內容不同)後,須先結束所有已載入舊版 `canvas` 之行程(node 服務、pm2、排程等)再呼叫,否則 reject `E_BIN_LOCKED`,訊息寫明被占用之檔(組內相對路徑)與處置,目標檔之絕對路徑在 `err.target`;已載入之行程不受影響。
- 路徑長度:放置與載入不受 260 字元之限制。快取資料夾之絕對路徑請在 210 字元以內:過長時系統無法以其下之資料夾作為解壓程式之工作目錄,首次取得會失敗。本套件不處理作業系統之長路徑設定,請以 `W_BIN_CACHE` 或 `cacheDir` 改用較短之位置。
- 放置失敗時刪除本次之暫存檔(`<檔名>.<行程編號>-<亂數>.tmp`);刪不掉者不改變所回報之錯誤,`onTrace` 另收到 `canvas-temp-kept`。行程中途被結束所留下之暫存檔,於下次呼叫時清除(只清所屬行程已不存在者)。
- 錯誤皆為帶 `code` 之 Error:`E_PLATFORM`、`E_CANVAS_MISSING`(找不到 `canvas` 套件,原因與補上之作法見上)、`E_VERSION`、`E_BIN_LOCKED`(目標檔被占用或唯讀而無法覆蓋)、`E_COPY`(因其他原因無法放置:資料夾建不出來、快取之來源檔讀不到、寫入或讀回失敗;原因在訊息,系統之錯誤碼在 `err.cause.code`,來源檔讀不到時其路徑在 `err.source`)、`E_HASH_MISMATCH`(放置之檔與清單不符)、`E_CANVAS_LOAD`(放置後載入 `canvas` 失敗),以及取得預建檔時之 `E_OFFLINE_MISSING`、`E_HASH_MISMATCH`、`E_SIZE_MISMATCH`、`E_EXTRACT`、`E_MANIFEST`、`E_ARG`、`E_NETWORK`、`E_HTTP`、`E_TIMEOUT` 等。
- `opt`(`WCanvas(opt)` 與 `WCanvas.ensureBins(opt)`):`undefined`、`null` 視為未給;給了須為一般物件,字串、數字、陣列(含原型被改者)、函數、類別實例、`Map` 等非一般物件或不可讀者 reject `E_ARG`(訊息 `invalid opt: must be a readable object`),先於任何下載。
- 其他選項(皆為 `WCanvas(opt)`):`cacheDir`、`mirror`、`offline`、`fetch`、`onProgress`、`onTrace`、`maxAttempts`、`retryDelayMs`、`stallMs`、`totalMs`(轉給 wsemi 之 `fsEnsureBins`,其中 `fetch` 須回傳本體為 WHATWG `ReadableStream` 之 `Response`〔Node 內建之 `fetch` 即是;有本體而非此型別者,如 Node 之 `Readable`,reject `E_ARG`;`body` 為 `null` 者視為內容為空,與清單之大小不符而 reject `E_SIZE_MISMATCH`〕,給了而非函數亦 reject `E_ARG`;`cacheDir` 未給〔`undefined`、`null`〕時走環境變數 `W_BIN_CACHE`,再無則預設位置〔套件根之 `bin-cache/`〕,`''`、純空白、非字串、含 NUL 字元等無效值 reject `E_ARG`,`WCanvas()` 與 `WCanvas.ensureBins()` 相同;`cacheDir`、`mirror`、`offline`、`fetch` 之檢查先於平台判定與尋找 `canvas` 套件),`debug`、`funLog`(非預期之 `platform`、`arch`、`onProgress`、`onTrace`、`maxAttempts`、`retryDelayMs`、`stallMs`、`totalMs` 改用預設,`debug: true` 時警告,`funLog` 以 `(msg, { fn, reason, key })` 呼叫),詳見 [docs](https://yuda-lyu.github.io/w-canvas/global.html)。
- 設定於呼叫當下取定(`WCanvas(opt)` 與 `WCanvas.ensureBins(opt)` 相同):相對之 `cacheDir`、`mirror`、`W_BIN_CACHE`、`W_BIN_MIRROR` 以呼叫當下之工作目錄為準,環境變數亦取呼叫當下之值;呼叫之後才以 `process.chdir()` 切換工作目錄或改變環境變數者,不影響該次呼叫。
- `WCanvas.ensureBins(opt)` 另收 `env`(環境變數之來源物件,用以取代 `process.env` 之 `W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE`;`null`、字串、數字等非物件者 reject `E_ARG`)。
  - `env` 之各值須為字串(同 `process.env`),布林、數字等非字串者視為未設定:要離線請給 `W_BIN_OFFLINE: '1'` 或 `'true'`,或改用 `opt.offline: true`。
  - `env` 亦供讀取 `SystemRoot`(系統內建 `tar.exe` 之位置)、`COMPUTERNAME` 與 `HOSTNAME`(跨行程鎖所記之主機名)。只改 `W_BIN_*` 者宜給 `{ ...process.env, W_BIN_CACHE: '<資料夾>' }`。
- 同一行程內同時多次呼叫 `WCanvas()` 時,對同一 `canvas` 套件只放置一次,其餘呼叫等候並得同一結果(`onTrace` 收到 `canvas-place-join`)。該次失敗而等候者之快取資料夾與其不同時,等候者以自己之快取資料夾再試一次。是否為同一資料夾依實際位置判斷(連結依其所指處,Windows 不分大小寫)。

## Breaking changes

晚於 1.0.74:

- 清除以前留下之暫存檔時,檔名內之行程編號不是 1 至 2147483647 之整數者不刪除(無從判斷其行程是否仍在)。本套件所建之暫存檔皆為有效之行程編號,不受影響;自行放置這類名稱之檔者須自行刪除。
- 等候同一次放置者之快取資料夾是否與進行者相同,Windows 之不分大小寫涵蓋字尾為希臘字母 `Σ` 之名稱。使用端不需修改。
- `E_COPY`、`E_BIN_LOCKED`、`E_CANVAS_LOAD` 之訊息與 `cause` 之錯誤碼,其允許集合隨 wsemi 1.9.136 起之 `getDiagBriefErr` 擴大:`ESTALE`、`ENETRESET`、`EDQUOT`、`ERR_REQUIRE_ESM`、`ERR_DLOPEN_DISABLED`、`ERR_FS_EISDIR`、`ERR_UNKNOWN_BUILTIN_MODULE`、`ERR_REQUIRE_CYCLE_MODULE`、`ERR_INTERNAL_ASSERTION`、`ERR_WORKER_INIT_FAILED` 自此顯示於括號內,`cause` 帶該 `code`;原為 `error` 與不帶 `code`。比對訊息全文者改看 `err.code` 與 `err.cause.code`。

晚於 1.0.73:

- `WCanvas(opt)` 之設定改於呼叫當下取定,與 `WCanvas.ensureBins(opt)` 相同。原於呼叫返回之後才讀取工作目錄與環境變數(`W_BIN_CACHE`、`W_BIN_MIRROR`、`W_BIN_OFFLINE`):呼叫後立即切換工作目錄或改變環境變數者,會改用改變後之位置,或在離線設定被移除後連網。使用端不需修改;刻意於呼叫之後才設環境變數者,改為先設好再呼叫。
- 放置時讀不到剛寫入之暫存檔之大小者(例如被防護軟體移走),改為 reject `E_COPY`(`err.cause.code` 為系統之錯誤碼),原為 `E_HASH_MISMATCH`(`actual.size` 為 `null`)。以 `E_HASH_MISMATCH` 判斷清單與檔案不符者不需修改;要處理這種情形者改看 `E_COPY`。讀得到而內容不符者仍為 `E_HASH_MISMATCH`。

晚於 1.0.72:

- `canvas` 由 `dependencies` 改列 `optionalDependencies`(版本不變):其安裝腳本失敗時,原為整個 `npm install` 失敗,現為安裝成功而沒有 `canvas`,呼叫 `WCanvas()` 時才 reject `E_CANVAS_MISSING`。安裝時加 `--omit=optional` 者自此不會裝上 `canvas`,要用本套件者須移除該旗標。`E_CANVAS_MISSING` 之訊息改為寫明這兩種原因與補上之作法

晚於 1.0.71:

- 同一行程內等候同一次放置之呼叫,其快取資料夾是否與進行者相同,依實際位置判斷(連結依其所指處,Windows 不分大小寫),原依字串比對。以不同大小寫或經連結給同一快取資料夾而該次放置失敗時,等候者得同一錯誤,不再試一次。

晚於 1.0.70:

- `WCanvas(opt)` 之 `cacheDir`、`mirror`、`offline`、`fetch` 給了而無效時,於平台判定與尋找 `canvas` 套件之前即 reject `E_ARG`,與 `WCanvas.ensureBins(opt)` 相同,不送出任何事件。原在不支援之平台得 `E_PLATFORM`,找不到 `canvas` 套件時得 `E_CANVAS_MISSING`。有效值之結果不變。
- `opt.cacheDir` 為純空白(空格、tab、全形空白等)時,各平台一律 reject `E_ARG`(訊息 `fsEnsureBins: invalid opt.cacheDir: must be a non-empty string`)。原只有 Windows 拒收部分空白,其餘會被當成資料夾名稱。
- 原型被改為 `null` 或 `Object.prototype` 之陣列,`WCanvas(opt)` 自此與 `WCanvas.ensureBins(opt)` 同為 reject `E_ARG`,不再當成一般物件。
- 放置步驟之錯誤碼依失敗之步驟決定:只有目標檔被占用或唯讀而無法覆蓋時為 `E_BIN_LOCKED`;資料夾建不出來、快取之來源檔讀不到、寫入或讀回失敗,以及目標位置為資料夾,皆為 `E_COPY`(原在目標檔已存在且錯誤碼為 `EPERM`、`EBUSY`、`EACCES` 時一律為 `E_BIN_LOCKED`)。`E_COPY` 之訊息於錯誤碼之後寫明該步驟之原因與處置;快取之來源檔讀不到時另附 `err.source`。
- 檔案就位後再核對一次大小與 SHA-256,不符時 reject `E_HASH_MISMATCH`(附 `target`、`expected`、`actual`,無 `source`)。原不核對而視為已放妥,同一行程其後之呼叫亦不再檢查該檔。
- 載入 `canvas` 時不論丟出何值,皆 reject `E_CANVAS_LOAD`。原在給了 `onTrace` 且該值之 `code` 讀取即拋錯時,丟出的是讀取時之錯誤。
- `debug: true` 時,`stallMs`、`totalMs` 無效亦輸出警告(原不警告)。
- `onTrace` 新增兩種事件:`canvas-place-join`(加入同一行程內進行中之放置)、`canvas-temp-kept`(放置失敗而暫存檔刪不掉,只含 `code`)。

晚於 1.0.68(須 wsemi 1.9.128 以上):

- `E_COPY`、`E_BIN_LOCKED`、`E_CANVAS_LOAD` 之訊息與 `cause` 之錯誤碼,其允許集合隨 wsemi 之 `getDiagBriefErr` 擴大:Node 之全部系統錯誤名(新增 `UNKNOWN`、`EOF`、`ENXIO`、`EOVERFLOW` 等)自此顯示於括號內,`cause` 帶該 `code`;原為 `error` 與不帶 `code`。比對訊息全文者改看 `err.code` 與 `err.cause.code`。

以下為更早之版本:

本版不保留舊版相容:

- `opt.cacheDir: ''`(`WCanvas(opt)` 與 `WCanvas.ensureBins(opt)`)改為拒收:原為預設位置,現 reject `E_ARG`(訊息 `fsEnsureBins: invalid opt.cacheDir: must be a non-empty string`,於入口拒收,不連網、不建快取夾、不改走 `W_BIN_CACHE` 或預設位置)。非字串、含 NUL 字元之 `cacheDir` 原視為未給,現亦 reject `E_ARG`。要用預設位置請不給 `cacheDir`(或給 `undefined`、`null`)。此為 wsemi 1.9.93 起之 `fsEnsureBins` 行為,本套件原樣轉傳。
- `WCanvas(opt)` 之 `opt` 改經 wsemi 之 `getOptReader` 讀取(須 wsemi 1.9.113 以上):
  - `opt` 給了(`undefined`、`null` 視為未給)須為一般物件(原型為 `Object.prototype` 或 `null`);字串、數字、陣列、函數、類別實例、`Map` 等非一般物件,或不可讀者(已撤銷之 `Proxy` 等),`WCanvas(opt)` 與 `WCanvas.ensureBins(opt)` 一律 reject `E_ARG`(訊息 `invalid opt: must be a readable object`,`step` 為 `argument`),先於任何讀取、下載與通知,不再靜默視為 `{}`。原版 `WCanvas(opt)` 視為 `{}` 而不讀其鍵(類別實例之 `offline: true` 因而被忽略而連網),`WCanvas.ensureBins(opt)` 則展開其自有可列舉屬性轉傳;現兩個入口以同一判定拒收。`WCanvas.ensureBins(opt)` 只採用一般物件之自有屬性(存取器仍以原 `opt` 為 `this` 取值),`pkgRoot`、`floatingManifestUrl` 等九個鍵不讀其值亦不採用(見下方 2026-12-15 條)。要傳類別實例之設定請先展開為一般物件(如 `{ ...obj }`)。
  - `funLog` 以 `(msg, { fn, reason, key })` 呼叫(原只傳 `msg`),其拋錯與回傳之 rejection 皆忽略;警告文字改為 `[w-canvas WCanvas] invalid opt.<鍵>: must be <說明>, using default <預設>`,同一鍵每個行程只輸出一次(去重表為 wsemi 行程內共用)。
  - 轉傳給 `fsEnsureBins` 之非回呼型鍵(`cacheDir`、`mirror`、`offline`、`fetch`、`maxAttempts`、`retryDelayMs`、`stallMs`、`totalMs`)於讀取時拋錯(如存取器拋錯),原版拋出該原錯誤,現 reject `E_ARG`(訊息 `invalid opt.<鍵>: must be a readable value`,不含原錯誤),避免 `offline` 之類被靜默忽略;回呼型鍵(`onProgress`、`onTrace`)與 `platform`、`arch` 讀取拋錯視為未給。
  - `fetch` 給了而非函數(字串、數字、物件等)原視為未給(改用全域 `fetch`),現原樣轉傳而由 `fsEnsureBins` 拒收(`E_ARG`):`fetch` 屬安全相關之注入點,不靜默改用全域 `fetch`;`undefined`、`null` 仍為未給。
- 本套件自組之錯誤(`E_PLATFORM`、`E_CANVAS_MISSING`、`E_VERSION`、`E_BIN_LOCKED`、`E_COPY`、`E_HASH_MISMATCH`、`E_CANVAS_LOAD`)改以 wsemi 之 `genErr` 產生:`code` 與附加欄位(`platform`、`arch`、`installed`、`expected`、`step`、`file`、`target`)仍為自有可列舉屬性,`cause`(`E_BIN_LOCKED`、`E_COPY`、`E_CANVAS_LOAD`)改為自有不可列舉屬性,故 `Object.keys(err)` 與 `JSON.stringify(err)` 不再含 `cause`,仍可由 `err.cause` 讀取。
- 自建錯誤之訊息不再含絕對路徑、sha256 與原生錯誤之 `message`:訊息只含錯誤碼、組內相對路徑(`err.file`)、版本號、平台與處置建議,這些資訊改由結構欄位提供(結構欄位不在訊息之限,記錄時請自行斟酌是否輸出):
  - `E_VERSION`:新增 `dir`(`canvas` 套件資料夾),訊息不再含 `at <資料夾>`。
  - `E_CANVAS_LOAD`:新增 `dir` 與 `detail`(載入失敗之原因,取自 wsemi 之 `getErrorMessage`:Error 為其 `message`,字串丟出值為其本身),訊息改為 `w-canvas: canvas could not be loaded (<錯誤碼>). The reason is in err.detail.`,括號內之錯誤碼須在 wsemi 之 `getDiagBriefErr` 之允許集合內(系統錯誤名如 `ENOENT`、`EPERM`,與 Node 內部代碼如 `ERR_DLOPEN_FAILED`、`MODULE_NOT_FOUND`),集合外或無者為 `error`。`onTrace` 之 `canvas-load` 事件欄位不變。
  - `E_BIN_LOCKED`:訊息只含組內相對路徑、錯誤碼與處置(原含目標檔絕對路徑與 sha256);新增 `expected`(`{ sha256, size }`),目標檔絕對路徑仍在 `target`。
  - `E_COPY`:訊息只含組內相對路徑與錯誤碼(原含目標資料夾與原錯誤之 `message`);目標檔絕對路徑仍在 `target`,原錯誤之 `message` 不再提供。
  - `E_HASH_MISMATCH`(放置步驟):訊息只含組內相對路徑(原含來源檔絕對路徑、sha256 與大小);新增 `source`(來源檔絕對路徑)、`expected` 與 `actual`(皆 `{ sha256, size }`)。
  - `cause`(`E_BIN_LOCKED`、`E_COPY`、`E_CANVAS_LOAD`)原為原錯誤物件,現為不含路徑之固定詞彙 `Error`(經 wsemi 之 `getDiagBriefErr` 之 `format: 'error'`):`operation failed`,原錯誤之 `code` 在其允許集合內時為 `operation failed (code <錯誤碼>)` 且帶該 `code`(同 wsemi 之 `fsEnsureBins`);原錯誤之 `message`(含路徑)不再經 `cause` 提供,`E_CANVAS_LOAD` 之原因改由 `detail` 取得。
- `canvas` 套件之 `package.json` 改經 wsemi 之 `fsReadJson` 讀取:帶 UTF-8 BOM 時原被誤判為找不到(`E_CANVAS_MISSING`),現可讀取;讀得之內容不是物件(陣列、數字、`null`、無法解析)時原以版本 `undefined` 繼續(其後 `E_VERSION`,讀取失敗者為 `E_CANVAS_MISSING`),現一律視為找不到而 reject `E_CANVAS_MISSING`(於下載前)。
- 2026-12-15 `WCanvas.ensureBins(opt)` 與錯誤之固定詞彙改以 wsemi 既有函數取代自寫(須 wsemi 1.9.114 以上,本套件已升為 `^1.9.115`):
  - `WCanvas.ensureBins(opt)` 原樣交 wsemi 之 `fsEnsureBins` 之 `callerOpt`,由其一處檢測與取鍵(自有字串鍵屬性,含不可列舉者,存取器以原 `opt` 為 `this`、每鍵只讀一次)。非一般物件或不可讀之 `opt` 仍 reject `E_ARG`(`step: 'argument'`,訊息 `invalid opt: must be a readable object`);`WCanvas(opt)` 之判定與行為不變。
  - `pkgRoot`、`floatingManifestUrl`、`callerOpt`、`path`、`fs`、`crypto`、`Readable`、`pipeline`、`spawn` 九個鍵不讀其值、不採用(無效值亦不報錯):套件根、清單之信任錨與 Node 內建模組之注入鍵只由本套件決定。原版逐鍵轉傳,故 `opt.path`、`opt.fs`、`opt.crypto`、`opt.Readable`、`opt.pipeline`、`opt.spawn` 原會被採用(經公開之 `opt` 注入替身,無效值為 `E_ARG`),`opt.callerOpt` 原亦被轉傳;現皆忽略。
  - 不可列舉之自有鍵原被忽略(例如 `offline: true` 設為不可列舉屬性時原會連網),現採用;`opt` 之存取器(如 `debug`)原讀取兩次,現一次;存取器拋錯時之訊息原為 `fsEnsureBins: invalid opt: must be a readable object`(帶 `cause`),現為 `invalid opt: must be a readable object`(無 `cause`)。
  - `E_COPY`、`E_BIN_LOCKED`、`E_CANVAS_LOAD` 之訊息與 `cause` 之錯誤碼,其允許集合改為 wsemi 之 `getDiagBriefErr` 之集合(系統錯誤名與 Node 內部代碼):原為英數與底線之 1~64 字即放行,集合外者(如 `UNKNOWN`、`ENXIO`、`ESTALE`、`EDQUOT`、`ERR_REQUIRE_ESM`、`ERR_DLOPEN_DISABLED`)現訊息括號內為 `error`、`cause` 為 `operation failed`(不帶 `code`);放置與載入步驟實際會遇之檔案系統錯誤碼(`ENOENT`、`EPERM`、`EBUSY`、`EACCES`、`EEXIST`、`ENOSPC` 等)與 `ERR_DLOPEN_FAILED`、`MODULE_NOT_FOUND` 皆在集合內,輸出不變。`code` 為存取器(原讀取其值)者不再採用。`onTrace` 之 `canvas-load` 事件之 `code` 欄位不變。
  - `E_CANVAS_LOAD` 之 `detail`:丟出 `null`、`undefined` 原為 `'null'`、`'undefined'`,現為空字串;丟出 `{ message: 5 }`、`{}` 原為 `'[object Object]'`,現為 `'5'`、`'{}'`;`message` 存取器拋錯之 Error 與已撤銷之 `Proxy` 原為 `'unreadable error'`,現為 `'[object Error]'` 與空字串。Error 與字串丟出值之 `detail` 不變。

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-canvas/global.html).
