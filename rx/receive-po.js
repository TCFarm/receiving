/* receiving/rx/receive-po.js — PO awareness: which PO a case belongs to, the line counters, the case-quantity
   prefill and everything extra on the quantity card. OWNER: Procurement & Merchandising (hosted in ProductPipeline).

   ═══ THE RULES ═══
   • ⛔ SUPERSEDED 2026-11-02 (PM-2907, the PO picker below PO.matchFor): newest PO first + the crew's pick. Old text: a scan was matched to the OLDEST-DUE open PO that still has quantity left for that SKU
     (order_id as the tie-break); when every PO that carries the SKU is full, the oldest is used and the case reads
     "over" (never refused, never blocking); a SKU on no pack PO is "not on a PO" (Julia decides). The crew never
     sees a PO number except in the strip, the start card and the drawers.
   • COUNTERS = the pack's `received_units` (what Finale held when the pack was built) + the open PO's intents (this tablet
     AND the list read — today's AND every earlier day's for that PO since 2026-10-22, de-duplicated by IntentId) + this tablet's best-by-only rows that have no intent.
     ⛔ An intent the poster posted at/before `pack.built` is already inside the pack figure — it is skipped, or it
     would be counted twice. Cancelled and `fix` rows never count.
   • ⛔ Counts are ADVISORY. The poster re-derives everything from live Finale; the page never decides what posts.
   • CASE QUANTITY PRECEDENCE (MASTER-PLAN §9.9): learned_gtin > po_line > learned_upc > finale_std > kehe_uos >
     kehe_casepack; a number the operator entered earlier today (page `packs[sku]`) beats them all. The prefill is
     ALWAYS shown with its source and always confirmed — never silent.

   API (RX.po): pos() line(po,sku) counts(po,line) matchFor(p|sku) classify(p,qty) caseQty(p) lineStatus(po,line)
                summary() dueText(po) scannedUnits(poId,sku) */
(function(){
"use strict";
const RX = window.RX; if(!RX) return;
const PO = RX.po, t = RX.t;
const RANK = ["learned_gtin","po_line","learned_upc","finale_std","kehe_uos","kehe_casepack"];
const PKMAP = {g:"learned_gtin", learned_gtin:"learned_gtin", l:"learned_upc", learned_upc:"learned_upc",
               f:"finale_std", finale_std:"finale_std", u:"kehe_uos", kehe_uos:"kehe_uos", c:"kehe_casepack", kehe_casepack:"kehe_casepack"};
const pageRows = () => { try{ return rows; }catch(_){ return []; } };
const pageAudit = () => { try{ return isAudit(); }catch(_){ return false; } };
const num = (x) => (typeof x === "number" && isFinite(x)) ? x : (+x || 0);
/* today's intents ∪ every intent of the open pack POs (any day, any tablet — 2026-10-22); falls back to today's on an old intents.js */
const allIntents = () => (RX.intents.allPo ? RX.intents.allPo() : RX.intents.allToday());
/* ⭐ PM-3111 review (3), 2026-10-23: the PO a POSTED intent's units are really on is the poster's `FinPo` (it re-derives the PO from Finale,
   newest PO first since PM-2907); the intent's own `Po` is binding only when PoPinned. With one open PO they are the same. */
const poOfV = (v) => String(((v.fin && v.fin.FinState === "posted" && v.fin.FinPo) || (v.fields || {}).Po || ""));

PO.pos = function(){
  const d = RX.pack.data; if(!d) return [];
  return (d.pos || []).slice().sort((a, b) => String(a.eta || "9999").localeCompare(String(b.eta || "9999")) || String(a.order_id).localeCompare(String(b.order_id)));
};
PO.line = (po, sku) => ((po && po.lines) || []).find(l => l.sku === sku) || null;
const builtMs = () => { const d = RX.pack.data; const m = d && d.built ? Date.parse(d.built) : NaN; return isNaN(m) ? 0 : m; };

PO.scannedUnits = function(poId, sku){
  const built = builtMs(); let u = 0; const seen = new Set(); const shelves = [];
  /* ⭐ 2026-10-23: a cart record whose case is already put away (rx/problems.js P.dupIids) is not counted twice */
  const dups = (RX.problems && RX.problems.dupIids) ? RX.problems.dupIids() : new Set();
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind === "fix" || f.State === "cancelled" || f.Sku !== sku || poOfV(v) !== String(poId)) continue;
    if(dups.has(v.iid)) continue;
    if(v.fin && v.fin.FinState === "posted"){ const at = Date.parse(v.fin.FinAt); if(!isNaN(at) && at <= built) continue; }
    /* ⛔ review 2026-10-22 (5): a scan the poster will never post — practice, or a hold/refusal that tells the crew to receive it in the
       Finale app — is not scanned-and-coming: once the crew does that, the pack's received_units carries it and it would count twice
       (now that every day's scans of the PO are read). It is still listed as a problem. */
    /* ⭐ PM-3117 (2026-10-24): a scan whose Finale shipment was cancelled is `reversed` by the poster — not in Finale and not coming; a
       STALE hold is skipped by its CODE (the poster's new STALE wording no longer says "Finale app"); the old wording still skips */
    if(v.fin && (v.fin.FinState === "shadow" || v.fin.FinState === "reversed"
       || (v.fin.FinState === "held" && /^STALE:/.test(String(v.fin.FinReason || "")))
       || ((v.fin.FinState === "held" || v.fin.FinState === "refused") && /finale app/i.test(String(v.fin.FinReason || ""))))) continue;
    u += num(f.Units); seen.add(v.iid); if(f.Location) shelves.push(f.Location);
  }
  for(const r of pageRows()){
    if(r.audit || r.deleted || !r.prod || r.prod.sku !== sku || String(r._po || "") !== String(poId)) continue;
    if(r.rx && (r.rx.iid || (r.rx.fields && r.rx.fields.noIntent))) continue;
    if(r.units > 0) u += r.units;
  }
  return {units:u, shelves:[...new Set(shelves)]};
};
/* ⭐ 2026-10-22: units Finale ALREADY HAS for (PO, SKU) — the pack's received_units + intents POSTED after the pack was built. Never a
   staged / held / waiting scan. rx/problems.js uses it to see that a case still "on a cart" was received AGAIN by a later scan. */
PO.confirmed = function(poId, sku){
  const po = RX.pack.poById(poId), line = po && PO.line(po, sku); if(!line) return null;
  const built = builtMs(); let u = num(line.received_units);
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind === "fix" || f.State === "cancelled" || f.Sku !== sku || poOfV(v) !== String(poId)) continue;
    if(!(v.fin && v.fin.FinState === "posted")) continue;
    const at = Date.parse(v.fin.FinAt); if(!isNaN(at) && at <= built) continue;
    u += num(v.fin.FinUnitsPosted != null ? v.fin.FinUnitsPosted : f.Units);
  }
  return {units:u, ordered:num(line.ordered_units != null ? line.ordered_units : line.qty)};
};
/* ⭐ 2026-10-23 PM (Jack: "if they DO put away twice as many we want them to be prompted to confirm we actually got twice or extras … not
   have it hang up and cause delays"): putting a CART RECORD on a shelf asks at the shelf when it would take the line past what KeHE
   shipped (else what we ordered) — the same confirm the receive ladder has (overship), so nothing is left HELD for someone to find.
   Counted: what Finale has (PO.confirmed) + scans already placed and on their way (ready, not yet posted, or a cold-shelf hold that
   becomes a receipt once someone says yes) + `adding`. ⛔ A confirm, never a cap (hard boundary 6). -> {n, cap, basis, over} | null */
/* the limit the poster uses. ⭐ PM-3345 (Jack, 2026-10-29: "We should be expecting the information that's in the finale purchase
   order, which should be correct at that point"): the Finale PO line — KeHE's ship confirmation, out-of-stock emails and invoices
   already set it to what is coming. ⛔ Never KeHE's shipped FILE: an add-on order missing from it read "KeHE shipped 0" and every
   case of it was questioned (Spindrift, PO 2026102501). */
PO.capOf = function(poId, sku){
  const po = RX.pack.poById(poId), line = po && PO.line(po, sku); if(!line) return null;
  return {cap: num(line.ordered_units != null ? line.ordered_units : line.qty), basis: "ordered", known: true};
};
/* PM-3345: what KeHE's paperwork says it shipped, for the PO-facts line ONLY (information, never the expectation) — null = not known */
PO.shippedInfo = function(poId, sku){
  const po = RX.pack.poById(poId), line = po && PO.line(po, sku); if(!line) return null;
  const sh = line.shipped_units; return (typeof sh === "number" && isFinite(sh)) ? sh : null;
};
PO.putCheck = function(poId, sku, adding){
  const cp = PO.capOf(poId, sku); if(!cp) return null;
  const cf = PO.confirmed(poId, sku); if(!cf) return null;
  const cap = cp.cap, known = cp.known;
  if(!(cap > 0) && !known) return null;
  let coming = 0;
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind === "fix" || f.State !== "ready" || f.Sku !== sku || String(f.Po || "") !== String(poId)) continue;
    const fs = (v.fin && v.fin.FinState) || "";
    if(fs === "" || fs === "posting" || fs === "uncertain" || (fs === "held" && /^TEMP_UNCONFIRMED/.test(String(v.fin.FinReason || "")))) coming += num(f.Units);
  }
  const n = num(cf.units) + coming + num(adding);
  return {n, have: num(cf.units) + coming, cap, basis: "ordered", over: n > cap};          // PM-3345: the PO line
};
PO.counts = function(po, line){
  const ordered = num(line.ordered_units != null ? line.ordered_units : line.qty);
  const pack = num(line.received_units);
  const sc = PO.scannedUnits(po.order_id, line.sku);
  const total = pack + sc.units;
  return {ordered, pack, scanned:sc.units, total, left:ordered - total, shelves:sc.shelves};
};
/* ⭐ PM-2907 / THE PO PICKER (Jack 2026-11-02: "they should be able to select what PO they are working on" · "do auto + switch, but flag
   for the user if you are selecting an older PO than the most recent one for that vendor"). Supersedes "NO PO PICKER" above.
   • AUTO = the NEWEST-due pack PO that carries the SKU (eta desc, order_id desc). A full line stays on that PO ("over") — ⛔ never
     spills onto an older PO's open line (the 2026-10-20 failure: an old open line took Tuesday's cases).
   • SWITCH = the crew picks another pack PO that carries the SKU; remembered for that SKU on this tablet for the day.
   • OLDER = the chosen PO is due before the vendor's newest PO in the pack ⇒ the card shows an amber warning.
   • The intent carries Po + PoPinned (rx/intents.js) and lib/receiving_post.py books it ONLY on that PO — the same rule both sides. */
const PICK_KEY = "rx_popick_v1";
/* a blank eta sorts NEWEST — the poster ranks a PO with no receive date as "9999" too (review 2026-11-02) */
const etaKey = (po) => String((po && po.eta) || "9999");
const newestFirst = (a, b) => etaKey(b.po).localeCompare(etaKey(a.po)) || String(b.po.order_id).localeCompare(String(a.po.order_id));
function picks(){
  try{ const j = JSON.parse(localStorage.getItem(PICK_KEY) || "null"); if(j && j.day === RX.today() && j.picks && typeof j.picks === "object") return j.picks; }catch(_){}
  return {};
}
PO.pickOf = (sku) => { const v = picks()[sku]; return v ? String(v) : ""; };
PO.setPick = function(sku, oid){
  const m = picks(); if(oid) m[sku] = String(oid); else delete m[sku];
  try{ localStorage.setItem(PICK_KEY, JSON.stringify({day: RX.today(), picks: m})); }catch(_){}
};
PO.cands = (sku) => RX.pack.poLinesBySku(sku).slice().sort(newestFirst);
PO.newest = function(){
  const all = PO.pos(); if(!all.length) return null;
  return all.slice().sort((a, b) => etaKey(b).localeCompare(etaKey(a)) || String(b.order_id).localeCompare(String(a.order_id)))[0];
};
const olderThanNewest = (po) => { const n = PO.newest(); return !!(n && po && String(n.order_id) !== String(po.order_id)
  && (etaKey(po) < etaKey(n) || (etaKey(po) === etaKey(n) && String(po.order_id) < String(n.order_id)))); };
const orderedOf = (line) => num(line && (line.ordered_units != null ? line.ordered_units : line.qty));
PO.matchFor = function(p){
  const sku = typeof p === "string" ? p : (p && p.prod && p.prod.sku);
  if(!RX.pack.data || !sku || String(sku).startsWith("!")) return null;
  const cands = PO.cands(sku);
  if(!cands.length) return {po:null, line:null, left:0, status:"notpo", counts:null, cands:[]};
  const want = PO.pickOf(sku);
  let pickC = want ? cands.find(c => String(c.po.order_id) === want) : null;       // a pick of a PO no longer in the pack is ignored
  /* ⛔ review (2026-11-02): a pick made for a LATE case must not catch this week's cases once its line is full — then auto again */
  /* PM-5287 bug 1: an ACTIVE direct-supplier pick keeps its extra cases on that supplier's PO (over-receipt), never another supplier's PO */
  const directPick = !!(pickC && RX.direct && RX.direct.poById && RX.direct.poById(pickC.po.order_id));
  if(pickC && !directPick && PO.counts(pickC.po, pickC.line).left <= 0 && cands.some(x => x !== pickC && PO.counts(x.po, x.line).left > 0)) pickC = null;
  /* a line KeHE zeroed (out of stock) does not take the auto pick while another PO still expects the item — the poster agrees */
  const auto = cands.find(x => orderedOf(x.line) > 0) || cands[0];
  const c = pickC || auto;
  const k = PO.counts(c.po, c.line);
  return {po:c.po, line:c.line, left:k.left, status: k.left > 0 ? "ok" : "over", counts:k, cands, picked: !!pickC, older: olderThanNewest(c.po)};
};
/* the PO the case goes to, on every card that names it: "PO x · due Tue" [Change PO] + the amber older-order warning */
PO.chipHtml = function(p){
  try{
    const m = PO.matchFor(p); if(!m || !m.po) return "";
    const po = m.po, esc = RX.esc;
    let h = `<span id="rxPoChip" class="rx-pochip" data-po="${esc(String(po.order_id))}" style="display:block;margin:4px 0 0">` +
            `<strong class="num">${esc(t("po_chip", {po: po.order_id, due: PO.dueText(po) || po.eta || ""}))}</strong>` +
            (m.picked ? ` <span class="hint" style="display:inline">(${esc(t("po_picked"))})</span>` : "") +
            (m.cands.length > 1 ? ` <button type="button" class="rx-chipbtn" data-act="po-change" style="margin-left:8px">${esc(t("po_change"))}</button>` : "");
    if(m.older){ const n = PO.newest(), only = m.cands.length === 1;
      h += `<span class="rx-poolder" role="alert" style="display:block;margin-top:6px;padding:7px 10px;border-left:5px solid var(--wait);background:var(--card)">` +
           `⚠ ${esc(t(only ? "po_older_only" : "po_older", {po: po.order_id, newest: n ? n.order_id : ""}))}${RX.refreshJob ? RX.refreshJob.ageHtml({button: false}) : ""}</span>`; }
    return h + `</span>`;
  }catch(_){ return ""; }
};
const pendingP = () => { try{ return pending; }catch(_){ return null; } };
RX.registerAct("po-change", () => {
  const p = pendingP(), el = document.getElementById("rxPoChip"); if(!p || !el) return;
  const m = PO.matchFor(p); if(!m || !m.po) return;
  const rows = m.cands.map((c, i) => { const k = PO.counts(c.po, c.line), upc = upcOf(c.line), cases = upc > 0;
    const left = fmt(Math.max(0, cases ? k.left / upc : k.left));
    return `<button type="button" class="rx-btn${String(c.po.order_id) === String(m.po.order_id) ? " primary" : ""}" data-act="po-pick" data-po="${RX.esc(String(c.po.order_id))}" style="display:block;margin:6px 0;text-align:left">` +
      RX.esc(t("po_pick_row", {po: c.po.order_id, due: PO.dueText(c.po) || c.po.eta || "", left, unit: cases ? "cases" : "units"})) +
      (PO.newest() && String(PO.newest().order_id) === String(c.po.order_id) ? ` · <strong>${RX.esc(t("po_pick_newest"))}</strong>`
        : (i === 0 ? ` · <strong>${RX.esc(t("po_pick_newest_item"))}</strong>` : "")) + `</button>`; }).join("");
  el.innerHTML = `<strong>${RX.esc(t("po_pick_title"))}</strong>${rows}` +
    `<button type="button" class="rx-btn" id="rxPoKeep" data-act="po-pick" data-po="${RX.esc(String(m.po.order_id))}" data-close="1">${RX.esc(t("po_pick_cancel", {po: m.po.order_id}))}</button>`;
  setTimeout(() => { const k = document.getElementById("rxPoKeep"); if(k) k.focus(); }, 20);    // ⛔ review: focus never drops to the body
  return "stop";
});
/* PM-5287 bug 2b: a PO switch at the quantity step re-runs askQty's prefill, so the box and p.qtyShown carry the NEW PO's case size
   (the same dflt0 askQty uses). A number the crew typed themselves is kept. */
function reprefillQty(p){
  const q = document.getElementById("qty"), old = p.qtyShown;
  const loose = typeof isAudit === "function" && isAudit() && COUNT === "units";
  const pk = packFor(p.prod.sku, p.prod.pack);
  const v = RX.prefill(p, loose ? 1 : (pk > 0 ? pk : null));
  if(q && (q.value === "" || +q.value === +old)) q.value = v == null ? "" : String(v);
}
RX.registerAct("po-pick", ({el}) => {
  const p = pendingP();
  if(!p || !el){ if(el && RX.direct && RX.direct.clearUnless) RX.direct.clearUnless(el.getAttribute("data-po") || ""); return; }   /* PM-5287 P4 MAJOR 5: a non-direct pick ends direct scanning */
  const oid = el.getAttribute("data-po") || "", sku = p.prod.sku;
  const cands = PO.cands(sku);
  if(!cands.some(c => String(c.po.order_id) === oid)) return;               // ⛔ only a pack PO that carries this SKU
  const before = ((PO.matchFor(p) || {}).po || {}).order_id;                // the PO the card shows BEFORE the switch (a direct one is still active here)
  /* PM-5287 bug 2a: the direct supplier is cleared only now, after `before`, and before the new PO is worked out. Clearing it earlier made
     `before` already the KeHE PO, and an active direct PO keeps winning PO.pickOf, so `changed` read false and the recount was skipped. */
  if(RX.direct && RX.direct.clearUnless) RX.direct.clearUnless(oid);
  PO.setPick(sku, "");
  const auto = ((PO.matchFor(p) || {}).po || {}).order_id;
  if(String(auto) !== oid) PO.setPick(sku, oid);                            // the PO auto would choose anyway = back to auto
  RX.sound("decide");
  const changed = String(before) !== String(((PO.matchFor(p) || {}).po || {}).order_id);
  /* put-away card: a real change re-asks the count against the new PO; "Keep" / Escape (no change) only closes the chooser (review) */
  if(RX.state.step && changed){ RX.backToQty(); return "stop"; }
  if(document.getElementById("qty")){ reprefillQty(p); refreshQtyCard(); setTimeout(() => { const q = document.getElementById("qty"); if(q) q.focus(); }, 20); return "stop"; }
  const pr = document.getElementById("rxProgress"), chip = document.getElementById("rxPoChip");
  const h = PO.progressHtml(p), tmp = document.createElement("span"); tmp.innerHTML = h;
  if(pr && tmp.firstChild) pr.replaceWith(tmp.firstChild); else if(chip){ const c2 = document.createElement("span"); c2.innerHTML = PO.chipHtml(p); if(c2.firstChild) chip.replaceWith(c2.firstChild); }
  return "stop";
});
const upcOf = (line) => num(line && line.units_per_case) > 0 ? num(line.units_per_case) : 0;
const fmt = (x) => String(Math.round(x * 100) / 100);
/* ⭐ 2026-11-05 (real PO 2026110101): units of (PO, SKU) that are STAGED on a cart — counted by PO.counts as scanned in, but NOT in Finale
   yet. The quantity card says so, or "2 of 1 cases — 1 more than ordered" reads as "already received" about a case nobody has put away. */
PO.cartUnits = function(poId, sku){
  const dups = (RX.problems && RX.problems.dupIids) ? RX.problems.dupIids() : new Set(); let u = 0;
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind === "fix" || f.State !== "staged" || f.Sku !== sku || String(f.Po || "") !== String(poId) || (v.fin && v.fin.FinState) || dups.has(v.iid)) continue;
    u += num(f.Units);
  }
  return u;
};
if(!("on_cart_note" in RX.COPY)) RX.COPY.on_cart_note = "{k} of that is already on a cart (staged, not in Finale yet). If this is that case, the next question lets you say so.";
PO.classify = function(p, qty){
  const m = PO.matchFor(p); if(!m) return null;
  if(m.status === "notpo") return {status:"notpo", match:m};
  const c = m.counts, upc = upcOf(m.line), after = c.total + num(qty);
  const cases = upc > 0;
  const k = cases ? after / upc : after, n = cases ? c.ordered / upc : c.ordered;
  const status = after > c.ordered ? "over" : (after === c.ordered ? "complete" : "ok");
  return {status, k:fmt(k), n:fmt(n), unit:cases ? "cases" : "units", over:fmt(k - n), match:m};
};
/* ⭐ PM-3297 (Jack, 2026-10-28: "how many cases / qty of that item is expected in total and how many have been received already?"):
   the line's progress BEFORE this case, for the date screen and the best-by-only quantity card. Same counts as PO.classify — never a
   second way of counting. Not on a pack PO, or no pack ⇒ "" (nothing shown; the put-away flows say "not on a PO" themselves). */
PO.progressHtml = function(p){
  try{
    if(!RX.active()) return "";
    const m = PO.matchFor(p); if(!m || m.status === "notpo" || !m.line) return "";
    const c = m.counts, upc = upcOf(m.line), cases = upc > 0, unit = cases ? "cases" : "units";
    const q = (x) => fmt(cases ? x / upc : x);
    const left = c.ordered - c.total;
    const tail = left > 0 ? t("prog_left", {l:q(left), unit}) : (left === 0 ? t("prog_done") : t("prog_over", {o:q(-left), unit}));
    const col = left > 0 ? "var(--line)" : (left === 0 ? "var(--go)" : "var(--wait)");
    const two = PO.chipHtml(p);
    return `<span id="rxProgress" class="rx-progress" data-left="${RX.esc(String(left))}" style="display:block;margin:0 0 9px;padding:8px 12px;border-left:5px solid ${col};background:var(--card);font-size:14px">`
      + `${RX.esc(t("prog", {k:q(c.total), n:q(c.ordered), unit}))} — <strong>${RX.esc(tail)}</strong>${two}</span>`;
  }catch(_){ return ""; }
};
PO.caseQty = function(p){
  const sku = p.prod.sku, found = {};
  let sess = 0; try{ sess = packs[sku]; }catch(_){}
  if(sess > 0) return {value:sess, basis:"session"};
  const cat = (p.gtin && CATALOG[p.gtin]) || p.prod || {};
  if(num(cat.pack) > 0) found[PKMAP[cat.pk] || "kehe_casepack"] = num(cat.pack);
  const info = RX.pack.skuInfo(sku);
  /* ⭐ PM-4637 (2026-11-30): for finale_std the LIST's value wins — the pack reads Finale's Std packing live from the PO on every build
     and every Refresh press, while the catalog's comes from a product report up to 24 h old, so a case pack corrected in Finale
     never showed. Other bases keep the catalog's (its learned_gtin is keyed by the scanned case code, the list's only by SKU). */
  if(info && info.case_qty && num(info.case_qty.value) > 0 && RANK.indexOf(info.case_qty.basis) >= 0
     && (!(info.case_qty.basis in found) || info.case_qty.basis === "finale_std")) found[info.case_qty.basis] = num(info.case_qty.value);
  const m = PO.matchFor(p);
  if(m && m.line && upcOf(m.line) > 0 && !found.po_line) found.po_line = upcOf(m.line);
  for(const b of RANK) if(found[b] > 0) return {value:found[b], basis:b};
  return null;
};
const basisText = (b) => ({session:t("qty_session"), po_line:t("qty_from_po"), learned_gtin:t("qty_learned"), learned_upc:t("qty_learned"),
  finale_std:t("qty_finale"), kehe_uos:t("qty_kehe"), kehe_casepack:t("qty_kehe"), gs1_ai:t("qty_gs1")}[b] || "");

PO.dueText = function(po){
  const today = RX.today(); if(!po.eta) return "";
  const diff = Math.round((Date.parse(po.eta+"T00:00:00") - Date.parse(today+"T00:00:00")) / 86400000);
  if(diff === 0) return t("due_today");
  if(diff === 1) return t("due_tomorrow");
  const dow = new Date(po.eta+"T00:00:00").toLocaleDateString(undefined, {weekday:"short"});
  return diff < 0 ? t("due_late", {dow}) : "due "+dow;
};
PO.lineStatus = function(po, line){
  const c = PO.counts(po, line), upc = upcOf(line);
  let state = c.total <= 0 ? "notstarted" : (c.total < c.ordered ? "partial" : (c.total === c.ordered ? "done" : "over"));
  /* ⭐ 2026-10-22: problems come from ONE map (rx/problems.js): `problems` = scans that need the CREW (staged, held, refused…),
     `buyer` = scans only the buyer can clear. A cancelled scan is listed (struck through) but is never a problem. */
  let problems = 0, buyer = 0, staged = 0; const scans = [];
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind === "fix" || f.Sku !== line.sku || String(f.Po || "") !== String(po.order_id)) continue;
    const fs = v.fin && v.fin.FinState;
    const pb = RX.problems ? RX.problems.of(v) : null;
    if(pb && pb.owner === "crew"){ problems++; if(pb.kind === "staged") staged++; }
    else if(pb && pb.owner === "buyer") buyer++;
    scans.push({iid:v.iid, v, pb, units:num(f.Units), bin:f.Location || "", at:f.ScanAt || "", op:f.Operator || "", bb:f.BestBy || "", fin:fs || "", state:f.State || ""});
  }
  scans.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const cases = upc > 0;
  /* ⭐ 2026-10-23 (rx/short.js): a line whose missing units the crew recorded as SHORT is finished for the crew — state "short" */
  let st = state;
  if((st === "notstarted" || st === "partial") && RX.short){ const L = RX.short.line(po, line); if(L && L.missing > 0 && L.open <= 0) st = "short"; }
  state = st;
  return Object.assign({state, problems, buyer, staged, scans, unit:cases ? "cases" : "units",
    k:fmt(cases ? c.total / upc : c.total), n:fmt(cases ? c.ordered / upc : c.ordered)}, c);
};
PO.summary = function(){
  return PO.pos().map(po => {
    const ls = (po.lines || []).map(l => PO.lineStatus(po, l));
    /* ⛔ 2026-10-22: a line is DONE only when nothing on it still needs the crew — a case on a cart or a held scan is counted as
       scanned but is not in Finale, and "95%" with nothing to act on is what the crew could not read */
    const done = ls.filter(x => (x.state === "done" || x.state === "over" || x.state === "short") && !x.problems).length;
    const crew = ls.reduce((a, x) => a + x.problems, 0), staged = ls.reduce((a, x) => a + x.staged, 0), buyer = ls.reduce((a, x) => a + x.buyer, 0);
    return {po, lines:ls.length, done, left:ls.length - done, due:PO.dueText(po), statuses:ls, crew, staged, buyer};
  })
  /* ⭐ 2026-11-25 (Julia, PO 2026111501 named in the header while 2026112201 was this week's): NEWEST open PO FIRST. ⛔ PO.pos() itself stays
     oldest-first (PO.cands / matchFor / short.js sort for themselves); only this list — the header, the start card, the drawer — is newest-first. */
  .sort((a, b) => etaKey(b.po).localeCompare(etaKey(a.po)) || String(b.po.order_id).localeCompare(String(a.po.order_id)));
};
/* the newest PO still has a line nobody has received or staged ⇒ the staged list must NOT take over the screen (the crew chooses) */
PO.newestHasUnstaged = function(){
  const s = PO.summary()[0]; if(!s) return false;
  return s.statuses.some(x => (x.state === "notstarted" || x.state === "partial") && !(x.staged > 0));
};

/* ───────────────────────── the over-shipment confirm (round 3, Jack 2026-10-19) ─────────────────────────
   Before the shelf / stage step, when the units received for this SKU on its matched PO — what Finale held when the pack was built
   + every intent today (all tablets, the list read) + this tablet's unsent ones (all inside PO.counts) + THIS case — would be MORE
   than the Finale PO line expects (PM-3345: the PO, never KeHE's shipped file), the crew is asked once: "You've now received {n}
   of {item}. The purchase order expects {m}. Is {n} right?"
   [Yes, {n} is right] (primary; the intent carries OverConfirmed = true) · [Fix the count] (back to the quantity, nothing recorded).
   ⛔ A CONFIRM, never a cap (hard boundary 6: no hard-coded maximums) and ⛔ never in Best-by-only (that flow runs no steps).
   ⛔ Not for a SKU that is on no PO (there is nothing to exceed). Enter = the primary; a stray scan is refused (the page's
   "finish this item first — scan NOT recorded"). */
PO.overCap = function(p, qty){
  const m = PO.matchFor(p); if(!m || !m.po || !m.line || !m.counts) return null;
  const c = m.counts;
  /* ⭐ 2026-11-25 (Jack): the limit is the LOWER of what KeHE shipped and what we ordered when both are known (before: the PO line only).
     ⛔ A shipped quantity of 0 / missing is "not known", never "KeHE shipped 0" (an add-on order absent from the file read 0 once —
     Spindrift, PO 2026102501) — so only a shipped number above 0 can lower the cap. */
  const ordered = num(c.ordered), sh = PO.shippedInfo(m.po.order_id, m.line.sku);
  /* "KeHE shipped {m}" is only said when KeHE's number IS the limit (shipped <= ordered); when we ordered fewer than KeHE shipped, the limit is what we ordered */
  const shippedKnown = typeof sh === "number" && sh > 0 && (!(ordered > 0) || sh <= ordered);
  const cap = shippedKnown ? sh : ordered;
  if(!(cap > 0)) return null;
  const n = c.total + num(qty);
  return {n, cap, basis: "ordered", shippedKnown, prior: c.total, over: n > cap, match: m};   // `basis` stays "ordered": the cart put-away card's old copy reads it
};
RX.registerStep("overship", {
  keepScan: false,
  applies(ctx){
    if(ctx.fields && ctx.fields.overConfirmed) return false;
    const p = ctx.p, q = num(p.qty); if(!(q > 0)) return false;
    const o = PO.overCap(p, q); p.rx.over = o;
    return !!(o && o.over);
  },
  start(ctx){
    const o = ctx.p.rx.over || PO.overCap(ctx.p, num(ctx.p.qty)); if(!o){ ctx.done({}); return; }
    /* ⭐ PM-4236 (Jack 2026-11-17): units already received OUTSIDE the tablet (the Finale app) on this line ⇒ ask "total, or more?" */
    const N = outsideOf(o.match);
    if(N > 0){
      const key = String(o.match.po.order_id) + "|" + ctx.p.prod.sku;
      /* asked once per line: a case after a "more" answer (any tablet, read from the intents) is another case; after "total" it asks again */
      if(answeredMore(o.match.po.order_id, ctx.p.prod.sku)){ ctx.done({overConfirmed: true, countBasis: "more", outsideSeen: N}); return; }
      const T = o.n - N, q = num(ctx.p.qty);
      ctx.p.rx.ask = {N, T, prior: T - q, key, item: ctx.p.prod.name};
      askTotalOrMore(ctx);
      return;
    }
    const q = num(ctx.p.qty);
    ctx.p.rx.ovc = {o, prior: o.prior, q, N, typed: ""};
    askCount(ctx);
  },
  onScan(){ return false; },
});
const overCtx = () => { const s = RX.state.step; return s && s.name === "overship" ? s.ctx : null; };
/* ⭐ 2026-11-25 (Jack): the count card. The crew types the TOTAL for the PO line (units, everything already counted included); the case in
   hand becomes (total − what was already counted before it). Below the limit ⇒ saved with a shortage line; equal ⇒ saved, no flag; above ⇒ a
   second confirm, and a Yes records it as OverConfirmed (the intents field; ⛔ no notification here — Jack: purchasing is not told on the spot).
   Total lower than what is ALREADY counted before this case (those scans are posted / on their way) ⇒ nothing is recorded for this case and
   the card says to fix the earlier scans in History (a negative is never posted — the same stance as the "overout" flow's overtot_none). */
const ovcOf = () => { const c = overCtx(); return c && c.p && c.p.rx && c.p.rx.ovc ? c : null; };
function askCount(ctx, msg){
  const v = ctx.p.rx.ovc, o = v.o, esc = RX.esc, sh = o.shippedKnown, n = fmt(o.n), m = fmt(o.cap), upc = upcOf(o.match.line);
  const body = `<span class="rx-pa-sub"><strong>${esc(ctx.p.prod.name)}</strong></span>` +
    `<span class="rx-pa-sub" data-ovc-line>${esc(t(sh ? "overcount_line" : "overcount_line_ordered", {n, m}))}</span>` +
    `<span class="rx-pa-sub">${esc(t("overcount_prompt"))}</span>` +
    `<label for="rxOverCount" class="rx-pa-sub" style="display:block;margin-top:8px">${esc(t("overcount_label"))}</label>` +
    `<input id="rxOverCount" type="number" inputmode="numeric" min="0" step="1" value="${esc(v.typed)}" autocomplete="off" style="font-size:22px;padding:10px;width:9em">` +
    (upc > 0 ? ` <span class="hint" data-ovc-case>${esc(t("overcount_case", {k: fmt(upc)}))}</span>` : "") +
    `<div id="rxOverMsg" role="status" class="hint${msg ? " rx-red" : ""}" style="min-height:1.2em">${esc(msg || "")}</div>` +
    (v.N === null ? `<div class="hint" data-outside-unknown>${esc(t("overship_unknown"))}</div>` : "") + PO.chipHtml(ctx.p) +
    `<div class="rx-pa-btns" style="margin-top:6px"><button type="button" class="rx-link" style="min-height:48px" data-act="over-fix" data-close="3">${esc(t("overcount_qty"))}</button></div>`;
  prompt_("stop", esc(t(sh ? "overcount_title" : "overcount_title_ordered")), body,
    `<div class="rx-pa-btns"><button type="button" class="rx-btn" data-act="over-undo">${esc(t("overcount_undo"))}</button>` +
    `<button type="button" class="rx-btn primary" data-act="over-save" data-primary disabled>${esc(t("overcount_save"))}</button></div>`);
  RX.sound("decide");
  setTimeout(() => {
    const i = document.getElementById("rxOverCount"); if(!i) return;
    const sync = () => { const b = document.querySelector('[data-act="over-save"]'); if(b) b.disabled = !/^\s*\d+\s*$/.test(i.value); };
    i.addEventListener("input", sync); sync(); i.focus();
    /* a hand scanner fired into this box types a barcode at scanner speed and ends in Enter — it is not a total */
    let run = null;
    i.addEventListener("keydown", (e) => {
      const now = performance.now(), printable = typeof e.key === "string" && e.key.length === 1;
      if(printable){ run = (run && now - run.last <= 40) ? {n: run.n + 1, last: now} : {n: 1, last: now}; return; }
      if(e.key !== "Enter"){ run = null; return; }
      e.preventDefault(); e.stopPropagation();
      if(run && run.n >= 5 && now - run.last <= 150){
        run = null; i.value = ""; sync();
        const mm = document.getElementById("rxOverMsg"); if(mm){ mm.textContent = t("overcount_scan"); mm.className = "hint rx-red"; }
        return;
      }
      run = null;
      if(!/^\s*\d+\s*$/.test(i.value)) return;                // Enter on an empty box does nothing
      const b = document.querySelector('[data-act="over-save"]'); if(b && !b.disabled) b.click();
    });
  }, 30);
}
/* the case in hand becomes `units` (the shelf step and the intent both read p.qty) */
function applyCaseUnits(ctx, units){
  const p = ctx.p; if(p.rx.askOrig == null) p.rx.askOrig = p.qty;
  if(units !== num(p.qty)){ p.qty = units; p.qtyKind = "part"; }
}
RX.registerAct("over-undo", () => {                           // the case that tipped it over is dropped; nothing recorded
  const c = ovcOf(); if(!c) return;
  try{ closePromptDefault("over-undo"); }catch(e){ try{ RX.abandon(); }catch(_){} }
});
RX.registerAct("over-save", () => {
  const c = ovcOf(); if(!c) return; const v = c.p.rx.ovc, o = v.o;
  const el = document.getElementById("rxOverCount"), raw = ((el && el.value) || "").trim();
  if(!/^\d+$/.test(raw)){ const mm = document.getElementById("rxOverMsg"); if(mm){ mm.textContent = t("overcount_bad"); mm.className = "hint rx-red"; } return; }
  const T = Number(raw); v.typed = raw; v.T = T;
  const units = T - v.prior;
  if(units <= 0){ c.cancel({flash: t("overcount_none", {prior: fmt(v.prior)})}); return; }
  if(T > o.cap){ askRecord(c); return; }
  applyCaseUnits(c, units);
  if(T < o.cap){ try{ pageToast(t(o.shippedKnown ? "overcount_short" : "overcount_short_ordered", {x: fmt(o.cap - T)})); }catch(_){} }
  c.done({});
});
function askRecord(ctx){
  const v = ctx.p.rx.ovc, o = v.o, esc = RX.esc, T = fmt(v.T), x = fmt(v.T - o.cap);
  prompt_("stop", esc(t("overcount_rec_title", {T})),
    `<span class="rx-pa-sub" data-ovc-rec>${esc(t(o.shippedKnown ? "overcount_rec" : "overcount_rec_ordered", {T, x}))}</span>`,
    `<div class="rx-pa-btns"><button type="button" class="rx-btn" data-act="over-recount" data-close="3">${esc(t("overcount_recount"))}</button>` +
    `<button type="button" class="rx-btn primary" data-act="over-rec-yes" data-primary>${esc(t("overcount_rec_yes", {T}))}</button></div>`);
  RX.sound("decide");
  setTimeout(() => { const b = document.querySelector("#promptArea [data-primary]"); if(b) b.focus(); }, 30);
}
RX.registerAct("over-recount", () => { const c = ovcOf(); if(c) askCount(c); });
RX.registerAct("over-rec-yes", () => {
  const c = ovcOf(); if(!c) return; const v = c.p.rx.ovc;
  applyCaseUnits(c, v.T - v.prior);
  c.done({overConfirmed: true});
});
RX.registerAct("over-fix", () => { if(overCtx()) RX.backToQty(); });

/* ───────────────────────── PM-4236: "N were already received in Finale — total, or more?" ─────────────────────────
   Jack, 2026-11-17: "There were already 4 received in finale. Which do you mean, 12 or 16 in total? … take their answer as they describe
   it". The pack's `outside_units` = Finale received − the poster's own receipts (lib/receiving_pack.py). T = what the tablet counts on this
   line (with this case), prior = T − this case. An answer becomes the units to post: total Tot ⇒ Tot − N − prior; "more" ⇒ this case.
   ⛔ A total below N + prior cannot be (Finale already holds more) — it is explained and corrected, never silently refused (Jack, answer 3).
   The poster posts these units only while Finale still shows N outside the tablet (lib/receiving_post.py, CountBasis). */
/* review 2026-11-17 #2/#3: the memory is the INTENTS themselves (this tablet's and every other tablet's), never a tablet-local note that
   survives a "Back to the count" — an intent of this PO line that answered "more" means later cases are more cases */
function answeredMore(po, sku){
  for(const v of allIntents()){
    const f = v.fields || {};
    if(f.Kind !== "intent" || f.Sku !== sku || String(f.Po || "") !== String(po)) continue;
    if(f.State === "cancelled" || f.State === "skipped") continue;
    if(v.fin && (v.fin.FinState === "held" || v.fin.FinState === "refused")) continue;   // review #2: a held answer is asked again
    if(f.CountBasis === "more") return true;
  }
  return false;
}
/* review #2: "Back to the count" after an answer shows the number the crew COUNTED, not the units worked out from it */
const _backToQty = RX.backToQty;
RX.backToQty = function(){
  try{ const p = pending; if(p && p.rx && p.rx.askOrig != null){ p.qty = p.rx.askOrig; delete p.rx.askOrig; } if(p && p.rx) delete p.rx.ask; }catch(_){}
  return _backToQty.apply(this, arguments);
};
const outsideOf = (m) => (m && m.line && typeof m.line.outside_units === "number" && isFinite(m.line.outside_units)) ? Math.max(0, m.line.outside_units) : null;
const askOf = () => { const c = overCtx(); return c && c.p && c.p.rx && c.p.rx.ask ? c : null; };
function askTotalOrMore(ctx){
  const a = ctx.p.rx.ask, T = fmt(a.T), all = fmt(a.T + a.N), n = fmt(a.N);
  prompt_("stop", RX.esc(t(a.N === 1 ? "overout_title1" : "overout_title", {n, item: a.item})),
    `<span class="rx-pa-sub">${RX.esc(t("overout_body", {t: T, all}))}</span>` + PO.chipHtml(ctx.p),
    `<div class="rx-pa-btns"><button type="button" class="rx-btn primary" data-act="over-total" data-primary>${RX.esc(t("overout_total", {t: T}))}</button>` +
    `<button type="button" class="rx-btn primary" data-act="over-more">${RX.esc(t("overout_more", {t: T, all}))}</button></div>` +
    `<div class="rx-pa-btns"><button type="button" class="rx-btn" data-act="over-other">${RX.esc(t("overout_other"))}</button>` +
    `<button type="button" class="rx-btn" data-act="over-fix" data-close="3">${RX.esc(t("overship_fix"))}</button></div>`);
  RX.sound("decide");
  setTimeout(() => { const b = document.querySelector("#promptArea [data-primary]"); if(b) b.focus(); }, 30);
}
function askTotal(ctx, lead){
  const a = ctx.p.rx.ask, n = fmt(a.N), esc = RX.esc;
  const prior = a.prior > 0 ? t("overtot_prior", {p: fmt(a.prior)}) : "";
  a.bigOk = null;
  prompt_("stop", esc(t("overtot_title")),
    (lead ? `<div class="rx-note rx-amber" role="alert">${esc(lead)}</div>` : "") +
    `<span class="rx-pa-sub">${esc(t(a.N === 1 ? "overtot_body1" : "overtot_body", {n, item: a.item, prior}))}</span>` +
    `<label for="rxOverTotal" class="rx-pa-sub" style="display:block;margin-top:8px">${esc(t("overtot_label"))}</label>` +
    `<input id="rxOverTotal" type="number" inputmode="numeric" min="0" step="1" value="${esc(fmt(a.T + a.N))}" style="font-size:22px;padding:10px;width:9em">` +
    `<div id="rxOverMsg" role="status" class="hint" style="min-height:1.2em"></div>`,
    `<div class="rx-pa-btns"><button type="button" class="rx-btn primary" data-act="over-total-save" data-primary>${esc(t("overtot_save"))}</button>` +
    `<button type="button" class="rx-btn" data-act="over-fix" data-close="3">${esc(t("overship_fix"))}</button></div>`);
  RX.sound("decide");
  setTimeout(() => { const i = document.getElementById("rxOverTotal"); if(!i) return; i.focus(); i.select();
    /* review #1: a hand scanner fired into this box types a barcode at scanner speed and ends in Enter — it is not a total */
    let run = null;
    i.addEventListener("keydown", (e) => {
      const now = performance.now(), printable = typeof e.key === "string" && e.key.length === 1;
      if(printable){ run = (run && now - run.last <= 40) ? {n: run.n + 1, last: now} : {n: 1, last: now}; return; }
      if(e.key !== "Enter") { run = null; return; }
      e.preventDefault();
      if(run && run.n >= 5 && now - run.last <= 150){
        run = null; i.value = fmt(a.T + a.N); i.select();
        const m = document.getElementById("rxOverMsg"); if(m){ m.textContent = t("overtot_scan"); m.className = "hint rx-red"; }
        return;
      }
      run = null;
      const b = document.querySelector('[data-act="over-total-save"]'); if(b) b.click();
    }); }, 30);
}
/* Tot = the delivery's total as the crew states it (including the N already in Finale) */
function finishTotal(ctx, Tot, basis){
  const a = ctx.p.rx.ask;
  const units = Tot - a.N - a.prior;
  if(units < 0) return false;
  if(units === 0){ ctx.done({noIntent: true, flash: t("overtot_none", {n: fmt(a.N)})}); return true; }
  /* the item's quantity BECOMES the units not yet in Finale: the shelf step and the intent both read p.qty (a step's `units` would be
     overwritten by the put-away portions) */
  if(ctx.p.rx.askOrig == null) ctx.p.rx.askOrig = ctx.p.qty;
  ctx.p.qty = units; ctx.p.qtyKind = "part";
  ctx.done({overConfirmed: true, countBasis: "total", outsideSeen: a.N, deliveryTotal: Tot});
  return true;
}
RX.registerAct("over-more", () => { const c = askOf(); if(!c) return; const a = c.p.rx.ask;
  c.done({overConfirmed: true, countBasis: "more", outsideSeen: a.N, deliveryTotal: a.T + a.N}); });
RX.registerAct("over-total", () => { const c = askOf(); if(!c) return; const a = c.p.rx.ask;
  if(!finishTotal(c, a.T, "total")) askTotal(c, t("overtot_conflict", {t: fmt(a.T), n: fmt(a.N)})); });
RX.registerAct("over-other", () => { const c = askOf(); if(c) askTotal(c, ""); });
RX.registerAct("over-total-save", () => {
  const c = askOf(); if(!c) return; const a = c.p.rx.ask;
  const el = document.getElementById("rxOverTotal"), msg = document.getElementById("rxOverMsg");
  const raw = ((el && el.value) || "").trim(), v = Number(raw);
  const say = (s) => { if(msg){ msg.textContent = s; msg.className = "hint rx-red"; } };
  if(!/^\d+$/.test(raw) || !isFinite(v)) return say(t("overtot_bad"));
  const min = a.N + a.prior;
  if(v < min) return say(t("overtot_low", {min: fmt(min), n: fmt(a.N), prior: a.prior > 0 ? t("overtot_prior", {p: fmt(a.prior)}) : ""}));
  /* review #1: far more than the crew counted (derived from their own count, never a fixed cap — hard boundary 6) asks once more */
  const counted = a.T + a.N;
  if(v > 2 * counted && a.bigOk !== v){ a.bigOk = v; return say(t("overtot_big", {v: fmt(v), c: fmt(counted)})); }
  finishTotal(c, v, "total");
});

/* ───────────────────────── the qty card ───────────────────────── */
function typedQty(){ const el = document.getElementById("qty"); const n = parseInt(((el && el.value) || "").trim(), 10); return isNaN(n) ? 0 : n; }
/* ⭐ PM-3917: "1 on the PO = 25 units". Only when the pack says the PO line is counted in packs (uom "cases") AND each one is more than one
   selling unit (ordered_units / qty). ⛔ Never says "sack" or "display": nothing the page holds tells which it is. */
PO.packNote = function(line){
  try{
    if(!line || line.uom !== "cases") return "";
    const q = num(line.qty), u = num(line.ordered_units);
    if(!(q > 0) || !(u > q)) return "";
    return t("po_pack_note", {q: 1, n: fmt(u / q)});
  }catch(_){ return ""; }
};
/* ⭐ PM-3916: the case size the readout counts against = what the card shows (a size the crew confirmed today wins, else the prefill). */
function caseSizeOf(p){
  let s = 0; try{ s = num(packs[p.prod.sku]); }catch(_){}
  return s > 0 ? s : num(p.qtyShown);
}
/* ⭐ PM-3916: 30 of 6 ⇒ "5 full cases" · 32 ⇒ "5 cases + 2 units" · 4 ⇒ "Part case, 4 of 6". Case size unknown or 1 ⇒ "" (no invented number).
   Display only — nothing recorded or sent comes from it. */
PO.qtyReadout = function(n, c){
  n = Math.floor(num(n)); c = num(c);
  if(!(n > 0) || !(c > 1)) return "";
  if(n < c) return t("qty_read_part", {n, c: fmt(c)});
  const k = Math.floor(n / c), r = n - k * c;
  const cs = k === 1 ? "case" : "cases";
  if(r === 0) return t("qty_read_full", {k, cases: cs});
  return t("qty_read_mix", {k, cases: cs, r, units: r === 1 ? "unit" : "units"});
};
function poLineHtml(p, qty){
  const k = PO.classify(p, qty);
  if(!k) return "";
  const dflt = "display:block;margin:0 0 9px;padding:8px 12px;border-left:5px solid var(--line);background:var(--card);font-size:14px";
  if(k.status === "notpo"){
    return `<span id="rxPoLine" class="rx-poline rx-notpo" style="${dflt};border-left-color:var(--stop)"><strong>${RX.esc(t("no_po_short"))}</strong>
      <span class="hint" style="display:inline"> You will be asked to set it aside until purchasing adds it.</span>${RX.refreshJob ? RX.refreshJob.ageHtml() : ""}</span>`;
  }
  let msg, col = "var(--line)";
  if(k.status === "over"){ msg = t("over", {k:k.k, n:k.n, unit:k.unit, over:k.over}); col = "var(--wait)"; }
  else if(k.status === "complete"){ msg = t("complete", {k:k.k, n:k.n, unit:k.unit}); col = "var(--go)"; }
  else msg = t("makes", {k:k.k, n:k.n, unit:k.unit});
  const two = PO.chipHtml(p);
  /* ⭐ PM-3917: a PO line counted in packs (1 on the PO) that stocks N selling units says so. Receiving stays in UNITS. */
  const packNote = PO.packNote(k.match && k.match.line);
  try{ const cu = k.match && k.match.po ? PO.cartUnits(k.match.po.order_id, p.prod.sku) : 0;
    if(cu > 0 && (k.status === "over" || k.status === "complete")){ const upc = upcOf(k.match.line); msg += " — " + t("on_cart_note", {k: fmt(upc > 0 ? cu / upc : cu) + (upc > 0 ? " cases" : " units")}); } }catch(_){}
  return `<span id="rxPoLine" class="rx-poline rx-${k.status}" style="${dflt};border-left-color:${col}">${RX.esc(msg)}${packNote ? `<span id="rxPackNote" class="hint" style="display:block;margin-top:2px">${RX.esc(packNote)}</span>` : ""}${two}</span>`;
}
/* ⭐ review S2 (2026-11-11, Jake's ruling): MORE than one case typed (24 for a 12-per-case item) is never "a full case" or "a part case" —
   a lit "Part case" next to "2 full cases" contradicts itself, and a tapped "Full case" taught the learner a wrong pack size (CaseQty 24,
   "!PACK … = 24"). So over one case BOTH chips are HIDDEN (the readout alone says what it is) and any earlier tap is forgotten, so they come
   back in their normal default state. RX.qtyKind (the one place the saved kind is decided) answers "part" there regardless — which is what
   the default path always recorded. At or below one case nothing changes. Case size = the one the card SHOWS (caseSizeOf); unknown or 1 ⇒
   never "over". Display only: no recorded field changes on the default path. */
PO.overCase = function(p, n){ try{ const cs = caseSizeOf(p); return cs > 1 && n > cs; }catch(_){ return false; } };
function kindNow(p){ return RX.state.qtyKindChoice || ((p.qtyShown == null || p.qtyShown === typedQty()) ? "full" : "part"); }
function chipsHtml(p){
  const over = PO.overCase(p, typedQty());
  if(over) RX.state.qtyKindChoice = null;                           // forgotten, so the chips return in the default state
  const kind = kindNow(p);
  const known = p.qtyShown != null;
  const cs = caseSizeOf(p);
  /* PM-3916: "6 per case." (+ where the number came from) and the live readout; nothing at all when the case size is unknown or 1 */
  const src = cs > 1 ? `<span id="rxQtyHelp" class="hint rx-qsrc" style="display:inline;margin-left:8px">${RX.esc(t("qty_help", {c: fmt(cs)}))}${p.qtyBasis ? " (" + RX.esc(basisText(p.qtyBasis)) + ")" : ""}</span>` : "";
  const rd = PO.qtyReadout(typedQty(), cs);
  const readout = rd ? `<span id="rxQtyReadout" role="status" style="display:block;margin:0 0 8px;font-size:18px;font-weight:700">${RX.esc(rd)}</span>` : "";
  const btn = (act, label, on) => `<button type="button" class="rx-chipbtn${on ? " on" : ""}" data-act="${act}" aria-pressed="${on}">${RX.esc(label)}</button>`;
  const changed = (known && kind === "part") ? `<button type="button" class="rx-chipbtn" data-act="qty-size-changed">${RX.esc(t("qty_size_changed"))}</button>` : "";
  const hint = (!known && !over) ? `<span class="hint" style="display:block;margin-top:4px">${RX.esc(t("qty_full_hint"))}</span>` : "";
  const fullPart = over ? "" : `${btn("qty-full", t("qty_full"), kind === "full")}${btn("qty-part", t("qty_part"), kind === "part")}`;
  return `<span id="rxQtyKind" style="display:block;margin-top:10px">${readout}${fullPart}${changed}
    <button type="button" class="rx-chipbtn" data-act="qty-damaged" style="margin-left:10px">${RX.esc(t("qty_damaged"))}</button>${src}${hint}</span>`;
}
RX.registerQtyExtra("po", (p) => {
  const q = p.qtyShown != null ? p.qtyShown : (upcOf((PO.matchFor(p) || {}).line) || 0);
  const upc = upcOf((PO.matchFor(p) || {}).line);
  /* ⭐ UX audit 2026-10-19: the chips are built BEFORE the qty box exists, so typedQty() read 0 and every known case
     showed "Part case" selected. Re-render once the card is mounted and the box holds its prefilled number. */
  setTimeout(refreshQtyCard, 0);
  return {body: poLineHtml(p, q > 0 ? q : (upc || 0)),
          after: `<span id="rxQtyX" style="display:block">${chipsHtml(p)}<span id="rxQtyAsk"></span><span id="rxDmg"></span></span>`};
});
function refreshQtyCard(){
  const p = (() => { try{ return pending; }catch(_){ return null; } })(); if(!p) return;
  const line = document.getElementById("rxPoLine");
  if(line){ const h = poLineHtml(p, typedQty()); const tmp = document.createElement("span"); tmp.innerHTML = h; if(tmp.firstChild) line.replaceWith(tmp.firstChild); }
  const k = document.getElementById("rxQtyKind");
  if(k){ const tmp = document.createElement("span"); tmp.innerHTML = chipsHtml(p); k.replaceWith(tmp.firstChild); }
}
document.addEventListener("input", (e) => { if(e.target && e.target.id === "qty" && document.getElementById("rxQtyX")) refreshQtyCard(); });
/* ⭐ 2026-11-12 (review S6): the delivery list changed while the count card is open — the PO line ("Not on the KeHE order" / "makes n of m") is re-judged, never kept */
RX.on("pack", () => { if(document.getElementById("rxQtyX")) refreshQtyCard(); });

RX.registerAct("qty-full", () => { const p = (() => { try{ return pending; }catch(_){ return null; } })(); if(p && PO.overCase(p, typedQty())) return; RX.state.qtyKindChoice = "full"; refreshQtyCard(); });
RX.registerAct("qty-part", () => { RX.state.qtyKindChoice = "part"; refreshQtyCard(); });
RX.registerAct("qty-size-changed", () => {
  const n = typedQty(); const ask = document.getElementById("rxQtyAsk"); if(!ask) return;
  if(!(n > 0)){ const el = document.getElementById("qty"); if(el) el.style.borderColor = "var(--stop)"; return; }
  ask.innerHTML = `<span style="display:block;margin-top:8px;padding:9px 12px;background:var(--card);border-left:5px solid var(--wait)">${RX.esc(t("qty_size_q", {n}))}
    <button type="button" class="rx-btn primary" data-act="qty-size-yes" style="margin-left:8px">${RX.esc(t("qty_size_yes", {n}))}</button>
    <button type="button" class="rx-btn" data-act="qty-size-no" data-close="1">${RX.esc(t("qty_size_no"))}</button></span>`;
});
RX.registerAct("qty-size-yes", () => {
  const n = typedQty(); const p = (() => { try{ return pending; }catch(_){ return null; } })(); if(!p || !(n > 0)) return;
  try{ packs[p.prod.sku] = n; }catch(_){}
  RX.state.qtyKindChoice = "full";
  const ask = document.getElementById("rxQtyAsk"); if(ask) ask.innerHTML = `<span class="hint" style="display:block;margin-top:6px">Using ${n} per case for this item today.</span>`;
  refreshQtyCard();
});
RX.registerAct("qty-size-no", () => { const ask = document.getElementById("rxQtyAsk"); if(ask) ask.innerHTML = ""; });

/* damaged units are never received: the good count goes in the box and the damaged count rides on the intent */
RX.registerAct("qty-damaged", () => {
  const box = document.getElementById("rxDmg"); if(!box) return;
  box.innerHTML = `<span style="display:block;margin-top:8px;padding:9px 12px;background:var(--card);border-left:5px solid var(--wait)">${RX.esc(t("dmg_q"))}
    <input id="rxDmgN" type="text" inputmode="numeric" maxlength="4" class="num" style="width:90px;font-size:18px;padding:8px;margin:0 8px;min-height:48px" aria-label="Damaged units">
    <button type="button" class="rx-btn primary" data-act="dmg-save">${RX.esc(t("dmg_save"))}</button>
    <button type="button" class="rx-btn" data-act="dmg-cancel" data-close="1">${RX.esc(t("dmg_cancel"))}</button></span>`;
  setTimeout(() => { const el = document.getElementById("rxDmgN"); if(el){ el.focus(); el.addEventListener("keydown", ev => { if(ev.key === "Enter"){ ev.preventDefault(); const b = box.querySelector('[data-act="dmg-save"]'); if(b) b.click(); } }); } }, 20);
});
RX.registerAct("dmg-cancel", () => {
  const p = (() => { try{ return pending; }catch(_){ return null; } })();
  if(p && p.rx && p.rx.fields){ delete p.rx.fields.damaged; }
  const box = document.getElementById("rxDmg"); if(box) box.innerHTML = "";
});
RX.registerAct("dmg-save", () => {
  const p = (() => { try{ return pending; }catch(_){ return null; } })(); if(!p) return;
  const k = parseInt((((document.getElementById("rxDmgN") || {}).value) || "").trim(), 10);
  const total = typedQty() || p.qtyShown || 0;
  if(isNaN(k) || k <= 0 || (total > 0 && k > total)){ const el = document.getElementById("rxDmgN"); if(el) el.style.borderColor = "var(--stop)"; return; }
  if(total > 0 && k >= total) return allDamaged(p, k);
  p.rx = p.rx || {}; p.rx.fields = Object.assign({}, p.rx.fields, {damaged:k});
  const q = document.getElementById("qty"); if(q) q.value = String(total - k);
  const box = document.getElementById("rxDmg"); if(box) box.innerHTML = `<span class="hint" style="display:block;margin-top:6px"><strong>${k} damaged</strong> — not received. ${total - k} to put away.</span>`;
  refreshQtyCard();
});
/* ⛔ PM-3086 (2026-10-23): "Some damaged" then "Don't know" used to save the case with NO intent — and the damaged units, which ride on
   the intent, never reached the KeHE credit list. Now "Don't know" stops and asks: all of them damaged (the photos, then the credit),
   or clear the damaged number. -> true when it stopped the skip */
RX.dmgBlocksUnknown = function(p){
  const k = +(((p || {}).rx || {}).fields || {}).damaged || 0; if(!(k > 0)) return false;
  const box = document.getElementById("rxDmg"); if(!box) return false;
  box.innerHTML = `<span style="display:block;margin-top:8px;padding:9px 12px;background:var(--card);border-left:5px solid var(--stop)">${RX.esc(t("dmg_unknown", {k}))}
    <button type="button" class="rx-btn primary" data-act="dmg-all-yes">${RX.esc(t("dmg_all_yes", {k}))}</button>
    <button type="button" class="rx-btn" data-act="dmg-cancel" data-close="1">${RX.esc(t("dmg_clear"))}</button></span>`;
  RX.sound("decide");
  return true;
};
RX.registerAct("dmg-all-yes", () => {
  const p = (() => { try{ return pending; }catch(_){ return null; } })(); if(!p) return;
  const k = +((p.rx || {}).fields || {}).damaged || 0; if(!(k > 0)) return;
  allDamaged(p, k);
});
function allDamaged(p, k){
  /* whole case damaged: nothing to put away and NO BB receipt (a 0-unit receipt would pollute arrival-life). ⭐ ROUND 4 (D36): the
     photos come FIRST (rx/photos.js); the intent is written when they are done. ⛔ Damaged units are never posted to Finale. */
  return RX.photos.askAll(p, k);
}
})();
