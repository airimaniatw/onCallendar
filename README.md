# onCallendar

> **on call + calendar = onCallendar** 低干擾高效率的分流桌面行事曆——該看的時候浮出來，看完就退回背景。

[中文](#%E4%B8%AD%E6%96%87) | [English](#english)

## 中文

### 這是什麼

低干擾高效率的分流桌面行事曆，把日常排程、偶爾看的活動與共用清單拆開管理，不搶主工作視窗。

### 設計構面

依日常使用順序排列：

1. **資料邊界**：Google 日曆、ICS 訂閱與本機日曆分流切換，避免外部檔期洗版或截圖誤曝光。
2. **空間佔用**：釘選置頂、失焦下沉、透明度、滑動收放與系統匣氣泡，不常駐佔據工作列。
3. **操作摩擦**：主格與 `+N` 展開皆可拖曳、`Ctrl` 複製、`Esc` 取消、剪貼簿快建與狀態列連續復原。
4. **信任透明**：開源可檢視，採 OAuth PKCE 與自填憑證，不經第三方中繼伺服器。
5. **災難復原**：JSON 備份可攜，重灌或換機可救回設定與連線狀態。

### 解決痛點

| 情境與痛點 | 設計與解方 |
| --- | --- |
| 演唱會檔期、展覽或家人共用清單全混在同一份視圖，訊噪比炸裂：重要行程被淹沒、視覺焦點被搶走，截圖或分享螢幕時還會把私人活動露餡 | 來源分流切換，只讓當下在意的日曆站上主畫面 |
| 寫稿、改程式或回信時突然要對時間，開瀏覽器切分頁又怕擋住編輯區，來回最小化、拖視窗很打斷節奏 | 滑動收放、暫時置頂與失焦下沉，系統匣也能看一週行程 |
| 連假改期或瑜伽課要續排下一堂，開表單重填嫌麻煩，手滑改錯或誤刪還得重查紀錄 | 拖曳改期、`Ctrl` 複製與狀態列多次復原，改錯能一路退回 |
| FB 看到想去的活動，文案又臭又長或整張塞在圖片裡，手動抄日期時間又慢又容易漏，最後乾脆不記 | 剪貼簿圖文半自動建檔，把資訊帶入對應欄位 |
| 重灌、換機或 Windows 異常把 `AppData` 清掉，原本的視窗偏好與連線得從頭配，花時間卻沒產出 | JSON 匯出／匯入設定備份，換機或災後快速接續 |
| 閉源付費工具改了規則或遇到怪 bug 只能等官方，想看怎麼存資料、怎麼改行為卻沒有著力點 | 開源可檢視、可自行調整，本機掌握設定與授權邊界 |

### 安裝方式

Release 提供兩種包，依需求選一種即可：

* **免安裝執行檔（`onCallendar 1.1.0.exe`，Windows x64 portable，約 71 MB）**：免裝 Node.js、免跑 `npm install`，下載後直接雙擊啟動。

* **原始碼壓縮包（`onCallendar-v1.1.0-source.7z`，約 224 KB）**：不含 `node_modules` 與 Electron 執行檔，需自行安裝相依套件後啟動。

* **途徑 A（自己會裝 Node.js、會用命令提示字元跑 npm）**

  1. 下載並解壓 `onCallendar-v1.1.0-source.7z`。
  2. 安裝 Node.js LTS（含 `npm`）。
  3. 在解壓資料夾執行 `npm install`。
  4. 啟動：執行 `npm start`（或雙擊 `onCallendar.vbs`）。需要自建安裝包可跑 `npm run dist:win` 或 `npm run dist:mac`。

* **途徑 B（不懂途徑 A 在說什麼、只想按兩下安裝，之後用正常入口開啟）**

  1. 下載並解壓 `onCallendar-v1.1.0-source.7z`。
  2. 雙擊 `install-deps.bat` 安裝相依套件（若缺 Node.js 會嘗試用 `winget` 裝 Node.js LTS；裝完後再雙擊一次 `install-deps.bat` 完成套件安裝）。
  3. 日常啟動：雙擊 `onCallendar.vbs` 開啟行事曆（若封鎖 `winget` 或禁止安裝 Node.js，此原始碼包無法在該機啟動，請改用 `onCallendar 1.1.0.exe`）。

### 程式體積

* **免安裝執行檔（`onCallendar 1.1.0.exe`）**：約 **71 MB**（已內含 Electron 執行環境與 `app.asar`，首次解壓啟動會占部分暫存空間）。
* **原始碼包（`onCallendar-v1.1.0-source.7z`）**：約 **224 KB**，不含 `node_modules` 與獨立 Electron 執行檔。
* **開發／依賴環境參考**：以 Electron 33 執行時實測，完成依賴安裝並啟動後總佔用約 **269 MB**（執行時約 268.04 MB，含 `electron.exe` 約 180 MB、`locales` 約 40 MB；應用本體約 0.57 MB），建議放在獨立工具資料夾而非系統桌面。

### 使用語言

以 Electron 搭配 JavaScript／HTML／CSS 建構（主行程、預載橋接、渲染視圖與語系模組分離），維持可攜與本機維護彈性。

### 安全邊界

* 原始碼開源可檢視，設定與權杖存放於本機（`onCallendar.json`、`local.ics`、`config.local.json`、`settings.local.json` 與權杖檔已列入 `.gitignore`，打包與原始碼包均不納入）。
* 採本機端 OAuth PKCE 搭配自填 ID，不經過第三方中繼伺服器代收帳密。
* 匯出的備份檔若含帳號、權杖或私密訂閱網址，視同敏感資料保存，勿公開分享。

### 登入方式

1. 到 Google Cloud Console 建立「桌面應用程式」OAuth 用戶端並啟用 Google Calendar API。
2. 在設定 → 帳號填入 **OAuth 用戶端 ID**（有需要時再填 **OAuth 用戶端密碼**，桌面端優先走 PKCE）。
3. 按連線完成授權即可；不熟 OAuth 者也可先用 ICS 或本機日曆。

### 已知限制

* 若下載原始碼包（`.7z`），首次使用需 Node.js、網路與 `npm install`；無開發環境或封鎖 `winget` 的機器請改用 `onCallendar 1.1.0.exe`。
* 不支援直接拖曳調整事件時長（尚未定出不易誤觸的互動與防呆機制）。
* 不提供 Google 原生未支援的「活動釘選」屬性。
* 工具列僅支援呼叫不獨立隱藏；圖片 OCR 僅支援 Windows 系統 OCR；搜尋區間越大耗時越長。

MIT License（[授權條款](https://github.com/airimaniatw/onCallendar/tree/main?tab=MIT-1-ov-file)）

---

## English

### What it is

A low-friction, source-isolated desktop calendar widget that surfaces when you glance and steps back when you work.

### Installation

Releases provide two distribution formats—choose whichever fits your setup:

* **Portable executable (`onCallendar 1.1.0.exe`, Windows x64, \~71 MB)**: No Node.js or `npm install` required; double-click to run.

* **Source archive (`onCallendar-v1.1.0-source.7z`, \~224 KB)**: Excludes `node_modules` and Electron binaries; install dependencies before launching.

* **Path A (Node.js and npm in terminal)**

  1. Download and extract `onCallendar-v1.1.0-source.7z`.
  2. Install Node.js LTS (including `npm`).
  3. Run `npm install`.
  4. Launch with `npm start` or `onCallendar.vbs` (optional: `npm run dist:win` or `npm run dist:mac`).

* **Path B (Non-CLI setup via double-click, normal launcher afterward)**
<<<<<<< HEAD

  1. Download and extract `onCallendar-v1.1.0-source.7z`.
  2. Double-click `install-deps.bat` (if Node.js is missing, it tries `winget` for Node.js LTS; double-click `install-deps.bat` a second time to finish installing dependencies).
  3. Launch normally by double-clicking `onCallendar.vbs` (if `winget` or Node.js installation is blocked, use `onCallendar 1.1.0.exe` instead).

### Footprint & Security

* Portable executable: \~71 MB (bundled Electron runtime + `app.asar`).
* Source archive: \~224 KB (no `node_modules` or bundled Electron binary).
* Local configs, `.ics` files, and OAuth tokens (`onCallendar.json`, `local.ics`, `config.local.json`, `settings.local.json`, and token files) are gitignored and excluded from release artifacts.

### Known Limitations

* Source archives require Node.js, network access, and `npm install`; on locked-down machines without `winget`, prefer `onCallendar 1.1.0.exe`.
* Direct drag-to-resize for event duration is not supported yet.
* Event pinning (unsupported natively by Google Calendar) is not provided.
* The toolbar cannot be hidden independently of invocation; image OCR relies on Windows system OCR; wider search ranges take longer.
=======
>>>>>>> 34381fe (docs: update README for v1.1.0 and add feature screenshots)

  1. Download and extract `onCallendar-v1.1.0-source.7z`.
  2. Double-click `install-deps.bat` (if Node.js is missing, it tries `winget` for Node.js LTS; double-click `install-deps.bat` a second time to finish installing dependencies).
  3. Launch normally by double-clicking `onCallendar.vbs` (if `winget` or Node.js installation is blocked, use `onCallendar 1.1.0.exe` instead).

### Footprint & Security

* Portable executable: \~71 MB (bundled Electron runtime + `app.asar`).
* Source archive: \~224 KB (no `node_modules` or bundled Electron binary).
* Local configs, `.ics` files, and OAuth tokens (`onCallendar.json`, `local.ics`, `config.local.json`, `settings.local.json`, and token files) are gitignored and excluded from release artifacts.

### Known Limitations

* Source archives require Node.js, network access, and `npm install`; on locked-down machines without `winget`, prefer `onCallendar 1.1.0.exe`.
* Direct drag-to-resize for event duration is not supported yet.
* Event pinning (unsupported natively by Google Calendar) is not provided.
* The toolbar cannot be hidden independently of invocation; image OCR relies on Windows system OCR; wider search ranges take longer.

MIT License ([License](https://github.com/airimaniatw/onCallendar/tree/main?tab=MIT-1-ov-file))