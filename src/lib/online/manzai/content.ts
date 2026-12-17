import { createDecipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { GameError } from "../../errors";
import type { BroadcastTemplate, HandbookSection } from "../types";
import type { Line, RoleId, SailCard, Side, TacticId, VillagerCard } from "./types";

/**
 * 《滿載而歸》的劇本內容（只在伺服器端使用）。
 *
 * 內容加密後才進這個公開的 repo，金鑰在環境變數 MANZAI_CONTENT_KEY。
 * 由 tools/online/build-manzai-content.mjs 產生；沒有金鑰時只有這個劇本打不開，
 * 其他劇本照常。
 */

export interface StepText {
  title: string;
  phase: string;
  minutes: number;
  note: string;
  todo: string[];
  lines: Line[];
  linesGo?: Line[];
  linesStop?: Line[];
  giftCard?: string[];
}

export interface ManzaiContent {
  title: string;
  roles: { id: RoleId; name: string; alias: string; desc: string; hint: string }[];
  factions: Record<RoleId, Side | "none">;
  factionNames: Record<Side, string>;
  tactics: Record<TacticId, { name: string; back: string }>;
  sailCards: Record<SailCard, { name: string; desc: string }>;
  steps: Record<string, StepText>;
  rulesCard: string[];
  ui: Record<string, string> & { timetable: string[][]; letterPrice: number };
  notice: { heading: string; lines: string[]; footer: string; standHint: string; standButton: string; standLine: string; realName: string };
  call: { caller: string; answer: string; lines: string[]; after: string };
  truth: {
    startClock: string;
    endClock: string;
    questions: { title: string; ask: string; kind: "text" | "train"; answer?: number; host: string }[];
    hints: { at: number; text: string }[];
    pass: string;
    fail: string;
  };
  repay: { target: number; personal: number; done: string };
  awards: {
    auto: Record<"rich" | "chair" | "charm" | "bet", { name: string; why: string }>;
    manual: Record<string, { name: string; role: RoleId; why: string; host: string }>;
  };
  endings: {
    main: Record<"caughtPaid" | "caught" | "paid" | "none", { title: string; text: string }>;
    faction: Record<Side, { title: string; text: string }> & { card: number; ask: string };
    personal: Record<RoleId, [string, string]>;
  };
  debrief: { kind: "text" | "tactics" | "board" | "close"; title: string; text: string }[];
  hints: Record<RoleId, string>;
  templates: BroadcastTemplate[];
  villagers: (VillagerCard & { back: string })[];
  docs: Record<RoleId, { id: string; title: string; body: string }[]>;
  letters: { id: number; title: string; body: string; ps: string }[];
  handbook: HandbookSection[];
}

export function decryptContent(file: string, key: string): ManzaiContent {
  const raw = Buffer.from(readFileSync(file, "utf8"), "base64");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString("utf8")) as ManzaiContent;
}

let cache: ManzaiContent | null = null;

export function manzaiContent(): ManzaiContent {
  if (cache) return cache;
  const key = (process.env.MANZAI_CONTENT_KEY ?? "").trim();
  if (!/^[0-9a-f]{64}$/i.test(key)) {
    throw new GameError("BAD_REQUEST", "這個劇本的內容還沒解鎖：伺服器缺少 MANZAI_CONTENT_KEY");
  }
  try {
    return (cache = decryptContent(join(process.cwd(), "content", "online", "manzai", "content.enc"), key));
  } catch {
    throw new GameError("BAD_REQUEST", "這個劇本的內容打不開：MANZAI_CONTENT_KEY 與內容檔對不上");
  }
}

/** 給 /api/health 用 */
export function manzaiContentStatus(): string {
  try {
    manzaiContent();
    return "內容已解鎖";
  } catch (err) {
    return err instanceof Error ? err.message : "內容打不開";
  }
}
