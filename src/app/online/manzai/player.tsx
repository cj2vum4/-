"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AppShell, SectionTitle, ShellHeader, type TabDef } from "@/components/mobile-shell";
import { Button, Notice, PageShell } from "@/components/ui";
import { ApiError, onlineApi, useOnlinePlayer } from "@/lib/online/client";
import { dateOfCode } from "@/lib/online/date-code";
import type { Goods, LetterDraft, LetterView, Offer, PlayerGame, PlayerOp, RoleId, SailCard, TacticId } from "@/lib/online/manzai/types";
import type { OnlinePlayerIdentity, OnlinePlayerSnapshot } from "@/lib/online/types";
import {
  aliasOf,
  Awards,
  BallotResult,
  BidGroups,
  Board,
  ChatLog,
  Countdown,
  Duet,
  NoticeSlip,
  Prose,
  ReadyChips,
  RepayResult,
  SayBox,
  StoryPage,
  Tactic,
  Villager,
  VillagerBack,
} from "./parts";
import { play } from "./sound";

type Tab = "table" | "script" | "town" | "mail" | "chat";
type Act = (op: PlayerOp, done?: string) => Promise<boolean>;

const kindOf = (step: string) => step.replace(/^\d\./, "");
/** 這些步驟不給玩家看倒數：氣氛比時間重要，或時間本身就是線索 */
const NO_CLOCK = ["welcome", "party", "awards", "notice", "duet", "leave", "call", "flip", "envelope", "truth", "ending", "debrief"];
/** 角色本剛開放的步驟，直接翻到劇本 */
const READING = ["act1", "act2", "envelope"];

export function ManzaiPlayer({ identity, onLeave }: { identity: OnlinePlayerIdentity; onLeave: () => void }) {
  const { data: snap, error, setData } = useOnlinePlayer(identity, 1500);
  const [tab, setTab] = useState<Tab>("table");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; bad?: boolean } | null>(null);
  const g = snap?.game;
  const step = g?.step.id;
  const lastStep = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // 主持人往下一步：把玩家帶到該看的分頁，順便放音效
  useEffect(() => {
    if (!step) return;
    const first = lastStep.current === undefined;
    lastStep.current = step;
    const kind = kindOf(step);
    setTab(READING.includes(kind) ? "script" : "table");
    if (first) return;
    if (kind === "ability") play("horn");
    if (kind === "payout") play("coin");
    if (kind === "notice") play("knock");
  }, [step]);

  const ringing = Boolean(g?.call && !g.call.answered);
  useEffect(() => {
    if (!ringing) return;
    play("ring");
    const t = setInterval(() => play("ring"), 2600);
    return () => clearInterval(t);
  }, [ringing]);

  const missed = Boolean(g?.truth?.verdict && g.truth.judged.includes(false));
  useEffect(() => {
    if (missed) play("train");
  }, [missed]);

  const act: Act = useCallback(
    async (op, done) => {
      setBusy(true);
      try {
        const r = await onlineApi<{ player: OnlinePlayerSnapshot }>(`/${identity.code}/game`, { method: "POST", player: identity, body: JSON.stringify(op) });
        setData(r.player);
        if (done) setToast({ text: done });
        return true;
      } catch (err) {
        setToast({ text: err instanceof ApiError ? err.message : "操作失敗，請再試一次", bad: true });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [identity, setData],
  );

  const mailCount = g?.letters.filter((l) => l.to === g.me.id && !l.reply && g.lettersOpen).length ?? 0;
  const unread = useUnread(g?.chat.filter((m) => m.from !== g.me.id).length, tab === "chat");
  const newsCount = useUnread(snap?.broadcasts.length, tab === "town");

  if (error?.code === "UNAUTHORIZED" || error?.code === "SESSION_NOT_FOUND") {
    return (
      <PageShell>
        <Notice>{error.message}</Notice>
        <Button className="mt-4 w-full" onClick={onLeave}>
          重新選角入場
        </Button>
      </PageShell>
    );
  }
  if (!snap || !g) {
    return (
      <PageShell>
        <p className="py-10 text-center text-sm text-muted">{error ? error.message : "連線中…"}</p>
      </PageShell>
    );
  }

  const tabs: TabDef[] = [
    { id: "table", label: "桌上", glyph: "桌" },
    { id: "script", label: "劇本", glyph: "本" },
    { id: "town", label: "鎮上", glyph: "鎮", badge: newsCount || undefined },
    { id: "mail", label: "信件", glyph: "信", badge: mailCount || undefined },
    { id: "chat", label: "悄悄話", glyph: "話", badge: unread || undefined },
  ];
  const clock = !NO_CLOCK.includes(kindOf(g.step.id));
  const props: TabProps = { g, act, busy: busy || snap.status === "ended" };

  return (
    <>
      <AppShell
        scrollKey={`${tab}/${g.step.id}/${g.pages?.index}`}
        tabs={tabs}
        active={tab}
        onTabChange={(id) => setTab(id as Tab)}
        header={
          <>
            <ShellHeader
              title={
                <>
                  <span className="text-gold-soft">{snap.role.name}</span>
                  <span className="truncate text-sm font-normal text-muted">{snap.nickname}</span>
                </>
              }
              subtitle={snap.status === "ended" ? "場次已結束" : `${g.step.phase}・${g.step.title}`}
              right={clock ? <Countdown at={g.step.at} minutes={g.step.minutes} /> : null}
            />
            <Purse g={g} />
          </>
        }
      >
        {toast ? (
          <div className="pointer-events-none fixed inset-x-0 top-24 z-40 flex justify-center px-4" role="status">
            <div className={`fade-up rounded-lg border bg-panel px-4 py-2.5 text-sm shadow-lg ${toast.bad ? "border-vermilion text-vermilion-soft" : "border-gold/60 text-gold-soft"}`}>{toast.text}</div>
          </div>
        ) : null}
        {error?.code === "NETWORK" ? (
          <div className="mb-3">
            <Notice>{error.message}</Notice>
          </div>
        ) : null}
        {tab === "table" ? (
          <TableTab {...props} />
        ) : tab === "script" ? (
          <ScriptTab snap={snap} />
        ) : tab === "town" ? (
          <TownTab g={g} snap={snap} onLeave={onLeave} />
        ) : tab === "mail" ? (
          <MailTab {...props} />
        ) : (
          <ChatTab {...props} />
        )}
      </AppShell>
      {g.call ? <Phone g={g} act={act} /> : null}
    </>
  );
}

interface TabProps {
  g: PlayerGame;
  act: Act;
  busy: boolean;
}

/** 分頁沒打開時累積的新訊息數；第一次載入的不算新 */
function useUnread(count: number | undefined, looking: boolean) {
  const [seen, setSeen] = useState<number | null>(null);
  useEffect(() => {
    if (count !== undefined && (seen === null || looking)) setSeen(count);
  }, [count, looking, seen]);
  return Math.max(0, (count ?? 0) - (seen ?? count ?? 0));
}

/** 自己的家當，固定在最上面 */
function Purse({ g }: { g: PlayerGame }) {
  const { me } = g;
  const items: [string, ReactNode][] = [
    ["現金", me.cash],
    ["船份", me.shares],
    ["寶物", me.treasure],
    ...(me.hearts ? ([[g.heart, me.hearts]] as [string, ReactNode][]) : []),
    ["票數", me.votes],
    ["帳面", me.wealth],
  ];
  return (
    <dl className="mt-2 flex justify-between gap-1 border-t border-line/60 pt-2 text-center">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0 flex-1">
          <dt className="text-[11px] text-muted">{label}</dt>
          <dd key={String(value)} className={`tabular value-pop font-bold ${label === "帳面" ? "text-gold" : "text-paper"}`}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------- 桌上 ----------------

function TableTab(p: TabProps) {
  const { g } = p;
  const kind = kindOf(g.step.id);
  return (
    <div className="space-y-5 pb-4">
      {g.step.note && (!g.bid || g.bid.stage === "open") ? <p className="text-base leading-8 text-paper">{g.step.note}</p> : null}
      <StepArea {...p} />
      {g.ability ? <Ability {...p} /> : null}
      {kind === "welcome" || kind === "rules" || kind === "intro" ? <Wall g={g} /> : null}
      {g.trip > 0 && !["flip", "call", "leave", "truth", "repay", "ending", "debrief", "notice", "duet", "envelope"].includes(kind) ? (
        <>
          {g.me.hand.length && kind !== "bid1" && kind !== "bid2" ? (
            <section>
              <SectionTitle>我的話術牌</SectionTitle>
              <div className="flex flex-wrap gap-1.5">
                {g.me.hand.map((t, i) => (
                  <Tactic key={i} id={t} g={g} />
                ))}
              </div>
            </section>
          ) : null}
          <MyVillagers g={g} />
        </>
      ) : null}
      {g.me.hint ? <p className="border-t border-line/60 pt-3 text-xs leading-6 text-muted">{g.me.faction ? `你是${g.me.faction}。` : ""}{g.me.hint}</p> : null}
    </div>
  );
}

function MyVillagers({ g }: { g: PlayerGame }) {
  const mine = g.people.find((x) => x.id === g.me.id)!.villagers;
  return (
    <section>
      <SectionTitle>我拉到的鄉親（{mine.length}）</SectionTitle>
      {mine.length ? (
        <div className="grid grid-cols-2 gap-2">
          {mine.map((v) => (
            <Villager key={v} card={g.cards[v]} g={g} compact />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">還沒有。招股的時候搶一戶吧。</p>
      )}
    </section>
  );
}

function StepArea(p: TabProps) {
  const { g } = p;
  switch (kindOf(g.step.id)) {
    case "open":
      return (
        <>
          <Shop {...p} />
          <TableVillagers g={g} />
        </>
      );
    case "bid1":
    case "bid2":
      return <Bidding key={g.step.id} {...p} />;
    case "sail":
      return <SailChoice {...p} onPick={(card) => p.act({ op: "sail", card }, "選好了，可以再改")} />;
    case "ability":
      return <p className="rounded-xl border border-gold/60 bg-panel px-4 py-5 text-center text-lg font-bold text-gold-soft">{g.sail?.notice}</p>;
    case "payout":
      return (
        <>
          {g.packet ? <Packet packet={g.packet} /> : null}
          <Board g={g} />
        </>
      );
    case "trade":
    case "rally":
      return <Trading {...p} />;
    case "ballot":
      return <Ballot {...p} />;
    case "party":
      return (
        <>
          <BallotResult g={g} />
          <Shop {...p} />
        </>
      );
    case "awards":
      return <Awards g={g} />;
    case "notice":
      return (
        <>
          <NoticeSlip g={g} />
          {g.stand ? (
            <div className="rounded-xl border border-gold bg-gold/10 p-4 text-center">
              <p className="text-sm leading-7">{g.stand.hint}</p>
              <Button className="mt-3 w-full text-lg" disabled={p.busy} onClick={() => p.act({ op: "stand" })}>
                {g.stand.button}
              </Button>
            </div>
          ) : null}
        </>
      );
    case "duet":
      return <Duet g={g} />;
    case "flip":
      return <Flip {...p} />;
    case "truth":
      return <Truth {...p} />;
    case "repay":
      return <Repay {...p} />;
    case "ending":
    case "debrief":
      return g.pages ? <StoryPage key={g.pages.index} g={g} page={g.pages.page} /> : null;
    default:
      return null;
  }
}

function TableVillagers({ g }: { g: PlayerGame }) {
  return (
    <section>
      <SectionTitle>今天上門的鄉親（{g.table.length}）</SectionTitle>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {g.table.map((v) => (
          <Villager key={v} card={g.cards[v]} g={g} />
        ))}
      </div>
    </section>
  );
}

function Stepper({ value, max, onChange, label }: { value: number; max: number; onChange: (n: number) => void; label: string }) {
  const btn = "h-11 w-11 rounded-lg border border-line bg-panel-2 text-xl disabled:opacity-40";
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" aria-label={`${label}減一`} className={btn} disabled={value <= 0} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="tabular w-10 text-center text-xl font-bold">{value}</span>
      <button type="button" aria-label={`${label}加一`} className={btn} disabled={value >= max} onClick={() => onChange(value + 1)}>
        ＋
      </button>
    </div>
  );
}

function Shop({ g, act, busy }: TabProps) {
  const [n, setN] = useState(1);
  if (!g.shop) return null;
  const left = Math.min(g.shop.max - g.shop.bought, Math.floor(g.me.cash / 10));
  const want = Math.min(n, left);
  return (
    <section className="rounded-xl border border-gold/50 bg-panel p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-bold text-gold-soft">買船份</p>
          <p className="tabular text-xs text-muted">
            一張 10 元・這次買了 {g.shop.bought}／{g.shop.max}
          </p>
        </div>
        <Stepper label="船份" value={want} max={left} onChange={setN} />
      </div>
      <Button className="mt-3 w-full" disabled={busy || want < 1} onClick={() => act({ op: "buy", n: want }, `買了 ${want} 張船份`).then((ok) => ok && setN(1))}>
        {left < 1 ? (g.shop.bought >= g.shop.max ? "這次買滿了" : "現金不夠") : `買 ${want} 張（${want * 10} 元）`}
      </Button>
    </section>
  );
}

function Bidding({ g, act, busy }: TabProps) {
  const bid = g.bid!;
  const [villager, setVillager] = useState<number | null>(bid.mine?.villager || null);
  /** 選的是手牌的第幾張，同名的牌才分得開 */
  const [cards, setCards] = useState<number[]>([]);
  const [editing, setEditing] = useState(!bid.mine);
  const me = g.me.id;

  if (bid.stage === "open") {
    if (!editing && bid.mine) {
      return (
        <section className="space-y-3 rounded-xl border border-jade/50 bg-panel p-4">
          <p className="font-bold text-jade-soft">選好了，等其他人</p>
          {bid.mine.villager ? (
            <p>
              你選了{" "}
              <span className="font-bold text-gold-soft">
                {bid.mine.villager} 號 {g.cards[bid.mine.villager].name}
              </span>
              ，蓋了「{bid.mine.cards.map((t) => g.tactics[t]).join("」「")}」
            </p>
          ) : (
            <p>你這一輪放棄</p>
          )}
          <ReadyChips g={g} ready={bid.ready} />
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
            改選
          </Button>
        </section>
      );
    }
    const toggle = (i: number) => setCards((c) => (c.includes(i) ? c.filter((x) => x !== i) : [...c, i].slice(-2)));
    const send = async (v: number, picked: TacticId[]) => {
      if (await act({ op: "bid", villager: v, cards: picked })) setEditing(false);
    };
    return (
      <section className="space-y-4">
        <div>
          <SectionTitle>一、選一戶鄉親</SectionTitle>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {g.table.map((v) => (
              <Villager key={v} card={g.cards[v]} g={g} selected={villager === v} onClick={() => setVillager(v)} />
            ))}
          </div>
        </div>
        <div className="sticky -bottom-3 -mx-4 border-t border-line bg-lacquer px-4 py-3">
          <p className="mb-2 text-xs text-muted">
            二、蓋 1 到 2 張話術牌{villager && g.cards[villager]?.likes ? `（${g.cards[villager].name}喜歡「${g.tactics[g.cards[villager].likes!]}」）` : ""}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {g.me.hand.map((t, i) => (
              <Tactic key={i} id={t} g={g} on={cards.includes(i)} onClick={() => toggle(i)} />
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button className="flex-1" disabled={busy || !villager || !cards.length} onClick={() => send(villager!, cards.map((i) => g.me.hand[i]))}>
              {villager ? `蓋好，搶 ${g.cards[villager]?.name ?? ""}` : "先選一戶鄉親"}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => send(0, [])}>
              放棄
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-3">
      <SectionTitle>{bid.stage === "called" ? "亮出編號，牌還蓋著" : bid.stage === "done" ? "這一輪的結果" : "翻牌"}</SectionTitle>
      <BidGroups
        g={g}
        bid={bid}
        extra={(x) => {
          const everyone = x.sides.flatMap((s) => s.who);
          if (!everyone.includes(me)) return null;
          if (bid.stage === "called" && everyone.length > 1) {
            const mate = x.sides.find((s) => s.who.includes(me) && s.who.length === 2)?.who.find((r) => r !== me);
            return (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {everyone
                  .filter((r) => r !== me)
                  .map((r) => {
                    const on = bid.wish[me] === r;
                    return (
                      <Button key={r} size="sm" className="min-h-11" variant={on ? "jade" : "ghost"} disabled={busy} onClick={() => act({ op: "wish", to: on ? null : r })}>
                        {mate === r ? `和${aliasOf(g, r)}聯手了` : on ? `等${aliasOf(g, r)}點頭` : bid.wish[r] === me ? `${aliasOf(g, r)}想聯手，答應` : `找${aliasOf(g, r)}聯手`}
                      </Button>
                    );
                  })}
              </div>
            );
          }
          if (x.winner?.length === 2 && x.winner.includes(me) && !x.settled) {
            const pick = x.split?.[me];
            const other = x.winner.find((r) => r !== me)!;
            return (
              <div className="mt-3 border-t border-line/60 pt-3">
                <p className="mb-2 text-sm text-gold">你們贏了！一人拿鄉親，一人拿介紹費，跟{aliasOf(g, other)}講好。</p>
                <div className="flex gap-2">
                  <Button size="sm" className="min-h-11 flex-1" variant={pick === "card" ? "primary" : "ghost"} disabled={busy} onClick={() => act({ op: "split", villager: x.villager, take: "card" })}>
                    我拿鄉親
                  </Button>
                  <Button size="sm" className="min-h-11 flex-1" variant={pick === "fee" ? "primary" : "ghost"} disabled={busy} onClick={() => act({ op: "split", villager: x.villager, take: "fee" })}>
                    我拿介紹費
                  </Button>
                </div>
                {pick && x.split?.[other] === pick ? <p className="mt-2 text-sm text-vermilion-soft">你們選了一樣的，再商量一下。</p> : null}
              </div>
            );
          }
          return null;
        }}
      />
    </section>
  );
}

function SailChoice({ g, busy, onPick }: TabProps & { onPick: (card: SailCard) => void }) {
  return (
    <section className="space-y-2.5">
      {g.sailCards?.map((c) => (
        <button
          key={c.id}
          type="button"
          disabled={busy}
          aria-pressed={g.mySail === c.id}
          onClick={() => onPick(c.id)}
          className={`block w-full rounded-xl border px-4 py-3.5 text-left ${g.mySail === c.id ? "border-gold bg-gold/15" : "border-line bg-panel"}`}
        >
          <span className="block text-lg font-bold text-gold-soft">{c.name}</span>
          <span className="text-sm text-muted">{c.desc}</span>
        </button>
      ))}
      {g.sail && kindOf(g.step.id) === "sail" ? <ReadyChips g={g} ready={g.sail.ready} /> : null}
    </section>
  );
}

function Ability(p: TabProps) {
  const { g, act, busy } = p;
  const a = g.ability!;
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-xl border border-gold/60 bg-gold/10 p-4">
      <p className="text-xs tracking-widest text-gold">只有你看得到</p>
      <p className="mt-1 leading-7">{a.answer ?? a.ask}</p>
      {a.used ? null : a.kind === "bet" ? (
        <div className="mt-3 flex gap-2">
          {(
            [
              ["go", "最後會出海"],
              ["stop", "最後會收網"],
            ] as const
          ).map(([side, label]) => (
            <Button key={side} className="flex-1" variant="ghost" disabled={busy} onClick={() => window.confirm(`押「${label}」？押了不能改。`) && act({ op: "bet", side })}>
              {label}
            </Button>
          ))}
        </div>
      ) : a.kind === "change" ? (
        open ? (
          <div className="mt-3">
            <SailChoice {...p} onPick={(card) => window.confirm("全場只能改一次，確定嗎？") && act({ op: "change", card }, "偷偷改好了")} />
          </div>
        ) : (
          <Button className="mt-3 w-full" variant="ghost" onClick={() => setOpen(true)}>
            我要改選
          </Button>
        )
      ) : (
        <Button className="mt-3 w-full" disabled={busy} onClick={() => act({ op: a.kind as "count" | "chest" })}>
          {a.kind === "chest" ? "打開看看" : "問"}
        </Button>
      )}
    </section>
  );
}

function Packet({ packet }: { packet: NonNullable<PlayerGame["packet"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" onClick={() => setOpen(true)} className="mz-packet block w-full rounded-xl px-5 py-7 text-center">
      <span className="block text-xl font-bold">{packet.title}</span>
      {open ? (
        <span className="tabular fade-up mt-4 flex justify-center gap-8">
          <span>
            <span className="block text-sm opacity-80">分紅</span>
            <span className="text-4xl font-bold">{packet.dividend}</span>
          </span>
          <span>
            <span className="block text-sm opacity-80">寶物</span>
            <span className="text-4xl font-bold">{packet.treasure}</span>
          </span>
        </span>
      ) : (
        <span className="mt-3 block text-sm opacity-85">點一下，打開紅包袋</span>
      )}
    </button>
  );
}

// ---------------- 交換 ----------------

const NOTHING: Goods = { cash: 0, shares: 0, villagers: [] };

function goodsText(g: PlayerGame, x: Goods) {
  const parts = [x.cash ? `${x.cash} 元` : "", x.shares ? `${x.shares} 張船份` : "", ...x.villagers.map((v) => `${v} 號${g.cards[v]?.name ?? ""}`)].filter(Boolean);
  return parts.length ? parts.join("、") : "什麼都不給";
}

function Trading({ g, act, busy }: TabProps) {
  const [to, setTo] = useState<RoleId | null>(null);
  const [give, setGive] = useState<Goods>(NOTHING);
  const [want, setWant] = useState<Goods>(NOTHING);
  const others = g.people.filter((p) => p.id !== g.me.id);
  const other = others.find((p) => p.id === to);
  const mine = g.people.find((p) => p.id === g.me.id)!;
  const incoming = g.offers.filter((o) => o.to === g.me.id);
  const outgoing = g.offers.filter((o) => o.from === g.me.id);
  const empty = (x: Goods) => !x.cash && !x.shares && !x.villagers.length;

  const card = (o: Offer, mineSide: boolean) => (
    <li key={o.id} className={`rounded-xl border p-3 ${mineSide ? "border-line bg-panel" : "border-gold bg-gold/10"}`}>
      <p className="text-sm leading-7">
        <strong>{mineSide ? `你問${aliasOf(g, o.to)}` : `${aliasOf(g, o.from)}想跟你換`}</strong>
        <br />
        {mineSide ? "你" : "對方"}給：{goodsText(g, o.give)}
        <br />
        {mineSide ? "對方" : "你"}給：{goodsText(g, o.want)}
      </p>
      <div className="mt-2 flex gap-2">
        {mineSide ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ op: "answer", offer: o.id, yes: false })}>
            收回
          </Button>
        ) : (
          <>
            <Button size="sm" className="min-h-11 flex-1" disabled={busy} onClick={() => act({ op: "answer", offer: o.id, yes: true }, "換好了")}>
              答應
            </Button>
            <Button size="sm" className="min-h-11 flex-1" variant="ghost" disabled={busy} onClick={() => act({ op: "answer", offer: o.id, yes: false })}>
              婉拒
            </Button>
          </>
        )}
      </div>
    </li>
  );

  return (
    <section className="space-y-3">
      {incoming.length || outgoing.length ? <ul className="space-y-2">{[...incoming.map((o) => card(o, false)), ...outgoing.map((o) => card(o, true))]}</ul> : null}
      <div className="rounded-xl border border-line bg-panel p-4">
        <p className="font-bold text-gold-soft">跟人交換</p>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {others.map((p) => (
            <Button
              key={p.id}
              size="sm"
              className="min-h-11"
              variant={p.id === to ? "primary" : "ghost"}
              onClick={() => {
                setTo(p.id === to ? null : p.id);
                setWant(NOTHING);
              }}
            >
              {p.alias}
            </Button>
          ))}
        </div>
        {other ? (
          <div className="mt-4 space-y-4">
            <GoodsForm title="我給" g={g} value={give} onChange={setGive} maxCash={g.me.cash} maxShares={g.me.shares} villagers={mine.villagers} />
            <GoodsForm title={`${other.alias}給我`} g={g} value={want} onChange={setWant} maxCash={999} maxShares={99} villagers={other.villagers} />
            <Button
              className="w-full"
              disabled={busy || (empty(give) && empty(want))}
              onClick={async () => {
                if (await act({ op: "offer", to: other.id, give, want }, `已經問${other.alias}了`)) {
                  setGive(NOTHING);
                  setWant(NOTHING);
                  setTo(null);
                }
              }}
            >
              提出交換
            </Button>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted">可以交換現金、船份和鄉親。對方答應才會成交。</p>
        )}
      </div>
    </section>
  );
}

function GoodsForm({ title, g, value, onChange, maxCash, maxShares, villagers }: { title: string; g: PlayerGame; value: Goods; onChange: (x: Goods) => void; maxCash: number; maxShares: number; villagers: number[] }) {
  const num = (label: string, key: "cash" | "shares", max: number) => (
    <label className="flex-1">
      <span className="mb-1 block text-xs text-muted">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={value[key] || ""}
        placeholder="0"
        onChange={(e) => onChange({ ...value, [key]: Math.max(0, Math.min(max, Math.trunc(Number(e.target.value) || 0))) })}
        className="tabular w-full rounded-lg border border-line bg-lacquer px-3 py-2.5 text-base outline-none focus:border-gold"
      />
    </label>
  );
  // 1 號不能轉讓，直接不列出來
  const list = villagers.filter((v) => v !== 1);
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-bold">{title}</legend>
      <div className="flex gap-2">
        {num("現金（元）", "cash", maxCash)}
        {num("船份（張）", "shares", maxShares)}
      </div>
      {list.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {list.map((v) => {
            const on = value.villagers.includes(v);
            return (
              <button
                key={v}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ ...value, villagers: on ? value.villagers.filter((x) => x !== v) : [...value.villagers, v] })}
                className={`min-h-11 rounded-lg border px-2.5 text-sm ${on ? "border-gold bg-gold/20 text-gold-soft" : "border-line text-muted"}`}
              >
                {v} {g.cards[v]?.name}
              </button>
            );
          })}
        </div>
      ) : null}
    </fieldset>
  );
}

// ---------------- 表決與結尾 ----------------

function Ballot({ g, act, busy }: TabProps) {
  if (g.ballot?.result) return <BallotResult g={g} />;
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ["go", "贊成", "出海"],
            ["stop", "反對", "收網"],
          ] as const
        ).map(([side, big, small]) => (
          <button
            key={side}
            type="button"
            disabled={busy}
            aria-pressed={g.myBallot === side}
            onClick={() => act({ op: "ballot", side })}
            className={`rounded-xl border-2 py-8 text-center ${g.myBallot === side ? "border-gold bg-gold/15" : "border-line bg-panel"}`}
          >
            <span className="block text-3xl font-bold text-gold-soft">{big}</span>
            <span className="mt-1 block text-sm text-muted">{small}</span>
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">你現在有 {g.me.votes} 票。翻開之前都可以改。</p>
      {g.ballot ? <ReadyChips g={g} ready={g.ballot.ready} /> : null}
    </section>
  );
}

function Phone({ g, act }: { g: PlayerGame; act: Act }) {
  const call = g.call!;
  const [shown, setShown] = useState(1);
  const total = call.lines.length;
  useEffect(() => {
    if (!call.answered || shown > total) return;
    const t = setTimeout(() => setShown((n) => n + 1), 3200);
    return () => clearTimeout(t);
  }, [call.answered, shown, total]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/92 px-6 text-center" role="dialog" aria-label={call.caller}>
      {call.answered ? (
        <div className="max-w-md space-y-6" aria-live="polite">
          {call.lines.slice(0, shown).map((l, i) => (
            <p key={i} className="fade-up text-xl leading-9 text-paper">
              {l}
            </p>
          ))}
          {shown > total ? <p className="fade-up text-muted">{call.after}</p> : null}
        </div>
      ) : (
        <>
          <svg viewBox="0 0 64 64" className="mz-ring h-28 w-28 text-vermilion-soft" fill="currentColor" aria-hidden>
            <path d="M6 22c0-8 12-13 26-13s26 5 26 13v5c0 2-1 3-3 3h-8c-2 0-3-1-3-3v-5c-3-2-7-3-12-3s-9 1-12 3v5c0 2-1 3-3 3H9c-2 0-3-1-3-3z" />
            <path d="M22 27h20l10 18c2 5 0 9-4 9H16c-4 0-6-4-4-9zm10 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16z" />
          </svg>
          <p className="mt-6 text-xl text-paper">{call.caller}</p>
          <Button className="mt-8 w-full max-w-xs text-lg" onClick={() => act({ op: "pickup" })}>
            {call.answer}
          </Button>
        </>
      )}
    </div>
  );
}

function Flip({ g, act, busy }: TabProps) {
  const f = g.flip!;
  const me = g.me.id;
  const mine = g.people.find((p) => p.id === me)!.villagers;
  const read = f.read[me] ?? [];
  const finished = f.done.includes(me);
  const [turned, setTurned] = useState<number[]>([]);
  return (
    <section className="space-y-4">
      <ol className="mz-card space-y-1.5 rounded-lg px-4 py-4 text-[15px] leading-7">
        {f.gift.map((l, i) => (
          <li key={i}>
            {i + 1}. {l}
          </li>
        ))}
      </ol>
      {f.reading ? (
        <div>
          <p className="mb-2 text-sm text-gold">{aliasOf(g, f.reading.by)}正在唸</p>
          <VillagerBack key={f.reading.card.id} card={f.reading.card} />
        </div>
      ) : null}
      <SectionTitle>你名下的鄉親（{mine.length}）</SectionTitle>
      <div className="space-y-2.5">
        {mine.map((v) =>
          turned.includes(v) ? (
            <div key={v}>
              <VillagerBack card={g.cards[v]} />
              {finished ? null : (
                <Button size="sm" variant="ghost" className="mt-1.5 min-h-11" disabled={busy || (read.length >= 2 && !read.includes(v))} onClick={() => act({ op: "read", villager: v })}>
                  {read.includes(v) ? "再給大家看一次" : "唸這張給大家聽"}
                </Button>
              )}
            </div>
          ) : (
            <Villager key={v} card={g.cards[v]} g={g} compact tag="點一下翻面" onClick={() => setTurned((t) => [...t, v])} />
          ),
        )}
      </div>
      {finished ? (
        <ReadyChips g={g} ready={f.done} />
      ) : (
        <Button className="w-full" disabled={busy} onClick={() => act({ op: "readDone" })}>
          我唸完了
        </Button>
      )}
    </section>
  );
}

function Truth({ g, act, busy }: TabProps) {
  const t = g.truth!;
  const locked = Boolean(t.submitted);
  const full = t.answers.every(Boolean);
  return (
    <section className="space-y-4">
      {t.verdict ? <p className="fade-up rounded-xl border border-gold bg-gold/10 px-4 py-5 text-center text-lg leading-8 font-bold">{t.verdict}</p> : null}
      {t.questions.map((q, i) => (
        <div key={i} className="rounded-xl border border-line bg-panel p-4">
          <p className="font-bold text-gold-soft">
            {i + 1}. {q.title}
            {t.judged[i] !== null ? <span className={`ml-2 text-sm ${t.judged[i] ? "text-jade-soft" : "text-vermilion-soft"}`}>{t.judged[i] ? "對" : "不對"}</span> : null}
          </p>
          <p className="mt-0.5 text-xs text-muted">{q.ask}</p>
          {q.kind === "train" ? (
            <div className="mt-3 space-y-1.5">
              {t.timetable.map((row, n) => (
                <button
                  key={n}
                  type="button"
                  disabled={busy || locked}
                  aria-pressed={t.answers[i] === String(n)}
                  onClick={() => act({ op: "truth", i, text: String(n) })}
                  className={`tabular flex min-h-11 w-full items-center gap-3 rounded-lg border px-3 text-left text-sm ${t.answers[i] === String(n) ? "border-gold bg-gold/15 text-gold-soft" : "border-line"}`}
                >
                  <strong>{row[0]}</strong>
                  <span>{row[1]}</span>
                  <span className="text-muted">{row[2]}</span>
                </button>
              ))}
            </div>
          ) : (
            <SharedAnswer value={t.answers[i]} locked={locked} onSave={(text) => act({ op: "truth", i, text }, "大家都看得到這個答案了")} />
          )}
        </div>
      ))}
      {locked ? (
        <p className="text-center text-sm text-muted">{aliasOf(g, t.submitted!)}把答案交出去了。</p>
      ) : (
        <Button className="w-full" disabled={busy || !full} onClick={() => window.confirm("只能交一次，確定大家都同意了嗎？") && act({ op: "truthSubmit" })}>
          {full ? "交出答案（只能交一次）" : "三題都寫好才能交"}
        </Button>
      )}
    </section>
  );
}

/** 五個人共用的答案欄：正在打字時不會被別人存的版本蓋掉 */
function SharedAnswer({ value, locked, onSave }: { value: string; locked: boolean; onSave: (text: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (locked) return <p className="mt-3 rounded-lg bg-lacquer px-3 py-2.5 text-[15px] leading-7 whitespace-pre-wrap">{value}</p>;
  return (
    <div className="mt-3">
      <textarea
        rows={3}
        maxLength={300}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="誰來寫都可以，存了大家都看得到"
        className="w-full rounded-lg border border-line bg-lacquer px-3 py-2.5 text-base leading-7 outline-none focus:border-gold"
      />
      {draft !== null && draft.trim() !== value ? (
        <Button size="sm" className="mt-1 min-h-11 w-full" onClick={async () => (await onSave(draft)) && setDraft(null)}>
          存下這個答案
        </Button>
      ) : null}
    </div>
  );
}

function Repay({ g, act, busy }: TabProps) {
  const [n, setN] = useState("");
  if (g.repay?.result) return <RepayResult g={g} />;
  const amount = Math.min(g.me.cash, Math.max(0, Math.trunc(Number(n) || 0)));
  return (
    <section className="space-y-3 rounded-xl border border-line bg-panel p-4">
      <p className="tabular text-sm text-muted">你手上有 {g.me.cash} 元現金</p>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={g.me.cash}
        value={n}
        onChange={(e) => setN(e.target.value)}
        placeholder="0"
        aria-label="要還的金額"
        className="tabular w-full rounded-lg border border-line bg-lacquer px-4 py-4 text-center text-3xl font-bold outline-none focus:border-gold"
      />
      <Button className="w-full" disabled={busy} onClick={() => act({ op: "repay", amount }, `蓋好了：${amount} 元`)}>
        蓋下 {amount} 元
      </Button>
      {g.myRepay !== undefined ? <p className="text-center text-sm text-jade-soft">你蓋了 {g.myRepay} 元，翻開前都可以改。</p> : null}
      {g.repay ? <ReadyChips g={g} ready={g.repay.ready} /> : null}
    </section>
  );
}

// ---------------- 其他分頁 ----------------

function ScriptTab({ snap }: { snap: OnlinePlayerSnapshot }) {
  const open = snap.docs.filter((d) => d.body !== null);
  const [id, setId] = useState<string | null>(null);
  const doc = snap.docs.find((d) => d.id === id) ?? open[open.length - 1];
  const latest = open[open.length - 1]?.id;
  // 新的一段開放時，翻到那一段
  useEffect(() => setId(null), [latest]);
  return (
    <div className="space-y-3 pb-6">
      <nav className="flex gap-2">
        {snap.docs.map((d) => (
          <Button key={d.id} size="sm" className="min-h-11 flex-1" variant={d === doc ? "primary" : "ghost"} disabled={d.body === null} onClick={() => setId(d.id)}>
            {d.title}
            {d.body === null ? "（還沒開放）" : ""}
          </Button>
        ))}
      </nav>
      {doc?.body ? <Prose key={doc.id} text={doc.body} /> : <p className="py-12 text-center text-sm text-muted">主持人宣布之後，這裡就會打開。</p>}
    </div>
  );
}

function Wall({ g }: { g: PlayerGame }) {
  return (
    <section className="space-y-3">
      <SectionTitle>海產店的牆上</SectionTitle>
      <p className="mz-card rounded-lg px-4 py-3 text-sm leading-7">{g.wall.poster}</p>
      <div className="rounded-lg border border-line bg-panel px-4 py-3">
        <p className="text-sm font-bold text-gold-soft">{g.wall.timetableTitle}</p>
        <table className="tabular mt-1.5 w-full text-left text-sm">
          <tbody>
            {g.wall.timetable.map((r) => (
              <tr key={r[0]} className="border-t border-line/60">
                <td className="py-1.5 pr-3 font-bold">{r[0]}</td>
                <td className="py-1.5 pr-3">{r[1]}</td>
                <td className="py-1.5 text-muted">{r[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mz-packet rounded-lg px-4 py-3 text-sm">{g.wall.prize}</p>
      {g.wall.rules.length ? (
        <ol className="space-y-2 rounded-lg border border-line bg-panel px-4 py-3 text-sm leading-7">
          {g.wall.rules.map((r, i) => (
            <li key={i}>
              {i + 1}. {r}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function TownTab({ g, snap, onLeave }: { g: PlayerGame; snap: OnlinePlayerSnapshot; onLeave: () => void }) {
  return (
    <div className="space-y-5 pb-4">
      {snap.broadcasts.length ? (
        <section>
          <SectionTitle>主持人通知</SectionTitle>
          <ul className="space-y-1.5">
            {snap.broadcasts.slice(0, 3).map((b) => (
              <li key={b.id} className="rounded-lg border border-line bg-panel px-3 py-2 text-sm leading-6 whitespace-pre-wrap">
                {b.message}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Board g={g} />
      <section>
        <SectionTitle>誰拉了幾戶</SectionTitle>
        <ul className="space-y-1.5">
          {g.people.map((p) => (
            <li key={p.id} className="rounded-lg border border-line bg-panel px-3 py-2.5">
              <p className="flex justify-between font-bold">
                {p.name}
                <span className="tabular text-gold">{p.villagers.length} 戶</span>
              </p>
              <p className="mt-0.5 text-xs leading-5 text-muted">{p.villagers.map((v) => `${v} ${g.cards[v]?.name ?? ""}`).join("、") || "還沒有"}</p>
            </li>
          ))}
        </ul>
        {g.selfJoined.length ? <p className="mt-2 text-xs text-muted">自己入股的：{g.selfJoined.map((v) => g.cards[v]?.name).join("、")}</p> : null}
      </section>
      {g.feed.length ? (
        <section>
          <SectionTitle>鎮上的話</SectionTitle>
          <ul className="space-y-1.5 text-sm leading-6">
            {g.feed.slice(0, 12).map((f, i) => (
              <li key={i} className="border-t border-line/50 pt-1.5">
                <strong className="text-gold-soft">{f.who}</strong> {f.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Wall g={g} />
      <p className="text-xs leading-6 text-muted">
        換手機或重新整理時，回入場頁輸入場次號碼 {dateOfCode(snap.code) ?? snap.code} 和暱稱「{snap.nickname}」，就能拿回你的角色。
      </p>
      <Button variant="ghost" className="w-full" onClick={() => window.confirm("確定要登出嗎？之後可以用同一個暱稱回來。") && onLeave()}>
        登出這台裝置
      </Button>
    </div>
  );
}

function MailTab({ g, act, busy }: TabProps) {
  return (
    <div className="space-y-5 pb-4">
      {g.drafts ? (
        <section className="space-y-3">
          <SectionTitle extra={<span className="tabular text-xs text-muted">已收到 {g.letterIncome} 元</span>}>要寄的信</SectionTitle>
          {g.drafts.length ? (
            <>
              <p className="text-xs leading-6 text-muted">{g.letterHint}</p>
              {g.drafts.map((d) => (
                <Draft key={`${d.trip}-${d.to}`} g={g} d={d} act={act} busy={busy} />
              ))}
            </>
          ) : (
            <p className="text-sm text-muted">第一趟出海的時候，信就會放到這裡。</p>
          )}
        </section>
      ) : null}
      {!g.drafts || g.letters.length ? (
        <section className="space-y-3">
          <SectionTitle>收到的信</SectionTitle>
          {g.letters.length ? g.letters.map((l) => <LetterCard key={l.id} g={g} l={l} act={act} busy={busy} />) : <p className="py-8 text-center text-sm text-muted">信箱是空的。</p>}
        </section>
      ) : null}
    </div>
  );
}

function Draft({ g, d, act, busy }: { g: PlayerGame; d: LetterDraft; act: Act; busy: boolean }) {
  const [name, setName] = useState(d.name);
  const [ps, setPs] = useState(d.ps);
  const [open, setOpen] = useState(false);
  const op = (send: boolean): PlayerOp => ({ op: "letter", trip: d.trip, to: d.to, name, ps, send });
  const status = d.sent ? (d.reply === "paid" ? "付錢了" : d.reply === "refused" ? "不理你" : "寄出了，等他回") : "還沒寄";
  return (
    <article className="rounded-xl border border-line bg-panel p-3">
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="font-bold">
          給{aliasOf(g, d.to)}：{d.title}
        </span>
        <span className={`text-xs ${d.reply === "paid" ? "text-jade-soft" : "text-muted"}`}>{status}</span>
      </button>
      {open ? (
        <div className="mt-2">
          <div className="mz-letter rounded-md px-4 py-3 text-[15px] whitespace-pre-line">{d.body.replace("{{name}}", name || "＿＿＿＿") + (ps ? `\n\n附註：${ps}` : "")}</div>
          {d.sent ? null : (
            <div className="mt-3 space-y-2">
              <label className="block text-xs text-muted">
                收信人的名字
                <input value={name} maxLength={12} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-lacquer px-3 py-2.5 text-base text-paper outline-none focus:border-gold" />
              </label>
              <label className="block text-xs text-muted">
                附註
                <input value={ps} maxLength={40} onChange={(e) => setPs(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-lacquer px-3 py-2.5 text-base text-paper outline-none focus:border-gold" />
              </label>
              <div className="flex gap-2">
                <Button variant="ghost" className="flex-1" disabled={busy} onClick={() => act(op(false), "存好了")}>
                  先存著
                </Button>
                <Button className="flex-1" disabled={busy || !name.trim()} onClick={() => act(op(true), "寄出去了")}>
                  寄出
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}

function LetterCard({ g, l, act, busy }: { g: PlayerGame; l: LetterView; act: Act; busy: boolean }) {
  const mine = l.to === g.me.id;
  return (
    <article className="rounded-xl border border-line bg-panel p-3">
      <p className="mb-2 text-xs text-muted">{mine ? (l.open ? "大家都看到這封信了" : l.shown.length ? `給${l.shown.map((r) => aliasOf(g, r)).join("、")}看過` : "只有你看得到") : `${aliasOf(g, l.to)}收到的信，拿給${l.open ? "大家" : "你"}看`}</p>
      <div className="mz-letter rounded-md px-4 py-3 text-[15px] whitespace-pre-line">{l.text}</div>
      {mine ? (
        <div className="mt-3 space-y-2">
          {l.reply ? (
            <p className="text-sm text-jade-soft">{l.reply === "paid" ? `你付了 ${g.letterPrice} 元，得到一顆${g.heart}。` : "你沒有理會。"}</p>
          ) : g.lettersOpen ? (
            <div className="flex gap-2">
              <Button className="flex-1" disabled={busy || g.me.cash < g.letterPrice} onClick={() => act({ op: "reply", letter: l.id, pay: true }, `得到一顆${g.heart}`)}>
                付 {g.letterPrice} 元
              </Button>
              <Button variant="ghost" className="flex-1" disabled={busy} onClick={() => act({ op: "reply", letter: l.id, pay: false })}>
                不理會
              </Button>
            </div>
          ) : null}
          {g.lettersOpen && !l.open ? (
            <details>
              <summary className="cursor-pointer py-2 text-sm text-muted">拿這封信給別人看</summary>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {g.people
                  .filter((p) => p.id !== g.me.id && !l.shown.includes(p.id))
                  .map((p) => (
                    <Button key={p.id} size="sm" className="min-h-11" variant="ghost" disabled={busy} onClick={() => act({ op: "show", letter: l.id, to: p.id }, `給${p.alias}看了`)}>
                      {p.alias}
                    </Button>
                  ))}
                <Button size="sm" className="min-h-11" variant="danger" disabled={busy} onClick={() => window.confirm("攤在桌上，所有人都會看到，確定嗎？") && act({ op: "show", letter: l.id, to: "all" }, "攤在桌上了")}>
                  攤在桌上
                </Button>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function ChatTab({ g, act, busy }: TabProps) {
  // 一打開就看到最近傳訊息給你的人
  const [to, setTo] = useState<RoleId | "host">(() => g.chat.findLast((m) => m.from !== g.me.id)?.from ?? "host");
  const people: { id: RoleId | "host"; alias: string }[] = [{ id: "host", alias: "主持人" }, ...g.people.filter((p) => p.id !== g.me.id)];
  const lines = g.chat.filter((m) => m.from === to || m.to === to);
  const last = (id: RoleId | "host") => g.chat.findLast((m) => m.from === id || m.to === id);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-5 gap-1.5">
        {people.map((p) => {
          const m = last(p.id);
          return (
            <Button key={p.id} size="sm" className="min-h-11 px-1" variant={p.id === to ? "primary" : "ghost"} onClick={() => setTo(p.id)}>
              {p.alias}
              {m && m.from === p.id && p.id !== to ? <span className="ml-0.5 text-vermilion-soft">●</span> : null}
            </Button>
          );
        })}
      </div>
      <p className="text-xs text-muted">只有你和對方看得到，主持人也看得到。</p>
      <ChatLog g={g} lines={lines} me={g.me.id} />
      <div className="sticky -bottom-3 -mx-4 border-t border-line bg-lacquer px-4 py-3">
        <SayBox disabled={busy} placeholder={`小聲對${to === "host" ? "主持人" : aliasOf(g, to)}說`} onSend={(text) => act({ op: "say", to, text })} />
      </div>
    </div>
  );
}
