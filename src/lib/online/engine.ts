import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { GameError } from "../errors";
import { codeForDate, parseDateKey, todayKey } from "./date-code";
import { applyCircleOp, circleLog, circleNames, CircleError, dreamRows, emptyCircle } from "./circle";
import { freshDeck, isCard, shuffled } from "./poker";
import { manzaiContent } from "./manzai/content";
import { hostOp, hostView, newManzai, phasesOf, playerOp, playerView, unlocksFor } from "./manzai/game";
import type { HostOp, PlayerOp, RoleId } from "./manzai/types";
import { ONLINE_META } from "./meta";
import { imageNames } from "./rich";
import { getScript, groupsOf, ONLINE_SCRIPT_IDS, scriptForCode, type DocDef, type ScriptDef } from "./scripts";
import { getOnlineStore, type OnlineSession } from "./store";
import type {
  Broadcast,
  CircleOp,
  CircleState,
  CircleView,
  HostCatalog,
  HostClue,
  OnlineHostSnapshot,
  OnlineLobby,
  OnlinePlayerSnapshot,
  OnlineScriptId,
  PlayerClue,
  PlayerClueGroup,
  PlayerDoc,
  PlayerPoker,
  PokerState,
} from "./types";

/**
 * 線上主持引擎：瘋兔子、天才在左我在右共用。
 *
 * 核心原則——劇本內容只在伺服器上。主持人拿全部，玩家只拿
 * 「發給全體」＋「發給自己角色」＋「自己輸入代碼解開」的線索，
 * 以及已開放的劇本段落。沒開放的內容不會出現在任何回應裡。
 *
 * 部署假設與九爺相同：單一 Node 程序（Render 一個實例），
 * 所以快取與鎖放記憶體即可。
 */

const MAX_BROADCASTS = 40;
const MAX_BROADCAST_LEN = 300;
/** 超過這麼久沒輪詢就當作離線 */
const ONLINE_WINDOW_MS = 20_000;

const g = globalThis as unknown as {
  __onlineCache?: Map<string, OnlineSession>;
  __onlineLocks?: Map<string, Promise<unknown>>;
  __onlineSeen?: Map<string, number>;
  __onlineSecret?: string;
  __onlineSaves?: Map<string, ReturnType<typeof setTimeout>>;
  __onlineSaveErrors?: Set<string>;
};
const cache: Map<string, OnlineSession> = (g.__onlineCache ??= new Map());
const locks: Map<string, Promise<unknown>> = (g.__onlineLocks ??= new Map());
const lastSeen: Map<string, number> = (g.__onlineSeen ??= new Map());

/** 同一場次的寫入串成一條鏈，避免兩個主持人同時操作互相覆蓋 */
function withLock<T>(code: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(code) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(
    code,
    next.catch(() => {}),
  );
  return next;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const now = () => new Date().toISOString();

// ---------------- 場次代碼 ----------------

export function normalizeOnlineCode(raw: string): string {
  return decodeURIComponent(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function requireOnlineCode(raw: string): { code: string; script: OnlineScriptId } {
  const code = normalizeOnlineCode(raw);
  const script = scriptForCode(code);
  if (!script || !/^[A-Z]{2}-[A-Z0-9]{4,10}$/.test(code)) {
    throw new GameError("BAD_REQUEST", "場次代碼格式不正確");
  }
  return { code, script };
}

/** 日期字串 → YYYYMMDD；沒給就是今天（台北時間） */
function requireDateKey(date: string | undefined): string {
  if (!date?.trim()) return todayKey();
  const key = parseDateKey(date);
  if (!key) throw new GameError("BAD_DATE", "日期格式不正確");
  return key;
}

// ---------------- 讀寫 ----------------

/** 場次代碼前綴決定劇本，也就決定資料存在哪一份試算表 */
function storeFor(code: string) {
  const script = scriptForCode(code);
  if (!script) throw new GameError("BAD_REQUEST", "場次代碼格式不正確");
  return getOnlineStore(script);
}

async function load(code: string): Promise<OnlineSession> {
  const hit = cache.get(code);
  if (hit) return hit;
  const s = await storeFor(code).get(code);
  if (!s) throw new GameError("SESSION_NOT_FOUND", "找不到這個場次，請確認代碼");
  cache.set(code, s);
  return s;
}

/** 在鎖內修改並寫回。寫入失敗時丟掉快取，下次從儲存層重讀，不讓記憶體與試算表分岔 */
function mutate<T>(code: string, fn: (s: OnlineSession) => T): Promise<T> {
  return withLock(code, async () => {
    const draft = structuredClone(await load(code));
    const result = fn(draft);
    draft.rev += 1;
    draft.updatedAt = now();
    if (draft.manzai) {
      // 這個劇本的最新狀態在記憶體裡（見 saveSoon），寫入失敗不能把它丟掉
      cache.set(code, draft);
      saveSoon(code);
      return result;
    }
    try {
      await storeFor(code).save(draft);
    } catch (err) {
      cache.delete(code);
      throw err;
    }
    cache.set(code, draft);
    return result;
  });
}

/**
 * 《滿載而歸》先改記憶體就回應，試算表稍後再寫（mutate 會走到這裡）。
 * 五個人會同時連續操作，每一下都等 Google Sheet 會很頓，也會撞到每分鐘寫入上限。
 * 伺服器在這一小段時間內被重啟時，最多掉最後幾秒的操作。
 */
const SAVE_DELAY_MS = 2000;
const saveTimers: Map<string, ReturnType<typeof setTimeout>> = (g.__onlineSaves ??= new Map());
const saveErrors: Set<string> = (g.__onlineSaveErrors ??= new Set());

function saveSoon(code: string, delay = SAVE_DELAY_MS) {
  if (saveTimers.has(code)) return;
  saveTimers.set(
    code,
    setTimeout(() => {
      saveTimers.delete(code);
      void withLock(code, async () => {
        const s = cache.get(code);
        if (!s) return;
        try {
          await storeFor(code).save(s);
          saveErrors.delete(code);
        } catch (err) {
          // 記憶體裡的才是最新的，不能丟；主持台會看到提醒，過一會兒再試
          console.error("[線上主持] 場次寫入失敗", code, err);
          saveErrors.add(code);
          saveSoon(code, 15_000);
        }
      });
    }, delay),
  );
}

// ---------------- 主持人 ----------------

/** 開場：場次代碼就是「劇本前綴＋日期」，一個劇本一天一場 */
export async function createOnlineSession(
  script: OnlineScriptId,
  pin: string,
  date?: string,
): Promise<string> {
  const p = (pin ?? "").trim();
  if (p.length < 4) throw new GameError("BAD_REQUEST", "主持密碼至少要 4 個字");
  const def = getScript(script);
  const store = getOnlineStore(script);
  const code = codeForDate(def.codePrefix, requireDateKey(date));

  return withLock(code, async () => {
    if (cache.has(code) || (await store.get(code))) {
      throw new GameError("SESSION_EXISTS", "這一天已經開過這個劇本的場次，請用「回到進行中的場次」輸入日期和主持密碼");
    }
    const t = now();
    const session: OnlineSession = {
      code,
      script,
      status: "active",
      hostPinHash: sha256(p),
      phase: 0,
      released: {},
      unlocks: {},
      broadcasts: [],
      seats: {},
      ...(script === "manzai" ? { manzai: newManzai(manzaiContent()) } : {}),
      createdAt: t,
      updatedAt: t,
      rev: 1,
    };
    await store.save(session);
    cache.set(code, session);
    return code;
  });
}

/** 某一天各劇本的場次（沒開的不列）；給了劇本就只找那個劇本 */
async function sessionsOn(date: string, script?: OnlineScriptId): Promise<OnlineSession[]> {
  const key = requireDateKey(date);
  const found: OnlineSession[] = [];
  for (const id of script ? [script] : ONLINE_SCRIPT_IDS) {
    try {
      found.push(await load(codeForDate(ONLINE_META[id].prefix, key)));
    } catch (err) {
      if (!(err instanceof GameError && err.code === "SESSION_NOT_FOUND")) throw err;
    }
  }
  return found;
}

/** 主持人用「日期＋劇本」找回場次代碼（密碼由呼叫端接著驗） */
export function hostCodeFor(script: OnlineScriptId, date: string): string {
  return codeForDate(ONLINE_META[script].prefix, requireDateKey(date));
}

/**
 * 玩家用「日期＋暱稱」進場：暱稱對到某一場的座位就直接拿回身分；
 * 對不到就回傳那天的場次，讓玩家第一次選角。
 */
export async function findByDate(
  date: string,
  nickname: string,
  script?: OnlineScriptId,
): Promise<{ sessions: { code: string; script: OnlineScriptId; status: "active" | "ended" }[]; identity?: { code: string; roleId: string; token: string } }> {
  const name = (nickname ?? "").trim();
  const list = await sessionsOn(date, script);
  if (!list.length) {
    throw new GameError("SESSION_NOT_FOUND", script ? `這一天沒有開《${getScript(script).title}》的場次，請確認號碼` : "這一天沒有場次，請確認號碼");
  }
  if (name) {
    for (const s of list) {
      const hit = Object.entries(s.seats).find(([, seat]) => sameName(seat.nickname, name));
      if (hit) return { sessions: [], identity: { code: s.code, roleId: hit[0], token: hit[1].token } };
    }
  }
  return { sessions: list.map((s) => ({ code: s.code, script: s.script, status: s.status })) };
}

export async function assertHost(code: string, pin: string): Promise<OnlineSession> {
  const s = await load(code);
  if (!pin || !safeEqual(sha256(pin.trim()), s.hostPinHash)) {
    throw new GameError("UNAUTHORIZED", "主持密碼不正確");
  }
  return s;
}

function assertActive(s: OnlineSession) {
  if (s.status === "ended") throw new GameError("SESSION_CLOSED", "場次已結束");
}

export async function hostSnapshot(code: string): Promise<OnlineHostSnapshot> {
  const s = await load(code);
  const def = getScript(s.script);
  const t = Date.now();
  const all = await clueMap(def);
  const clueGroups = def.foldPastClues ? clueGroupsFor(def, s, [...all.values()]) : undefined;
  return {
    rev: s.rev,
    code: s.code,
    script: s.script,
    status: s.status,
    phase: s.phase,
    released: s.released,
    unlocks: s.unlocks,
    broadcasts: s.broadcasts,
    seats: Object.entries(s.seats).map(([roleId, seat]) => ({
      roleId,
      nickname: seat.nickname,
      joinedAt: seat.joinedAt,
      extra: seat.extra,
      online: t - (lastSeen.get(`${code}:${roleId}`) ?? 0) < ONLINE_WINDOW_MS,
    })),
    poker: s.poker ?? null,
    ...(widgetClueId(all, "circle") ? { circle: circleView(def, s.circle) } : {}),
    ...(clueGroups ? { clueGroups } : {}),
    ...(s.manzai ? { game: hostView(s.manzai, manzaiContent(), saveErrors.has(code)) } : {}),
  };
}

export async function hostCatalog(code: string): Promise<HostCatalog> {
  const s = await load(code);
  const def = getScript(s.script);
  const { clues, note } = await def.loadClues();
  return {
    script: def.id,
    title: def.title,
    roles: def.roles,
    phases: def.phases,
    groups: groupsOf(def, clues),
    unlocks: def.unlocks,
    clues: clues.map((c) => ({
      ...c,
      images: c.images.map((name) => assetUrl(code, "host", name)),
    })),
    templates: def.templates,
    handbook: def.handbook.map((h) => ({ ...h, images: signedImages(code, "host", h.note ?? "") })),
    clueSourceNote: note,
  };
}

async function clueMap(def: ScriptDef): Promise<Map<string, HostClue>> {
  const { clues } = await def.loadClues();
  return new Map(clues.map((c) => [c.id, c]));
}

function systemBroadcast(s: OnlineSession, message: string) {
  pushBroadcast(s, message, "system");
}

function pushBroadcast(s: OnlineSession, message: string, kind: Broadcast["kind"]) {
  s.broadcasts.unshift({ id: randomBytes(6).toString("hex"), message, at: now(), kind });
  s.broadcasts = s.broadcasts.slice(0, MAX_BROADCASTS);
}

export type HostAction =
  | { action: "phase"; phase: number }
  | { action: "release"; clueId: string; to: "default" | "all" | string }
  | { action: "revoke"; clueId: string }
  | { action: "unlock"; key: string; on: boolean }
  | { action: "releaseGroup"; group: string }
  | { action: "broadcast"; message: string }
  | { action: "freeSeat"; roleId: string }
  | { action: "end" }
  | ({ action: "poker" } & PokerHostOp)
  | ({ action: "circle" } & CircleOp);

/** 主持人（陸江遠）對撲克牌局的操作 */
export type PokerHostOp =
  | { op: "shuffle" }
  | { op: "deal" }
  | { op: "round"; roleId: string }
  | { op: "dealerDraw" }
  | { op: "dealerStop" }
  | { op: "reveal" }
  | { op: "collect" }
  | { op: "poison"; card: string }
  | { op: "unpoison" }
  | { op: "reset" };

export async function hostAction(code: string, a: HostAction): Promise<void> {
  const current = await load(code);
  const def = getScript(current.script);
  // 線索清單要在鎖外先載好，鎖內只做記憶體運算
  const clues = a.action === "release" || a.action === "releaseGroup" ? await clueMap(def) : null;

  await mutate(code, (s) => {
    if (a.action !== "end") assertActive(s);
    // 滿載而歸的步驟由自己的引擎控制，不能從這裡跳階段
    if (s.manzai && (a.action === "phase" || a.action === "unlock")) throw new GameError("BAD_REQUEST", "請用流程分頁的「下一步」");
    switch (a.action) {
      case "phase": {
        const target = Math.trunc(Number(a.phase));
        if (!(target >= 0 && target < def.phases.length)) {
          throw new GameError("BAD_REQUEST", "沒有這個階段");
        }
        // 往回退時，把被跳過的階段自動打開的內容再關上
        for (let i = target + 1; i <= s.phase; i++) {
          const key = def.phases[i]?.unlock;
          if (key) delete s.unlocks[key];
        }
        s.phase = target;
        const key = def.phases[target].unlock;
        if (key) s.unlocks[key] = true;
        if (def.announcePhase) {
          systemBroadcast(
            s,
            `⚡ 主持人通知：現在進入【${def.phases[target].name}】` +
              (key ? "，劇本已開放，請翻到對應幕。" : ""),
          );
        }
        return;
      }
      case "release": {
        const clue = clues!.get(a.clueId);
        if (!clue) throw new GameError("BAD_CLUE", "找不到這條線索");
        release(s, def, clue, a.to);
        return;
      }
      case "releaseGroup": {
        for (const clue of clues!.values()) {
          if (clue.group !== a.group || clue.audience === "pick") continue;
          release(s, def, clue, "default");
        }
        // 要在特定步驟開的段落（小劇場）不跟著一起開，只能在流程分頁單獨開放
        for (const u of def.unlocks) if (u.group === a.group && !u.phase) s.unlocks[u.key] = true;
        return;
      }
      case "revoke": {
        delete s.released[a.clueId];
        for (const seat of Object.values(s.seats)) {
          seat.extra = seat.extra.filter((id) => id !== a.clueId);
        }
        return;
      }
      case "unlock": {
        const u = def.unlocks.find((x) => x.key === a.key);
        if (!u) throw new GameError("BAD_REQUEST", "沒有這個解鎖項目");
        if (a.on) {
          // 只在「從關到開」時提醒一次，重複按不會洗版
          if (u.announce && !s.unlocks[a.key]) {
            systemBroadcast(s, `📖 主持人通知：【${u.title}】已開放，請翻到劇本的這一段。`);
          }
          s.unlocks[a.key] = true;
        } else {
          delete s.unlocks[a.key];
        }
        return;
      }
      case "broadcast": {
        const message = String(a.message ?? "").trim().slice(0, MAX_BROADCAST_LEN);
        if (!message) throw new GameError("BAD_REQUEST", "廣播內容不能是空的");
        pushBroadcast(s, message, "host");
        return;
      }
      case "freeSeat": {
        delete s.seats[a.roleId];
        lastSeen.delete(`${code}:${a.roleId}`);
        return;
      }
      case "end": {
        s.status = "ended";
        return;
      }
      case "poker": {
        hostPoker(s, def, a);
        return;
      }
      case "circle": {
        editCircle(s, def, a, HOST_NAME, true);
        return;
      }
      default:
        throw new GameError("BAD_REQUEST", "未知的操作");
    }
  });
}

// ---------------- 滿載而歸 ----------------

function manzaiOf(s: OnlineSession) {
  assertActive(s);
  if (!s.manzai) throw new GameError("BAD_REQUEST", "這個劇本沒有這個操作");
  return s.manzai;
}

export function hostGame(code: string, op: HostOp): Promise<void> {
  return mutate(code, (s) => {
    const m = manzaiOf(s);
    const c = manzaiContent();
    hostOp(m, c, op);
    s.unlocks = unlocksFor(m.game);
    s.phase = phasesOf(c).indexOf(c.steps[m.game.step].phase);
  });
}

export function playerGame(code: string, roleId: string, op: PlayerOp): Promise<void> {
  return mutate(code, (s) => playerOp(manzaiOf(s), manzaiContent(), roleId as RoleId, op));
}

// ---------------- 撲克牌局（瘋兔子第一幕） ----------------

const MAX_POKER_LOG = 60;
const HOST_NAME = "主持人";
const badPoker = (message: string) => new GameError("BAD_REQUEST", message);

function newPoker(): PokerState {
  return { mode: "inspect", deck: freshDeck(), discard: [], round: null, poison: null, log: [] };
}

function pokerOf(s: OnlineSession): PokerState {
  return (s.poker ??= newPoker());
}

function pokerLog(p: PokerState, who: string, action: string) {
  p.log = [...p.log, { who, action, at: now() }].slice(-MAX_POKER_LOG);
}

/** 從新牌堆頂抽一張 */
function drawCard(p: PokerState): string {
  const card = p.deck.shift();
  if (!card) throw badPoker("新牌堆沒有牌了");
  return card;
}

function needRound(p: PokerState) {
  if (!p.round) throw badPoker("現在沒有進行中的牌局");
  return p.round;
}

function hostPoker(s: OnlineSession, def: ScriptDef, a: PokerHostOp) {
  const p = pokerOf(s);
  switch (a.op) {
    case "shuffle": {
      if (p.mode === "reveal") throw badPoker("已經公開牌堆，不能再洗牌");
      p.deck = shuffled(p.deck, randomInt);
      pokerLog(p, HOST_NAME, p.mode === "inspect" ? "洗牌" : "把新牌堆再洗一次");
      return;
    }
    case "deal": {
      if (p.mode !== "inspect") throw badPoker("已經開始發牌了");
      p.mode = "deal";
      pokerLog(p, HOST_NAME, "驗牌結束，開始發牌（牌面蓋起來）");
      return;
    }
    case "round": {
      if (p.mode !== "deal") throw badPoker("請先按「開始發牌」");
      if (p.round) throw badPoker("請先把上一局的牌收進棄牌堆");
      const role = def.roles.find((r) => r.id === a.roleId);
      if (!role) throw badPoker("沒有這個角色");
      // 規則：每位玩家發一張起始牌，蓋在自己面前；莊家也一張
      p.round = { roleId: role.id, player: [drawCard(p)], dealer: [drawCard(p)], playerStop: false, dealerStop: false, revealed: false };
      pokerLog(p, HOST_NAME, `和${role.name}開一局，各發一張起始牌`);
      return;
    }
    case "dealerDraw": {
      const r = needRound(p);
      if (r.revealed || r.dealerStop) throw badPoker("莊家已經停止了");
      r.dealer.push(drawCard(p));
      pokerLog(p, HOST_NAME, "莊家抽一張牌");
      return;
    }
    case "dealerStop": {
      const r = needRound(p);
      r.dealerStop = true;
      pokerLog(p, HOST_NAME, "莊家停止");
      return;
    }
    case "reveal": {
      const r = needRound(p);
      r.revealed = true;
      pokerLog(p, HOST_NAME, "翻牌比點");
      return;
    }
    case "collect": {
      const r = needRound(p);
      p.discard.push(...r.player, ...r.dealer);
      p.round = null;
      pokerLog(p, HOST_NAME, "這一局的牌收進棄牌堆");
      return;
    }
    case "poison": {
      if (p.round) throw badPoker("請先把這一局的牌收進棄牌堆");
      if (!isCard(a.card) || !p.deck.includes(a.card)) throw badPoker("毒牌標記只能貼在新牌堆裡的牌");
      p.poison = a.card;
      p.mode = "reveal";
      pokerLog(p, HOST_NAME, "牌局作廢；公開棄牌堆與新牌堆");
      return;
    }
    case "unpoison": {
      if (p.mode !== "reveal") throw badPoker("還沒有貼毒牌標記");
      p.poison = null;
      p.mode = "deal";
      pokerLog(p, HOST_NAME, "撤掉毒牌標記，回到發牌");
      return;
    }
    case "reset": {
      s.poker = newPoker();
      return;
    }
    default:
      throw badPoker("未知的牌局操作");
  }
}

/** 互動線索（cards.json 裡 widget = poker／circle 的那張） */
function widgetClueId(all: Map<string, HostClue>, widget: NonNullable<HostClue["widget"]>): string | null {
  for (const c of all.values()) if (c.widget === widget) return c.id;
  return null;
}

/** 玩家看到的牌局：驗牌時看得到整副牌；發牌後只看得到翻開的牌；貼毒牌標記後公開兩個牌堆 */
function playerPokerView(def: ScriptDef, state: PokerState | undefined, roleId: string): PlayerPoker {
  const p = state ?? newPoker();
  const open = p.mode === "reveal";
  const r = p.round;
  return {
    mode: p.mode,
    deck: p.mode === "deal" ? p.deck.map(() => null) : [...p.deck],
    discard: open ? [...p.discard] : p.discard.map(() => null),
    round: r
      ? {
          ...r,
          roleName: def.roles.find((x) => x.id === r.roleId)?.name ?? r.roleId,
          // 起始牌蓋著：玩家只看得到自己的起始牌，翻牌比點之後大家都看得到
          player: r.player.map((c, i) => (i === 0 && !r.revealed && r.roleId !== roleId ? null : c)),
          dealer: r.dealer.map((c, i) => (i === 0 && !r.revealed ? null : c)),
        }
      : null,
    poison: open ? p.poison : null,
    log: p.log.slice(-20),
  };
}

export type PokerPlayerOp = "shuffle" | "draw" | "stop";

/** 玩家對牌局的操作：驗牌時洗牌；輪到自己時抽牌或停止 */
export async function playerPoker(code: string, roleId: string, op: PokerPlayerOp): Promise<void> {
  const current = await load(code);
  const def = getScript(current.script);
  const pokerId = widgetClueId(await clueMap(def), "poker");
  const name = def.roles.find((r) => r.id === roleId)?.name ?? roleId;

  await mutate(code, (s) => {
    assertActive(s);
    if (!pokerId || !visibleTo(s, pokerId, roleId)) throw new GameError("UNAUTHORIZED", "撲克牌還沒發給你");
    const p = pokerOf(s);
    if (op === "shuffle") {
      if (p.mode !== "inspect") throw badPoker("已經開始發牌，不能再洗牌");
      p.deck = shuffled(p.deck, randomInt);
      pokerLog(p, name, "驗牌、洗牌");
      return;
    }
    const r = p.round;
    if (!r || r.roleId !== roleId) throw badPoker("現在不是你的回合");
    if (r.revealed || r.playerStop) throw badPoker("你已經停止了");
    if (op === "draw") {
      r.player.push(drawCard(p));
      pokerLog(p, name, "抽一張牌");
    } else if (op === "stop") {
      r.playerStop = true;
      pokerLog(p, name, "停止");
    } else {
      throw badPoker("未知的牌局操作");
    }
  });
}

// ---------------- 飛昇法陣（瘋兔子第三～五幕） ----------------

function circleView(def: ScriptDef, state: CircleState | undefined): CircleView {
  return { ...(state ?? emptyCircle()), names: circleNames(def.roles), rows: dreamRows(def.roles) };
}

function editCircle(s: OnlineSession, def: ScriptDef, op: CircleOp, who: string, host: boolean) {
  const c = (s.circle ??= emptyCircle());
  try {
    const action = applyCircleOp(c, op, { names: circleNames(def.roles), rows: dreamRows(def.roles), who, host });
    circleLog(c, who, action, now());
  } catch (err) {
    if (err instanceof CircleError) throw new GameError("BAD_REQUEST", err.message);
    throw err;
  }
}

/** 玩家編輯法陣：拿到法陣線索的玩家都能改，主持人鎖定後就不能改 */
export async function playerCircle(code: string, roleId: string, op: CircleOp): Promise<void> {
  const current = await load(code);
  const def = getScript(current.script);
  const circleId = widgetClueId(await clueMap(def), "circle");
  const name = def.roles.find((r) => r.id === roleId)?.name ?? roleId;
  await mutate(code, (s) => {
    assertActive(s);
    if (!circleId || !visibleTo(s, circleId, roleId)) throw new GameError("UNAUTHORIZED", "法陣還沒發給你");
    editCircle(s, def, op, name, false);
  });
}

/** 線索分組（玩家端與主持台共用）：目前階段自動開的那一幕之前的分組算「前面幾幕」 */
function clueGroupsFor(def: ScriptDef, s: OnlineSession, clues: HostClue[]): PlayerClueGroup[] | undefined {
  if (!def.foldPastClues) return undefined;
  const groups = groupsOf(def, clues);
  let current: string | undefined;
  for (let i = 0; i <= s.phase; i++) {
    const key = def.phases[i]?.unlock;
    const group = key ? def.unlocks.find((u) => u.key === key)?.group : undefined;
    // 沒有線索的幕（第六幕）不算，維持在上一幕
    if (group && groups.some((g) => g.id === group)) current = group;
  }
  const at = current ? groups.findIndex((g) => g.id === current) : -1;
  return groups.map((g, i) => ({ id: g.id, label: g.label, past: at >= 0 && i < at }));
}

function release(s: OnlineSession, def: ScriptDef, clue: HostClue, to: string) {
  let recipients: string[];
  if (to === "default") {
    const targets = clue.targets ?? (clue.target ? [clue.target] : []);
    if (clue.audience === "all") recipients = ["all"];
    else if (clue.audience === "role" && targets.length) recipients = targets;
    else throw new GameError("BAD_REQUEST", "這條線索要指定發給誰");
  } else if (to === "all") {
    recipients = ["all"];
  } else if (def.roles.some((r) => r.id === to)) {
    recipients = [to];
  } else {
    throw new GameError("BAD_REQUEST", "沒有這個角色");
  }

  const prev = s.released[clue.id]?.to ?? [];
  const next =
    recipients.includes("all") || prev.includes("all")
      ? ["all"]
      : [...new Set([...prev, ...recipients])];
  s.released[clue.id] = { to: next, at: now() };
}

// ---------------- 玩家 ----------------

export async function lobby(code: string): Promise<OnlineLobby> {
  const s = await load(code);
  const def = getScript(s.script);
  return {
    code: s.code,
    script: s.script,
    title: def.title,
    status: s.status,
    roles: def.roles.map((r) => ({
      id: r.id,
      name: r.name,
      desc: r.desc,
      taken: Boolean(s.seats[r.id]),
      ...(r.image ? { image: assetUrl(code, LOBBY, r.image) } : {}),
    })),
  };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * 選角入場。已經有人坐的角色，只有暱稱一樣才放行（視為同一人換手機或清了瀏覽器），
 * 並拿回同一組通行憑證。
 */
export async function joinOnline(
  code: string,
  roleId: string,
  nickname: string,
): Promise<{ token: string }> {
  const name = (nickname ?? "").trim();
  if (!name || name.length > 20) throw new GameError("BAD_REQUEST", "暱稱請填 1–20 個字");

  const existing = await load(code);
  const def = getScript(existing.script);
  if (!def.roles.some((r) => r.id === roleId)) throw new GameError("BAD_REQUEST", "沒有這個角色");

  const dup = (seats: OnlineSession["seats"]) =>
    Object.entries(seats).some(([id, x]) => id !== roleId && sameName(x.nickname, name));
  // 回場是用「日期＋暱稱」找人，同一場的暱稱不能重複
  if (dup(existing.seats)) throw new GameError("NAME_TAKEN", "這個暱稱已經有人用了，請換一個");
  const seat = existing.seats[roleId];
  if (seat) {
    if (!sameName(seat.nickname, name)) {
      throw new GameError("ROLE_TAKEN", "這個角色已經有人選了；若是你本人，請輸入當初的暱稱");
    }
    return { token: seat.token };
  }
  if (existing.status === "ended") throw new GameError("SESSION_CLOSED", "場次已結束");

  return mutate(code, (s) => {
    // 鎖內再檢查一次，兩個人同時搶同一個角色時只有一個會成功
    if (dup(s.seats)) throw new GameError("NAME_TAKEN", "這個暱稱已經有人用了，請換一個");
    const again = s.seats[roleId];
    if (again) {
      if (sameName(again.nickname, name)) return { token: again.token };
      throw new GameError("ROLE_TAKEN", "這個角色剛剛被選走了");
    }
    const token = randomBytes(18).toString("base64url");
    s.seats[roleId] = { nickname: name, token, joinedAt: now(), extra: [] };
    return { token };
  });
}

export async function assertPlayer(code: string, roleId: string, token: string) {
  const s = await load(code);
  const seat = s.seats[roleId];
  if (!seat || !token || !safeEqual(seat.token, token)) {
    throw new GameError("UNAUTHORIZED", "身分已失效，請重新選角入場");
  }
  return s;
}

/** 劇本段落對這個場次是否已開放（第二本之類的秘密段落，秘密鍵沒開也算沒開放） */
function docOpen(s: OnlineSession, d: DocDef): boolean {
  if (d.secretUntil && !s.unlocks[d.secretUntil]) return false;
  return d.unlockAny.some((k) => s.unlocks[k]);
}

function visibleTo(s: OnlineSession, clueId: string, roleId: string): boolean {
  const to = s.released[clueId]?.to;
  if (to && (to.includes("all") || to.includes(roleId))) return true;
  return Boolean(s.seats[roleId]?.extra.includes(clueId));
}

export async function playerSnapshot(
  code: string,
  roleId: string,
): Promise<OnlinePlayerSnapshot> {
  lastSeen.set(`${code}:${roleId}`, Date.now());
  const s = await load(code);
  const def = getScript(s.script);
  const role = def.roles.find((r) => r.id === roleId)!;
  const seat = s.seats[roleId];
  const all = await clueMap(def);

  const ids = new Set<string>([
    ...Object.keys(s.released).filter((id) => visibleTo(s, id, roleId)),
    ...(seat?.extra ?? []),
  ]);
  const clues: PlayerClue[] = [];
  for (const id of ids) {
    const c = all.get(id);
    if (!c) continue;
    clues.push({
      id: c.id,
      title: c.playerTitle ?? c.title,
      label: c.label,
      group: c.group,
      body: c.body,
      images: c.images.map((name) => assetUrl(code, roleId, name)),
      at: s.released[id]?.at ?? "",
      ...(c.widget ? { widget: c.widget } : {}),
    });
  }
  // 最新發的放最上面
  clues.sort((a, b) => b.at.localeCompare(a.at));

  const { hint, list } = def.docsFor(roleId);
  const docs: PlayerDoc[] = [];
  for (const d of list) {
    if (d.secretUntil && !s.unlocks[d.secretUntil]) continue;
    if (!docOpen(s, d)) {
      docs.push({ id: d.id, book: d.book, title: d.title, body: null });
      continue;
    }
    const images = signedImages(code, roleId, d.body);
    docs.push({ id: d.id, book: d.book, title: d.title, body: d.body, ...(images ? { images } : {}) });
  }

  return {
    rev: s.rev,
    code: s.code,
    script: s.script,
    status: s.status,
    phaseName: def.phases[s.phase]?.name ?? "",
    role: {
      id: role.id,
      name: role.name,
      desc: role.desc,
      ...(role.image ? { image: assetUrl(code, roleId, role.image) } : {}),
    },
    nickname: seat?.nickname ?? "",
    hint,
    clues,
    docs,
    broadcasts: s.broadcasts,
    selfUnlock: def.selfUnlock,
    ...(def.foldPastClues ? { clueGroups: clueGroupsFor(def, s, [...all.values()]) } : {}),
    ...(s.manzai ? { game: playerView(s.manzai, manzaiContent(), roleId as RoleId) } : {}),
    ...(clues.some((c) => c.widget === "poker") ? { poker: playerPokerView(def, s.poker, roleId) } : {}),
    ...(clues.some((c) => c.widget === "circle") ? { circle: circleView(def, s.circle) } : {}),
  };
}

/** 玩家輸入主持人口頭給的線索代碼 */
export async function selfUnlock(code: string, roleId: string, clueCode: string) {
  const s = await load(code);
  const def = getScript(s.script);
  if (!def.selfUnlock) throw new GameError("BAD_REQUEST", "這個劇本不開放輸入代碼");
  assertActive(s);
  const id = (clueCode ?? "").trim().toUpperCase();
  const all = await clueMap(def);
  const clue = all.get(id);
  if (!clue) throw new GameError("BAD_CLUE", "代碼不正確，請確認後重新輸入");
  if (visibleTo(s, id, roleId)) throw new GameError("BAD_CLUE", "這條線索已經在你的清單裡了");
  await mutate(code, (d) => {
    const seat = d.seats[roleId];
    if (seat && !seat.extra.includes(id)) seat.extra.push(id);
  });
  return { title: clue.playerTitle ?? clue.title };
}

// ---------------- 圖片 ----------------

/**
 * 圖片用 <img> 載入，帶不了自訂 header，所以網址上附一個簽章。
 * 簽章綁定「場次＋身分」，拿到別人的網址也只能看到那個身分本來就看得到的圖。
 */
function secret(): string {
  g.__onlineSecret ??= process.env.ONLINE_ASSET_SECRET || randomBytes(32).toString("hex");
  return g.__onlineSecret;
}

function sign(code: string, who: string): string {
  return sha256(`${secret()}:${code}:${who}`).slice(0, 32);
}

function assetUrl(code: string, who: string, name: string): string {
  const q = new URLSearchParams({ who, sig: sign(code, who) });
  return `/api/online/${code}/asset/${encodeURIComponent(name)}?${q}`;
}

/** 選角畫面還沒有身分，用這個代號簽角色海報的網址 */
const LOBBY = "lobby";

/** 內文用到的圖片（[[img:…]] 標記）→ 已簽好的網址；沒有圖就不給這個欄位 */
function signedImages(code: string, who: string, text: string): Record<string, string> | undefined {
  const names = imageNames(text);
  if (!names.length) return undefined;
  return Object.fromEntries(names.map((n) => [n, assetUrl(code, who, n)]));
}

/** 圖檔放在 content/online/<劇本>/ 底下的哪個資料夾 */
export type AssetDir = "cards" | "images" | "posters";

/**
 * 回傳可以讀取的圖片在哪個資料夾；沒有權限則丟錯。
 *   線索卡圖（cards/）：主持人全部可看，玩家只能看已經發給自己的
 *   手冊板書（images/）：只有主持人
 *   劇本插圖（images/）：只有這個角色、而且那一段已經開放
 *   角色海報（posters/）：選角畫面，拿到場次代碼就能看；入場後玩家看自己角色的
 */
export async function authorizeAsset(
  code: string,
  who: string,
  sig: string,
  name: string,
): Promise<{ script: OnlineScriptId; dir: AssetDir }> {
  if (!sig || !safeEqual(sign(code, who), sig)) {
    throw new GameError("UNAUTHORIZED", "圖片連結已失效，請重新整理");
  }
  const s = await load(code);
  const def = getScript(s.script);
  const script = s.script;

  if (who === LOBBY) {
    if (def.roles.some((r) => r.image === name)) return { script, dir: "posters" };
    throw new GameError("UNAUTHORIZED", "沒有這張圖");
  }

  if (who !== "host" && def.roles.find((r) => r.id === who)?.image === name) return { script, dir: "posters" };

  const all = await clueMap(def);
  if ([...all.values()].some((c) => c.images.includes(name) && (who === "host" || visibleTo(s, c.id, who)))) {
    return { script, dir: "cards" };
  }
  if (who === "host") {
    if (def.handbook.some((h) => imageNames(h.note ?? "").includes(name))) return { script, dir: "images" };
  } else if (def.docsFor(who).list.some((d) => docOpen(s, d) && imageNames(d.body).includes(name))) {
    return { script, dir: "images" };
  }
  throw new GameError("UNAUTHORIZED", "這張圖還沒發給你");
}
