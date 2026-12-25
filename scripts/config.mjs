// wrangler.local.jsonc（コメント付きの JSON）を読む。
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const worker = join(dirname(fileURLToPath(import.meta.url)), "../worker");
export const localConfig = join(worker, "wrangler.local.jsonc");

/** 文字列の中の // は残したまま、コメントと末尾のカンマを取り除く */
export function parseJsonc(text) {
  let out = "", i = 0;
  while (i < text.length) {
    if (text[i] === '"') { const start = i++; while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1; out += text.slice(start, ++i); }
    else if (text.startsWith("//", i)) while (i < text.length && text[i] !== "\n") i++;
    else if (text.startsWith("/*", i)) i = Math.max(text.indexOf("*/", i) + 2, i + 2);
    else out += text[i++];
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}
export function readConfig() {
  if (!existsSync(localConfig)) return null;
  return parseJsonc(readFileSync(localConfig, "utf8"));
}
