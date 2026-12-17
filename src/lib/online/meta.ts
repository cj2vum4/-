import type { OnlineScriptId } from "./types";

/** 劇本的公開介紹（劇本殺官網上就看得到的資訊），可放心給前端用 */
export const ONLINE_META: Record<
  OnlineScriptId,
  { title: string; tagline: string; players: string; theme: string; prefix: string }
> = {
  fengtuz: {
    title: "瘋兔子，白又白，砍下腦袋飛起來",
    tagline: "6 人・驚悚怪談・線索卡即時發放",
    players: "6 人",
    theme: "theme-fengtuz",
    prefix: "RT-",
  },
  tiancai: {
    title: "天才在左我在右",
    tagline: "7 人・雙本結構・劇本分幕開放",
    players: "7 人",
    theme: "theme-tiancai",
    prefix: "TC-",
  },
  manzai: {
    title: "滿載而歸",
    tagline: "5 人・1999 港邊機制陣營・招股、出海、表決",
    players: "5 人",
    theme: "theme-manzai",
    prefix: "MZ-",
  },
};

export function metaForCode(code: string) {
  for (const id of Object.keys(ONLINE_META) as OnlineScriptId[]) {
    if (code.startsWith(ONLINE_META[id].prefix)) return { id, ...ONLINE_META[id] };
  }
  return null;
}
