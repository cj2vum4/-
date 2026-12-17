"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { BidView, ChatLine, PageView, PublicView, RoleId, TacticId, VillagerCard } from "@/lib/online/manzai/types";

/** 玩家端與主持台共用的零件。這裡不寫任何劇本文字，內容都從伺服器來 */

export const aliasOf = (g: PublicView, r: RoleId) => g.people.find((p) => p.id === r)?.alias ?? r;

// ---------------- 簡單的排版 ----------------

function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((s, i) =>
    s.startsWith("**") && s.endsWith("**") ? (
      <strong key={i} className="font-bold text-gold-soft">
        {s.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={i}>{s}</Fragment>
    ),
  );
}

/** 角色本與手冊用到的標記：標題、粗體、清單、引言、表格 */
export function Prose({ text, small = false }: { text: string; small?: boolean }) {
  const size = small ? "text-sm leading-7" : "text-[15px] leading-8";
  const blocks = text.split(/\n{2,}/);
  return (
    <div className={`space-y-3 text-paper/95 ${size}`}>
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        const head = /^(#{2,4})\s+(.*)$/.exec(lines[0]);
        if (head) {
          return (
            <Fragment key={i}>
              <h3 className="border-b border-line pt-3 pb-1 text-base font-bold tracking-wider text-gold">{inline(head[2])}</h3>
              {lines.length > 1 ? <Prose text={lines.slice(1).join("\n")} small={small} /> : null}
            </Fragment>
          );
        }
        if (lines.every((l) => l.startsWith("|"))) {
          const rows = lines.filter((l) => !/^\|[\s:|-]+\|$/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
          return (
            <div key={i} className="overflow-x-auto">
              <table className="w-full min-w-[20rem] text-left text-[13px] leading-6">
                <tbody>
                  {rows.map((row, r) => (
                    <tr key={r} className={r === 0 ? "text-gold" : "border-t border-line/60 align-top"}>
                      {row.map((c, j) => (
                        <td key={j} className="py-1.5 pr-3">
                          {inline(c)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (lines.every((l) => l.startsWith(">"))) {
          return (
            <blockquote key={i} className="border-l-2 border-gold/60 pl-3 text-gold-soft/90">
              {lines.map((l, j) => (
                <p key={j}>{inline(l.replace(/^>\s?/, ""))}</p>
              ))}
            </blockquote>
          );
        }
        return (
          <div key={i}>
            {lines.map((l, j) => {
              const item = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(l);
              return item ? (
                <p key={j} className={`flex gap-2 ${item[1].length ? "pl-5" : ""}`}>
                  <span className="tabular shrink-0 text-gold/80">{item[2] === "-" ? "・" : item[2]}</span>
                  <span>{inline(item[3])}</span>
                </p>
              ) : (
                <p key={j}>{inline(l)}</p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// ---------------- 時間 ----------------

/** 從這一步開始到現在幾秒；每秒更新 */
export function useElapsed(at: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return at ? Math.max(0, Math.floor((now - Date.parse(at)) / 1000)) : 0;
}

export function Countdown({ at, minutes }: { at: string; minutes: number }) {
  const left = minutes * 60 - useElapsed(at);
  const abs = Math.abs(left);
  return (
    <span className={`tabular text-sm font-bold ${left < 0 ? "text-vermilion-soft" : left < 60 ? "text-gold" : "text-paper/80"}`}>
      {left < 0 ? "超過 " : ""}
      {Math.floor(abs / 60)}:{String(abs % 60).padStart(2, "0")}
    </span>
  );
}

// ---------------- 卡片 ----------------

export function Villager({
  card,
  g,
  selected,
  onClick,
  tag,
  compact = false,
}: {
  card: VillagerCard;
  g: PublicView;
  selected?: boolean;
  onClick?: () => void;
  tag?: ReactNode;
  compact?: boolean;
}) {
  const Box = onClick ? "button" : "div";
  return (
    <Box
      {...(onClick ? { type: "button" as const, onClick, "aria-pressed": Boolean(selected) } : {})}
      className={`mz-card block w-full rounded-lg px-3 py-2.5 text-left transition-transform ${selected ? "-translate-y-0.5 outline-3 outline-offset-2 outline-gold" : ""}`}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="flex items-baseline gap-2">
          <span className="tabular rounded bg-[#8a2318] px-1.5 text-sm font-bold text-[#fff3d6]">{card.id}</span>
          <span className="text-base font-bold">{card.name}</span>
        </span>
        <span className="tabular shrink-0 text-sm font-bold text-[#8a2318]">{card.amount} 元</span>
      </span>
      <span className="mt-0.5 block text-xs text-[#6b5638]">
        {card.who}
        {card.likes ? `・喜歡「${g.tactics[card.likes]}」` : ""}
      </span>
      {compact ? null : <span className="mt-1.5 block text-sm leading-6">「{card.front}」</span>}
      {tag ? <span className="mt-1.5 block text-xs font-bold text-[#8a2318]">{tag}</span> : null}
    </Box>
  );
}

export function VillagerBack({ card }: { card: VillagerCard }) {
  return (
    <div className="mz-card-back fade-up rounded-lg px-4 py-4">
      <p className="text-xs text-muted">
        {card.id} 號・{card.name}・{card.who}・入股 {card.amount} 元
      </p>
      <p className="mt-2 text-base leading-8">{card.back}</p>
    </div>
  );
}

export function Tactic({ id, g, on, onClick, disabled }: { id: TacticId; g: PublicView; on?: boolean; onClick?: () => void; disabled?: boolean }) {
  const cls = "mz-tactic inline-block rounded-md px-2.5 py-2 text-sm font-bold";
  return onClick ? (
    <button type="button" data-on={Boolean(on)} aria-pressed={Boolean(on)} disabled={disabled} onClick={onClick} className={`${cls} min-h-11 disabled:opacity-50`}>
      {g.tactics[id]}
    </button>
  ) : (
    <span className={`${cls} py-1 text-xs`}>{g.tactics[id]}</span>
  );
}

// ---------------- 公告板 ----------------

export function Board({ g }: { g: PublicView }) {
  const names = ["", "第一趟", "第二趟", "第三趟"];
  return (
    <div className="mz-board rounded-md px-4 py-3">
      <p className="text-center text-sm tracking-[0.4em]">公 告 板</p>
      <table className="mt-2 w-full text-right text-sm">
        <thead>
          <tr className="text-xs opacity-75">
            <th className="py-1 text-left font-normal">　</th>
            <th className="py-1 font-normal">入股總額</th>
            <th className="py-1 font-normal">分紅總額</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {[1, 2, 3].map((t) => {
            const row = g.board.find((b) => b.trip === t);
            return (
              <tr key={t} className="border-t border-white/15">
                <td className="py-1.5 text-left">{names[t]}</td>
                <td className="py-1.5 text-lg font-bold">{row ? row.in : "—"}</td>
                <td className="py-1.5 text-lg font-bold">{row ? row.out : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- 誰好了、誰還沒 ----------------

export function ReadyChips({ g, ready }: { g: PublicView; ready: RoleId[] }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="完成狀況">
      {g.people.map((p) => {
        const on = ready.includes(p.id);
        return (
          <li key={p.id} className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-jade/60 bg-jade/15 text-jade-soft" : "border-line text-muted"}`}>
            {on ? "✓ " : "… "}
            {p.alias}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------- 招股結果 ----------------

/** 亮出編號之後，每一戶有誰在搶、翻牌後幾分、誰拉到 */
export function BidGroups({ g, bid, extra }: { g: PublicView; bid: BidView; extra?: (group: BidView["groups"][number]) => ReactNode }) {
  if (!bid.groups.length) return <p className="py-3 text-sm text-muted">這一輪沒有人出手。</p>;
  return (
    <ul className="space-y-3">
      {bid.groups.map((x) => {
        const card = g.cards[x.villager];
        return (
          <li key={x.villager} className="rounded-xl border border-line bg-panel p-3">
            <p className="font-bold text-paper">
              <span className="tabular text-gold">{x.villager} 號</span> {card.name}
              <span className="ml-2 text-xs font-normal text-muted">
                入股 {card.amount} 元・喜歡「{card.likes ? g.tactics[card.likes] : "無"}」
              </span>
            </p>
            <ul className="mt-2 space-y-1.5">
              {x.sides.map((s, i) => {
                const won = x.winner?.join() === s.who.join();
                return (
                  <li key={i} className={`rounded-lg border px-2.5 py-2 text-sm ${won ? "border-gold bg-gold/10" : "border-line/70"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">
                        {s.who.map((r) => aliasOf(g, r)).join("＋")}
                        {s.who.length > 1 ? <span className="ml-1.5 text-xs font-normal text-jade-soft">聯手</span> : null}
                      </span>
                      {s.score !== undefined ? <span className="tabular font-bold text-gold-soft">{s.score} 分</span> : <span className="text-xs text-muted">牌還蓋著</span>}
                    </div>
                    {s.cards ? (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {s.who.flatMap((r) => (s.cards![r] ?? []).map((t, n) => <Tactic key={`${r}${n}`} id={t} g={g} />))}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {x.tie ? <p className="mt-2 text-sm text-gold">平手！兩邊各演 20 秒，說服這位鄉親。</p> : null}
            {x.settled ? (
              <p className="mt-2 text-sm leading-6 text-paper/90">
                {card.name}：「{card.front}」
                <span className="mt-0.5 block text-xs text-muted">
                  {aliasOf(g, x.settled.card)}拿鄉親，{x.settled.fee === x.settled.card ? "也" : aliasOf(g, x.settled.fee)}拿介紹費 {card.amount / 10} 元
                </span>
              </p>
            ) : null}
            {extra?.(x)}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------- 表決、頒獎、結局 ----------------

export function BallotResult({ g }: { g: PublicView }) {
  const r = g.ballot?.result;
  if (!r) return null;
  return (
    <div className="fade-up rounded-xl border border-gold/60 bg-panel p-4">
      <div className="tabular flex items-end justify-center gap-6 text-center">
        <p>
          <span className="block text-xs text-muted">贊成出海</span>
          <span className="text-4xl font-bold text-vermilion-soft">{r.yes}</span>
        </p>
        <p className="pb-1 text-muted">比</p>
        <p>
          <span className="block text-xs text-muted">反對</span>
          <span className="text-4xl font-bold text-jade-soft">{r.no}</span>
        </p>
      </div>
      <p className="mt-2 text-center font-bold text-gold-soft">{r.go ? "出海！" : "收網。"}<span className="ml-2 text-xs font-normal text-muted">要 {r.need} 票才出海</span></p>
      <ul className="mt-3 space-y-1 text-sm">
        {r.votes.map((v) => (
          <li key={v.role} className="flex justify-between border-t border-line/50 pt-1">
            <span>{aliasOf(g, v.role)}</span>
            <span className={v.go ? "text-vermilion-soft" : "text-jade-soft"}>
              {v.go ? "贊成" : "反對"}・{v.weight} 票
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Awards({ g }: { g: PublicView }) {
  const a = g.awards;
  if (!a) return null;
  return (
    <div className="space-y-4">
      <ol className="space-y-1.5">
        {a.ranking.map((r, i) => (
          <li key={r.role} className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 ${i === 0 ? "border-gold bg-gold/15" : "border-line bg-panel"}`}>
            <span>
              <span className="font-bold">{aliasOf(g, r.role)}</span>
              <span className="tabular block text-xs text-muted">
                現金 {r.cash}・船份 {r.shares}・寶物 {r.treasure}・{g.heart} {r.hearts}
              </span>
            </span>
            <span className="tabular text-xl font-bold text-gold-soft">{r.wealth}</span>
          </li>
        ))}
      </ol>
      <ul className="grid gap-2 sm:grid-cols-2">
        {a.titles.map((t) => (
          <li key={t.id} className="mz-packet rounded-lg px-3 py-3 text-center">
            <p className="text-lg font-bold">{t.name}</p>
            <p className="text-sm">{t.who.map((r) => aliasOf(g, r)).join("、")}</p>
            <p className="mt-0.5 text-xs opacity-80">{t.why}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RepayResult({ g }: { g: PublicView }) {
  const r = g.repay?.result;
  if (!r) return null;
  return (
    <div className="fade-up space-y-2">
      <p className="text-base">{r.text}</p>
      <ul className="space-y-1.5">
        {r.rows.map((x) => (
          <li key={x.role} className={`tabular flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm ${x.prize ? "border-gold" : "border-line"}`}>
            <span className="font-bold">{aliasOf(g, x.role)}</span>
            <span>
              還了 {x.paid} 元・剩 {x.left} 元{x.prize ? "・獎品" : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StoryPage({ g, page }: { g: PublicView; page: PageView }) {
  const person = page.person;
  return (
    <article className="fade-up rounded-xl border border-line bg-panel px-5 py-6">
      <h2 className="text-xl font-bold text-gold-soft">{person ? g.people.find((p) => p.id === person.role)?.name : page.title}</h2>
      {person ? <p className="mt-1 text-xs text-muted">還了 {person.repaid} 元</p> : null}
      <p className="mt-4 text-base leading-9 whitespace-pre-line">{person ? person.text : page.text}</p>
      {page.tactics ? (
        <ul className="mt-4 space-y-2">
          {page.tactics.map((t) => (
            <li key={t.name} className="mz-card-back rounded-lg px-4 py-3">
              <p className="text-sm text-gold">{t.name}</p>
              <p className="mt-0.5 text-base">{t.back}</p>
            </li>
          ))}
        </ul>
      ) : null}
      {page.kind === "board" ? (
        <div className="mt-4">
          <Board g={g} />
        </div>
      ) : null}
      {page.card ? (
        <div className="mt-4 space-y-2">
          <Villager card={page.card} g={g} />
          <VillagerBack card={page.card} />
        </div>
      ) : null}
    </article>
  );
}

export function NoticeSlip({ g }: { g: PublicView }) {
  const n = g.notice;
  if (!n) return null;
  return (
    <div className="space-y-3">
      <div className="mz-notice fade-up rounded-sm px-5 py-6">
        <p className="text-center text-2xl font-bold tracking-[0.35em]">{n.heading}</p>
        <div className="mt-5 space-y-2 text-base">
          {n.lines.map((l) => (
            <p key={l}>{l}</p>
          ))}
        </div>
        <p className="mt-6 text-right text-sm text-[#a52a1f]">{n.footer}</p>
      </div>
      {n.stood ? <p className="fade-up text-center text-lg font-bold text-gold-soft">{n.standLine}</p> : null}
    </div>
  );
}

/** 同一封信、兩個名字並排，讓兩個人對著唸 */
export function Duet({ g }: { g: PublicView }) {
  if (!g.duet) return null;
  const [a, b] = g.duet.names;
  return (
    <div className="mz-letter fade-up rounded-md px-5 py-4 text-base whitespace-pre-line">
      {g.duet.text.split("{{name}}").map((part, i) => (
        <Fragment key={i}>
          {i ? (
            <strong className="text-[#b02a1d]">
              {a}／{b}
            </strong>
          ) : null}
          {part}
        </Fragment>
      ))}
    </div>
  );
}

// ---------------- 悄悄話 ----------------

export function ChatLog({ g, lines, me }: { g: PublicView; lines: ChatLine[]; me: RoleId | "host" | null }) {
  const name = (x: RoleId | "host") => (x === "host" ? "主持人" : aliasOf(g, x));
  if (!lines.length) return <p className="py-6 text-center text-sm text-muted">還沒有悄悄話。</p>;
  return (
    <ul className="space-y-2">
      {lines.map((m) => {
        const mine = m.from === me;
        return (
          <li key={m.id} className={`flex ${mine ? "justify-end" : ""}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 ${mine ? "bg-gold/20" : "bg-panel-2"}`}>
              <p className="text-xs text-muted">{me === null ? `${name(m.from)} → ${name(m.to)}` : name(m.from)}</p>
              <p className="text-[15px] leading-6 break-words">{m.text}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function SayBox({ onSend, disabled, placeholder }: { onSend: (text: string) => Promise<boolean>; disabled?: boolean; placeholder: string }) {
  const [text, setText] = useState("");
  const send = async () => {
    if (text.trim() && (await onSend(text))) setText("");
  };
  return (
    <div className="flex gap-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && void send()}
        maxLength={120}
        aria-label={placeholder}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-lg border border-line bg-lacquer px-3 py-2.5 text-base outline-none focus:border-gold"
      />
      <button type="button" onClick={send} disabled={disabled || !text.trim()} className="shrink-0 rounded-lg bg-gold px-4 text-sm font-bold text-ink disabled:opacity-40">
        送出
      </button>
    </div>
  );
}
