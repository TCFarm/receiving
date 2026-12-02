/* receiving/rx/kitchen-generic.js — "KITCHEN PRODUCE ($)": the generic kitchen PO line on the tablet (PM-4713 R6, 2026-12-01).
   OWNER: Procurement & Merchandising (hosted in ProductPipeline/receiving). Contract: Procurement & Merchandising/plans/2026-12-01-kitchen-search-CONTRACT.md C5 + R5 + R6.

   A CPW or Liberty Fresh kitchen PO arrives with ONE line `Generic Produce - Kitchen Production` whose quantity IS DOLLARS (average cost $1).
   There is nothing to scan and nothing to shelve: the receiver types the dollars that were actually delivered (the invoice total) and they
   are posted to the kitchen bin (RZ-Kitchen, Refrigerated), where the kitchen bookout expenses them.

   WHEN IT SHOWS: ONLY for a pack PO line the pack marks `kitchen_generic: {dollars, bin}` (lib/receiving_pack.py, built only while the switch
   kitchen-order/generic_po is ON). No mark anywhere in the pack = this file draws nothing and the page behaves exactly as before.
   THE CARD: a whole-dollar field pre-filled with the PO's dollars; an integer 1..5000 only (the poster takes 1..5000 units: blank, 0, 12.5, 5001
   are refused where the person is looking). A hard confirm names where the dollars go: "These dollars go to the kitchen (RZ-Kitchen) and are
   expensed — nothing goes on a shelf". An entry under 50% or over 150% of the PO dollars needs a SECOND confirm naming both numbers.
   THE POST: the page's ONE post path — a committed Receipts row (`commit()`) whose RX fields name the bin (BinSource armed, RecReasons KITCHEN),
   so RX.onCommit writes the same ReceivingIntents row every other put-away writes: Sku = the generic SKU, Units = the dollars, Location = the kitchen
   bin, Po = the card's PO. No new endpoint, no shelf step, no best-by (the line is expensed on receipt).
   ⛔ One post per PO line: once this tablet (or any, via the PO's intents) holds an intent for the generic SKU on that PO, the card says what
      was posted and offers no entry — a second press can never double the expense. A wrong figure is corrected the way every intent is.
   ⛔ Never guessed: a mark with no bin, or a bin the pack does not list, shows the card WITHOUT an entry and says to ask before posting.
   ⛔ While another item is open on the page (`pending`), nothing is posted: the card asks to finish that item first.
   API (RX.kitchenGeneric): lines() → [{po, line, sku, dollars, bin, posted}]  parse(text) → n|null  band(n, dollars) → "ok"|"low"|"high"  render() */
(function(){
"use strict";
const RX = window.RX; if(!RX) return;
const t = RX.t, esc = RX.esc;
const $ = (id) => document.getElementById(id);
const MAXD = 5000;
const COPY_ADD = {
  kg_h:        "Kitchen produce ($)",
  kg_sub:      "PO {po}{vendor}: the order sheet total is ${total}{items}.",
  kg_items:    " for {n} items",
  kg_label:    "Dollars delivered — the invoice total, whole dollars (1 to {max})",
  kg_btn:      "Post kitchen produce",
  kg_bad:      "Type a whole number of dollars from 1 to {max} (no cents).",
  kg_busy:     "Finish the item on the screen first, then post the kitchen produce.",
  kg_nobin:    "The kitchen bin ({bin}) is not on the delivery list, so nothing can be posted here. Ask before you post.",
  kg_nobin0:   "The delivery list does not name a kitchen bin for this line, so nothing can be posted here. Ask before you post.",
  kg_c1_h:     "Post ${n} to the kitchen?",
  kg_c1_b:     "These dollars go to the kitchen ({bin}) and are expensed — nothing goes on a shelf.",
  kg_c1_yes:   "Yes, post ${n}",
  kg_c2_h:     "That is far from the order",
  kg_c2_b:     "The order was ${po}; you typed ${n} — {diff} {dir} ({pct}% of the order).",
  kg_c2_yes:   "Yes, ${n} is right",
  kg_dir_more: "more",
  kg_dir_less: "less",
  kg_back:     "Back",
  kg_done:     "Posted ${n} to the kitchen ({bin}) on PO {po}.",
  kg_posted:   "Posted ${n} to the kitchen ({bin}) — nothing more to enter for this line.",
  kg_use_card: "Use the Kitchen produce ($) card: this item is the kitchen's dollar line, not cases. Nothing was posted for this scan.",
  kg_line_hint:"Use the Kitchen produce ($) card — this line is dollars, received by typing the invoice total, never by scanning cases.",
};
for(const k of Object.keys(COPY_ADD)) if(!(k in RX.COPY)) RX.COPY[k] = COPY_ADD[k];

const KG = RX.kitchenGeneric = { ask: null };
/* ⛔ PM-4713 P3 fix 5: a line the pack marks `kitchen_generic` is received ONLY through this card. These two predicates are what every other
   flow asks: the scan / put-away path (rx-core `receivable`: a case count of it is never posted, the page says "Use the Kitchen produce ($)
   card"), the short / credit path (rx/short.js: no "We never got this"), the Delivery drawer (rx/po-drawer.js: the line says so). */
KG.isLine = (line) => !!(line && line.kitchen_generic && typeof line.kitchen_generic === "object");
KG.isSku = function(sku){
  try{
    const pk = RX.pack && RX.pack.data; if(!pk || !Array.isArray(pk.pos) || !sku) return false;
    for(const po of pk.pos) for(const l of (po.lines || [])) if(l && String(l.sku) === String(sku) && KG.isLine(l)) return true;
  }catch(_){}
  return false;
};
const fmt = (x) => String(Math.round(x * 100) / 100);

/* ───────────────────────── what the pack says ───────────────────────── */
function postedFor(po, sku){
  let n = 0;
  try{
    for(const v of (RX.intents && RX.intents.allPo ? RX.intents.allPo() : [])){
      const f = v.fields || {};
      if(f.Kind && f.Kind !== "intent") continue;
      if(f.State === "cancelled" || String(f.Sku) !== String(sku) || String(f.Po) !== String(po)) continue;
      n += +f.Units || 0;
    }
  }catch(_){}
  return n;
}
KG.lines = function(){
  const out = [], pk = RX.pack && RX.pack.data;
  if(!pk || !Array.isArray(pk.pos)) return out;
  for(const po of pk.pos){
    for(const l of (po.lines || [])){
      const g = l && l.kitchen_generic;
      if(!g || typeof g !== "object") continue;
      const dollars = +g.dollars;
      if(!(dollars > 0)) continue;
      const posted = postedFor(po.order_id, l.sku);
      if(!posted && l.open_units === 0) continue;                               // nothing left to receive and nothing posted from here: no card
      out.push({po, line: l, sku: l.sku, dollars, bin: g.bin || "", items: +g.items > 0 ? +g.items : 0, posted});
    }
  }
  return out;
};
KG.parse = function(text){
  const s = String(text == null ? "" : text).trim();
  if(!/^\d+$/.test(s)) return null;
  const n = parseInt(s, 10);
  return (n >= 1 && n <= MAXD) ? n : null;
};
KG.band = (n, dollars) => (n < 0.5 * dollars) ? "low" : (n > 1.5 * dollars) ? "high" : "ok";

/* ───────────────────────── the card ───────────────────────── */
const mount = () => {
  let el = $("rxKitGen"); if(el) return el;
  const anchor = $("promptArea"); if(!anchor || !anchor.parentNode) return null;
  el = document.createElement("div"); el.id = "rxKitGen"; el.className = "rx-kg"; el.hidden = true;
  anchor.parentNode.insertBefore(el, anchor);
  return el;
};
const binOk = (bin) => { try{ const b = bin && RX.pack.binInfo ? RX.pack.binInfo(bin) : null; return !!(b && b.active !== false); }catch(_){ return false; } };
function cardHtml(x){
  const head = `<div class="rx-h">${esc(t("kg_h"))}</div>`;
  const sub = `<div class="hint" style="display:block">${esc(t("kg_sub", {po: x.po.order_id, total: fmt(x.dollars),
      vendor: ((x.po.dropoff && x.po.dropoff.vendor_name) ? " · " + x.po.dropoff.vendor_name : ""), items: x.items ? t("kg_items", {n: x.items}) : ""}))}</div>`;
  if(x.posted > 0) return `<div class="rx-kg-card" data-po="${esc(x.po.order_id)}" data-state="posted">${head}${sub}<div class="rx-kg-done" role="status">${esc(t("kg_posted", {n: fmt(x.posted), bin: x.bin || ""}))}</div></div>`;
  if(!x.bin) return `<div class="rx-kg-card" data-po="${esc(x.po.order_id)}" data-state="nobin">${head}${sub}<div class="rx-kg-bad" role="alert">${esc(t("kg_nobin0"))}</div></div>`;
  if(!binOk(x.bin)) return `<div class="rx-kg-card" data-po="${esc(x.po.order_id)}" data-state="nobin">${head}${sub}<div class="rx-kg-bad" role="alert">${esc(t("kg_nobin", {bin: x.bin}))}</div></div>`;
  return `<div class="rx-kg-card" data-po="${esc(x.po.order_id)}" data-state="entry">${head}${sub}
    <label class="rx-kg-lab" for="rxKgN">${esc(t("kg_label", {max: MAXD}))}</label>
    <div class="rx-kg-row"><span class="rx-kg-cur" aria-hidden="true">$</span><input id="rxKgN" type="text" inputmode="numeric" autocomplete="off" value="${esc(String(Math.round(x.dollars)))}" data-po="${esc(x.po.order_id)}">
    <button type="button" class="rx-btn primary" data-act="kg-post" data-po="${esc(x.po.order_id)}">${esc(t("kg_btn"))}</button></div>
    <div class="rx-kg-err" id="rxKgErr" role="alert"></div></div>`;
}
KG.render = function(){
  const el = mount(); if(!el) return;
  let list = [];
  try{ list = RX.active() ? KG.lines() : []; }catch(_){ list = []; }
  if(!list.length){ if(!el.hidden){ el.hidden = true; el.innerHTML = ""; delete el.dataset.h; } return; }
  const html = list.map(cardHtml).join("");
  el.hidden = false;
  if(el.dataset.h !== html){ el.innerHTML = html; el.dataset.h = html; }       // unchanged html is never rewritten: a half-typed amount survives a refresh
};

/* ───────────────────────── the entry, the confirms, the post ───────────────────────── */
const cardOf = (po) => KG.lines().find(x => String(x.po.order_id) === String(po)) || null;
const pendingNow = () => { try{ return pending; }catch(_){ return null; } };
const showErr = (msg) => { const e = $("rxKgErr"); if(e) e.textContent = msg || ""; const i = $("rxKgN"); if(i) i.style.borderColor = msg ? "var(--stop)" : ""; };
const closePrompt = () => { const a = $("promptArea"); if(a) a.innerHTML = ""; };
const confirmCard = (title, body, yesAct, yesLabel) =>
  prompt_("stop", esc(title), esc(body),
    `<div class="rx-pa-btns"><button type="button" class="rx-btn primary" data-act="${yesAct}" data-primary>${esc(yesLabel)}</button>` +
    `<button type="button" class="rx-btn" data-act="kg-back" data-close="3">${esc(t("kg_back"))}</button></div>`);
const focusPrimary = () => setTimeout(() => { const b = document.querySelector("#promptArea [data-primary]"); if(b) b.focus(); }, 30);

RX.registerAct("kg-post", ({el}) => {
  const po = el.getAttribute("data-po"), x = cardOf(po); if(!x) return;
  const inp = $("rxKgN"), n = KG.parse(inp && inp.value);
  if(n == null){ showErr(t("kg_bad", {max: MAXD})); RX.sound && RX.sound("decide"); return; }
  if(pendingNow()){ showErr(t("kg_busy")); return; }
  showErr("");
  KG.ask = {po: String(po), sku: x.sku, n, bin: x.bin};
  confirmCard(t("kg_c1_h", {n}), t("kg_c1_b", {bin: x.bin}), "kg-yes", t("kg_c1_yes", {n}));
  focusPrimary();
});
RX.registerAct("kg-yes", () => {
  const a = KG.ask, x = a && cardOf(a.po); if(!a || !x) return;
  const band = KG.band(a.n, x.dollars);
  if(band === "ok"){ doPost(a, x); return; }
  const diff = fmt(Math.abs(a.n - x.dollars)), pct = Math.round(a.n / x.dollars * 100);
  confirmCard(t("kg_c2_h"), t("kg_c2_b", {po: fmt(x.dollars), n: a.n, diff: "$" + diff, dir: t(band === "high" ? "kg_dir_more" : "kg_dir_less"), pct}),
              "kg-yes2", t("kg_c2_yes", {n: a.n}));
  focusPrimary();
});
RX.registerAct("kg-yes2", () => { const a = KG.ask, x = a && cardOf(a.po); if(a && x) doPost(a, x); });
RX.registerAct("kg-back", () => { KG.ask = null; closePrompt(); });

function doPost(a, x){
  KG.ask = null; closePrompt();
  if(pendingNow()){ showErr(t("kg_busy")); return; }
  if(KG.parse(String(a.n)) == null || !a.bin || !binOk(a.bin) || x.posted > 0){ KG.render(); return; }      // re-checked at the tap: never posts a stale card
  let name = "Generic Produce - Kitchen Production", cls = "Refrigerated";
  try{ const s = RX.pack.data.skus && RX.pack.data.skus[a.sku]; if(s){ name = s.name || name; cls = s.cls || cls; } }catch(_){}
  try{ if(RX.po && RX.po.setPick) RX.po.setPick(a.sku, a.po); }catch(_){}                                    // the intent is pinned to THIS PO (PoPinned)
  const p = {upc: "", prod: {sku: a.sku, name, cls, pack: 1}, gtin: "", lot: "", best: null, noDate: true, source: "no_date_on_package",
             qty: a.n, qtyKind: "part", qtyShown: null,
             rx: {done: true, flow: (RX.flow && RX.flow()) || "direct",
                  fields: {bin: a.bin, binSource: "armed", state: "ready", workflow: "direct", recReasons: ["KITCHEN"],
                          overConfirmed: a.n > x.dollars,   /* PM-4713: the person typed and confirmed the invoice dollars — above the PO is NOT held OVER_UNCONFIRMED by the poster */ flash: t("kg_done", {n: a.n, bin: a.bin, po: a.po})}}};
  try{ pending = p; }catch(e){ showErr(t("kg_busy")); return; }
  commit();                                                                                                 // the page's own commit: Receipts row + RX.onCommit -> the intent
  KG.render();
}

/* redraw whenever what the card reads changes */
for(const ev of ["pack", "intents", "committed", "flow", "poster", "tick", "day"]) RX.on(ev, () => { KG.render(); });
RX.onBoot(() => { KG.render(); });
})();
