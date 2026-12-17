/**
 * 《滿載而歸》前後端共用的型別。跟 ../types.ts 一樣，只能放形狀，
 * 不能放任何劇本文字——瀏覽器拿得到的文字一律由伺服器在對的時間點給。
 */

export const ROLE_IDS = ["ahai", "jinfa", "nianci", "guodong", "peggy"] as const;
export type RoleId = (typeof ROLE_IDS)[number];
export type TacticId = "vouch" | "see" | "rare" | "hush";
export type SailCard = "share" | "keep" | "guard";
export type Side = "go" | "stop";

export interface Line {
  who: string;
  text: string;
}

/** 一戶鄉親的正面；back 只有翻卡之後才會有 */
export interface VillagerCard {
  id: number;
  name: string;
  who: string;
  amount: number;
  likes: TacticId | null;
  front: string;
  back?: string;
}

export interface Goods {
  cash: number;
  shares: number;
  villagers: number[];
}

export interface Offer {
  id: string;
  from: RoleId;
  to: RoleId;
  give: Goods;
  want: Goods;
  at: string;
}

export interface BidSideView {
  who: RoleId[];
  /** 翻牌前沒有 */
  score?: number;
  cards?: Partial<Record<RoleId, TacticId[]>>;
}

export interface BidGroupView {
  villager: number;
  sides: BidSideView[];
  /** 平手，等主持人挑 */
  tie?: number[];
  winner?: RoleId[];
  /** 聯手贏了，兩人各自選要鄉親還是介紹費 */
  split?: Partial<Record<RoleId, "card" | "fee">>;
  settled?: { card: RoleId; fee: RoleId };
}

export interface BidView {
  stage: "open" | "called" | "shown" | "done";
  ready: RoleId[];
  mine?: { villager: number; cards: TacticId[] };
  /** 誰想跟誰聯手（當場喊的，所以大家都看得到） */
  wish: Partial<Record<RoleId, RoleId>>;
  groups: BidGroupView[];
}

export interface LetterDraft {
  trip: number;
  to: RoleId;
  title: string;
  body: string;
  name: string;
  ps: string;
  sent: boolean;
  reply: "paid" | "refused" | null;
}

export interface LetterView {
  id: string;
  trip: number;
  /** 收信人 */
  to: RoleId;
  text: string;
  reply: "paid" | "refused" | null;
  /** 這封信給誰看過 */
  shown: RoleId[];
  open: boolean;
}

export interface ChatLine {
  id: string;
  from: RoleId | "host";
  to: RoleId | "host";
  text: string;
  at: string;
}

export interface Award {
  id: string;
  name: string;
  why: string;
  who: RoleId[];
}

export interface BoardRow {
  trip: number;
  in: number;
  out: number;
}

export interface PageView {
  kind: "text" | "ending" | "card" | "personal" | "tactics" | "board" | "close";
  title: string;
  text: string;
  card?: VillagerCard;
  person?: { role: RoleId; repaid: number; text: string };
  tactics?: { name: string; back: string }[];
}

/** 玩家與主持人都看得到的部分 */
export interface PublicView {
  step: { id: string; title: string; phase: string; note: string; at: string; minutes: number };
  trip: number;
  people: { id: RoleId; name: string; alias: string; villagers: number[] }[];
  /** 桌上還沒被拉走的鄉親 */
  table: number[];
  cards: Record<number, VillagerCard>;
  tactics: Record<TacticId, string>;
  board: BoardRow[];
  selfJoined: number[];
  feed: Line[];
  heart: string;
  bid?: BidView;
  sail?: { ready: RoleId[]; notice?: string };
  ballot?: {
    ready: RoleId[];
    result?: { yes: number; no: number; need: number; go: boolean; votes: { role: RoleId; go: boolean; weight: number }[] };
  };
  awards?: { ranking: { role: RoleId; wealth: number; cash: number; shares: number; treasure: number; hearts: number }[]; titles: Award[] };
  notice?: { heading: string; lines: string[]; footer: string; stood: boolean; standLine: string };
  duet?: { text: string; names: [string, string] };
  call?: { caller: string; answer: string; answered: boolean; lines: string[]; after: string };
  flip?: { gift: string[]; reading: { by: RoleId; card: VillagerCard } | null; read: Partial<Record<RoleId, number[]>>; done: RoleId[] };
  truth?: {
    questions: { title: string; ask: string; kind: "text" | "train" }[];
    timetable: string[][];
    answers: string[];
    submitted: RoleId | null;
    judged: (boolean | null)[];
    verdict: string;
  };
  repay?: { ready: RoleId[]; result?: { total: number; text: string; rows: { role: RoleId; paid: number; left: number; prize: boolean }[] } };
  pages?: { index: number; total: number; page: PageView };
}

export interface PlayerGame extends PublicView {
  me: {
    id: RoleId;
    cash: number;
    shares: number;
    treasure: number;
    hearts: number;
    hand: TacticId[];
    wealth: number;
    votes: number;
    faction: string;
    hint: string;
  };
  wall: { poster: string; prize: string; timetableTitle: string; timetable: string[][]; rules: string[] };
  shop?: { bought: number; max: number };
  sailCards?: { id: SailCard; name: string; desc: string }[];
  mySail?: SailCard;
  /** 能力按鈕：文字由伺服器給 */
  ability?: { kind: "change" | "count" | "chest" | "bet"; ask: string; answer?: string; used: boolean };
  packet?: { title: string; dividend: number; treasure: number };
  letters: LetterView[];
  drafts?: LetterDraft[];
  letterHint?: string;
  letterPrice: number;
  /** 頒獎之後就不能再回信、亮信 */
  lettersOpen: boolean;
  letterIncome?: number;
  offers: Offer[];
  chat: ChatLine[];
  canTrade: boolean;
  myBallot?: Side;
  myRepay?: number;
  stand?: { hint: string; button: string };
}

export interface HostGame extends PublicView {
  script: { todo: string[]; lines: Line[]; hints: { at: number; text: string }[]; judge: string[]; clock: { start: string; end: string } | null };
  next: { id: string; title: string } | null;
  /** 這一步還不能結束的原因 */
  blocked: string | null;
  canUndo: boolean;
  /** 還沒完成這一步的人 */
  waiting: RoleId[];
  steps: { id: string; title: string; phase: string; minutes: number; done: boolean }[];
  chest: number;
  /** 如果現在真的要全部結清，公司得付多少 */
  debt: number;
  sailNames: Record<SailCard, string>;
  sideNames: Record<Side, string>;
  players: {
    id: RoleId;
    faction: string;
    cash: number;
    shares: number;
    treasure: number;
    hearts: number;
    hand: TacticId[];
    wealth: number;
    votes: number;
    sail?: SailCard;
    bid?: { villager: number; cards: TacticId[] };
    ballot?: Side;
    repay?: number;
  }[];
  letters: (LetterView & { name: string })[];
  letterIncome: number;
  exposed: boolean;
  clash: boolean;
  bet: Side | null;
  manualAwards: { id: string; name: string; host: string; on: boolean }[];
  chat: ChatLine[];
  saveError: boolean;
}

export type PlayerOp =
  | { op: "buy"; n: number }
  | { op: "bid"; villager: number; cards: TacticId[] }
  | { op: "wish"; to: RoleId | null }
  | { op: "split"; villager: number; take: "card" | "fee" }
  | { op: "sail"; card: SailCard }
  | { op: "change"; card: SailCard }
  | { op: "count" }
  | { op: "chest" }
  | { op: "bet"; side: Side }
  | { op: "letter"; trip: number; to: RoleId; name: string; ps: string; send: boolean }
  | { op: "reply"; letter: string; pay: boolean }
  | { op: "show"; letter: string; to: RoleId | "all" }
  | { op: "offer"; to: RoleId; give: Goods; want: Goods }
  | { op: "answer"; offer: string; yes: boolean }
  | { op: "say"; to: RoleId | "host"; text: string }
  | { op: "ballot"; side: Side }
  | { op: "stand" }
  | { op: "pickup" }
  | { op: "read"; villager: number }
  | { op: "readDone" }
  | { op: "truth"; i: number; text: string }
  | { op: "truthSubmit" }
  | { op: "repay"; amount: number };

export type HostOp =
  | { op: "next"; fill?: boolean; from: string }
  | { op: "undo" }
  | { op: "call" }
  | { op: "flipCards" }
  | { op: "pickSide"; villager: number; side: number }
  | { op: "pickSplit"; villager: number; card: RoleId }
  | { op: "ballotShow" }
  | { op: "expose" }
  | { op: "award"; id: string; on: boolean }
  | { op: "sendNotice" }
  | { op: "judge"; i: number; ok: boolean }
  | { op: "repayShow" }
  | { op: "page"; by: 1 | -1 }
  | { op: "fill" }
  | { op: "say"; to: RoleId; text: string };
