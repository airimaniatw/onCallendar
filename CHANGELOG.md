# Changelog / 更新紀錄

All notable changes to **onCallendar** are documented in this file.

## [1.1.3] - 2026-12-28

<details>
<summary>繁體中文</summary>

- 修正 Google 授權過期或被撤銷時產生的渲染問題，多來源載入改為部分失敗不中斷。
- 修正 Google 日曆事件顏色一致性問題
- 剪貼簿匯入行為改為直接帶入編輯器。
- 調整設定頁版面與提示文案內容。

</details>

<details>
<summary>English</summary>

- Fixed rendering failures on expired or revoked Google auth, with partial-failure tolerance for multi-source loads.
- Fixed Google Calendar event color consistency and cross-calendar moves.
- Clipboard import now opens the editor directly.
- Refined settings layout and tooltip/prompt copy.

</details>


## [1.1.2] - 2026-12-27

<details>
<summary>繁體中文</summary>

- 實裝熱鍵功能並加入熱鍵黑灰名單。
- 備份改為加密封存 Client Secret 以提升安全性。
- 微調物件排版、顯示與相關設定（+N 改為純數量顯示並移除圓點）。
- 調整下沉機制與排序邏輯並除錯。
- 超過 7 天的長跨度活動於溢位時整段收納並計入 +N 徽章。

</details>

<details>
<summary>English</summary>

- Implemented hotkeys with allow/blocklist support.
- Encrypted Client Secret storage in backups to improve security.
- Refined layout, rendering, and settings (+N now shows plain count without color dots).
- Adjusted window unpin/lowering behavior and sorting logic, with bug fixes.
- Collapsed multi-day events longer than 7 days as a whole into +N on overflow.

</details>

## [1.1.1] - 2026-12-25
- 完成初步除錯。 / Initial debugging completed.

## [1.1.0] - 2026-12-24
- 釋出首個公開版本。 / First public release.

## [1.0.1] - 2026-12-21
- 加上黑暗模式 / Added dark mode support.

## [1.0.0] - 2026-12-20
- 初始發布 / Initial release.
