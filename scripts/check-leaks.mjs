/**
 * 檢查前端 bundle 有沒有洩漏對玩家保密的資料。
 *
 *   npm run build:only && node scripts/check-leaks.mjs
 *
 * 為什麼需要這個：`src/lib/characters.ts` 會被玩家端的 client component import，
 * 放進去的東西會原封不動打包進瀏覽器可下載的 JS。真實陣營曾經因此外洩過——
 * 玩家打開 devtools 就能看到全場陣營，陣營博弈直接破功。
 *
 * 這裡檢查三件事：
 *   1. 角色 → 真實陣營的對應（`faction:"九爺"` 這種形式）
 *   2. 21 張線索卡的編號（洩漏就等於公布答案，舉報必中）
 *   3. 故事復盤的內容（那是結局，開場前就看得到等於整場白玩）
 */
import { createDecipheriv } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const CHUNK_DIR = ".next/static/chunks";

/** 陣營名稱本身不是機密（玩家在遊戲中就會知道），機密的是「誰屬於哪一邊」 */
const FACTION_MAPPING = ["九爺", "紅姑娘", "隱藏鬼老"].map((f) => `faction:"${f}"`);

const CLUE_CODES = [
  "0A6", "0B5", "1C3", "6A2", "3C5", "4BC", "5B6", "0C5", "7C3",
  "67B", "C13", "55A", "CC5", "B20", "B11", "7C2", "1B6", "DD1",
  "3BA", "5C1", "7B7",
];

/**
 * 只出現在故事復盤裡的專有名詞。這些字在公開的角色設定中完全不存在，
 * 所以只要在玩家端 chunk 看到，就代表 story.ts 被 client component import 了。
 */
const STORY_ONLY = ["陸無病", "小鯉", "夜鴉", "王福生", "維克托", "德川一郎", "豆娘", "熙則"];

let files;
try {
  files = readdirSync(CHUNK_DIR).filter((f) => f.endsWith(".js"));
} catch {
  console.error(`找不到 ${CHUNK_DIR}，請先跑 npm run build:only`);
  process.exit(1);
}

const findings = [];

/**
 * 線上主持（瘋兔子、天才在左我在右）的劇本內容只能由伺服器依身分回傳。
 * 這些字只出現在 content/online/ 的劇本內容裡，任何瀏覽器 chunk 都不該看到。
 * 與上面不同，這裡檢查全部 chunk——主持台也是瀏覽器，內容一樣只能經過 API 取得。
 */
const ONLINE_CONTENT = ["雍九", "蒼語山", "昨日救贖", "UNLOCK-BOOK2", "廖向冬", "陸渺渺", "林音", "FT-ACT"];

/**
 * 《滿載而歸》的內容是加密的，這個 repo 又是公開的，所以要比對的字也不寫在這裡，
 * 從加密內容檔讀（需要 .env.local 的 MANZAI_CONTENT_KEY，沒有就跳過並提醒）。
 */
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (process.env.MANZAI_CONTENT_KEY) {
  const raw = Buffer.from(readFileSync("content/online/manzai/content.enc", "utf8"), "base64");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(process.env.MANZAI_CONTENT_KEY, "hex"), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  const content = JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString("utf8"));
  ONLINE_CONTENT.push(...content.secrets.bundle);
} else {
  console.warn("⚠ 沒有 MANZAI_CONTENT_KEY，這次沒有檢查《滿載而歸》的內容");
}

for (const name of files) {
  const path = join(CHUNK_DIR, name);
  const text = readFileSync(path, "utf8");
  // 只檢查玩家端會載入的 chunk：主持人本來就看得到陣營
  for (const word of ONLINE_CONTENT) {
    if (text.includes(word)) findings.push(`${name}：線上主持的劇本內容「${word}」`);
  }

  const isPlayerChunk = text.includes("入府");
  if (!isPlayerChunk) continue;

  for (const needle of FACTION_MAPPING) {
    if (text.includes(needle)) findings.push(`${name}：角色陣營對應 ${needle}`);
  }
  // 線索卡編號短又常見，用帶引號的形式比對，降低誤判
  for (const code of CLUE_CODES) {
    if (text.includes(`"${code}"`)) findings.push(`${name}：線索卡編號 "${code}"`);
  }
  for (const word of STORY_ONLY) {
    if (text.includes(word)) findings.push(`${name}：故事復盤的內容「${word}」`);
  }
}

if (findings.length > 0) {
  console.error("❌ 玩家端 bundle 洩漏機密資料：");
  findings.forEach((f) => console.error("   " + f));
  console.error("\n機密資料請放到只有伺服器端 import 的模組，例如 src/lib/script-factions.ts。");
  process.exit(1);
}

console.log(
  `✅ 前端 bundle 沒有洩漏陣營對應、線索卡答案、故事復盤與線上主持劇本內容（檢查了 ${files.length} 個 chunk）`,
);
