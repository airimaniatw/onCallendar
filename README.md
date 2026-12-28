# onCallendar

> **on call + calendar = onCallendar** 低干擾高效率的分流桌面行事曆——該看的時候浮出來，看完就退回背景。  
> A low-friction, source-isolated desktop calendar widget—surfaces when you glance, steps back when you work.

[中文](#%E4%B8%AD%E6%96%87) | [English](#english)

<img src="assets/readme/99-oncallendar.jpg">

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


### 特色展示 (點擊展開截圖)

<details>
<summary><strong>邊緣觸發顯示</strong> — 滑鼠移至邊緣、停駐延遲與釘選置頂／透明度設定</summary>

<img src="assets/readme/01-reveal.jpg" alt="邊緣觸發顯示" />

</details>

<details>
<summary><strong>剪貼簿辨識</strong> — 貼上文案或海報 OCR 自動解析日期、時間與地點</summary>

<img src="assets/readme/02-clipboard.jpg" alt="剪貼簿辨識" />
<img src="assets/readme/02-ocr.jpg" alt="圖片 OCR 辨識" />

</details>

<details>
<summary><strong>拖曳與熱鍵</strong> — 滑鼠拖曳、Ctrl 複製與全域／局部熱鍵</summary>

<img src="assets/readme/03-drag-hotkey.jpg" alt="拖曳與熱鍵" />

</details>

<details>
<summary><strong>工具列氣泡</strong> — 滑鼠／組合鍵行為設定與系統匣本週行程氣泡</summary>

<img src="assets/readme/04-icon.jpg" alt="工具列氣泡" />

</details>

<details>
<summary><strong>自訂週月檢視</strong> — 月／週視圖切換、目前所在週置頂與可調整顯示行數</summary>

<img src="assets/readme/05-view.jpg" alt="自訂週月檢視" />

</details>

<details>
<summary><strong>支援地圖與連結</strong> — 直接點擊開啟附註超連結與外部地圖</summary>

<img src="assets/readme/06-link.jpg" alt="支援地圖與連結" />

</details>

<details>
<summary><strong>明亮與黑暗模式</strong> — 可切換明亮／黑暗模式與介面語系</summary>

<img src="assets/readme/00-theme.jpg" alt="明亮與黑暗模式" />

</details>


### 安裝方式

Release 提供兩種包，依需求選一種即可（檔名與實際版本以各 Release 資產為準）：

* **免安裝執行檔（`onCallendar <版本>.exe`，Windows x64 portable，約 71 MB）**：免裝 Node.js、免跑 `npm install`，下載後直接雙擊啟動。

* **原始碼壓縮包（`onCallendar-v<版本>-source.7z`，約 224 KB）**：不含 `node_modules` 與 Electron 執行檔，需自行安裝相依套件後啟動。

* **途徑 A（自己會裝 Node.js、會用命令提示字元跑 npm）**

  1. 下載並解壓該版本的 `onCallendar-v<版本>-source.7z`。
  2. 安裝 Node.js LTS（含 `npm`）。
  3. 在解壓資料夾執行 `npm install`。
  4. 啟動：執行 `npm start`（或雙擊 `onCallendar.vbs`）。需要自建安裝包可跑 `npm run dist:win` 或 `npm run dist:mac`。

* **途徑 B（不懂途徑 A 在說什麼、只想按兩下安裝，之後用正常入口開啟）**

  1. 下載並解壓該版本的 `onCallendar-v<版本>-source.7z`。
  2. 雙擊 `install-deps.bat` 安裝相依套件（若缺 Node.js 會嘗試用 `winget` 裝 Node.js LTS；裝完後再雙擊一次 `install-deps.bat` 完成套件安裝）。
  3. 日常啟動：雙擊 `onCallendar.vbs` 開啟行事曆（若封鎖 `winget` 或禁止安裝 Node.js，此原始碼包無法在該機啟動，請改用對應版本的 `onCallendar <版本>.exe`）。

### 程式體積

* **免安裝執行檔（`onCallendar <版本>.exe`）**：約 **71 MB**（已內含 Electron 執行環境與 `app.asar`，首次解壓啟動會占部分暫存空間）。
* **原始碼包（`onCallendar-v<版本>-source.7z`）**：約 **224 KB**，不含 `node_modules` 與獨立 Electron 執行檔。
* **開發／依賴環境參考**：以 Electron 33 執行時實測，完成依賴安裝並啟動後總佔用約 **269 MB**（執行時約 268.04 MB，含 `electron.exe` 約 180 MB、`locales` 約 40 MB；應用本體約 0.57 MB），建議放在獨立工具資料夾而非系統桌面。

### 使用語言

以 Electron 搭配 JavaScript／HTML／CSS 建構（主行程、預載橋接、渲染視圖與語系模組分離），維持可攜與本機維護彈性。

### 安全邊界

* 原始碼開源可檢視，設定與權杖存放於本機（`onCallendar.json`、`local.ics`、`config.local.json`、`settings.local.json` 與權杖檔已列入 `.gitignore`，打包與原始碼包均不納入）。
* 採本機端 OAuth PKCE 搭配自填 Client ID，不經過第三方中繼伺服器代收帳密。
* 匯出備份可選擇是否納入 Client Secret（納入時以 AES-256-GCM 加密封存）；若含帳號、權杖或私密訂閱網址，仍視同敏感資料保存，勿公開分享。

### 登入方式

1. 到 [Google Cloud Console](https://console.cloud.google.com/apis/credentials) 建立「桌面應用程式」OAuth 用戶端並啟用 Google Calendar API。
2. 在「設定 → 帳號」填入 **OAuth Client ID**（無申請可免填 **Client Secret (optional)**），先按 **儲存** 再按連線完成授權。
3. 不熟 OAuth 者也可先用 ICS 或本機日曆（`local.ics` 會記住先前指定的顏色）。

### 已知限制

* 若下載原始碼包（`.7z`），首次使用需 Node.js、網路與 `npm install`；無開發環境的機器請改用對應版本可攜執行檔（請至 Releases 下載對應的 `onCallendar <版本>.exe`）。
* 不支援直接拖曳調整事件時長（尚未定出不易誤觸的互動與防呆機制）。
* 不提供 Google 原生未支援的「活動釘選」屬性。
* 工具列僅支援呼叫，不提供獨立隱藏。
* 圖片 OCR 僅支援 Windows 系統 OCR；搜尋區間越大，查詢耗時越長。
* 外部視窗持有焦點時，滑鼠移入或貼邊上浮不會搶焦點；`Esc` 若無作用（例如滿版狀態），請先點擊視窗。
* 掉釘後有短暫冷卻期，期間再次觸發邊緣或滑入可能暫不生效。
* 系統匣圖示於部分 Windows 環境仍可能受通知區域快取影響而進入收藏區；備份存檔時的原生覆蓋確認框屬 OS 層限制，無法套用應用程式主題。
* 含 `Client Secret` 的備份採跨機 `AES-256-GCM` 封存以防隨手檢視，但不等同高強度密鑰管理，仍應妥善保存。


### 已知問題與排除方法

- **現象**：啟動時若遇到 Google OAuth 憑證過期或被撤銷，主畫面可能渲染失敗。
- **排除**：進入 **設定** 停用 Google 來源或重新授權 Google 帳號（亦可先從備份還原設定後再重新授權）。
- **修正**：1.1.3 起會顯示授權失效提示，不再中斷主畫面；請重新授權以恢復 Google 來源。


MIT License（[授權條款](https://github.com/airimaniatw/onCallendar/tree/main?tab=MIT-1-ov-file)）

---

## English

### What It Is

A low-friction, high-efficiency desktop calendar widget with source isolation—separating daily schedules, occasional events, and shared lists so it never hijacks your main workspace.

### Design Dimensions

Ordered by everyday workflow:

1. **Data Boundaries**: Switch between Google Calendar, ICS subscriptions, and local calendars to prevent external schedules from flooding the view or leaking in screenshots.
2. **Spatial Footprint**: Pin-to-top, blur-sink, opacity, edge slide-in/out, and a system tray bubble—no permanent taskbar hogging.
3. **Interaction Friction**: Drag-and-drop in both main cells and `+N` popovers, `Ctrl` to duplicate, `Esc` to cancel, clipboard quick-create, and multi-step undo from the status bar.
4. **Trust & Transparency**: Open-source and auditable, using OAuth PKCE and user-supplied credentials with no third-party relay servers.
5. **Disaster Recovery**: Portable JSON backups to restore preferences and connection state after a reinstall or PC migration.

### Pain Points Solved

| Scenario & Pain Point | Design & Solution |
| --- | --- |
| Concert dates, exhibitions, and family lists all crammed into one view destroy signal-to-noise—burying priorities, stealing focus, and exposing private events during screenshots or screen shares | Source-isolated switching so only the calendar you care about right now takes the stage |
| Checking a date while writing, coding, or replying means switching browser tabs or dragging windows around, breaking flow | Edge slide-in/out, temporary pin-to-top, blur-sink, and a tray bubble for this week's schedule |
| Rescheduling a holiday trip or booking the next yoga class shouldn't require reopening a form, and accidental edits or deletions shouldn't force a manual hunt | Drag-to-reschedule, `Ctrl` duplicate, and multi-step status-bar undo so you can step right back |
| Event posts on Facebook are walls of text or locked inside flyers—manual entry is slow and error-prone, so you skip logging them | Semi-automated text and image OCR clipboard import mapped directly into form fields |
| Reinstalling Windows, switching machines, or an `AppData` wipe forces you to rebuild window prefs and connections from scratch | JSON export/import backup for fast migration or post-crash recovery |
| Closed-source paid tools change rules or ship weird bugs and leave you waiting with no way to inspect storage or tweak behavior | Open-source, inspectable, and customizable with local control over settings and licensing boundaries |

### Feature Showcase (Click to expand screenshots)

<details>
<summary><strong>Edge Reveal</strong> — Hover/edge trigger, dwell delay, pin-to-top & opacity</summary>

<img src="assets/readme/01-reveal.jpg" alt="Edge Reveal" />

</details>

<details>
<summary><strong>Clipboard & OCR Import</strong> — Parse dates, times & locations from text or images</summary>

<img src="assets/readme/02-clipboard.jpg" alt="Clipboard Import" />
<img src="assets/readme/02-ocr.jpg" alt="OCR Import" />

</details>

<details>
<summary><strong>Drag & Hotkeys</strong> — Drag-and-drop, Ctrl copy & global/local hotkeys</summary>

<img src="assets/readme/03-drag-hotkey.jpg" alt="Drag & Hotkeys" />

</details>

<details>
<summary><strong>Toolbar & Tray Bubble</strong> — Mouse/combo actions & weekly schedule bubble</summary>

<img src="assets/readme/04-icon.jpg" alt="Toolbar & Tray Bubble" />

</details>

<details>
<summary><strong>Custom Week & Month View</strong> — View toggle, pin current week & row count</summary>

<img src="assets/readme/05-view.jpg" alt="Custom Week & Month View" />

</details>

<details>
<summary><strong>Maps & Links</strong> — Open note URLs and external maps directly</summary>

<img src="assets/readme/06-link.jpg" alt="Maps & Links" />

</details>

<details>
<summary><strong>Light & Dark Theme</strong> — Switch light/dark themes & UI language</summary>

<img src="assets/readme/00-theme.jpg" alt="Light & Dark Theme" />

</details>

### Installation

Releases provide two distribution formats—pick whichever fits your setup (exact filenames follow each release's assets):

* **Portable executable (`onCallendar <version>.exe`, Windows x64 portable, ~71 MB)**: No Node.js or `npm install` required; double-click to run.

* **Source archive (`onCallendar-v<version>-source.7z`, ~224 KB)**: Excludes `node_modules` and the Electron binary; install dependencies before launching.

* **Path A (Comfortable with Node.js and running `npm` in a terminal)**

  1. Download and extract `onCallendar-v<version>-source.7z` for the target release.
  2. Install Node.js LTS (includes `npm`).
  3. Run `npm install` inside the extracted folder.
  4. Launch with `npm start` (or double-click `onCallendar.vbs`). To build installers locally, run `npm run dist:win` or `npm run dist:mac`.

* **Path B (Just want double-click setup, then normal entry points)**

  1. Download and extract `onCallendar-v<version>-source.7z` for the target release.
  2. Double-click `install-deps.bat` to install dependencies (if Node.js is missing, it tries `winget` for Node.js LTS; run `install-deps.bat` once more afterward to finish).
  3. Daily launch: double-click `onCallendar.vbs` (if `winget` is blocked or Node.js installs are disallowed, use `onCallendar <version>.exe` for that release instead).

### Footprint

* **Portable executable (`onCallendar <version>.exe`)**: ~**71 MB** (bundles the Electron runtime and `app.asar`; first extraction/launch uses temporary disk space).
* **Source archive (`onCallendar-v<version>-source.7z`)**: ~**224 KB**, excluding `node_modules` and a standalone Electron binary.
* **Dev / dependency reference**: Measured on Electron 33 after dependency install, total footprint is ~**269 MB** (~268.04 MB at runtime, including `electron.exe` ~180 MB and `locales` ~40 MB; app code ~0.57 MB). Keep it in a dedicated tools folder rather than on the desktop.

### Tech Stack

Built with Electron plus JavaScript/HTML/CSS (decoupled main process, preload bridge, renderer views, and locale modules) for portability and local maintainability.

### Security Boundaries

* Source code is open and inspectable; settings and tokens are stored locally (`onCallendar.json`, `local.ics`, `config.local.json`, `settings.local.json`, and token files are listed in `.gitignore` and excluded from builds and source archives).
* Uses local OAuth PKCE with a self-supplied Client ID, with no third-party relay server handling credentials.
* Exported backups can optionally include the Client Secret (encrypted at rest with AES-256-GCM when included); treat any backup containing accounts, tokens, or private subscription URLs as sensitive data and do not share publicly.

### Sign-in Guide

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create a **Desktop app** OAuth client, and enable the Google Calendar API.
2. In **Settings → Accounts**, enter your **OAuth Client ID** (**Client Secret (optional)** can be left blank if not used), click **Save**, then click **Connect** to authorize.
3. If you prefer not to use OAuth, you can start with ICS or the local calendar (`local.ics` remembers previously assigned colors).

### Known Limitations

* Source archives (`.7z`) require Node.js, network access, and `npm install` on first run; on machines without a development environment, use the matching portable build from Releases (`onCallendar <version>.exe`).
* Dragging events to resize their duration is not supported yet (an accidental-edit guard and interaction spec are still pending).
* Event pinning is not available because Google Calendar does not natively support it.
* The toolbar can only be summoned, not hidden independently.
* Image OCR relies on Windows system OCR; wider search ranges take longer to query.
* When an external window holds focus, hover or edge-snap reveal will not steal focus; if `Esc` does not respond (for example, in full-screen mode), click inside the window first.
* After unpinning, a short cooldown applies, during which re-triggering via edge or hover may be temporarily ignored.
* On some Windows setups, the system tray icon may still move into the overflow area due to notification-area caching; native overwrite confirmation dialogs during backup saves are an OS-level limitation and cannot adopt the app theme.
* Backups that include a `Client Secret` use cross-machine AES-256-GCM packaging to deter casual viewing rather than high-assurance key management, so store them carefully.


### Known Issues & Workarounds

- **Symptom**: On startup, if Google OAuth credentials are expired or revoked, the main view may fail to render.
- **Workaround**: Open **Settings** to disable the Google source or reauthorize your Google account (restoring from a backup first may also help before reauthorizing).
- **Fix**: Starting with 1.1.3, an authorization-expired notice is shown instead of interrupting the main view; reauthorize to restore the Google source.


MIT License ([License](https://github.com/airimaniatw/onCallendar/tree/main?tab=MIT-1-ov-file))
