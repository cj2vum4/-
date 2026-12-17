import { randomBytes, randomInt } from "node:crypto";
import { GameError } from "../../errors";
import { shuffled } from "../poker";
import type { ManzaiContent } from "./content";
import {
  ROLE_IDS,
  type Award,
  type BidGroupView,
  type BidView,
  type ChatLine,
  type Goods,
  type HostGame,
  type HostOp,
  type LetterDraft,
  type LetterView,
  type Line,
  type Offer,
  type PageView,
  type PlayerGame,
  type PlayerOp,
  type PublicView,
  type RoleId,
  type SailCard,
  type Side,
  type TacticId,
  type VillagerCard,
} from "./types";

/**
 * 《滿載而歸》的遊戲規則：吃狀態與操作、改狀態，不碰儲存也不碰網路。
 * 所有文字來自 ManzaiContent（加密內容），這個檔只有規則與數字。
 */

const tripSteps = (n: number) => ["open", "bid1", "bid2", "sail", "ability", "payout", "trade"].map((s) => `${n}.${s}`);

export const STEPS = [
  "welcome",
  "act1",
  "rules",
  "intro",
  ...tripSteps(1),
  ...tripSteps(2),
  "act2",
  ...tripSteps(3),
  "rally",
  "ballot",
  "party",
  "awards",
  "notice",
  "duet",
  "leave",
  "call",
  "flip",
  "envelope",
  "truth",
  "repay",
  "ending",
  "debrief",
];

/** 每趟翻開到第幾號鄉親 */
const SHOWN = [1, 7, 15, 25];
/** 每張船份的分紅；同時也是分紅總額佔歷來入股總額的幾成 */
const RATE = [0, 2, 3, 4];
const PRICE = 10;
const BUY_MAX = 6;
const FINAL_BUY_MAX = 3;
/** 開場就在金發名下、不能轉讓的那一戶 */
const FIRST_VILLAGER = 1;
/** 第二趟結束還沒人拉的話，會自己走進來的鄉親 */
const SELF_JOIN = [2, 3, 4, 5];
const TACTICS: TacticId[] = ["vouch", "see", "rare", "hush"];
const MAX_CHAT = 90;
const MAX_TEXT = 120;

type Owner = RoleId | "self" | "late";

interface Group {
  v: number;
  sides: { who: RoleId[]; score: number }[];
  tie?: number[];
  win?: number;
  split: Partial<Record<RoleId, "card" | "fee">>;
  settled?: { card: RoleId; fee: RoleId };
}

interface Player {
  cash: number;
  shares: number;
  treasure: number;
  hearts: number;
  hand: TacticId[];
  bought: number;
}

interface Letter {
  trip: number;
  to: RoleId;
  name: string;
  ps: string;
  sent: boolean;
  reply: "paid" | "refused" | null;
  shown: RoleId[];
  open: boolean;
}

export interface GameState {
  step: string;
  stepAt: string;
  players: Record<RoleId, Player>;
  owners: Record<number, Owner>;
  chest: number;
  /** 各趟入股總額與分紅總額；第 0 格不用，第 4 格是最後一趟 */
  tripIn: number[];
  tripOut: number[];
  bid: {
    stage: BidView["stage"];
    bids: Partial<Record<RoleId, { v: number; cards: TacticId[] }>>;
    wish: Partial<Record<RoleId, RoleId>>;
    groups: Group[];
  } | null;
  sail: {
    cards: Partial<Record<RoleId, SailCard>>;
    keepers?: number;
    asked?: boolean;
    changed?: boolean;
    packets?: Record<RoleId, { dividend: number; treasure: number }>;
  } | null;
  changeUsed: boolean;
  chestSeen: number | null;
  bet: Side | null;
  letters: Letter[];
  letterIncome: number;
  exposed: boolean;
  offers: Offer[];
  ballots: Partial<Record<RoleId, Side>>;
  vote: { yes: number; no: number; go: boolean; weights: Record<RoleId, number> } | null;
  chair: boolean;
  titles: string[];
  notice: { sent: boolean; stood: boolean };
  pickedUp: boolean;
  read: Partial<Record<RoleId, number[]>>;
  reading: { by: RoleId; v: number } | null;
  readDone: RoleId[];
  truth: { answers: string[]; by: RoleId | null; judged: (boolean | null)[] };
  repay: Partial<Record<RoleId, number>>;
  repaid: { total: number; prize: RoleId[] } | null;
  page: number;
  feed: Line[];
}

export interface ManzaiSession {
  game: GameState;
  /** 上一步之前的狀態，給主持人「退回上一步」 */
  prev: GameState | null;
  chat: ChatLine[];
}

const bad = (m: string) => new GameError("BAD_REQUEST", m);
const idx = (step: string) => STEPS.indexOf(step);
const at = (g: GameState, step: string) => idx(g.step) >= idx(step);
const tripOf = (step: string) => (/^[123]\./.test(step) ? Number(step[0]) : 0);
const kindOf = (step: string) => (tripOf(step) ? step.slice(2) : step);
const pick = <T,>(list: T[]): T => list[randomInt(list.length)];
const each = <T,>(fn: (r: RoleId) => T) => Object.fromEntries(ROLE_IDS.map((r) => [r, fn(r)])) as Record<RoleId, T>;
const isRole = (v: unknown): v is RoleId => ROLE_IDS.includes(v as RoleId);
const now = () => new Date().toISOString();
const shortId = () => randomBytes(4).toString("hex");
const int = (v: unknown) => {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < 0) throw bad("數字不正確");
  return n;
};
const clip = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const fillIn = (t: string, v: Record<string, string | number>) => t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(v[k] ?? ""));

export function newManzai(c: ManzaiContent): ManzaiSession {
  const first = c.villagers[FIRST_VILLAGER - 1];
  return {
    prev: null,
    chat: [],
    game: {
      step: STEPS[0],
      stepAt: now(),
      players: each((r) => ({ cash: r === "peggy" ? 70 : 100, shares: 0, treasure: 0, hearts: 0, hand: [], bought: 0 })),
      owners: { [FIRST_VILLAGER]: "jinfa" },
      chest: first.amount,
      tripIn: [0, first.amount, 0, 0, 0],
      tripOut: [0, 0, 0, 0],
      bid: null,
      sail: null,
      changeUsed: false,
      chestSeen: null,
      bet: null,
      letters: [],
      letterIncome: 0,
      exposed: false,
      offers: [],
      ballots: {},
      vote: null,
      chair: false,
      titles: [],
      notice: { sent: false, stood: false },
      pickedUp: false,
      read: {},
      reading: null,
      readDone: [],
      truth: { answers: ["", "", ""], by: null, judged: [null, null, null] },
      repay: {},
      repaid: null,
      page: 0,
      feed: [],
    },
  };
}

// ---------------- 共用計算 ----------------

const currentTrip = (g: GameState) => {
  for (let i = idx(g.step); i >= 0; i--) if (tripOf(STEPS[i])) return tripOf(STEPS[i]);
  return 0;
};
const owned = (g: GameState, r: RoleId) =>
  Object.keys(g.owners)
    .map(Number)
    .filter((v) => g.owners[v] === r)
    .sort((a, b) => a - b);
const onTable = (g: GameState) => Array.from({ length: SHOWN[currentTrip(g)] }, (_, i) => i + 1).filter((v) => !g.owners[v]);
const votesOf = (g: GameState, r: RoleId) => (r === "peggy" ? Math.floor(owned(g, r).length / 2) : owned(g, r).length);
const wealthOf = (p: Player) => p.cash + p.shares * 15 + p.treasure * 10 + p.hearts * 15;
const totalIn = (g: GameState) => g.tripIn.reduce((a, b) => a + b, 0);
const aliasOf = (c: ManzaiContent, r: RoleId) => c.roles.find((x) => x.id === r)!.alias;

function feed(g: GameState, who: string, text: string) {
  g.feed = [{ who, text }, ...g.feed].slice(0, 24);
}

/** 一戶鄉親入股：錢進寶箱（扣掉介紹費），算進那一趟的入股總額 */
function joinIn(g: GameState, c: ManzaiContent, v: number, owner: Owner, trip: number, fee = 0) {
  const amount = c.villagers[v - 1].amount;
  g.owners[v] = owner;
  g.tripIn[trip] += amount;
  g.chest += amount - fee;
}

/** 這一步還在等誰 */
function waiting(g: GameState): RoleId[] {
  const kind = kindOf(g.step);
  const missing = (have: Partial<Record<RoleId, unknown>>) => ROLE_IDS.filter((r) => have[r] === undefined);
  if (kind === "bid1" || kind === "bid2") {
    if (g.bid?.stage === "open") return missing(g.bid.bids);
    if (g.bid?.stage === "shown") {
      return ROLE_IDS.filter((r) => g.bid!.groups.some((x) => !x.settled && x.win !== undefined && x.sides[x.win].who.includes(r) && !x.split[r]));
    }
    return [];
  }
  if (kind === "sail") return missing(g.sail?.cards ?? {});
  if (kind === "act2") return g.bet ? [] : ["peggy"];
  if (kind === "ballot") return g.vote ? [] : missing(g.ballots);
  if (kind === "flip") return ROLE_IDS.filter((r) => !g.readDone.includes(r));
  if (kind === "repay") return g.repaid ? [] : missing(g.repay);
  return [];
}

// ---------------- 招股 ----------------

/** 選到同一戶的人分成幾方：兩個人互相點頭才算聯手，一戶最多一組 */
function sidesOf(g: GameState, v: number): RoleId[][] {
  const b = g.bid!;
  const who = ROLE_IDS.filter((r) => b.bids[r]?.v === v);
  for (const r of who) {
    const mate = b.wish[r];
    if (mate && who.includes(mate) && b.wish[mate] === r) return [[r, mate], ...who.filter((x) => x !== r && x !== mate).map((x) => [x])];
  }
  return who.map((r) => [r]);
}

const bidVillagers = (g: GameState) => [...new Set(ROLE_IDS.map((r) => g.bid!.bids[r]?.v ?? 0))].filter(Boolean).sort((a, b) => a - b);

function callBids(g: GameState) {
  if (g.bid?.stage !== "open") throw bad("現在不能亮出編號");
  // 沒選的人當作這一輪放棄
  for (const r of ROLE_IDS) g.bid.bids[r] ??= { v: 0, cards: [] };
  g.bid.stage = "called";
}

function flipBids(g: GameState, c: ManzaiContent) {
  const b = g.bid;
  if (b?.stage !== "called") throw bad("請先亮出編號");
  b.groups = bidVillagers(g).map((v) => {
    const likes = c.villagers[v - 1].likes;
    const sides = sidesOf(g, v).map((who) => ({
      who,
      score: who.flatMap((r) => b.bids[r]!.cards).reduce((n, card) => n + (card === likes ? 2 : 1), 0),
    }));
    const top = Math.max(...sides.map((s) => s.score));
    const best = sides.flatMap((s, i) => (s.score === top ? [i] : []));
    return best.length === 1 ? { v, sides, win: best[0], split: {} } : { v, sides, tie: best, split: {} };
  });
  b.stage = "shown";
  for (const x of b.groups) trySettle(g, c, x);
  finishBid(g);
}

function trySettle(g: GameState, c: ManzaiContent, x: Group) {
  if (x.settled || x.win === undefined) return;
  const who = x.sides[x.win].who;
  if (who.length === 1) return settle(g, c, x, who[0], who[0]);
  const [a, b] = who;
  if (x.split[a] && x.split[b] && x.split[a] !== x.split[b]) {
    const first = x.split[a] === "card";
    settle(g, c, x, first ? a : b, first ? b : a);
  }
}

function settle(g: GameState, c: ManzaiContent, x: Group, card: RoleId, fee: RoleId) {
  const villager = c.villagers[x.v - 1];
  const cut = villager.amount / 10;
  x.settled = { card, fee };
  joinIn(g, c, x.v, card, currentTrip(g), cut);
  g.players[fee].cash += cut;
  x.sides.forEach((s, i) => {
    for (const r of s.who) {
      const used = g.bid!.bids[r]!.cards;
      // 贏家的牌全部棄掉；輸家收回第一張
      for (const t of i === x.win ? used : used.slice(1)) {
        const n = g.players[r].hand.indexOf(t);
        if (n >= 0) g.players[r].hand.splice(n, 1);
      }
    }
  });
  const who = card === fee ? aliasOf(c, card) : `${aliasOf(c, card)}和${aliasOf(c, fee)}聯手，${aliasOf(c, card)}`;
  feed(g, villager.name, `「${villager.front}」（${who}拉到這一戶，入股 ${villager.amount} 元）`);
}

function finishBid(g: GameState) {
  if (g.bid?.stage === "shown" && g.bid.groups.every((x) => x.settled)) g.bid.stage = "done";
}

// ---------------- 往下一步 ----------------

/** 替還沒動作的人補上，讓流程不會卡住（有人斷線，或測試時人不夠） */
function fill(g: GameState, c: ManzaiContent) {
  const kind = kindOf(g.step);
  if (g.bid?.stage === "open") {
    const table = onTable(g);
    for (const r of waiting(g)) {
      const hand = [...g.players[r].hand];
      if (!table.length || !hand.length) {
        g.bid.bids[r] = { v: 0, cards: [] };
        continue;
      }
      const v = pick(table);
      const likes = c.villagers[v - 1].likes;
      hand.sort((x, y) => Number(y === likes) - Number(x === likes));
      g.bid.bids[r] = { v, cards: hand.slice(0, hand[1] === likes ? 2 : 1) };
    }
  } else if (g.bid?.stage === "shown") {
    for (const x of g.bid.groups) {
      if (x.settled) continue;
      x.win ??= pick(x.tie!);
      const who = x.sides[x.win].who;
      settle(g, c, x, who[0], who[who.length - 1]);
    }
    finishBid(g);
  }
  if (kind === "sail") for (const r of waiting(g)) g.sail!.cards[r] = "share";
  if (kind === "act2") g.bet ??= pick<Side>(["go", "stop"]);
  if (kind === "ballot") {
    for (const r of waiting(g)) {
      const f = c.factions[r];
      g.ballots[r] = f === "none" ? (g.bet ?? "stop") : f;
    }
  }
  if (kind === "flip") g.readDone = [...ROLE_IDS];
  if (kind === "repay") for (const r of waiting(g)) g.repay[r] = Math.min(30, g.players[r].cash);
}

/** 離開這一步之前必須完成的事；有回傳代表還不能走 */
function blocked(g: GameState): string | null {
  const kind = kindOf(g.step);
  if (kind === "bid1" || kind === "bid2") return g.bid?.stage === "done" ? null : "這一輪招股還沒結束";
  if (kind === "sail") return waiting(g).length ? "還有人沒選出海牌" : null;
  if (kind === "ballot") return g.vote ? null : "還沒翻開表決結果";
  if (kind === "truth") return g.truth.judged.every((x) => x !== null) ? null : "三題還沒判定完";
  if (kind === "repay") return g.repaid ? null : "還沒翻開還款結果";
  return null;
}

function forceDone(g: GameState, c: ManzaiContent) {
  if (g.bid) {
    if (g.bid.stage === "open") {
      fill(g, c);
      callBids(g);
    }
    if (g.bid.stage === "called") flipBids(g, c);
  }
  fill(g, c);
  if (g.step === "ballot" && !g.vote) showBallot(g, c);
  if (g.step === "repay" && !g.repaid) showRepay(g);
  if (g.step === "truth") g.truth.judged = g.truth.judged.map((x) => x ?? false);
}

function advance(s: ManzaiSession, c: ManzaiContent, force: boolean, from: string) {
  const g = s.game;
  // 兩台主持裝置或連點時，同一步只前進一次
  if (from !== g.step) return;
  const next = STEPS[idx(g.step) + 1];
  if (!next) throw bad("已經是最後一步了");
  const why = blocked(g);
  if (why && !force) throw bad(why);
  const before = structuredClone(g);
  if (why) forceDone(g, c);

  const kind = kindOf(next);
  const trip = tripOf(next);
  g.step = next;
  g.stepAt = now();
  g.page = 0;
  g.offers = [];
  if (kind === "open") {
    const deck = shuffled(
      TACTICS.flatMap((t) => Array.from({ length: 10 }, () => t)),
      randomInt,
    );
    for (const r of ROLE_IDS) {
      g.players[r].hand = deck.splice(0, 5).sort();
      g.players[r].bought = 0;
    }
  }
  if (kind === "bid1" || kind === "bid2") g.bid = { stage: "open", bids: {}, wish: {}, groups: [] };
  if (kind === "sail") {
    g.bid = null;
    g.sail = { cards: {} };
    for (const to of ["ahai", "jinfa"] as const) {
      g.letters.push({ trip, to, name: "", ps: c.letters[trip - 1].ps, sent: false, reply: null, shown: [], open: false });
    }
  }
  if (kind === "ability") {
    g.sail!.keepers = ROLE_IDS.filter((r) => g.sail!.cards[r] === "keep").length;
    feed(g, c.title, g.sail!.keepers ? c.ui.missing : c.ui.intact);
  }
  if (kind === "payout") payout(g, c, trip);
  if (kind === "rally") {
    // 稱號看的是「三趟結束時」的戶數，拉票時的轉讓不算
    const counts = each((r) => owned(g, r).length);
    const most = Math.max(...Object.values(counts));
    g.chair = counts.jinfa === most && ROLE_IDS.filter((r) => counts[r] === most).length === 1;
  }
  if (kind === "party") {
    for (const r of ROLE_IDS) g.players[r].bought = 0;
    if (g.vote!.go) {
      for (const v of c.villagers) if (!g.owners[v.id]) joinIn(g, c, v.id, "late", 4);
      feed(g, c.title, c.ui.allJoin);
    }
  }
  s.prev = before;
}

function payout(g: GameState, c: ManzaiContent, trip: number) {
  if (trip === 2) {
    const walkIn = SELF_JOIN.filter((v) => !g.owners[v]);
    for (const v of walkIn) joinIn(g, c, v, "self", trip);
    if (walkIn.length) feed(g, c.title, fillIn(c.ui.selfJoin, { names: walkIn.map((v) => c.villagers[v - 1].name).join("、") }));
  }
  const sail = g.sail!;
  // 阿海改選之後的牌才算數，但不重新公布
  const keepers = ROLE_IDS.filter((r) => sail.cards[r] === "keep").length;
  const guards = ROLE_IDS.filter((r) => sail.cards[r] === "guard").length;
  sail.packets = each((r) => {
    const card = sail.cards[r];
    let treasure = card === "share" ? 1 : card === "keep" ? (keepers === 1 && !guards ? 4 : 0) : keepers ? 2 : 0;
    if (r === "ahai" && sail.changed) treasure = Math.min(2, treasure);
    const dividend = g.players[r].shares * RATE[trip];
    g.players[r].cash += dividend;
    g.players[r].treasure += treasure;
    return { dividend, treasure };
  });
  // 入股金都是 10 的倍數，所以這裡不會有小數
  g.tripOut[trip] = (totalIn(g) * RATE[trip]) / 10;
  g.chest -= g.tripOut[trip];
}

function showBallot(g: GameState, c: ManzaiContent) {
  if (g.step !== "ballot" || g.vote) throw bad("現在不能翻開表決");
  if (waiting(g).length) throw bad("還有人沒投票");
  const weights = each((r) => votesOf(g, r));
  const sum = (side: Side) => ROLE_IDS.filter((r) => g.ballots[r] === side).reduce((n, r) => n + weights[r], 0);
  const yes = sum("go");
  const no = sum("stop");
  // 剛好一半也算收網
  g.vote = { yes, no, go: yes * 2 > yes + no, weights };
  feed(g, c.title, `贊成 ${yes} 票，反對 ${no} 票。${c.factionNames[g.vote.go ? "go" : "stop"]}獲勝。`);
}

function showRepay(g: GameState) {
  if (g.step !== "repay" || g.repaid) throw bad("現在不能翻開");
  if (waiting(g).length) throw bad("還有人沒決定");
  let total = 0;
  for (const r of ROLE_IDS) {
    g.players[r].cash -= g.repay[r]!;
    total += g.repay[r]!;
  }
  const most = Math.max(...ROLE_IDS.map((r) => g.players[r].cash));
  g.repaid = { total, prize: ROLE_IDS.filter((r) => g.players[r].cash === most) };
}

// ---------------- 主持人操作 ----------------

export function hostOp(s: ManzaiSession, c: ManzaiContent, a: HostOp): void {
  const g = s.game;
  switch (a.op) {
    case "next":
      return advance(s, c, Boolean(a.fill), a.from);
    case "undo":
      if (!s.prev) throw bad("只能退回一步，已經退過了");
      s.game = { ...s.prev, stepAt: now() };
      s.prev = null;
      return;
    case "fill":
      return fill(g, c);
    case "call":
      return callBids(g);
    case "flipCards":
      return flipBids(g, c);
    case "pickSide": {
      const x = g.bid?.groups.find((y) => y.v === a.villager);
      if (g.bid?.stage !== "shown" || !x?.tie?.includes(a.side) || x.win !== undefined) throw bad("這一戶不用你挑");
      x.win = a.side;
      trySettle(g, c, x);
      return finishBid(g);
    }
    case "pickSplit": {
      const x = g.bid?.groups.find((y) => y.v === a.villager);
      const who = x && x.win !== undefined && !x.settled ? x.sides[x.win].who : [];
      if (!x || who.length !== 2 || !who.includes(a.card)) throw bad("這一戶不用你分");
      settle(g, c, x, a.card, who.find((r) => r !== a.card)!);
      return finishBid(g);
    }
    case "ballotShow":
      return showBallot(g, c);
    case "expose": {
      if (g.exposed) throw bad("已經拆穿過了");
      if (at(g, "awards")) throw bad("已經開始頒獎，不能再拆穿");
      g.exposed = true;
      for (const r of ["ahai", "jinfa"] as const) {
        const paid = g.letters.filter((l) => l.to === r && l.reply === "paid").length;
        const back = Math.min(g.players.peggy.cash, (paid * c.ui.letterPrice) / 2);
        g.players.peggy.cash -= back;
        g.players[r].cash += back;
      }
      feed(g, c.title, "兩封信被擺在一起了！寫信的人退還一半的錢。");
      return;
    }
    case "award":
      if (!Object.hasOwn(c.awards.manual, a.id)) throw bad("沒有這個稱號");
      g.titles = g.titles.filter((t) => t !== a.id);
      if (a.on) g.titles.push(a.id);
      return;
    case "sendNotice":
      if (g.step !== "notice") throw bad("現在還不能送信");
      g.notice.sent = true;
      return;
    case "judge":
      if (g.step !== "truth" || !(a.i in g.truth.judged)) throw bad("現在不能判定");
      g.truth.judged[a.i] = Boolean(a.ok);
      return;
    case "repayShow":
      return showRepay(g);
    case "page":
      g.page = Math.max(0, Math.min(pageList(g, c).length - 1, g.page + (a.by === -1 ? -1 : 1)));
      return;
    case "say":
      return say(s, "host", a.to, a.text);
    default:
      throw bad("未知的操作");
  }
}

function say(s: ManzaiSession, from: ChatLine["from"], to: ChatLine["to"], raw: string) {
  const text = clip(raw, MAX_TEXT);
  if (!text) throw bad("請先寫點內容");
  if (from === to || !(to === "host" || isRole(to))) throw bad("找不到收訊的人");
  s.chat = [...s.chat, { id: shortId(), from, to, text, at: now() }].slice(-MAX_CHAT);
}

// ---------------- 玩家操作 ----------------

const canTrade = (g: GameState) => kindOf(g.step) === "trade" || g.step === "rally";
const letterOpen = (g: GameState) => !at(g, "awards");

function buyMax(g: GameState): number {
  if (kindOf(g.step) === "open") return BUY_MAX;
  return g.step === "party" && g.vote?.go ? FINAL_BUY_MAX : 0;
}

function goods(raw: Goods | undefined): Goods {
  return {
    cash: int(raw?.cash ?? 0),
    shares: int(raw?.shares ?? 0),
    villagers: [...new Set((Array.isArray(raw?.villagers) ? raw.villagers : []).map(int))].slice(0, 30),
  };
}
const isEmpty = (x: Goods) => !x.cash && !x.shares && !x.villagers.length;

function owns(g: GameState, r: RoleId, x: Goods): boolean {
  const p = g.players[r];
  return p.cash >= x.cash && p.shares >= x.shares && x.villagers.every((v) => g.owners[v] === r && v !== FIRST_VILLAGER);
}

function move(g: GameState, from: RoleId, to: RoleId, x: Goods) {
  g.players[from].cash -= x.cash;
  g.players[to].cash += x.cash;
  g.players[from].shares -= x.shares;
  g.players[to].shares += x.shares;
  for (const v of x.villagers) g.owners[v] = to;
}

const letterId = (l: Letter) => `${l.trip}-${l.to}`;

function myLetter(g: GameState, me: RoleId, id: string): Letter {
  const l = g.letters.find((x) => x.sent && x.to === me && letterId(x) === id);
  if (!l) throw bad("找不到這封信");
  return l;
}

export function playerOp(s: ManzaiSession, c: ManzaiContent, me: RoleId, a: PlayerOp): void {
  const g = s.game;
  const p = g.players[me];
  const kind = kindOf(g.step);
  switch (a.op) {
    case "buy": {
      const max = buyMax(g);
      const n = int(a.n);
      if (!max) throw bad("現在不能買船份");
      if (!n || p.bought + n > max) throw bad(`這一趟最多買 ${max} 張`);
      if (p.cash < n * PRICE) throw bad("現金不夠");
      p.cash -= n * PRICE;
      p.shares += n;
      p.bought += n;
      g.chest += n * PRICE;
      g.tripIn[tripOf(g.step) || 4] += n * PRICE;
      return;
    }
    case "bid": {
      if (g.bid?.stage !== "open") throw bad("這一輪已經亮出編號了");
      const v = int(a.villager);
      const cards = Array.isArray(a.cards) ? a.cards : [];
      if (v === 0) {
        g.bid.bids[me] = { v: 0, cards: [] };
        return;
      }
      if (!onTable(g).includes(v)) throw bad("這一戶不在桌上");
      if (cards.length < 1 || cards.length > 2) throw bad("請蓋 1 到 2 張話術牌");
      const hand = [...p.hand];
      for (const t of cards) {
        const i = hand.indexOf(t);
        if (i < 0) throw bad("你手上沒有這張牌");
        hand.splice(i, 1);
      }
      g.bid.bids[me] = { v, cards };
      return;
    }
    case "wish": {
      if (g.bid?.stage !== "called") throw bad("現在不能喊聯手");
      if (a.to === null) {
        delete g.bid.wish[me];
        return;
      }
      const v = g.bid.bids[me]?.v;
      if (!isRole(a.to) || a.to === me || !v || g.bid.bids[a.to]?.v !== v) throw bad("只能跟選到同一戶的人聯手");
      g.bid.wish[me] = a.to;
      return;
    }
    case "split": {
      const x = g.bid?.groups.find((y) => y.v === a.villager);
      if (!x || x.settled || x.win === undefined || x.sides[x.win].who.length !== 2 || !x.sides[x.win].who.includes(me)) throw bad("這一戶不用分");
      x.split[me] = a.take === "card" ? "card" : "fee";
      trySettle(g, c, x);
      return finishBid(g);
    }
    case "sail":
      if (kind !== "sail" || !Object.hasOwn(c.sailCards, a.card)) throw bad("現在不能選出海牌");
      g.sail!.cards[me] = a.card;
      return;
    case "change":
      if (me !== "ahai" || kind !== "ability" || g.changeUsed || !Object.hasOwn(c.sailCards, a.card)) throw bad("現在不能改選");
      g.sail!.cards[me] = a.card;
      g.sail!.changed = true;
      g.changeUsed = true;
      return;
    case "count":
      if (me !== "guodong" || kind !== "ability") throw bad("現在不能問");
      g.sail!.asked = true;
      return;
    case "chest":
      if (me !== "nianci" || g.step !== "act2" || g.chestSeen !== null) throw bad("現在不能打開寶箱");
      g.chestSeen = g.chest;
      return;
    case "bet":
      if (me !== "peggy" || !at(g, "act2") || at(g, "rally") || g.bet) throw bad("現在不能押寶");
      g.bet = a.side === "go" ? "go" : "stop";
      return;
    case "letter": {
      const l = g.letters.find((x) => x.trip === a.trip && x.to === a.to);
      if (me !== "peggy" || !l || l.sent) throw bad("這封信不能改了");
      l.name = clip(a.name, 12);
      l.ps = clip(a.ps, 40);
      if (!a.send) return;
      if (!at(g, `${l.trip}.trade`) || !letterOpen(g)) throw bad("交易時間才能寄信，內容先幫你存著");
      if (!l.name) throw bad("還沒寫收信人的名字");
      l.sent = true;
      return;
    }
    case "reply": {
      const l = myLetter(g, me, a.letter);
      if (l.reply || !letterOpen(g)) throw bad("這封信已經不能回了");
      if (a.pay) {
        if (p.cash < c.ui.letterPrice) throw bad("現金不夠");
        p.cash -= c.ui.letterPrice;
        p.hearts += 1;
        g.players.peggy.cash += c.ui.letterPrice;
        g.letterIncome += c.ui.letterPrice;
      }
      l.reply = a.pay ? "paid" : "refused";
      return;
    }
    case "show": {
      const l = myLetter(g, me, a.letter);
      if (!letterOpen(g)) throw bad("現在不能拿信給人看");
      if (a.to === "all") {
        if (!l.open) feed(g, aliasOf(c, me), "把一封信攤在桌上給大家看。");
        l.open = true;
      } else if (isRole(a.to) && a.to !== me) {
        if (!l.shown.includes(a.to)) l.shown.push(a.to);
      } else throw bad("找不到這個人");
      return;
    }
    case "offer": {
      if (!canTrade(g)) throw bad("現在不是交易時間");
      if (!isRole(a.to) || a.to === me) throw bad("請選一個人");
      const give = goods(a.give);
      const want = goods(a.want);
      if (isEmpty(give) && isEmpty(want)) throw bad("請先填要交換的東西");
      if (!owns(g, me, give)) throw bad("你手上沒有這麼多");
      if (want.villagers.some((v) => g.owners[v] !== a.to || v === FIRST_VILLAGER)) throw bad("對方沒有這一戶，或這一戶不能轉讓");
      // 對同一個人只留最新的提議
      g.offers = [...g.offers.filter((o) => !(o.from === me && o.to === a.to)), { id: shortId(), from: me, to: a.to, give, want, at: now() }];
      return;
    }
    case "answer": {
      const o = g.offers.find((x) => x.id === a.offer);
      if (!o || (o.to !== me && o.from !== me) || !canTrade(g)) throw bad("這個提議已經不在了");
      if (o.to === me && a.yes && (!owns(g, o.from, o.give) || !owns(g, me, o.want))) throw bad("有一方的東西不夠了，現在換不成");
      g.offers = g.offers.filter((x) => x !== o);
      if (o.from === me) return;
      if (!a.yes) return say(s, me, o.from, "（婉拒了你的交換）");
      move(g, o.from, me, o.give);
      move(g, me, o.from, o.want);
      return say(s, me, o.from, "（答應了你的交換）");
    }
    case "say":
      return say(s, me, a.to, a.text);
    case "ballot":
      if (g.step !== "ballot" || g.vote) throw bad("現在不能投票");
      g.ballots[me] = a.side === "go" ? "go" : "stop";
      return;
    case "stand":
      if (me !== "peggy" || g.step !== "notice" || !g.notice.sent) throw bad("現在還不行");
      g.notice.stood = true;
      return;
    case "pickup":
      if (g.step !== "call") throw bad("沒有電話");
      g.pickedUp = true;
      return;
    case "read": {
      const v = int(a.villager);
      if (g.step !== "flip" || g.owners[v] !== me) throw bad("這張卡不在你手上");
      const mine = (g.read[me] ??= []);
      if (!mine.includes(v)) {
        if (mine.length >= 2) throw bad("每個人挑兩張就好");
        mine.push(v);
      }
      g.reading = { by: me, v };
      return;
    }
    case "readDone":
      if (g.step !== "flip") throw bad("現在不用按");
      if (!g.readDone.includes(me)) g.readDone.push(me);
      if (g.reading?.by === me) g.reading = null;
      return;
    case "truth":
      if (g.step !== "truth" || g.truth.by || !(a.i in g.truth.answers)) throw bad("答案已經交出去了");
      g.truth.answers[a.i] = clip(a.text, 300);
      return;
    case "truthSubmit": {
      if (g.step !== "truth" || g.truth.by) throw bad("答案已經交出去了");
      if (g.truth.answers.some((x) => !x)) throw bad("三題都要有答案才能交");
      g.truth.by = me;
      const i = c.truth.questions.findIndex((q) => q.kind === "train");
      g.truth.judged[i] = Number(g.truth.answers[i]) === c.truth.questions[i].answer;
      return;
    }
    case "repay": {
      if (g.step !== "repay" || g.repaid) throw bad("現在不能改了");
      const n = int(a.amount);
      if (n > p.cash) throw bad("你沒有這麼多現金");
      g.repay[me] = n;
      return;
    }
    default:
      throw bad("未知的操作");
  }
}

// ---------------- 給畫面的資料 ----------------

/** 鄉親卡的正面；背面只在指定的地方明確給 */
function front(c: ManzaiContent, v: number): VillagerCard {
  const { id, name, who, amount, likes, front: line } = c.villagers[v - 1];
  return { id, name, who, amount, likes, front: line };
}

function bidGroups(g: GameState): BidGroupView[] {
  const b = g.bid!;
  if (b.stage === "open") return [];
  // 只亮編號，牌還蓋著：不帶分數也不帶牌
  if (b.stage === "called") return bidVillagers(g).map((v) => ({ villager: v, sides: sidesOf(g, v).map((who) => ({ who })) }));
  return b.groups.map((x) => ({
    villager: x.v,
    sides: x.sides.map(({ who, score }) => ({ who, score, cards: Object.fromEntries(who.map((r) => [r, b.bids[r]!.cards])) })),
    ...(x.tie && x.win === undefined ? { tie: x.tie } : {}),
    ...(x.win !== undefined ? { winner: x.sides[x.win].who } : {}),
    split: x.split,
    ...(x.settled ? { settled: x.settled } : {}),
  }));
}

function bidView(g: GameState, me?: RoleId): BidView | undefined {
  const b = g.bid;
  if (!b) return undefined;
  const mine = me ? b.bids[me] : undefined;
  return {
    stage: b.stage,
    ready: ROLE_IDS.filter((r) => b.bids[r]),
    wish: b.stage === "called" ? b.wish : {},
    groups: bidGroups(g),
    ...(mine ? { mine: { villager: mine.v, cards: mine.cards } } : {}),
  };
}

function letterView(c: ManzaiContent, l: Letter): LetterView {
  const text = fillIn(c.letters[l.trip - 1].body, { name: l.name }) + (l.ps ? `\n\n附註：${l.ps}` : "");
  return { id: letterId(l), trip: l.trip, to: l.to, text, reply: l.reply, shown: l.shown, open: l.open };
}

function awardsOf(g: GameState, c: ManzaiContent): Award[] {
  const rich = Math.max(...ROLE_IDS.map((r) => wealthOf(g.players[r])));
  const auto = c.awards.auto;
  const list: Award[] = [{ id: "rich", ...auto.rich, who: ROLE_IDS.filter((r) => wealthOf(g.players[r]) === rich) }];
  if (g.chair) list.push({ id: "chair", ...auto.chair, who: ["jinfa"] });
  if (g.letterIncome >= 40 && !g.exposed) list.push({ id: "charm", ...auto.charm, who: ["peggy"] });
  if (g.vote && g.bet === (g.vote.go ? "go" : "stop")) list.push({ id: "bet", ...auto.bet, who: ["peggy"] });
  for (const id of g.titles) {
    const m = c.awards.manual[id];
    list.push({ id, name: m.name, why: m.why, who: [m.role] });
  }
  return list;
}

/** 結局與復盤是一頁一頁翻的 */
function pageList(g: GameState, c: ManzaiContent): PageView[] {
  if (g.step === "ending") {
    const caught = g.truth.judged.every(Boolean);
    const paid = (g.repaid?.total ?? 0) >= c.repay.target;
    const main = c.endings.main[caught && paid ? "caughtPaid" : caught ? "caught" : paid ? "paid" : "none"];
    const side = c.endings.faction[g.vote?.go ? "go" : "stop"];
    return [
      { kind: "ending", ...main },
      { kind: "card", title: side.title, text: `${side.text}\n\n${c.endings.faction.ask}`, card: c.villagers[c.endings.faction.card - 1] },
      ...ROLE_IDS.map((role): PageView => {
        const repaid = g.repay[role] ?? 0;
        return { kind: "personal", title: "", text: "", person: { role, repaid, text: c.endings.personal[role][repaid >= c.repay.personal ? 0 : 1] } };
      }),
    ];
  }
  if (g.step === "debrief") {
    return c.debrief.map((d) => ({ ...d, ...(d.kind === "tactics" ? { tactics: TACTICS.map((t) => c.tactics[t]) } : {}) }));
  }
  return [];
}

/** 只有目前這一步才有的資料；還沒到的步驟連欄位都不會出現 */
function stepView(g: GameState, c: ManzaiContent, host: boolean): Partial<PublicView> {
  const kind = kindOf(g.step);
  switch (kind) {
    case "sail":
      return { sail: { ready: ROLE_IDS.filter((r) => g.sail!.cards[r]) } };
    case "ability":
      return { sail: { ready: [...ROLE_IDS], notice: g.sail!.keepers ? c.ui.missing : c.ui.intact } };
    case "ballot":
    case "party": {
      const ready = ROLE_IDS.filter((r) => g.ballots[r]);
      if (!g.vote) return { ballot: { ready } };
      const { yes, no, go, weights } = g.vote;
      const votes = ROLE_IDS.map((r) => ({ role: r, go: g.ballots[r] === "go", weight: weights[r] }));
      return { ballot: { ready, result: { yes, no, go, need: Math.floor((yes + no) / 2) + 1, votes } } };
    }
    case "awards":
      return {
        awards: {
          titles: awardsOf(g, c),
          ranking: ROLE_IDS.map((r) => {
            const { cash, shares, treasure, hearts } = g.players[r];
            return { role: r, wealth: wealthOf(g.players[r]), cash, shares, treasure, hearts };
          }).sort((a, b) => b.wealth - a.wealth),
        },
      };
    case "notice": {
      if (!g.notice.sent) return {};
      const { heading, lines, footer, standLine } = c.notice;
      return { notice: { heading, lines, footer, stood: g.notice.stood, standLine: g.notice.stood ? standLine : "" } };
    }
    case "duet": {
      const name = (r: RoleId) => g.letters.find((l) => l.trip === 1 && l.to === r)?.name || aliasOf(c, r);
      return { duet: { text: c.letters[0].body, names: [name("ahai"), name("jinfa")] } };
    }
    case "call": {
      const { caller, answer, lines, after } = c.call;
      return { call: { caller, answer, answered: g.pickedUp, lines: g.pickedUp ? lines : [], after: g.pickedUp ? after : "" } };
    }
    case "flip":
      return {
        flip: {
          gift: c.steps.flip.giftCard ?? [],
          reading: g.reading ? { by: g.reading.by, card: c.villagers[g.reading.v - 1] } : null,
          read: g.read,
          done: g.readDone,
        },
      };
    case "truth": {
      const judged = g.truth.judged;
      const all = judged.every((x) => x !== null);
      return {
        truth: {
          questions: c.truth.questions.map(({ title, ask, kind: k }) => ({ title, ask, kind: k })),
          timetable: c.ui.timetable,
          answers: g.truth.answers,
          submitted: g.truth.by,
          // 玩家要等三題都判完才看得到對錯
          judged: host || all ? judged : judged.map(() => null),
          verdict: !all ? "" : judged.every(Boolean) ? c.truth.pass : c.truth.fail,
        },
      };
    }
    case "repay": {
      const ready = ROLE_IDS.filter((r) => g.repay[r] !== undefined);
      if (!g.repaid) return { repay: { ready } };
      const { total, prize } = g.repaid;
      const rows = ROLE_IDS.map((r) => ({ role: r, paid: g.repay[r]!, left: g.players[r].cash, prize: prize.includes(r) })).sort((a, b) => b.left - a.left);
      return { repay: { ready, result: { total, text: fillIn(c.repay.done, { n: total }), rows } } };
    }
    case "ending":
    case "debrief": {
      const pages = pageList(g, c);
      return { pages: { index: g.page, total: pages.length, page: pages[g.page] } };
    }
    default:
      return {};
  }
}

function publicView(g: GameState, c: ManzaiContent, me?: RoleId): PublicView {
  const st = c.steps[g.step];
  const trip = currentTrip(g);
  const shown = at(g, "party") && g.vote?.go ? 30 : SHOWN[trip];
  const bid = bidView(g, me);
  return {
    step: { id: g.step, title: st.title, phase: st.phase, note: st.note, at: g.stepAt, minutes: st.minutes },
    trip,
    people: c.roles.map((r) => ({
      id: r.id,
      name: r.id === "peggy" && g.notice.stood ? `${r.name}（${c.notice.realName}）` : r.name,
      alias: r.alias,
      villagers: owned(g, r.id),
    })),
    table: onTable(g),
    cards: Object.fromEntries(Array.from({ length: shown }, (_, i) => [i + 1, front(c, i + 1)])),
    tactics: Object.fromEntries(TACTICS.map((t) => [t, c.tactics[t].name])) as Record<TacticId, string>,
    board: [1, 2, 3].filter((t) => at(g, `${t}.payout`)).map((t) => ({ trip: t, in: g.tripIn[t], out: g.tripOut[t] })),
    selfJoined: Object.keys(g.owners)
      .map(Number)
      .filter((v) => g.owners[v] === "self" || g.owners[v] === "late"),
    feed: g.feed,
    heart: at(g, "duet") ? c.ui.heartAfter : c.ui.heart,
    ...(bid ? { bid } : {}),
    ...stepView(g, c, !me),
  };
}

export function playerView(s: ManzaiSession, c: ManzaiContent, me: RoleId): PlayerGame {
  const g = s.game;
  const p = g.players[me];
  const kind = kindOf(g.step);
  const pub = publicView(g, c, me);
  // 翻卡之後，看得到自己名下鄉親的背面
  if (at(g, "flip")) for (const v of owned(g, me)) pub.cards[v] = c.villagers[v - 1];
  const faction = c.factions[me];
  const ability = abilityOf(g, c, me);
  const packet = kind === "payout" ? g.sail?.packets?.[me] : undefined;
  const canSail = kind === "sail" || (kind === "ability" && me === "ahai");
  return {
    ...pub,
    me: {
      id: me,
      cash: p.cash,
      shares: p.shares,
      treasure: p.treasure,
      hearts: p.hearts,
      hand: at(g, "rally") ? [] : p.hand,
      wealth: wealthOf(p),
      votes: votesOf(g, me),
      // 第一幕開放前還不知道自己的陣營
      faction: at(g, "act1") && faction !== "none" ? c.factionNames[faction] : "",
      hint: at(g, "act1") && !at(g, "awards") ? c.hints[me] : "",
    },
    wall: {
      poster: c.ui.poster,
      prize: c.ui.prize,
      timetableTitle: c.ui.timetableTitle,
      timetable: c.ui.timetable,
      rules: at(g, "rules") ? c.rulesCard : [],
    },
    ...(buyMax(g) ? { shop: { bought: p.bought, max: buyMax(g) } } : {}),
    ...(canSail ? { sailCards: (Object.keys(c.sailCards) as SailCard[]).map((id) => ({ id, ...c.sailCards[id] })), mySail: g.sail!.cards[me] } : {}),
    ...(ability ? { ability } : {}),
    ...(packet ? { packet: { title: fillIn(c.ui.packet, { name: aliasOf(c, me) }), ...packet } } : {}),
    letters: g.letters
      .filter((l) => l.sent && (l.to === me || l.open || l.shown.includes(me)))
      .map((l) => letterView(c, l))
      .reverse(),
    ...(me === "peggy"
      ? {
          drafts: g.letters
            .map(({ trip, to, name, ps, sent, reply }): LetterDraft => ({ trip, to, name, ps, sent, reply, title: c.letters[trip - 1].title, body: c.letters[trip - 1].body }))
            .reverse(),
          letterHint: c.ui.letterHint,
          letterIncome: g.letterIncome,
        }
      : {}),
    letterPrice: c.ui.letterPrice,
    lettersOpen: letterOpen(g),
    offers: g.offers.filter((o) => o.from === me || o.to === me),
    chat: s.chat.filter((m) => m.from === me || m.to === me),
    canTrade: canTrade(g),
    ...(g.ballots[me] ? { myBallot: g.ballots[me] } : {}),
    ...(g.repay[me] !== undefined ? { myRepay: g.repay[me] } : {}),
    ...(me === "peggy" && g.step === "notice" && g.notice.sent && !g.notice.stood ? { stand: { hint: c.notice.standHint, button: c.notice.standButton } } : {}),
  };
}

function abilityOf(g: GameState, c: ManzaiContent, me: RoleId): PlayerGame["ability"] {
  const kind = kindOf(g.step);
  const { ui } = c;
  if (me === "ahai" && kind === "ability") {
    if (!g.changeUsed) return { kind: "change", ask: ui.changeAsk, used: false };
    if (g.sail!.changed) return { kind: "change", ask: ui.changeAsk, used: true, answer: `已經改成「${c.sailCards[g.sail!.cards.ahai!].name}」。` };
  }
  if (me === "guodong" && kind === "ability") {
    return { kind: "count", ask: ui.countAsk, used: Boolean(g.sail!.asked), ...(g.sail!.asked ? { answer: fillIn(ui.countSeen, { n: g.sail!.keepers! }) } : {}) };
  }
  if (me === "nianci" && at(g, "act2") && !at(g, "awards") && (g.step === "act2" || g.chestSeen !== null)) {
    return { kind: "chest", ask: ui.chestAsk, used: g.chestSeen !== null, ...(g.chestSeen !== null ? { answer: fillIn(ui.chestSeen, { n: g.chestSeen }) } : {}) };
  }
  if (me === "peggy" && at(g, "act2") && !at(g, "awards") && (g.bet || !at(g, "rally"))) {
    return { kind: "bet", ask: ui.betAsk, used: Boolean(g.bet), ...(g.bet ? { answer: `你押了${c.factionNames[g.bet]}。` } : {}) };
  }
  return undefined;
}

export function hostView(s: ManzaiSession, c: ManzaiContent, saveError: boolean): HostGame {
  const g = s.game;
  const st = c.steps[g.step];
  const i = idx(g.step);
  const next = STEPS[i + 1];
  const extra = g.vote ? (g.vote.go ? st.linesGo : st.linesStop) : undefined;
  const openTo = (r: RoleId) => g.letters.some((l) => l.sent && l.to === r && l.open);
  return {
    ...publicView(g, c),
    script: {
      todo: st.todo,
      lines: [...st.lines, ...(extra ?? [])],
      hints: g.step === "truth" ? c.truth.hints : [],
      judge: g.step === "truth" ? c.truth.questions.map((q) => q.host) : [],
      clock: g.step === "truth" ? { start: c.truth.startClock, end: c.truth.endClock } : null,
    },
    next: next ? { id: next, title: c.steps[next].title } : null,
    blocked: blocked(g),
    canUndo: Boolean(s.prev),
    waiting: waiting(g),
    steps: STEPS.map((id, n) => ({ id, title: c.steps[id].title, phase: c.steps[id].phase, minutes: c.steps[id].minutes, done: n < i })),
    chest: g.chest,
    debt: totalIn(g) * 1.5,
    sailNames: Object.fromEntries(Object.entries(c.sailCards).map(([k, v]) => [k, v.name])) as Record<SailCard, string>,
    sideNames: c.factionNames,
    players: ROLE_IDS.map((r) => {
      const { cash, shares, treasure, hearts, hand } = g.players[r];
      const b = g.bid?.bids[r];
      const f = c.factions[r];
      return {
        id: r,
        faction: f === "none" ? "獨立" : c.factionNames[f],
        cash,
        shares,
        treasure,
        hearts,
        hand,
        wealth: wealthOf(g.players[r]),
        votes: votesOf(g, r),
        ...(g.sail?.cards[r] ? { sail: g.sail.cards[r] } : {}),
        ...(b ? { bid: { villager: b.v, cards: b.cards } } : {}),
        ...(g.ballots[r] ? { ballot: g.ballots[r] } : {}),
        ...(g.repay[r] !== undefined ? { repay: g.repay[r] } : {}),
      };
    }),
    letters: g.letters.filter((l) => l.sent).map((l) => ({ ...letterView(c, l), name: l.name })),
    letterIncome: g.letterIncome,
    exposed: g.exposed,
    clash: !g.exposed && !at(g, "awards") && openTo("ahai") && openTo("jinfa"),
    bet: g.bet,
    manualAwards: Object.entries(c.awards.manual).map(([id, m]) => ({ id, name: m.name, host: m.host, on: g.titles.includes(id) })),
    chat: s.chat,
    saveError,
  };
}

/** 角色本開放到哪裡，直接由目前步驟決定；退回上一步時也會一起關上 */
export function unlocksFor(g: GameState): Record<string, boolean> {
  return {
    ...(at(g, "act1") ? { ACT1: true } : {}),
    ...(at(g, "act2") ? { ACT2: true } : {}),
    ...(at(g, "envelope") ? { LAST: true } : {}),
  };
}

/** 主持台與玩家標題列用的大階段 */
export function phasesOf(c: ManzaiContent): string[] {
  return [...new Set(STEPS.map((s) => c.steps[s].phase))];
}
