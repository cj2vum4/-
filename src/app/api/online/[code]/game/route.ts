import { handle, jsonOk, readJson } from "@/lib/api-helpers";
import { assertPlayer, playerGame, playerSnapshot, requireOnlineCode } from "@/lib/online/engine";
import type { PlayerOp } from "@/lib/online/manzai/types";

export const dynamic = "force-dynamic";

/** 玩家在《滿載而歸》牌桌上的所有操作：買船份、招股、出海、寄信、交換、表決…… */
export async function POST(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = requireOnlineCode((await ctx.params).code);
    const roleId = req.headers.get("x-role-id") ?? "";
    await assertPlayer(code, roleId, req.headers.get("x-player-token") ?? "");
    await playerGame(code, roleId, await readJson<PlayerOp>(req));
    return jsonOk({ player: await playerSnapshot(code, roleId) });
  });
}
