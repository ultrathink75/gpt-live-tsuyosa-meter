// アルバム。R2 に保存した画像と、まだ端末にある画像を、1 つの並びで見せる。
import { api, errorText } from "./api.js";
import { LABELS, splitDisplay } from "../shared/format.js";
import { download, makeZip } from "./zip.js";

const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const dayName = new Intl.DateTimeFormat("ja-JP", { year:"numeric", month:"long", day:"numeric", weekday:"short" }), clock = new Intl.DateTimeFormat("ja-JP", { hour:"2-digit", minute:"2-digit", second:"2-digit" });
const stamp = at => { const d = new Date(at), two = n => String(n).padStart(2, "0"); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; };
const share = files => navigator.canShare?.({ files }) ? navigator.share({ files }) : null;

const isTipsy = r => r?.mode === "tipsy", gaugeName = (r, lang = "ja") => LABELS[lang][isTipsy(r) ? "tipsy" : "power"];
/** 数字は計器の書体で、単位や言葉は小さく添える。酔っ払い度は、戦闘力と見分けられるよう名前を付ける */
function figure(reading, lang) {
  const text = lang === "en" ? reading.displayEn : reading.displayJa, v = splitDisplay(text), b = document.createElement("b");
  if (isTipsy(reading)) b.append(make("small", { className:"gauge", textContent:gaugeName(reading, lang) }));
  if (v.text) { b.className = "words"; b.textContent = v.text; return b; }
  if (v.prefix) b.append(make("small", { textContent:v.prefix }));
  for (const p of v.parts) { b.append(p.digits); if (p.unit) b.append(make("small", { textContent:p.unit })); }
  if (v.suffix) b.append(make("small", { textContent:v.suffix }));
  return b;
}
/** 値の大きい順。一覧に出す数値と、名前の並びをそろえる。1 枚の写真に、戦闘力と酔っ払い度は混ざらない */
const valueOf = r => (isTipsy(r) ? r.tipsy : r.power) ?? -1;
const ranked = c => [...c.readings].sort((a, b) => valueOf(b) - valueOf(a));
/** 並べ替えに使う、写真ごとの値 */
const best = (c, sort) => sort === "tipsy" ? c.readings.reduce((m, r) => isTipsy(r) ? Math.max(m, r.tipsy ?? -1) : m, -1) : c.power ?? -1;
const ORDER = { power:"強い順", tipsy:"酔っ払い度順" };

export class Album {
  /** @param {{store:import("./store.js").CaptureStore, lang:()=>string, remote:()=>boolean, ask:(text:string, yes:string)=>Promise<boolean>, onOpen?:()=>void, onClose?:()=>void}} parts */
  constructor(parts) {
    Object.assign(this, parts);
    this.items = []; this.next = null; this.picked = new Set(); this.picking = false; this.urls = new Map(); this.round = 0;
    $("albumClose").onclick = () => $("album").close();
    $("album").addEventListener("close", () => { this.round++; this.#pick(false); this.onClose?.(); });
    for (const id of ["albumKind", "albumSort"]) $(id).addEventListener("change", () => void this.reload());
    $("albumPick").onclick = () => this.#pick(!this.picking);
    $("albumAll").onclick = () => { for (const c of this.items) this.picked.add(c.id); this.#render(); };
    $("albumZip").onclick = () => void this.#zip();
    $("albumDelete").onclick = () => void this.#delete([...this.picked]);
    $("viewerClose").onclick = () => $("viewer").close();
    $("viewer").addEventListener("click", e => { if (e.target === $("viewer")) $("viewer").close(); });
    $("viewer").addEventListener("keydown", e => { const d = { ArrowRight:1, ArrowLeft:-1 }[e.key], i = this.items.findIndex(c => c.id === this.current?.id); if (d && this.items[i + d]) void this.#view(this.items[i + d]); });
    $("viewerSave").onclick = () => void this.#save();
    $("viewerShare").onclick = () => void this.#share();
    $("viewerDelete").onclick = async () => { if (await this.#delete([this.current.id])) $("viewer").close(); };
    this.store.on("change", () => { if ($("album").open && !this.picking) { clearTimeout(this.soon); this.soon = setTimeout(() => void this.reload(true), 500); } });
  }
  async open() { this.onOpen?.(); if (!$("album").open) $("album").showModal(); $("albumBody").focus({ preventScroll:true }); await this.reload(); }

  #filter() { return { kind:document.querySelector("[name=kind]:checked").value, sort:document.querySelector("[name=sort]:checked").value }; }
  async #local({ kind, subject }) {
    return (await this.store.list()).map(i => ({ ...i.meta, local:i, power:i.meta.readings.reduce((m, r) => r.power !== null && r.power > (m ?? -1) ? r.power : m, null) }))
      .filter(c => (!kind || c.readings.some(r => r.kind === kind)) && (!subject || c.readings.some(r => r.subjectId === subject)));
  }
  async reload(quiet = false) {
    const round = ++this.round, f = this.#filter();
    if (!quiet) { this.items = []; this.next = null; this.total = null; $("albumBody").replaceChildren(make("p", { className:"empty", textContent:"読み込んでいます" })); }
    const local = await this.#local(f);
    let page = { captures:[], next:null, total:null }, error = null;
    if (this.remote()) try { page = await api(`/api/captures?kind=${f.kind}&sort=${f.sort}`); } catch (e) { error = e; }
    if (round !== this.round) return;
    this.error = error; this.next = page.next; this.total = (page.total?.n ?? 0);
    const known = new Set(page.captures.map(c => c.id));
    this.items = [...page.captures, ...local.filter(c => !known.has(c.id))];
    this.localCount = local.length;
    this.#sort();
    this.#render();
  }
  #sort() { const by = this.#filter().sort; this.items.sort((a, b) => ORDER[by] ? best(b, by) - best(a, by) || b.takenAt - a.takenAt : b.takenAt - a.takenAt); }
  async #more(button) {
    button.disabled = true;
    const f = this.#filter(), round = this.round;
    try {
      const page = await api(`/api/captures?kind=${f.kind}&sort=${f.sort}&cursor=${encodeURIComponent(this.next)}`);
      if (round !== this.round) return;
      const known = new Set(this.items.map(c => c.id));
      this.items.push(...page.captures.filter(c => !known.has(c.id)));
      this.next = page.next; this.#sort(); this.#render();
    } catch (e) { button.disabled = false; button.textContent = errorText(e) + " もう一度読み込む"; }
  }

  /** 端末にある画像は Blob から、R2 にある画像は Worker から表示する */
  source(c, kind) {
    if (!c.local) return `/api/captures/${c.id}/${kind}`;
    const key = c.id + kind;
    if (!this.urls.has(key)) this.urls.set(key, URL.createObjectURL(kind === "thumb" ? c.local.thumb : c.local.image));
    return this.urls.get(key);
  }
  #render() {
    const body = $("albumBody"), { sort, kind } = this.#filter(), lang = this.lang(), top = body.scrollTop;
    body.classList.toggle("picking", this.picking);
    const count = (this.total ?? 0) + (this.localCount ?? 0);
    $("albumCount").textContent = count ? `全 ${count} 枚` + (this.localCount && this.remote() ? `（うち ${this.localCount} 枚は送信待ち）` : "") : "";
    $("albumPick").disabled = !this.items.length;
    const parts = [];
    if (this.error) parts.push(make("p", { className:"hint", textContent:errorText(this.error) + " 端末に残っている画像だけを表示しています。" }));
    if (!this.items.length) {
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"), use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", "#i-album"); icon.append(use);
      parts.push(make("div", { className:"empty" }, icon, make("p", { textContent:kind ? "この種類の写真はまだありません。" : "計測すると、その瞬間の写真がここに並びます。" })));
    }
    let day = "", grid = null;
    for (const c of this.items) {
      const name = sort === "time" ? dayName.format(c.takenAt) : ORDER[sort];
      if (name !== day) { day = name; const n = this.items.filter(i => sort !== "time" || dayName.format(i.takenAt) === name).length; grid = make("div", { className:"shots" }); parts.push(make("h3", { className:"day" }, name, make("small", { textContent:`${n} 枚` })), grid); }
      const list = ranked(c), [r] = list, who = list.map(x => lang === "en" ? x.titleEn : x.titleJa).join(lang === "en" ? " / " : "、") || "計測なし";
      const image = make("img", { src:this.source(c, "thumb"), alt:"", loading:"lazy", decoding:"async" });
      const pic = make("div", { className:"pic" }, image, make("span", { className:"tick" }));
      // 縦長の写真は縦長のまま見せる。極端な形だけを整える
      image.width = c.width; image.height = c.height;
      pic.dataset.shape = c.height > c.width * 1.1 ? "tall" : "wide";
      if (c.local && this.remote()) pic.append(make("span", { className:"badge", textContent:c.local.state === "local" ? "端末のみ" : "送信待ち" }));
      const meta = make("div", { className:"meta" }, make("span", { className:"unseen", textContent:r && !isTipsy(r) ? "戦闘力" : "" }), r ? figure(r, lang) : make("b", { className:"words", textContent:"写真" }), make("time", { textContent:clock.format(c.takenAt).slice(0, 5) }), make("span", { className:"who", textContent:who }));
      const shot = make("button", { type:"button", className:"shot" }, pic, meta);
      if (this.picking) shot.setAttribute("aria-pressed", String(this.picked.has(c.id)));
      shot.onclick = () => { if (!this.picking) return void this.#view(c); this.picked.has(c.id) ? this.picked.delete(c.id) : this.picked.add(c.id); shot.setAttribute("aria-pressed", String(this.picked.has(c.id))); this.#count(); };
      grid.append(shot);
    }
    if (this.next) { const b = make("button", { type:"button", className:"plain more", textContent:"続きを読み込む" }); b.onclick = () => void this.#more(b); parts.push(b); }
    body.replaceChildren(...parts);
    body.scrollTop = top;
    this.#count();
  }
  #count() { $("albumFoot").hidden = !this.picking; $("albumPicked").textContent = `${this.picked.size} 枚を選択`; for (const id of ["albumZip", "albumDelete"]) $(id).disabled = !this.picked.size; }
  #pick(on) { if (this.picking === on) return; this.picking = on; this.picked.clear(); $("albumPick").setAttribute("aria-pressed", String(on)); $("albumPick").textContent = on ? "選ぶのをやめる" : "選ぶ"; if ($("album").open) this.#render(); else this.#count(); }

  async #view(c) {
    this.current = c;
    const lang = this.lang(), names = ranked(c).map(r => lang === "en" ? r.titleEn : r.titleJa);
    $("viewerImage").src = this.source(c, "image");
    $("viewerImage").alt = c.readings.map(r => `${r.titleJa}、${gaugeName(r)} ${r.displayJa}`).join("。") || "写真";
    $("viewerTitle").textContent = names.join(lang === "en" ? " / " : "、") || "写真";
    $("viewerTime").textContent = `${dayName.format(c.takenAt)} ${clock.format(c.takenAt)}`;
    $("viewerReadings").replaceChildren(...ranked(c).map(r => {
      const before = lang === "en" ? r.previousEn : r.previousJa, traits = lang === "en" ? r.traitsEn : r.traitsJa;
      return make("div", { className:"reading" }, figure(r, lang), make("span", {}, make("em", { textContent:lang === "en" ? r.titleEn : r.titleJa }), [traits, before ? (lang === "en" ? `Before ${before}` : `前回 ${before}`) : ""].filter(Boolean).join(lang === "en" ? " / " : "／")));
    }));
    $("viewerShare").hidden = !navigator.canShare;
    $("viewerHistory").hidden = true;
    if (!$("viewer").open) $("viewer").showModal();
    // 同じ相手の、ほかの瞬間を並べる
    const subject = ranked(c)[0]?.subjectId;
    if (!subject) return;
    const local = await this.#local({ subject }), page = this.remote() ? await api(`/api/captures?subject=${subject}`).catch(() => null) : null;
    const all = [...page?.captures ?? [], ...local].filter((x, i, list) => list.findIndex(y => y.id === x.id) === i).sort((a, b) => a.takenAt - b.takenAt);
    if (this.current !== c || all.length < 2) return;
    $("viewerSteps").replaceChildren(...all.map(x => {
      const r = x.readings.find(y => y.subjectId === subject), b = make("button", { type:"button" }, make("img", { src:this.source(x, "thumb"), alt:clock.format(x.takenAt) }), lang === "en" ? r.displayEn : r.displayJa);
      if (x.id === c.id) b.setAttribute("aria-current", "true");
      b.onclick = () => void this.#view(x);
      return make("li", {}, b);
    }));
    $("viewerHistory").hidden = false;
  }
  async #blob(c) { if (c.local) return c.local.image; const r = await fetch(this.source(c, "image")); if (!r.ok) throw new Error("画像を読み込めませんでした。"); return r.blob(); }
  #name(c) { return `tsuyosa-${stamp(c.takenAt)}.jpg`; }
  async #save() { try { download(await this.#blob(this.current), this.#name(this.current)); } catch (e) { $("viewerTime").textContent = errorText(e); } }
  async #share() { try { const f = new File([await this.#blob(this.current)], this.#name(this.current), { type:"image/jpeg" }); await share([f]); } catch (e) { if (e?.name !== "AbortError") $("viewerTime").textContent = "共有できませんでした。「保存」を使ってください。"; } }
  async #zip() {
    const list = this.items.filter(c => this.picked.has(c.id)), label = $("albumZip").textContent;
    $("albumZip").disabled = true;
    try {
      const files = [];
      for (const [i, c] of list.entries()) { $("albumPicked").textContent = `画像を集めています ${i + 1} / ${list.length}`; files.push({ name:this.#name(c), blob:await this.#blob(c), at:c.takenAt }); }
      const table = ["日時,特徴,持ち物など,戦闘力,前回,酔っ払い度,前回の酔っ払い度", ...list.flatMap(c => c.readings.map(r => [`${dayName.format(c.takenAt)} ${clock.format(c.takenAt)}`, r.titleJa, r.traitsJa, ...(isTipsy(r) ? ["", "", r.displayJa, r.previousJa ?? ""] : [r.displayJa, r.previousJa ?? "", "", ""])].map(v => `"${String(v).replaceAll('"', '""')}"`).join(",")))].join("\r\n");
      files.push({ name:"readings.csv", blob:new Blob(["\ufeff" + table], { type:"text/csv" }) });
      download(await makeZip(files), `tsuyosa-${stamp(Date.now())}.zip`);
      $("albumPicked").textContent = `${list.length} 枚を ZIP にまとめました`;
    } catch (e) { $("albumPicked").textContent = errorText(e); }
    finally { $("albumZip").disabled = false; $("albumZip").textContent = label; }
  }
  async #delete(ids) {
    if (!ids.length || !await this.ask(`${ids.length} 枚の写真を削除しますか？\n元には戻せません。`, "削除する")) return false;
    const chosen = this.items.filter(c => ids.includes(c.id)), remote = chosen.filter(c => !c.local).map(c => c.id);
    try {
      for (let i = 0; i < remote.length; i += 100) await api("/api/captures/delete", { json:{ ids:remote.slice(i, i + 100) }, timeout:40_000 });
      await this.store.remove(chosen.filter(c => c.local).map(c => c.id));
    } catch (e) { $("albumPicked").textContent = errorText(e); await this.reload(true); return false; }
    this.picked.clear(); this.#pick(false);
    await this.reload(true);
    return true;
  }
}
