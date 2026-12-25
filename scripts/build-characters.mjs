// data/*.csv（一覧表）から public/shared/characters.js を作る。
// 表計算の画面から CSV で保存し直したものを data/ に置いて、もう一度実行すれば値が替わる。
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(v => v.trim())) rows.push(row);
  const header = rows.shift().map(h => h.trim());
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export const slug = name => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const need = (row, key, where) => {
  if (!row[key]) throw new Error(`${where} の「${key}」が空です。`);
  return row[key];
};

export function buildCharacters(listCsv, noneCsv) {
  const out = [];
  for (const [i, r] of parseCsv(listCsv).entries()) {
    const where = `一覧の ${i + 2} 行目`;
    const number = Number(String(r["数値"] ?? "").replace(/,/g, ""));
    out.push({
      id: slug(need(r, "英語名", where)), name: need(r, "キャラクター", where), form: need(r, "見分ける姿", where),
      nameEn: r["英語名"],
      display: { ja: need(r, "表示（日本語）", where), en: need(r, "表示（英語）", where) },
      value: r["数値"] && Number.isFinite(number) ? number : null,
      sourceType: r["典拠の種類"], source: r["典拠"],
    });
  }
  for (const [i, r] of parseCsv(noneCsv).entries()) {
    const where = `数値なしの ${i + 2} 行目`;
    out.push({
      id: slug(need(r, "英語名", where)), name: need(r, "キャラクター", where), form: need(r, "見分ける姿", where),
      nameEn: r["英語名"], display: { ja:"公式値なし", en:"No official value" }, value: null, sourceType: "なし", source: "",
    });
  }
  const seen = new Map();
  for (const c of out) {
    if (seen.has(c.id)) throw new Error(`英語名が重複しています: ${c.nameEn}`);
    seen.set(c.id, c);
  }
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/").split("/").pop())) {
  const read = name => readFileSync(new URL("data/" + name, root), "utf8");
  const list = buildCharacters(read("characters.csv"), read("characters-none.csv"));
  const body = list.map(c => "  " + JSON.stringify(c)).join(",\n");
  writeFileSync(new URL("public/shared/characters.js", root),
`// data/characters.csv と data/characters-none.csv から作ったファイル。直接書き換えず、CSV を直して npm run characters を実行する。
// 作品名・キャラクター名の権利は、それぞれの権利者にあります。このアプリは非公式です。
export const CHARACTERS = [
${body}
];
export const CHARACTER_BY_ID = new Map(CHARACTERS.map(c => [c.id, c]));
// 「変身した」と「別のキャラクター」を区別するための、姿を除いた名前
export const familyOf = id => CHARACTER_BY_ID.get(id)?.nameEn.replace(/\\s*\\(.*\\)$/, "") ?? null;
`);
  console.log(`characters.js を作りました（${list.length} 件）`);
}
