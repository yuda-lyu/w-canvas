# 回饋

本檔記錄任務中發現之他套件、全域技能、全域設定之調整建議(只是紀錄與提案,實際修改走全域設定 §5.2、§13,不在本套件自行改).一條一列:日期、類別、對象、內容、依據.

| 日期 | 類別 | 對象 | 內容 | 依據 |
| --- | --- | --- | --- | --- |
| 2026-11-18 | 自有套件 | w-canvas(本套件,待另案) | 本輪只改了因 wsemi 1.9.64 之 `E_OFFLINE_MISSING` 訊息不帶值而紅之測試;本套件自組之錯誤訊息仍帶路徑、sha256、版本值(`src/placeBins.mjs` 之 `E_HASH_MISMATCH`、`E_BIN_LOCKED`、`E_COPY`,`src/WCanvas.mjs` 之 `E_VERSION`、`E_CANVAS_LOAD`、`E_PLATFORM`),依〈輸入參數之檢測機制〉V20 應改為只含名稱與處置、值放結構欄位(`file`、`target`、`cause` 等已有);因其測試現為綠且斷言訊息含路徑(`test/unit-WCanvas.test.mjs` 之 E_BIN_LOCKED、E_VERSION、E_CANVAS_LOAD 案,`test/api-WCanvas.test.mjs` 之 E_BIN_LOCKED 案),屬行為變更,未於本輪改,待主控另案排程 | `src/placeBins.mjs:113,128,130`;`src/WCanvas.mjs:149,248,260`;上列測試之 `err.message.includes(` 斷言 |
| 2026-12-01 | 自有套件 | w-canvas(`src/ensureBins.mjs`,已結) | `WCanvas.ensureBins(opt)` 直通 wsemi `fsEnsureBins`,`opt.cacheDir` 為 `''` 時於 wsemi 升版後得 `E_ARG`;本輪只把 `WCanvas(opt)` 之 `cacheDir: ''` 視為未給,`ensureBins` 之 JSDoc 未載 `''` 為預設而未改.是否於 `ensureBins` 一併處理(兩入口一致)待主控裁示.〔已結,2026-12-01 cv806b:主控依規格裁定 `''` 由 wsemi 拒收,`WCanvas` 撤回特例,兩入口皆得 `E_ARG`〕 | `src/ensureBins.mjs:40-46`、`src/WCanvas.mjs:85-87` |
| 2026-12-01 | 自有套件 | dspec〈輸入參數之檢測機制〉第 660 行附近 | 該處載「會寫入之快取夾,給了而無效(含空字串)即拒」,而既有公開契約(JSDoc)以 `''` 表示預設位置;套件端將 `''` 視為未給是「公開契約之轉換」,是否為規格允許之例外,宜於規格註明.〔已結,2026-12-01 cv806b:不設例外,依規格拒收;本套件之轉換已撤回〕 | `sgud/rule/rulebook.md` R-CANVAS-API-01 之 6 |
