'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'parser.js'), 'utf8');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(src, ctx);
const P = ctx.window.CW.parser;
const NOW = vm.runInContext('new Date(2026, 11, 24)', ctx);

function parse(text) {
  return P.parse(text, NOW);
}

test('案例1：單行中文餐廳資訊', () => {
  const r = parse('Arrow哥,下周吃飯餐廳的訊息如下: 餐廳::鮮定位生猛活海鮮 地址:臺北市中山區正義里長安東路一段67號 日期:12/28 18:30');
  assert.strictEqual(r.title, 'Arrow哥,下周吃飯餐廳的訊息如下');
  assert.strictEqual(r.date, '2026-12-28');
  assert.strictEqual(r.startTime, '18:30');
  assert.strictEqual(r.endTime, '19:30');
  assert.strictEqual(r.location, '臺北市中山區正義里長安東路一段67號');
  assert.ok(r.description.includes('鮮定位生猛活海鮮'));
});

test('案例2：OCR 日期與標題混排', () => {
  const r = parse('2026.12 · 23 - 2026 · 12 25 2026 華 山 聖 誕 村 好 事 在 發 聲 : 聖 誕 夜 街 頭 …');
  assert.strictEqual(r.date, '2026-12-23');
  assert.strictEqual(r.endDate, '2026-12-25');
  assert.strictEqual(r.startTime, null);
  assert.strictEqual(r.endTime, null);
  assert.strictEqual(r.location, '');
  assert.ok(r.title.includes('華山聖誕村好事在發聲'));
});

test('案例3：OCR 混亂文字不誤判時間', () => {
  const r = parse('光 一 -- 花 圔 M | 2026 / 12 / 31 ㄖ 止 • ! 00-22 , 0 ~ , 松 菸 夜 光 花 園 光 影 展 THE LUMINOUSGARDEN 2 0 2 6 - 01 - 31 - 2 0 2 6 -12 - 31');
  assert.ok(r.date === '2026-01-31' || r.date === '2026-12-31');
  assert.notStrictEqual(r.startTime, '09:00');
  assert.ok(r.title.includes('松菸夜光花園光影展'));
});

test('案例4：Markdown 連結與民國日期', () => {
  const r = parse('[**最強台灣媽——媽祖文化展展覽活動**](https://www.expopark.taipei/News_Photo_Content.aspx?n=247&s=4630)\n\n- [*116-01-01 ~ 116-04-06*]\n- [*1000 - 1800*]\n- [*流行館*]');
  assert.strictEqual(r.title, '最強台灣媽——媽祖文化展展覽活動');
  assert.strictEqual(r.date, '2027-01-01');
  assert.strictEqual(r.endDate, '2027-04-06');
  assert.strictEqual(r.startTime, '10:00');
  assert.strictEqual(r.endTime, '18:00');
  assert.strictEqual(r.location, '流行館');
});

test('案例5：多欄位活動資訊', () => {
  const r = parse('主辦單位｜剝皮寮歷史街區、臺北市立大學\n協辦單位｜臺北市立大學公共事務學系、致伸科技股份有限公司\n特別感謝｜龍山聚樂部\n日期時間｜2026/12/22～2027/02/28\n開放參觀時間｜09:00-18:00\n活動展間｜173-33號展間（遊客服務中心後方）\n參加方式｜自由參觀。\n公休時間｜每週一固定公休，公休日無對外開放。');
  assert.notStrictEqual(r.title, '主辦單位｜剝皮寮歷史街區、臺北市立大學');
  assert.strictEqual(r.date, '2026-12-22');
  assert.strictEqual(r.endDate, '2027-02-28');
  assert.strictEqual(r.startTime, '09:00');
  assert.strictEqual(r.endTime, '18:00');
  assert.strictEqual(r.location, '173-33號展間（遊客服務中心後方）');
  assert.ok(r.description.includes('主辦單位'));
  assert.ok(r.description.includes('協辦單位'));
  assert.ok(r.description.includes('特別感謝'));
  assert.ok(r.description.includes('參加方式'));
  assert.ok(r.description.includes('公休時間'));
});

test('中文純文字：日期與時間區間', () => {
  const r = parse('2026年12月25日 14:00-16:00 台北市信義區會議室');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.startTime, '14:00');
  assert.strictEqual(r.endTime, '16:00');
});

test('英文純文字：日期可辨識', () => {
  const r = parse('Meeting on 2026/12/25 from 09:00 to 10:00 at Taipei Office');
  assert.strictEqual(r.date, '2026-12-25');
});

test('中英混合：日期與時間', () => {
  const r = parse('2026/12/25 09:00-10:00 Team Sync');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.startTime, '09:00');
  assert.strictEqual(r.endTime, '10:00');
});

test('無欄位標籤：相對日期', () => {
  const r = parse('明天下午3點開會');
  assert.strictEqual(r.date, '2026-12-25');
});

test('只有日期：視為全天', () => {
  const r = parse('2026/12/25');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.allDay, true);
});

test('只有時間：預設結束時間 +60 分鐘', () => {
  const r = parse('14:00');
  assert.strictEqual(r.startTime, '14:00');
  assert.strictEqual(r.endTime, '15:00');
});

test('日期與時間同一行', () => {
  const r = parse('日期:12/28 18:30');
  assert.strictEqual(r.date, '2026-12-28');
  assert.strictEqual(r.startTime, '18:30');
  assert.strictEqual(r.endTime, '19:30');
});

test('日期跨年區間', () => {
  const r = parse('2026/12/30～2027/01/02');
  assert.strictEqual(r.date, '2026-12-30');
  assert.strictEqual(r.endDate, '2027-01-02');
});

test('民國年轉西元', () => {
  const r = parse('116-01-01 ~ 116-04-06');
  assert.strictEqual(r.date, '2027-01-01');
  assert.strictEqual(r.endDate, '2027-04-06');
});

test('OCR 拆散數字', () => {
  const r = parse('2 0 2 6 - 1 2 - 2 3');
  assert.strictEqual(r.date, '2026-12-23');
});

test('OCR 將分隔符誤認為數字', () => {
  const r = parse('2026|12|28');
  assert.strictEqual(r.date, '2026-12-28');
});

test('地址與場館同時出現', () => {
  const r = parse('地點：臺北市中山區長安東路一段67號 松山文創園區');
  assert.ok(r.location.includes('長安東路一段67號'));
});

test('多個可能地點：優先明確地點標籤', () => {
  const r = parse('地點：A館\n備註：B館');
  assert.strictEqual(r.location, 'A館');
});

test('多段落活動資訊：標題不取主辦單位行', () => {
  const r = parse('活動名稱：秋季設計展\n主辦單位：某某公司\n日期：2026/12/25\n時間：10:00-18:00\n地點：松山文創園區');
  assert.strictEqual(r.title, '秋季設計展');
  assert.strictEqual(r.location, '松山文創園區');
});

test('全天活動', () => {
  const r = parse('2026/12/25 全天');
  assert.strictEqual(r.allDay, true);
  assert.strictEqual(r.startTime, '00:00');
  assert.strictEqual(r.endTime, '23:59');
});

test('無效日期不產生虛構日期', () => {
  const r = parse('2026/13/45');
  assert.strictEqual(r.date, null);
  assert.ok(r.warnings.some((w) => w.includes('日期')));
});

test('起訖日期顛倒不產生反向區間', () => {
  const r = parse('2026/12/30～2026/12/01');
  assert.ok(!(r.startDate && r.endDate && r.startDate > r.endDate));
});

test('未辨識文字完整保留', () => {
  const r = parse('亂碼ABC 無欄位');
  assert.ok(r.title.includes('亂碼ABC'));
  assert.ok(r.description.includes('亂碼ABC'));
});