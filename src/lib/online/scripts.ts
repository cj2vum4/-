import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadFengtuzClues } from "./fengtuz-cards";
import { manzaiContent } from "./manzai/content";
import { phasesOf } from "./manzai/game";
import type { RoleId } from "./manzai/types";
import { metaForCode, ONLINE_META } from "./meta";
import type {
  BroadcastTemplate,
  ClueGroup,
  HandbookSection,
  HostClue,
  OnlinePhase,
  OnlineRole,
  OnlineScriptId,
  UnlockDef,
} from "./types";

/**
 * 線上主持的劇本定義（只在伺服器端使用）。
 *
 * 劇本內容放在 content/online/<劇本>/，執行時用 fs 讀，
 * 不走 import——這樣就算哪天有人不小心在 client component import 了這支，
 * 打包工具也拿不到內容，只會建置失敗。
 */

export const CONTENT_ROOT = join(process.cwd(), "content", "online");

/** 每個角色的劇本段落。unlockAny 任一個鍵打開就能讀 */
export interface DocDef {
  id: string;
  book: string;
  title: string;
  unlockAny: string[];
  body: string;
  /** 這個鍵打開之前，連標題都不給（第二本劇本的存在本身就是劇透） */
  secretUntil?: string;
}

export interface ScriptDef {
  id: OnlineScriptId;
  title: string;
  /** 場次代碼前綴，一眼就看得出是哪個劇本 */
  codePrefix: string;
  roles: OnlineRole[];
  phases: OnlinePhase[];
  groups: ClueGroup[];
  unlocks: UnlockDef[];
  templates: BroadcastTemplate[];
  handbook: HandbookSection[];
  /** 切換階段時是否自動廣播一則系統通知 */
  announcePhase: boolean;
  /** 玩家能否輸入線索代碼自行解鎖（主持人口頭給代碼的玩法） */
  selfUnlock: boolean;
  /** 玩家端線索依幕分組，進入下一幕後前面幾幕的線索收起來 */
  foldPastClues: boolean;
  loadClues(): Promise<{ clues: HostClue[]; note?: string }>;
  docsFor(roleId: string): { hint: string; list: DocDef[] };
}

interface TiancaiContent {
  roles: OnlineRole[];
  phases: OnlinePhase[];
  groups: ClueGroup[];
  unlocks: UnlockDef[];
  clues: HostClue[];
  docs: Record<string, { hint: string; list: DocDef[] }>;
  handbook: HandbookSection[];
  templates: BroadcastTemplate[];
}

interface FengtuzContent {
  roles: OnlineRole[];
  phases: OnlinePhase[];
  groups: ClueGroup[];
  unlocks: UnlockDef[];
  templates: BroadcastTemplate[];
  handbook: HandbookSection[];
}

function readJson<T>(script: OnlineScriptId, file: string): T {
  return JSON.parse(readFileSync(join(CONTENT_ROOT, script, file), "utf8")) as T;
}

const readContent = <T,>(script: OnlineScriptId) => readJson<T>(script, "content.json");

let tiancaiCache: TiancaiContent | null = null;
const tiancai = () => (tiancaiCache ??= readContent<TiancaiContent>("tiancai"));

let fengtuzCache: FengtuzContent | null = null;
const fengtuz = () => (fengtuzCache ??= readContent<FengtuzContent>("fengtuz"));

function buildTiancai(): ScriptDef {
  const c = tiancai();
  return {
    id: "tiancai",
    title: "天才在左我在右",
    codePrefix: "TC-",
    roles: c.roles,
    phases: c.phases,
    groups: c.groups,
    unlocks: c.unlocks,
    templates: c.templates,
    handbook: c.handbook,
    announcePhase: true,
    selfUnlock: true,
    // 角色卡在開場分組，整場都要用，不收
    foldPastClues: false,
    async loadClues() {
      return { clues: c.clues };
    },
    docsFor(roleId) {
      return c.docs[roleId] ?? { hint: "", list: [] };
    },
  };
}

function buildFengtuz(): ScriptDef {
  const c = fengtuz();
  // 人物劇本依幕切好的內容與 DM 手冊，由 tools/online/build-fengtuz-content.py 產生
  const docs = readJson<Record<string, { hint: string; list: DocDef[] }>>("fengtuz", "docs.json");
  const dmHandbook = readJson<HandbookSection[]>("fengtuz", "handbook.json");
  return {
    id: "fengtuz",
    title: "瘋兔子，白又白，砍下腦袋飛起來",
    codePrefix: "RT-",
    roles: c.roles,
    phases: c.phases,
    groups: c.groups,
    unlocks: c.unlocks,
    templates: c.templates,
    handbook: [...c.handbook, ...dmHandbook],
    announcePhase: true,
    selfUnlock: false,
    foldPastClues: true,
    loadClues: loadFengtuzClues,
    docsFor(roleId) {
      return docs[roleId] ?? { hint: "", list: [] };
    },
  };
}

/** 滿載而歸：角色本與手冊走共用的架構，牌桌本身在 manzai/ */
function buildManzai(): ScriptDef {
  const c = manzaiContent();
  return {
    id: "manzai",
    title: c.title,
    codePrefix: ONLINE_META.manzai.prefix,
    roles: c.roles.map(({ id, name, desc, hint }) => ({ id, name, desc, hint })),
    phases: phasesOf(c).map((name) => ({ name, desc: "" })),
    groups: [],
    unlocks: [],
    templates: c.templates,
    handbook: c.handbook,
    announcePhase: false,
    selfUnlock: false,
    foldPastClues: false,
    async loadClues() {
      return { clues: [] };
    },
    docsFor(roleId) {
      const list = (c.docs[roleId as RoleId] ?? []).map((d) => ({
        id: d.id,
        book: c.title,
        title: d.title,
        unlockAny: [d.id],
        body: d.body,
        // 最後那一段的存在本身就是劇透，開放前連標題都不給
        ...(d.id === "LAST" ? { secretUntil: "LAST" } : {}),
      }));
      return { hint: "", list };
    },
  };
}

const builders: Record<OnlineScriptId, () => ScriptDef> = {
  fengtuz: buildFengtuz,
  tiancai: buildTiancai,
  manzai: buildManzai,
};

export const ONLINE_SCRIPT_IDS = Object.keys(builders) as OnlineScriptId[];

export function isScriptId(v: string): v is OnlineScriptId {
  return (ONLINE_SCRIPT_IDS as string[]).includes(v);
}

const defs = new Map<OnlineScriptId, ScriptDef>();

export function getScript(id: OnlineScriptId): ScriptDef {
  let def = defs.get(id);
  if (!def) {
    def = builders[id]();
    defs.set(id, def);
  }
  return def;
}

/** 依場次代碼前綴反查劇本 */
export function scriptForCode(code: string): OnlineScriptId | null {
  // 用 meta 而不是 getScript：某個劇本的內容打不開時，其他劇本不能跟著壞
  return metaForCode(code)?.id ?? null;
}

/** 線索依分組整理：先照劇本定義的順序，線索帶了定義以外的分組就接在後面 */
export function groupsOf(def: ScriptDef, clues: HostClue[]): ClueGroup[] {
  const seen = new Set<string>(def.groups.map((g) => g.id));
  const groups: ClueGroup[] = [...def.groups];
  for (const c of clues) {
    if (seen.has(c.group)) continue;
    seen.add(c.group);
    groups.push({ id: c.group, label: c.group || "未分類" });
  }
  return groups;
}
