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
const parse = (text) => P.parse(text, NOW);

test('F1 單行：餐廳:: 與地址、日期標籤各自歸位', () => {
  const r = parse('Arrow哥,下周吃飯餐廳的訊息如下: 餐廳::鮮定位生猛活海鮮 地址:臺北市中山區正義里長安東路一段67號 日期:12/28 18:30');
  assert.strictEqual(r.title, 'Arrow哥,下周吃飯餐廳的訊息如下');
  assert.strictEqual(r.location, '臺北市中山區正義里長安東路一段67號');
  assert.strictEqual(r.date, '2026-12-28');
  assert.strictEqual(r.startTime, '18:30');
  assert.strictEqual(r.endTime, '19:30');
  assert.ok(r.description.includes('鮮定位生猛活海鮮'));
});

test('F2 多行：餐廳::、地址、日期、時間 四個欄位不互相污染', () => {
  const r = parse('餐廳:: 貳樓\n地址: 台北市中正區八德路一段1號\n日期: 2026/12/24\n時間: 18:30~20:00');
  assert.strictEqual(r.title, '貳樓');
  assert.strictEqual(r.location, '台北市中正區八德路一段1號');
  assert.strictEqual(r.date, '2026-12-24');
  assert.strictEqual(r.startTime, '18:30');
  assert.strictEqual(r.endTime, '20:00');
});

test('F3 雙冒號標籤不會被當成地點或標題殘留', () => {
  const r = parse('餐廳:: 貳樓\n日期: 12/31\n時間: 19:00');
  assert.strictEqual(r.title, '貳樓');
  assert.strictEqual(r.location, '');
  assert.strictEqual(r.date, '2026-12-31');
});

test('F4 備註行不搶標題，地點仍取自地點標籤', () => {
  const r = parse('備註：請自備水杯\n地點：A館\n日期：12/26');
  assert.notStrictEqual(r.title, '備註:請自備水杯');
  assert.ok(!r.title.includes('請自備水杯'));
  assert.strictEqual(r.location, 'A館');
  assert.strictEqual(r.date, '2026-12-26');
});

test('F5 全形冒號與豎線分隔皆可解析', () => {
  const r = parse('標題｜聖誕市集\n日期｜2026-12-25\n時間｜10:00~18:00\n地點｜華山1914');
  assert.strictEqual(r.title, '聖誕市集');
  assert.strictEqual(r.location, '華山1914');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.startTime, '10:00');
  assert.strictEqual(r.endTime, '18:00');
});

test('F6 簡體標籤輸入仍可辨識（繁體為主要目標，簡體相容）', () => {
  const r = parse('活动名称：秋季设计展\n地点：松山文创园区\n日期：2026/12/25\n时间：10:00-18:00');
  assert.strictEqual(r.title, '秋季设计展');
  assert.strictEqual(r.location, '松山文创园区');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.startTime, '10:00');
  assert.strictEqual(r.endTime, '18:00');
});

test('F7 英文介面欄位仍可辨識', () => {
  const r = parse('Event Name: Winter Market\nLocation: Taipei Office\nDate: 2026/12/25\nTime: 09:00-10:00');
  assert.strictEqual(r.title, 'Winter Market');
  assert.strictEqual(r.location, 'Taipei Office');
  assert.strictEqual(r.date, '2026-12-25');
  assert.strictEqual(r.startTime, '09:00');
  assert.strictEqual(r.endTime, '10:00');
});

test('F8 無標籤多行：首行為標題，日期時間地點仍可抽出', () => {
  const r = parse('週末市集\n12/27 11:00-17:00\n台北市信義區松高路11號');
  assert.strictEqual(r.title, '週末市集');
  assert.strictEqual(r.location, '台北市信義區松高路11號');
  assert.strictEqual(r.date, '2026-12-27');
  assert.strictEqual(r.startTime, '11:00');
  assert.strictEqual(r.endTime, '17:00');
});

test('F9 標籤文字不會殘留在標題或地點', () => {
  const r = parse('活動名稱: 秋季設計展\n主辦單位: 文化局\n日期: 2026/12/25\n時間: 10:00-18:00\n地點: 松山文創園區');
  assert.strictEqual(r.title, '秋季設計展');
  assert.strictEqual(r.location, '松山文創園區');
  for (const label of ['活動名稱', '主辦單位', '日期', '時間', '地點']) {
    assert.ok(!r.title.includes(label), `標題不應含標籤 ${label}`);
    assert.ok(!r.location.includes(label), `地點不應含標籤 ${label}`);
  }
});

test('F10 英文單行混合欄位：標題不夾帶日期與時間', () => {
  const r = parse('Title: Team Sync at 2026/12/25 09:00-10:00, Venue: HQ Room 3');
  assert.ok(!/\d/.test(r.title), `標題不應含數字：${r.title}`);
  assert.ok(!r.title.includes('Venue'));
  assert.strictEqual(r.location, 'HQ Room 3');
  assert.strictEqual(r.date, '2026-12-25');
});

test('F11 空字串不虛構日期並給出警告', () => {
  const r = parse('');
  assert.strictEqual(r.date, null);
  assert.strictEqual(r.title, '新行程');
  assert.ok(r.warnings.some((w) => w.includes('日期')));
});

test('F12 標籤順序不影響地點判定', () => {
  const a = parse('餐廳:: 貳樓\n地址: 台北市中正區八德路一段1號');
  const b = parse('地址: 台北市中正區八德路一段1號\n餐廳:: 貳樓');
  assert.strictEqual(a.location, '台北市中正區八德路一段1號');
  assert.strictEqual(b.location, '台北市中正區八德路一段1號');
  assert.strictEqual(a.title, '貳樓');
  assert.strictEqual(b.title, '貳樓');
});

test('F13 簡體標籤於入口正規化後與繁體輸入結果一致', () => {
  const simplified = parse('活动名称：秋季设计展\n地点：松山文创园区\n日期：2026/12/25\n时间：10:00-18:00');
  const traditional = parse('活動名稱：秋季設計展\n地點：松山文創園區\n日期：2026/12/25\n時間：10:00-18:00');
  /* 入口只正規化欄位標籤，不改寫使用者內容，因此逐欄位比對抽取結果。 */
  for (const key of ['date', 'endDate', 'startTime', 'endTime']) {
    assert.strictEqual(simplified[key], traditional[key], `欄位 ${key} 應一致`);
  }
  assert.strictEqual(simplified.title, '秋季设计展');
  assert.strictEqual(traditional.title, '秋季設計展');
  assert.strictEqual(simplified.location, '松山文创园区');
  assert.strictEqual(traditional.location, '松山文創園區');
});

test('F14 英文標籤與場館提示字、AM/PM、CHECK-IN 皆可辨識', () => {
  const venue = parse('Title: Team Sync at 2026/12/25 09:00-10:00, Venue: HQ Room 3');
  assert.strictEqual(venue.location, 'HQ Room 3');
  assert.strictEqual(venue.date, '2026-12-25');

  const am = parse('Meeting 2026/12/25 9:30 AM');
  assert.strictEqual(am.startTime, '09:30');
  assert.strictEqual(am.endTime, '10:30');

  const checkin = parse('CHECK-IN: 18:30\nDate: 2026/12/25');
  assert.strictEqual(checkin.startTime, '18:30');
  assert.strictEqual(checkin.location, '');
});

test('F15 parser.js 原始碼不含簡體異形字', () => {
  const simplifiedSet = (
    '简体时间点场馆会电话号楼结闭开关门问题实际现设计划资讯录选择显确认删编辑复杂单双对应' +
    '该据数总统类别种样与为从后无旧术机权条来极构树档检横樱欢欧气汇汉汤沟没泪泽洁洒浅' +
    '浆测济浏浓涂涛润涧涨淀渊渐渔渗温湾湿溃滚满滤滥滨滩潜澜灭灯灵灾炉炼烂烛烟烦烧热焕爱' +
    '爷牵独狭狮狱猎猪猫献画畅疗疮疯痒痪痛痴瘫瘾癣癫皱盏盐监盖盗盘着睁睐瞒瞩矫矿码砖砚' +
    '础硕碍碱礼祷祸禄禅离积称秽税稳穷窃窍窗窝窥竖竞笃笋笔笼筑筛筹签箩篮篱粮纠红约级纪纯' +
    '纳纵纷纸纹纺线练组细织终经绕绘给络绝继绩绪续绿缀缆缓编缘缚缝缩缴网罗罚罢翘耸耻职联' +
    '聪肃节苏苹茧荐药莱莲获莹莺萝萤营萧萨葱蒋蓝蓟蔷蔼蕴薮藓虏虑虚虫虽虾蚀蚁蚂蚕蛊蛮蜕蜗' +
    '蝇蝉蝎蝼螨衅衔补衬袄装裤见观规视览觉触誉计订认讥讨让训议记讲讳讶许论讼讽访证评识诉' +
    '诊词译试诗诚话诞询详语误说诵请诸诺读课谁调谅谈谊谋谎谓谜谢谣谨谱谷贝负贡财责贤败账' +
    '货质贩贪贫购贮贯贰贱贴贵贷贸费贺贼贾贿赁赂赃赋赌赎赏赐赔赖赚赛赞赠赢赵赶趋践踪躯车' +
    '轨轩转轮软轰轴轻载轿较辅辆辈辉辑输辖辗辙辩边辽达迁过迈运还这进远违连迟迹适逊递逻遗' +
    '遥邓邮邻郑酱释鉴针钉钓钟钢钥钦钧钩钮钱钳钻铁铃铅铜铝铠铸铺链销锁锄锅锈锋锐错锡锣锤' +
    '锦键锯锰镇镜长闪闯闰闲闷闸闹闻阀阁阅队阳阴阵阶际陆陈陕险随隐隶难雾静韦韩页顶项顺须' +
    '顽顾顿颁颂预颅领颇颈颊颌频颓颖颗题颜额颠颤风飞饭饮饰馆马驭驮驯驰驱驳驴驶驻驼驾驿骂' +
    '验骏骑骗骚骤鱼鲁鲜鸟鸡鸣鸥鸦鸽鸿鹅鹏鹤鹰麦黄齐齿龄龙龟'
  ).split('');
  const offenders = simplifiedSet.filter((ch) => src.includes(ch));
  assert.deepStrictEqual(offenders, [], `不應出現簡體異形字：${offenders.join(' ')}`);
});