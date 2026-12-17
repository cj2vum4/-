/**
 * 把《滿載而歸》的劇本資料夾打包成 content/online/manzai/content.enc。
 *
 *   npm run content:manzai                       # 用 .env.local 的 MANZAI_SOURCE
 *   npm run content:manzai -- "D:/劇本資料夾"     # 或直接給資料夾
 *
 * 這個 repo 是公開的，而這本是還沒發表的原創劇本，所以內容加密後才進版控。
 * 金鑰是環境變數 MANZAI_CONTENT_KEY（64 個十六進位字元）：本機放 .env.local，
 * 正式站放 Render 的環境變數。本機沒有金鑰時會自動產生一把寫進 .env.local。
 * 換了金鑰，Render 的環境變數要一起換，否則正式站打不開這個劇本。
 */
import { createCipheriv, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const ENV = ".env.local";
if (existsSync(ENV)) process.loadEnvFile(ENV);

const source = process.argv[2] ?? process.env.MANZAI_SOURCE;
if (!source) {
  console.error("請給劇本資料夾：npm run content:manzai -- <資料夾>，或在 .env.local 設 MANZAI_SOURCE");
  process.exit(1);
}
let key = process.env.MANZAI_CONTENT_KEY ?? "";
if (!key) {
  key = randomBytes(32).toString("hex");
  appendFileSync(ENV, `\nMANZAI_CONTENT_KEY=${key}\nMANZAI_SOURCE=${source}\n`);
  console.log(`已產生新的內容金鑰，寫進 ${ENV}（Render 也要設同一把）`);
}
if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error("MANZAI_CONTENT_KEY 要是 64 個十六進位字元");

const read = (...p) => readFileSync(join(source, ...p), "utf8").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
const fail = (m) => {
  throw new Error(`內容檢查沒過：${m}`);
};

const online = (await import(pathToFileURL(join(source, "線上版", "線上內容.mjs")).href)).default;

// ---- 鄉親卡：| 編號 | 姓名 | 身分 | 入股 | 喜歡的話術 | 正面 | 背面 | ----
const tacticId = Object.fromEntries(Object.entries(online.tactics).map(([id, t]) => [t.name, id]));
const unquote = (s) => s.replace(/^「|」$/g, "");
const villagers = read("鄉親卡", "鄉親卡_30張.md")
  .split("\n")
  .filter((l) => /^\|\s*\d+\s*\|/.test(l))
  .map((l) => {
    const [id, name, who, amount, likes, front, back] = l.split("|").slice(1, -1).map((c) => c.trim());
    if (likes !== "無" && !tacticId[likes]) fail(`${name} 喜歡的話術「${likes}」不存在`);
    return { id: Number(id), name, who, amount: Number(amount), likes: tacticId[likes] ?? null, front: unquote(front), back };
  });
if (villagers.length !== 30 || villagers.some((v, i) => v.id !== i + 1 || !v.amount || !v.front || !v.back)) fail("鄉親卡要剛好 30 張、編號連續、欄位齊全");

// ---- 角色本：每本切成第一幕、第二幕、結尾信封 ----
const books = { ahai: "01_林海生.md", jinfa: "02_蔡金發.md", nianci: "03_周念慈.md", guodong: "04_吳國棟.md", peggy: "05_水蜜桃Peggy.md" };
const PARTS = [["ACT1", "第一幕"], ["ACT2", "第二幕"], ["LAST", "結尾信封"]];
const trimRule = (s) => s.replace(/^\s*---\s*$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
const docs = Object.fromEntries(
  Object.entries(books).map(([role, file]) => {
    const chunks = read("角色本", file).split(/^# /m).slice(1);
    const cover = trimRule(chunks[0].split("\n").slice(1).join("\n"));
    const list = PARTS.map(([id, title]) => {
      const c = chunks.find((x) => x.startsWith(title)) ?? fail(`${file} 缺少「${title}」`);
      const body = trimRule(c.split("\n").slice(1).join("\n"));
      return { id, title, body: id === "ACT1" ? `${cover}\n\n${body}` : body };
    });
    return [role, list];
  }),
);

// ---- 情書：每款一段，抬頭 ＿＿＿＿ 換成 {{name}} ----
const letters = read("角色本", "06_情書六封.md")
  .split(/^## /m)
  .slice(1)
  .map((chunk, i) => {
    const title = chunk.split("\n")[0].split("：")[1].trim();
    const body = chunk
      .split("\n")
      .filter((l) => l.startsWith(">") && !l.includes("附註"))
      .map((l) => l.replace(/^>\s?/, "").replace(/^　+/, "——"))
      .join("\n")
      .replace(/＿+/, "{{name}}")
      .trim();
    if (!body.includes("{{name}}")) fail(`第 ${i + 1} 封信沒有抬頭`);
    return { id: i + 1, title, body, ps: online.letters.ps[i + 1] ?? "" };
  });
if (letters.length !== 3) fail("情書要三款");

// ---- 主持人手冊：一個 ## 一段 ----
const handbook = read("主持人手冊.md")
  .split(/^## /m)
  .slice(1)
  .map((c) => ({ title: c.split("\n")[0].trim(), note: trimRule(c.split("\n").slice(1).join("\n")), rows: [] }));

const content = { ...online, villagers, docs, letters, handbook };
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(content))), cipher.final()]);
mkdirSync("content/online/manzai", { recursive: true });
writeFileSync("content/online/manzai/content.enc", Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64").replace(/.{100}/g, "$&\n"));
console.log(`完成：${villagers.length} 張鄉親卡、${Object.keys(docs).length} 本角色本、${letters.length} 款信、${handbook.length} 段手冊`);
