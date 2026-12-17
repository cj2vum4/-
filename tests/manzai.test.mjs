/**
 * 《滿載而歸》API 測試：五個人從迎賓走到復盤。
 *
 *   npm run build && npm start        # 需要 .env.local 的 MANZAI_CONTENT_KEY
 *   npm run test:manzai
 *
 * 重點：誰在什麼時候看得到什麼，以及帳有沒有算對。
 * 這個 repo 是公開的，所以測試裡不寫任何劇本文字——要比對的機密字從加密內容檔讀出來。
 */
import { createDecipheriv } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { BASE, makeChecker } from "./helpers.mjs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const raw = Buffer.from(readFileSync("content/online/manzai/content.enc", "utf8"), "base64");
const d = createDecipheriv("aes-256-gcm", Buffer.from(process.env.MANZAI_CONTENT_KEY, "hex"), raw.subarray(0, 12));
d.setAuthTag(raw.subarray(12, 28));
const C = JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString("utf8"));

const { check, ok, done } = makeChecker();
const PIN = "test-pin";
const ROLES = ["ahai", "jinfa", "nianci", "guodong", "peggy"];

async function call(path, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${BASE}/api/online${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const randomDay = () => new Date(Date.UTC(2100 + Math.floor(Math.random() * 800), 0, 1 + Math.floor(Math.random() * 365))).toISOString().slice(0, 10);

async function open() {
  const r = await call("", { method: "POST", body: { script: "manzai", pin: PIN, date: randomDay() } });
  if (!r.json.code) throw new Error(JSON.stringify(r.json));
  const code = r.json.code;
  const T = {};
  for (const role of ROLES) T[role] = (await call(`/${code}/join`, { method: "POST", body: { roleId: role, nickname: `玩家${role}` } })).json.identity;
  const auth = (role) => ({ "x-role-id": role, "x-player-token": T[role].token });
  const host = async (game) => {
    const r = await call(`/${code}/host`, { method: "POST", headers: { "x-host-pin": PIN }, body: { action: "game", game } });
    return { ok: r.status === 200, msg: r.json.message, game: r.json.host?.game };
  };
  const state = async () => (await call(`/${code}/state`, { headers: { "x-host-pin": PIN } })).json.host;
  const me = async (role) => (await call(`/${code}/state`, { headers: auth(role) })).json.player;
  const play = async (role, op) => {
    const r = await call(`/${code}/game`, { method: "POST", headers: auth(role), body: op });
    return { ok: r.status === 200, msg: r.json.message, game: r.json.player?.game };
  };
  const next = async (fill = false) => host({ op: "next", from: (await state()).game.step.id, fill });
  const goto = async (step) => {
    for (let i = 0; i < 60; i++) {
      const g = (await state()).game;
      if (g.step.id === step) return g;
      const r = await next(true);
      if (!r.ok) throw new Error(`走不到 ${step}：${r.msg}`);
    }
    throw new Error(`走不到 ${step}`);
  };
  return { code, host, state, me, play, next, goto };
}

// 每一步都檢查所有玩家收到的資料，有沒有提早出現機密
const ORDER = [];
const before = (now, step) => !ORDER.includes(step) && now !== step;
async function scan(t, label) {
  const g = (await t.state()).game;
  ORDER.push(g.step.id);
  const leaks = [];
  for (const role of ROLES) {
    const p = await t.me(role);
    const text = JSON.stringify(p);
    if (before(g.step.id, "call")) for (const w of C.secrets.beforeCall) if (text.includes(w)) leaks.push(`${role} 看到「${w}」`);
    if (before(g.step.id, "act2")) for (const w of C.secrets.beforeAct2) if (text.includes(w)) leaks.push(`${role} 看到「${w}」`);
    if (before(g.step.id, "notice") && role !== "peggy" && !(role === "guodong" && !before(g.step.id, "act2")) && text.includes(C.secrets.noticeName)) leaks.push(`${role} 提早知道名字`);
    if (before(g.step.id, "flip")) for (const v of C.villagers) if (text.includes(v.back)) leaks.push(`${role} 看到 ${v.id} 號背面`);
    if (before(g.step.id, "debrief")) for (const x of Object.values(C.tactics)) if (text.includes(x.back)) leaks.push(`${role} 看到話術牌背面`);
    if (before(g.step.id, "envelope") && p.docs.some((x) => x.id === "LAST")) leaks.push(`${role} 看到最後一段的標題`);
    for (const other of ROLES) {
      if (other !== role && C.docs[other].some((x) => text.includes(x.body.slice(40, 80).replace(/\n/g, "\\n")))) leaks.push(`${role} 看到 ${other} 的角色本`);
    }
    for (const q of C.truth.questions) if (text.includes(q.host)) leaks.push(`${role} 看到題目答案`);
  }
  if (leaks.length) ok(`${label ?? g.step.id}：沒有提早洩漏`, false, [...new Set(leaks)].join("、"));
  return leaks.length;
}

console.log("\n[入場與保密]");
const t = await open();
const lobby = (await call(`/${t.code}/lobby`)).json.lobby;
check("大廳有 5 個角色", lobby.roles.length, 5);
ok("選角畫面沒有主持人的選角建議", !JSON.stringify(lobby).includes(C.roles[4].hint));
check("匿名不能操作", (await call(`/${t.code}/game`, { method: "POST", body: { op: "buy", n: 1 } })).status, 401);
check("還沒開始不能買船份", (await t.play("ahai", { op: "buy", n: 1 })).ok, false);
let p = await t.me("ahai");
ok("第一幕開放前讀不到", p.docs.every((x) => x.body === null));
check("開場現金", [p.game.me.cash, (await t.me("peggy")).game.me.cash], [100, 70]);
let g = await t.goto("act1");
p = await t.me("ahai");
check("第一幕自動開放、第二幕還鎖著", p.docs.map((x) => Boolean(x.body)), [true, false]);

console.log("\n[第一趟]");
await t.goto("1.open");
g = (await t.state()).game;
check("桌上 6 戶", g.table, [2, 3, 4, 5, 6, 7]);
ok("每人 5 張話術牌", g.players.every((x) => x.hand.length === 5));
ok("買 3 張", (await t.play("ahai", { op: "buy", n: 3 })).ok);
check("最多 6 張", (await t.play("ahai", { op: "buy", n: 4 })).ok, false);
await t.play("nianci", { op: "buy", n: 6 });
g = (await t.state()).game;
check("船份錢進寶箱", g.chest, 20 + 90);
await t.next();
const hand = (g, r) => g.players.find((x) => x.id === r).hand;
check("沒有的牌不能出", (await t.play("ahai", { op: "bid", villager: 2, cards: [...hand(g, "ahai")].slice(0, 3) })).ok, false);
for (const r of ["ahai", "jinfa"]) ok(`${r} 選 2 號`, (await t.play(r, { op: "bid", villager: 2, cards: hand(g, r).slice(0, 2) })).ok);
ok("念慈選 3 號", (await t.play("nianci", { op: "bid", villager: 3, cards: hand(g, "nianci").slice(0, 1) })).ok);
ok("可以放棄", (await t.play("peggy", { op: "bid", villager: 0, cards: [] })).ok);
check("沒結束不能往下", (await t.next()).ok, false);
p = await t.me("guodong");
ok("亮出前看不到別人選誰", !p.game.bid.groups.length && p.game.bid.ready.length === 4);
await t.host({ op: "call" });
p = await t.me("guodong");
ok("亮出後看得到編號、看不到牌", p.game.bid.groups.length === 2 && p.game.bid.groups.every((x) => x.sides.every((s) => s.score === undefined && !s.cards)));
await t.play("ahai", { op: "wish", to: "jinfa" });
check("單方面不算聯手", (await t.state()).game.bid.groups[0].sides.length, 2);
await t.play("jinfa", { op: "wish", to: "ahai" });
check("互相點頭才聯手", (await t.state()).game.bid.groups[0].sides.length, 1);
check("不能跟不同戶的人聯手", (await t.play("nianci", { op: "wish", to: "ahai" })).ok, false);
await t.host({ op: "flipCards" });
g = (await t.state()).game;
check("單獨一人直接拿到", g.people.find((x) => x.id === "nianci").villagers, [3]);
check("聯手的兩人還要分", g.waiting, ["ahai", "jinfa"]);
await t.play("ahai", { op: "split", villager: 2, take: "card" });
await t.play("jinfa", { op: "split", villager: 2, take: "fee" });
g = (await t.state()).game;
check("分好就結束這一輪", g.bid.stage, "done");
check("阿海拿鄉親、金發拿介紹費", [g.people[0].villagers, g.players[1].cash], [[2], 103]);
check("寶箱扣掉介紹費", g.chest, 110 + 30 - 3 + 30 - 3);
check("用掉的牌棄掉", hand(g, "ahai").length, 3);
await t.goto("1.sail");
const sail = { ahai: "keep", jinfa: "share", nianci: "guard", guodong: "share", peggy: "share" };
for (const [r, card] of Object.entries(sail)) await t.play(r, { op: "sail", card });
ok("別人的出海牌看不到", !("mySail" in (await t.me("jinfa")).game) || (await t.me("jinfa")).game.mySail === "share");
await t.next();
p = await t.me("jinfa");
ok("只公布有沒有少", p.game.sail.notice === C.ui.missing && !JSON.stringify(p.game.sail).includes("keep"));
check("只有國棟能問人數", [(await t.play("jinfa", { op: "count" })).ok, (await t.play("guodong", { op: "count" })).ok], [false, true]);
check("國棟問到 1 個", (await t.me("guodong")).game.ability.answer.includes("1"), true);
ok("阿海改選成交公", (await t.play("ahai", { op: "change", card: "share" })).ok);
check("全場只能改一次", (await t.play("ahai", { op: "change", card: "keep" })).ok, false);
await t.next();
g = (await t.state()).game;
check("寶物：改選後沒人藏私，顧船落空", g.players.map((x) => x.treasure), [1, 1, 0, 1, 1]);
const b1 = g.board[0];
check("第一趟分紅是入股的兩成", b1.out, b1.in * 0.2);
check("每張船份 2 元", (await t.me("nianci")).game.packet.dividend, 12);
await t.next();

console.log("\n[信件與交換]");
const dr = (await t.me("peggy")).game.drafts;
check("兩封草稿", dr.map((x) => x.to).sort(), ["ahai", "jinfa"]);
check("沒寫名字不能寄", (await t.play("peggy", { op: "letter", trip: 1, to: "ahai", name: "", ps: "", send: true })).ok, false);
check("別人不能寄", (await t.play("ahai", { op: "letter", trip: 1, to: "ahai", name: "x", ps: "", send: true })).ok, false);
await t.play("peggy", { op: "letter", trip: 1, to: "ahai", name: "阿海哥", ps: "", send: true });
await t.play("peggy", { op: "letter", trip: 1, to: "jinfa", name: "金發哥", ps: "", send: true });
p = await t.me("ahai");
ok("信上是寫好的名字", p.game.letters[0].text.includes("阿海哥"));
check("別人看不到這封信", (await t.me("nianci")).game.letters.length, 0);
const cash0 = p.game.me.cash;
await t.play("ahai", { op: "reply", letter: "1-ahai", pay: true });
p = await t.me("ahai");
check("付 10 元得一顆心", [p.game.me.cash, p.game.me.hearts], [cash0 - 10, 1]);
check("不能重複付", (await t.play("ahai", { op: "reply", letter: "1-ahai", pay: true })).ok, false);
await t.play("jinfa", { op: "reply", letter: "1-jinfa", pay: true });
await t.play("ahai", { op: "show", letter: "1-ahai", to: "nianci" });
check("私下給念慈看", (await t.me("nianci")).game.letters.length, 1);
await t.play("ahai", { op: "show", letter: "1-ahai", to: "all" });
check("只攤一封不算", (await t.state()).game.clash, false);
await t.play("jinfa", { op: "show", letter: "1-jinfa", to: "all" });
check("兩封都攤開，主持人會收到提醒", (await t.state()).game.clash, true);
const pc = (await t.state()).game.players[4].cash;
await t.host({ op: "expose" });
check("拆穿退一半", (await t.state()).game.players[4].cash, pc - 10);
ok("出價", (await t.play("ahai", { op: "offer", to: "nianci", give: { cash: 5, shares: 1, villagers: [2] }, want: { cash: 0, shares: 0, villagers: [3] } })).ok);
check("給不出來的不能出價", (await t.play("ahai", { op: "offer", to: "nianci", give: { cash: 9999, shares: 0, villagers: [] }, want: {} })).ok, false);
check("負數被擋", (await t.play("ahai", { op: "offer", to: "nianci", give: { cash: -5, shares: 0, villagers: [] }, want: {} })).ok, false);
check("媽媽不能轉讓", (await t.play("jinfa", { op: "offer", to: "nianci", give: { cash: 0, shares: 0, villagers: [1] }, want: {} })).ok, false);
const offer = (await t.me("nianci")).game.offers[0];
check("第三者不能代答", (await t.play("guodong", { op: "answer", offer: offer.id, yes: true })).ok, false);
await t.play("nianci", { op: "answer", offer: offer.id, yes: true });
g = (await t.state()).game;
ok("互換鄉親", g.people[0].villagers.includes(3) && !g.people[0].villagers.includes(2) && g.people[2].villagers.includes(2));
await t.play("guodong", { op: "say", to: "host", text: "我覺得很眼熟" });
check("悄悄話只有雙方看得到", [(await t.me("guodong")).game.chat.length, (await t.me("ahai")).game.chat.filter((x) => x.from === "guodong").length], [1, 0]);

console.log("\n[第二趟到表決]");
await t.goto("2.trade");
g = (await t.state()).game;
ok("2–5 號都已入股", [2, 3, 4, 5].every((v) => !g.table.includes(v)));
check("第二趟分紅是累計入股的三成", g.board[1].out, (g.board[0].in + g.board[1].in) * 0.3);
await t.goto("act2");
check("第二幕開放", (await t.me("guodong")).docs.map((x) => Boolean(x.body)), [true, true]);
await t.play("nianci", { op: "chest" });
g = (await t.state()).game;
ok("念慈看到寶箱餘額", (await t.me("nianci")).game.ability.answer.includes(String(g.chest)));
check("寶箱只能看一次", (await t.play("nianci", { op: "chest" })).ok, false);
await t.play("peggy", { op: "bet", side: "go" });
check("押了不能改", (await t.play("peggy", { op: "bet", side: "stop" })).ok, false);
ok("押寶只有本人和主持人知道", !("ability" in (await t.me("ahai")).game));
await t.goto("ballot");
const stepBefore = (await t.state()).game.step.id;
await t.host({ op: "undo" });
check("退回上一步", [stepBefore, (await t.state()).game.step.id], ["ballot", "rally"]);
check("只能退一次", (await t.host({ op: "undo" })).ok, false);
await t.goto("ballot");
for (const r of ROLES) await t.play(r, { op: "ballot", side: "go" });
ok("翻開前看不到別人的票", !(await t.me("ahai")).game.ballot.result);
await t.host({ op: "ballotShow" });
g = (await t.state()).game;
const homes = g.people.map((x) => x.villagers.length);
check("票數：Peggy 兩戶算一票", g.ballot.result.yes, homes.slice(0, 4).reduce((a, b) => a + b, 0) + Math.floor(homes[4] / 2));
await t.next();
g = (await t.state()).game;
check("開海派贏：30 戶全部入股", [g.table.length, Object.keys(g.cards).length], [0, 30]);
check("最後入股最多 3 張", (await t.me("nianci")).game.shop.max, 3);

console.log("\n[慶功宴到復盤]");
await t.next();
g = (await t.state()).game;
check("帳面財富排序", g.awards.ranking.map((x) => x.wealth), [...g.awards.ranking.map((x) => x.wealth)].sort((a, b) => b - a));
ok("押中有稱號、被拆穿沒有萬人迷", g.awards.titles.some((x) => x.id === "bet") && !g.awards.titles.some((x) => x.id === "charm"));
await t.next();
check("主持人送出前，只有敲門聲", (await t.me("ahai")).game.notice, undefined);
await t.host({ op: "sendNotice" });
ok("Peggy 有起立按鈕，別人沒有", (await t.me("peggy")).game.stand && !(await t.me("ahai")).game.stand);
await t.play("peggy", { op: "stand" });
ok("起立後大家看到本名", (await t.me("ahai")).game.people[4].name.includes(C.notice.realName));
await t.goto("call");
check("接電話前沒有台詞", (await t.me("ahai")).game.call.lines.length, 0);
await t.play("guodong", { op: "pickup" });
ok("有人接起來，全場都聽到", (await t.me("ahai")).game.call.lines.length > 0);
await t.next();
p = await t.me("ahai");
const mine = p.game.people[0].villagers;
ok("只看得到自己名下鄉親的背面", Object.values(p.game.cards).every((x) => Boolean(x.back) === mine.includes(x.id)));
if (mine.length) {
  await t.play("ahai", { op: "read", villager: mine[0] });
  ok("唸出來的卡大家都看得到背面", Boolean((await t.me("peggy")).game.flip.reading.card.back));
}
await t.goto("truth");
ok("最後一段已開放", (await t.me("ahai")).docs.at(-1).body);
for (const [i, text] of [[0, "甲"], [1, "乙"], [2, "1"]]) await t.play(ROLES[i], { op: "truth", i, text });
await t.play("peggy", { op: "truthSubmit" });
check("交了不能改", (await t.play("ahai", { op: "truth", i: 0, text: "丙" })).ok, false);
check("火車題自動判、但玩家先看不到", [(await t.state()).game.truth.judged, (await t.me("ahai")).game.truth.judged], [[null, null, true], [null, null, null]]);
await t.host({ op: "judge", i: 0, ok: true });
await t.host({ op: "judge", i: 1, ok: true });
await t.next();
const cash = (await t.state()).game.players.map((x) => x.cash);
check("不能還超過現金", (await t.play("ahai", { op: "repay", amount: cash[0] + 1 })).ok, false);
const pay = [cash[0], cash[1], cash[2], cash[3], 0];
for (const [i, r] of ROLES.entries()) await t.play(r, { op: "repay", amount: pay[i] });
ok("翻開前看不到別人還多少", !(await t.me("peggy")).game.repay.result);
await t.host({ op: "repayShow" });
g = (await t.state()).game;
check("合計與獎品", [g.repay.result.total, g.repay.result.rows.filter((x) => x.prize).map((x) => x.role)], [pay.reduce((a, b) => a + b, 0), ["peggy"]]);
await t.next();
const titles = [];
for (let i = 0; i < 7; i++) {
  titles.push((await t.me("ahai")).game.pages.page);
  await t.host({ op: "page", by: 1 });
}
check("主結局", titles[0].title, C.endings.main[g.repay.result.total >= 150 ? "caughtPaid" : "caught"].title);
check("個人結局：還 30 元以上與不到", [titles[2].person.text, titles[6].person.text], [C.endings.personal.ahai[cash[0] >= 30 ? 0 : 1], C.endings.personal.peggy[1]]);
await t.next();
ok("復盤翻開話術牌背面", (await t.me("ahai")).game.pages.page.tactics.length === 4);
check("最後一步之後沒有了", (await t.next()).ok, false);

console.log("\n[整場保密掃描]");
const t2 = await open();
let leaks = await scan(t2);
for (let i = 0; i < 60; i++) {
  const st = (await t2.state()).game;
  if (!st.next) break;
  if (st.step.id === "notice") await t2.host({ op: "sendNotice" });
  await t2.next(true);
  leaks += await scan(t2);
}
check("走到最後一步", (await t2.state()).game.step.id, "debrief");
check("全部步驟、五個玩家都沒有提早洩漏", leaks, 0);

console.log("\n[帳務：隨機跑 12 場]");
for (let n = 0; n < 12; n++) {
  const x = await open();
  let bad = "";
  for (let i = 0; i < 60; i++) {
    const s = (await x.state()).game;
    if (s.step.id.endsWith(".open")) for (const r of ROLES) await x.play(r, { op: "buy", n: 1 + Math.floor(Math.random() * 6) });
    const money = s.players.reduce((a, b) => a + b.cash, 0);
    const paid = s.board.reduce((a, b) => a + b.out, 0);
    if (s.chest < 0) bad ||= `${s.step.id} 寶箱 ${s.chest}`;
    if (s.players.some((q) => q.cash < 0 || q.shares < 0)) bad ||= `${s.step.id} 有人現金是負的`;
    if (!Number.isInteger(money + s.chest + paid)) bad ||= `${s.step.id} 出現小數`;
    if (!s.next || s.step.id === "awards") break;
    await x.next(true);
  }
  if (bad) ok(`第 ${n + 1} 場`, false, bad);
}
ok("12 場都沒有負數或小數", true);
done("滿載而歸");
