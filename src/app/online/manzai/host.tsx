"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AppShell, SectionTitle, ShellHeader, type TabDef } from "@/components/mobile-shell";
import { Button, CodeStamp, Notice, PageShell } from "@/components/ui";
import { ApiError, onlineApi, useOnlineHost } from "@/lib/online/client";
import { dateOfCode } from "@/lib/online/date-code";
import type { HostGame, HostOp, RoleId } from "@/lib/online/manzai/types";
import type { HostCatalog, OnlineHostSnapshot } from "@/lib/online/types";
import { BroadcastTab, PlayersTab, type Act as BaseAct } from "../host/[code]/console";
import { aliasOf, Awards, BallotResult, BidGroups, Board, ChatLog, Countdown, Duet, NoticeSlip, Prose, ReadyChips, RepayResult, SayBox, StoryPage, Tactic, useElapsed, Villager, VillagerBack } from "./parts";

/** 《滿載而歸》主持台：照著唸的台詞、這一步要做的事、一個「下一步」按鈕，其他都自動結算 */

type Tab = "flow" | "money" | "players" | "talk" | "book";
type Act = (op: HostOp, done?: string) => Promise<void>;

const kindOf = (step: string) => step.replace(/^\d\./, "");

export function ManzaiHost({ code, pin, onLogout }: { code: string; pin: string; onLogout: () => void }) {
  const { data: snap, setData, error } = useOnlineHost(code, pin, 1500);
  const [catalog, setCatalog] = useState<HostCatalog | null>(null);
  const [tab, setTab] = useState<Tab>("flow");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    onlineApi<{ catalog: HostCatalog }>(`/${code}/catalog`, { pin })
      .then((r) => setCatalog(r.catalog))
      .catch((err) => setToast(err instanceof ApiError ? err.message : "手冊載入失敗，請重新整理"));
  }, [code, pin]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const post: BaseAct = useCallback(
    async (body, done) => {
      setBusy(true);
      try {
        const r = await onlineApi<{ host: OnlineHostSnapshot }>(`/${code}/host`, { method: "POST", pin, body: JSON.stringify(body) });
        setData(r.host);
        if (done) setToast(done);
      } catch (err) {
        setToast(err instanceof ApiError ? err.message : "操作失敗，請再試一次");
      } finally {
        setBusy(false);
      }
    },
    [code, pin, setData],
  );
  const act: Act = useCallback((game, done) => post({ action: "game", game }, done), [post]);

  if (error?.code === "UNAUTHORIZED" || error?.code === "SESSION_NOT_FOUND") {
    return (
      <PageShell>
        <Notice>{error.message}</Notice>
        <Button className="mt-4 w-full" onClick={onLogout}>
          重新輸入密碼
        </Button>
      </PageShell>
    );
  }
  const g = snap?.game;
  if (!snap || !g) {
    return (
      <PageShell>
        <p className="py-10 text-center text-sm text-muted">{error ? error.message : "連線中…"}</p>
      </PageShell>
    );
  }

  const online = snap.seats.filter((s) => s.online).length;
  const ended = snap.status === "ended";
  const tabs: TabDef[] = [
    { id: "flow", label: "流程", glyph: "序" },
    { id: "money", label: "帳房", glyph: "帳" },
    { id: "players", label: "玩家", glyph: "人", badge: online || undefined },
    { id: "talk", label: "訊息", glyph: "話" },
    { id: "book", label: "手冊", glyph: "冊" },
  ];

  return (
    <AppShell
      wide
      scrollKey={`${tab}/${g.step.id}/${g.pages?.index}`}
      tabs={tabs}
      active={tab}
      onTabChange={(id) => setTab(id as Tab)}
      header={
        <ShellHeader
          backHref="/"
          title={
            <>
              <CodeStamp code={dateOfCode(code) ?? code} />
              <span className="truncate">{g.step.title}</span>
            </>
          }
          subtitle={`${ended ? "已結束" : g.step.phase}・${online} 人在線・建議 ${g.step.minutes} 分鐘`}
          right={<Countdown at={g.step.at} minutes={g.step.minutes} />}
        />
      }
      footer={tab === "flow" && !ended ? <NextBar g={g} act={act} busy={busy} /> : undefined}
    >
      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-40 flex justify-center px-4" role="status">
          <div className="fade-up rounded-lg border border-gold/60 bg-panel px-4 py-2.5 text-sm text-gold-soft shadow-lg">{toast}</div>
        </div>
      ) : null}
      {error?.code === "NETWORK" ? <Notice>{error.message}</Notice> : null}
      {g.saveError ? (
        <div className="mb-3">
          <Notice>場次暫時存不進試算表，正在自動重試。遊戲可以繼續，但先不要重新部署網站。</Notice>
        </div>
      ) : null}
      {tab === "flow" ? (
        <FlowTab g={g} act={act} busy={busy || ended} />
      ) : tab === "money" ? (
        <MoneyTab g={g} />
      ) : tab === "players" ? (
        <div className="space-y-4">
          {catalog ? <PlayersTab code={code} snap={snap} catalog={catalog} busy={busy} act={post} /> : null}
          <p className="text-xs leading-6 text-muted">
            人不夠也能測試：空位會在你按「替他們補上」時自動出牌。一個人想同時演好幾個角色，就把每個角色的「專屬連結」各貼到一個瀏覽器分頁。
          </p>
          {ended ? null : (
            <Button variant="danger" size="sm" disabled={busy} onClick={() => window.confirm("確定要結束場次嗎？結束後玩家不能再操作。") && post({ action: "end" }, "場次已結束")}>
              結束場次
            </Button>
          )}
        </div>
      ) : tab === "talk" ? (
        <TalkTab g={g} act={act} busy={busy}>
          {catalog ? <BroadcastTab snap={snap} catalog={catalog} busy={busy} act={post} /> : null}
        </TalkTab>
      ) : (
        <div className="space-y-2">
          {catalog?.handbook.map((h) => (
            <details key={h.title} className="rounded-xl border border-line bg-panel/80">
              <summary className="cursor-pointer px-4 py-3.5 text-sm font-bold text-gold-soft">{h.title}</summary>
              <div className="border-t border-line/60 px-4 py-3">
                <Prose text={h.note ?? ""} small />
              </div>
            </details>
          ))}
        </div>
      )}
    </AppShell>
  );
}

function NextBar({ g, act, busy }: { g: HostGame; act: Act; busy: boolean }) {
  if (!g.next) return <p className="py-2 text-center text-sm text-muted">已經是最後一步。結束後到「玩家」分頁按「結束場次」。</p>;
  const next = (fill: boolean) => act({ op: "next", from: g.step.id, fill });
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="ghost"
        disabled={busy || !g.canUndo}
        onClick={() => window.confirm("退回上一步？這一步裡發生的事會全部取消。") && act({ op: "undo" }, "已退回上一步")}
      >
        退回
      </Button>
      {g.blocked ? (
        <Button className="flex-1" variant="ghost" disabled={busy} onClick={() => window.confirm(`${g.blocked}。要系統替沒動作的人補上，直接往下嗎？`) && next(true)}>
          <span className="block text-xs font-normal text-muted">{g.blocked}</span>
          替他們補上，往下：{g.next.title}
        </Button>
      ) : (
        <Button className="flex-1" disabled={busy} onClick={() => next(false)}>
          下一步：{g.next.title}
        </Button>
      )}
    </div>
  );
}

function FlowTab({ g, act, busy }: { g: HostGame; act: Act; busy: boolean }) {
  return (
    <div className="space-y-5 pb-3">
      {g.script.lines.length ? (
        <section className="space-y-3">
          {g.script.lines.map((l, i) => (
            <blockquote key={i} className={`border-l-4 pl-4 ${l.who === "主持人" ? "border-jade" : "border-gold"}`}>
              <p className={`text-xs ${l.who === "主持人" ? "text-jade-soft" : "text-gold"}`}>{l.who}</p>
              <p className="text-lg leading-9">{l.text}</p>
            </blockquote>
          ))}
        </section>
      ) : null}
      <section className="rounded-xl border border-line bg-panel p-4">
        <SectionTitle>這一步要做的事</SectionTitle>
        <ul className="space-y-1.5 text-[15px] leading-7">
          {g.script.todo.map((t) => (
            <li key={t} className="flex gap-2">
              <span className="text-gold">・</span>
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </section>
      <Controls g={g} act={act} busy={busy} />
      {g.clash ? (
        <div className="rounded-xl border border-vermilion bg-vermilion/15 p-4">
          <p className="font-bold">兩個人的信都攤在桌上了</p>
          <p className="mt-1 text-sm text-muted">確認後，寫信的人退還一半的錢。遊戲繼續。</p>
          <Button variant="danger" className="mt-3 w-full" disabled={busy} onClick={() => act({ op: "expose" }, "已拆穿，錢退還了")}>
            確認拆穿
          </Button>
        </div>
      ) : null}
      <details className="rounded-xl border border-line bg-panel/60">
        <summary className="cursor-pointer px-4 py-3 text-sm text-muted">全部流程（第 {g.steps.filter((s) => s.done).length + 1}／{g.steps.length} 步）</summary>
        <ol className="space-y-1 border-t border-line/60 px-4 py-3 text-sm">
          {g.steps.map((s) => (
            <li key={s.id} className={s.id === g.step.id ? "font-bold text-gold" : s.done ? "text-muted/70 line-through" : "text-paper/80"}>
              {s.phase}・{s.title}
              <span className="tabular ml-1.5 text-xs text-muted">{s.minutes} 分</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

/** 每一步主持人要按的東西 */
function Controls({ g, act, busy }: { g: HostGame; act: Act; busy: boolean }) {
  const kind = kindOf(g.step.id);
  const done = g.people.map((p) => p.id).filter((r) => !g.waiting.includes(r));
  const wait = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <ReadyChips g={g} ready={done} />
      {g.waiting.length ? (
        <Button size="sm" variant="ghost" className="min-h-11" disabled={busy} onClick={() => act({ op: "fill" }, "已替沒動作的人補上")}>
          替他們補上
        </Button>
      ) : null}
    </div>
  );

  switch (kind) {
    case "open":
      return <Table g={g} />;
    case "bid1":
    case "bid2": {
      const bid = g.bid!;
      return (
        <section className="space-y-3">
          {bid.stage === "open" ? (
            <>
              {wait}
              <Button className="w-full" disabled={busy} onClick={() => (!g.waiting.length || window.confirm("還有人沒選，這一輪就當他們放棄？")) && act({ op: "call" })}>
                亮出編號
              </Button>
              <Table g={g} />
            </>
          ) : (
            <BidGroups
              g={g}
              bid={bid}
              extra={(x) => (
                <>
                  {x.tie ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {x.tie.map((i) => (
                        <Button key={i} size="sm" className="min-h-11" disabled={busy} onClick={() => act({ op: "pickSide", villager: x.villager, side: i })}>
                          選{x.sides[i].who.map((r) => aliasOf(g, r)).join("＋")}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                  {x.winner?.length === 2 && !x.settled ? (
                    <div className="mt-2">
                      <p className="text-sm text-gold">等兩人分好。講不攏就由你決定誰拿鄉親：</p>
                      <div className="mt-1.5 flex gap-2">
                        {x.winner.map((r) => (
                          <Button key={r} size="sm" variant="ghost" className="min-h-11" disabled={busy} onClick={() => act({ op: "pickSplit", villager: x.villager, card: r })}>
                            鄉親給{aliasOf(g, r)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            />
          )}
          {bid.stage === "called" ? (
            <Button className="w-full" disabled={busy} onClick={() => act({ op: "flipCards" })}>
              翻牌
            </Button>
          ) : null}
        </section>
      );
    }
    case "sail":
      return wait;
    case "ability":
      return <p className="rounded-xl border border-gold bg-gold/10 px-4 py-4 text-center text-lg font-bold text-gold-soft">{g.sail?.notice}</p>;
    case "payout":
      return <Board g={g} />;
    case "act2":
      return <p className="text-sm">Peggy 押寶：{g.bet ? <strong className="text-gold-soft">{g.sideNames[g.bet]}</strong> : "還沒押"}</p>;
    case "ballot":
      return g.ballot?.result ? (
        <BallotResult g={g} />
      ) : (
        <section className="space-y-3">
          {wait}
          <Button className="w-full" disabled={busy || g.waiting.length > 0} onClick={() => act({ op: "ballotShow" })}>
            翻開
          </Button>
        </section>
      );
    case "party":
      return <BallotResult g={g} />;
    case "awards":
      return (
        <section className="space-y-4">
          <div className="space-y-2">
            {g.manualAwards.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2.5">
                <span>
                  <span className="font-bold">{m.name}</span>
                  <span className="block text-xs leading-5 text-muted">{m.host}</span>
                </span>
                <Button size="sm" className="min-h-11 shrink-0" variant={m.on ? "jade" : "ghost"} disabled={busy} onClick={() => act({ op: "award", id: m.id, on: !m.on })}>
                  {m.on ? "已頒發" : "頒發"}
                </Button>
              </div>
            ))}
          </div>
          <Awards g={g} />
        </section>
      );
    case "notice":
      return g.notice ? (
        <NoticeSlip g={g} />
      ) : (
        <Button className="w-full" disabled={busy} onClick={() => act({ op: "sendNotice" }, "通知單已經出現在大家畫面上")}>
          送出通知單
        </Button>
      );
    case "duet":
      return <Duet g={g} />;
    case "call":
      return (
        <section className="rounded-xl border border-line bg-panel p-4">
          <p className="font-bold text-gold-soft">{g.call?.answered ? "有人接起來了" : "正在響鈴…"}</p>
          <p className="mt-1 text-sm leading-7 text-muted">{g.call?.lines.join("　")}</p>
        </section>
      );
    case "flip":
      return (
        <section className="space-y-3">
          {wait}
          {g.flip?.reading ? (
            <>
              <p className="text-sm text-gold">{aliasOf(g, g.flip.reading.by)}正在唸</p>
              <VillagerBack card={g.flip.reading.card} />
            </>
          ) : null}
        </section>
      );
    case "truth":
      return <Judge g={g} act={act} busy={busy} />;
    case "repay":
      return g.repay?.result ? (
        <RepayResult g={g} />
      ) : (
        <section className="space-y-3">
          {wait}
          <Button className="w-full" disabled={busy || g.waiting.length > 0} onClick={() => act({ op: "repayShow" })}>
            翻開
          </Button>
        </section>
      );
    case "ending":
    case "debrief": {
      const p = g.pages!;
      return (
        <section className="space-y-3">
          <StoryPage key={p.index} g={g} page={p.page} />
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="flex-1" disabled={busy || p.index === 0} onClick={() => act({ op: "page", by: -1 })}>
              上一頁
            </Button>
            <span className="tabular text-sm text-muted">
              {p.index + 1}／{p.total}
            </span>
            <Button className="flex-1" disabled={busy || p.index === p.total - 1} onClick={() => act({ op: "page", by: 1 })}>
              下一頁
            </Button>
          </div>
        </section>
      );
    }
    default:
      return null;
  }
}

function Table({ g }: { g: HostGame }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {g.table.map((v) => (
        <Villager key={v} card={g.cards[v]} g={g} compact />
      ))}
    </div>
  );
}

function Judge({ g, act, busy }: { g: HostGame; act: Act; busy: boolean }) {
  const t = g.truth!;
  const seconds = useElapsed(g.step.at);
  const minutes = Math.floor(seconds / 60);
  // 故事時間跟現實同步走，從 start 開始
  const clock = g.script.clock;
  const [h, m] = (clock?.start ?? "0:0").split(":").map(Number);
  const [eh, em] = (clock?.end ?? "0:0").split(":").map(Number);
  const now = Math.min(h * 60 + m + minutes, eh * 60 + em);
  const late = now >= eh * 60 + em;
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between rounded-xl border border-gold bg-gold/10 px-4 py-3">
        <span className="text-sm">故事時間（有人問才說）</span>
        <span className={`tabular text-3xl font-bold ${late ? "text-vermilion-soft" : "text-gold-soft"}`}>
          {Math.floor(now / 60)}:{String(now % 60).padStart(2, "0")}
        </span>
      </div>
      <ul className="space-y-1 text-sm leading-7">
        {g.script.hints.map((x) => (
          <li key={x.at} className={minutes >= x.at && !t.submitted ? "font-bold text-gold-soft" : "text-muted"}>
            過 {x.at} 分鐘還卡住：「{x.text}」
          </li>
        ))}
      </ul>
      {t.questions.map((q, i) => (
        <div key={i} className="rounded-xl border border-line bg-panel p-4">
          <p className="font-bold text-gold-soft">
            {i + 1}. {q.title}
          </p>
          <p className="mt-1 text-xs leading-6 text-muted">{g.script.judge[i]}</p>
          <p className="mt-2 rounded-lg bg-lacquer px-3 py-2.5 text-[15px] leading-7 whitespace-pre-wrap">
            {t.answers[i] ? (q.kind === "train" ? t.timetable[Number(t.answers[i])]?.join("　") : t.answers[i]) : <span className="text-muted">還沒寫</span>}
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="min-h-11 flex-1" variant={t.judged[i] === true ? "jade" : "ghost"} disabled={busy} onClick={() => act({ op: "judge", i, ok: true })}>
              答對
            </Button>
            <Button size="sm" className="min-h-11 flex-1" variant={t.judged[i] === false ? "danger" : "ghost"} disabled={busy} onClick={() => act({ op: "judge", i, ok: false })}>
              不對
            </Button>
          </div>
        </div>
      ))}
      <p className="text-sm text-muted">{t.verdict || (t.submitted ? `${aliasOf(g, t.submitted)}交卷了，三題都判定後，玩家才會看到結果。` : "玩家還沒交卷。口頭回答也可以，你直接判定。")}</p>
    </section>
  );
}

function MoneyTab({ g }: { g: HostGame }) {
  return (
    <div className="space-y-4">
      <dl className="tabular grid grid-cols-2 gap-2 text-center">
        <div className="rounded-xl border border-gold/60 bg-panel p-3">
          <dt className="text-xs text-muted">寶箱裡</dt>
          <dd className="text-3xl font-bold text-gold-soft">{g.chest}</dd>
        </div>
        <div className="rounded-xl border border-line bg-panel p-3">
          <dt className="text-xs text-muted">現在結清要付</dt>
          <dd className="text-3xl font-bold text-vermilion-soft">{g.debt}</dd>
        </div>
      </dl>
      <Board g={g} />
      <ul className="space-y-2">
        {g.players.map((p) => (
          <li key={p.id} className="rounded-xl border border-line bg-panel p-3">
            <p className="flex items-baseline justify-between gap-2">
              <span className="font-bold">
                {aliasOf(g, p.id)}
                <span className="ml-2 text-xs font-normal text-muted">{p.faction}</span>
              </span>
              <span className="tabular text-gold-soft">帳面 {p.wealth}</span>
            </p>
            <p className="tabular mt-1 text-sm text-paper/85">
              現金 {p.cash}・船份 {p.shares}・寶物 {p.treasure}・{g.heart} {p.hearts}・{p.votes} 票
            </p>
            <p className="mt-1 text-xs leading-5 text-muted">
              鄉親：{g.people.find((x) => x.id === p.id)!.villagers.map((v) => `${v}${g.cards[v]?.name ?? ""}`).join("、") || "無"}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              {p.hand.map((t, i) => (
                <Tactic key={i} id={t} g={g} />
              ))}
              {p.sail ? <span className="rounded border border-jade/50 px-2 py-0.5 text-jade-soft">出海：{g.sailNames[p.sail]}</span> : null}
              {p.bid ? (
                <span className="rounded border border-gold/50 px-2 py-0.5 text-gold-soft">
                  {p.bid.villager ? `選 ${p.bid.villager} 號：${p.bid.cards.map((t) => g.tactics[t]).join("、")}` : "這輪放棄"}
                </span>
              ) : null}
              {p.ballot ? <span className="rounded border border-line px-2 py-0.5">投{p.ballot === "go" ? "贊成" : "反對"}</span> : null}
              {p.repay !== undefined ? <span className="rounded border border-line px-2 py-0.5">還 {p.repay} 元</span> : null}
            </div>
          </li>
        ))}
      </ul>
      <section className="space-y-2">
        <SectionTitle>信件（收到 {g.letterIncome} 元{g.exposed ? "，已拆穿" : ""}）</SectionTitle>
        {g.letters.length ? (
          g.letters.map((l) => (
            <details key={l.id} className="rounded-lg border border-line bg-panel px-3 py-2.5 text-sm">
              <summary className="cursor-pointer">
                第 {l.trip} 封給{aliasOf(g, l.to)}（寫「{l.name}」）：{l.reply === "paid" ? "付了" : l.reply === "refused" ? "沒理" : "還沒回"}
                {l.open ? "・攤在桌上" : l.shown.length ? `・給${l.shown.map((r) => aliasOf(g, r)).join("、")}看過` : ""}
              </summary>
              <div className="mz-letter mt-2 rounded-md px-4 py-3 whitespace-pre-line">{l.text}</div>
            </details>
          ))
        ) : (
          <p className="text-sm text-muted">還沒有寄出的信。</p>
        )}
      </section>
    </div>
  );
}

function TalkTab({ g, act, busy, children }: { g: HostGame; act: Act; busy: boolean; children: ReactNode }) {
  const [to, setTo] = useState<RoleId>("ahai");
  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <SectionTitle>悄悄話（你看得到全部）</SectionTitle>
        <div className="max-h-96 overflow-y-auto">
          <ChatLog g={g} lines={g.chat} me={null} />
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {g.people.map((p) => (
            <Button key={p.id} size="sm" className="min-h-11 px-1" variant={p.id === to ? "primary" : "ghost"} onClick={() => setTo(p.id)}>
              {p.alias}
            </Button>
          ))}
        </div>
        <SayBox
          disabled={busy}
          placeholder={`小聲對${aliasOf(g, to)}說`}
          onSend={async (text) => {
            await act({ op: "say", to, text });
            return true;
          }}
        />
      </section>
      {children}
    </div>
  );
}
