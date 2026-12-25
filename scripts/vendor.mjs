// 画面が使う外部の部品を node_modules から public/ へ写す（npm run dev / deploy / test:browser が自動で呼ぶ）。
//   public/vendor/mediapipe/  MediaPipe MaskTracker（Apache-2.0）
//   public/fonts/             Zen Kaku Gothic New、Saira Extra Condensed（どちらも SIL Open Font License 1.1）
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), modules = join(root, "worker/node_modules"), out = join(root, "public");
const need = path => { if (!existsSync(path)) { console.error("必要な部品が見つかりません。worker フォルダで npm ci を実行してください: " + path); process.exit(1); } return path; };

const mediapipe = need(join(modules, "@mediapipe/tasks-vision")), vendor = join(out, "vendor/mediapipe");
rmSync(vendor, { recursive:true, force:true });
mkdirSync(join(vendor, "wasm"), { recursive:true });
cpSync(join(mediapipe, "vision_bundle.mjs"), join(vendor, "vision_bundle.mjs"));
for (const f of ["LICENSE", "NOTICE"]) if (existsSync(join(mediapipe, f))) cpSync(join(mediapipe, f), join(vendor, f));
for (const f of ["mask_tracker_wasm_internal.js", "mask_tracker_wasm_internal.wasm"]) cpSync(need(join(mediapipe, "wasm", f)), join(vendor, "wasm", f));

const fonts = join(out, "fonts");
rmSync(fonts, { recursive:true, force:true });
mkdirSync(fonts, { recursive:true });
let css = "/* scripts/vendor.mjs が作るファイルです。直接書き換えないでください。 */\n", count = 0;
for (const [name, sheets] of [["zen-kaku-gothic-new", ["500", "700", "900"]], ["saira-extra-condensed", ["latin-600", "latin-800"]]]) {
  const from = need(join(modules, "@fontsource", name));
  cpSync(join(from, "LICENSE"), join(fonts, name + "-LICENSE.txt"));
  for (const sheet of sheets) {
    const text = readFileSync(join(from, sheet + ".css"), "utf8");
    // woff2 だけを使う。日本語は必要な文字の分だけが読み込まれるよう、細かく分かれている
    css += text.replace(/url\(\.\/files\/([^)]+\.woff2)\) format\('woff2'\), url\([^)]*\) format\('woff'\)/g, (_, file) => {
      cpSync(join(from, "files", file), join(fonts, file));
      count++;
      return `url(${file}) format('woff2')`;
    }) + "\n";
  }
}
if (/url\(\.\/files/.test(css)) throw new Error("書体の CSS の形が変わっています。");
writeFileSync(join(fonts, "fonts.css"), css);
console.log(`MediaPipe と書体（${count} ファイル、計 ${readdirSync(fonts).length} 件）を public/ に用意しました。`);
