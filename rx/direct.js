/* receiving/rx/direct.js — DIRECT-VENDOR POs on the tablet (PM-5287, package P4; 2026-12-16).
   OWNER: Procurement & Merchandising (hosted in ProductPipeline/receiving).

   The pack (lib/receiving_pack.py, built in parallel) lists a direct vendor's open POs in a TOP-LEVEL `direct_pos` list, each shaped
   like a `pos` entry plus `vendor_key: "direct:<party>"`, `supplier_name`, and per line `name` and `track_lot` (bool). The flag: nothing
   here shows unless `direct_pos` is non-empty. Direct POs never enter KeHE's `pos`, so a KeHE scan can never be matched to one by
   accident; a direct PO takes part in matching ONLY while the crew has it ACTIVE for scanning (the "Scan this supplier here" button).

   WHAT THIS FILE DOES
     • PO picker: wraps PO.summary (direct rows go after the KeHE rows) and the drawer's per-PO label (RX.dropoffs.poLabel is the
       drawer's hook): supplier name, "not posting to Finale yet" when that supplier's poster mode is not live, the activate button.
     • Active supplier: while a direct PO is active, PO.cands / PO.pickOf / PO.caseQty see its lines, so a KNOWN barcode on one of its
       lines lands on that PO (Po + PoPinned=1, Lot ""; the poster finds the supplier from the PO. See rx/intents.js baseFields).
     • Unknown barcode while a direct PO is active (D7): the crew picks the product FROM THAT PO'S LINES (by name) → rx/learn.js
       confirms it (one tick) and learns the code → the case carries on through the normal date and quantity steps.
       A code already matched to another product is never overwritten (learn.js refuses it; this file checks first too).
     • Case quantity (D6): GS1 AI 30 / 37 on the label first (gs1.js gs1CaseCount), else the line's units_per_case (Finale Std packing,
       the pack's `uom_basis: "direct_po"` line), else no case size — the quantity card then says "count in UNITS".
     • Lot tracking (D5, marks only): "Track lot" on a line writes a zero-unit mark row with Lot "tracklot:sku:on" (or ":off" to unmark);
       "Lot every item from <supplier>" writes Lot "tracklot:vendor:on" after a confirm screen naming the supplier and the SKU count. The tablet never sends
       a Lot value and the poster writes the track-lot key. Marks need a signed-in account (the poster enforces the staff list).
   API: RX.direct = { enabled(), pos(), poById(id), modeKeyForPo(id), live(vk), active(), setActive(id), unknownScan(v, upc),
                      noteScan(raw), markSku(po, sku, on), markVendor(po), canMark(), trackOn(sku, po), state }  */
(function(){
"use strict";
const RX = window.RX; if(!RX || !RX.po) return;
const CFG = RX.CFG, t = RX.t, esc = RX.esc, PO = RX.po;
const D = {}; RX.direct = D;
D.state = D;

const COPY_ADD = {
  dir_label:       "Direct supplier",
  dir_off:         "Saved — this supplier is not posting to Finale yet",
  dir_use:         "Scan this supplier's cases here",
  dir_using:       "Scanning this supplier's cases",
  dir_track_on:    "lot tracked",
  dir_track:       "Track lot",
  dir_untrack:     "Stop tracking lot",
  dir_vendor_btn:  "Lot every item from {s}",
  dir_vendor_title:"Lot every item from {s}?",
  dir_vendor_body: "Every item from {s} ({n} SKUs) will be lot-tracked from its receiving day. Only do this when {s} needs lot tracking.",
  dir_vendor_yes:  "Yes — lot every item from {s}",
  dir_pick_title:  "Which product is this?",
  dir_pick_body:   "The barcode is not in our system. Pick the product in your hand from this supplier's PO. Nothing is learned until you confirm it on the next screen.",
  dir_pick_none:   "This supplier's PO has no lines to pick from.",
  dir_taken:       "This barcode is already matched to another product. Nothing was changed.",
  dir_mark_denied: "This account is not on the list to mark lot tracking.",
  dir_marked_sku:  "Lot setting turned {state} for {sku}. The office applies it before the next receipt.",
  dir_marked_vendor:"Lot tracking on for every item from {s}.",
  dir_count_units: "Count in UNITS — this supplier's case size is not on file.",
  dir_cancel:      "Cancel",
  qty_gs1:         "case size from the label (GS1)",
  dir_stop:        "Stop scanning this supplier here",
  dir_by_vendor:   "Lotted because every {s} item is lotted",
  dir_vendor_on:   "Lot tracking on for every item from {s}",
  dir_vstop_btn:   "Stop lotting every item from {s}",
  dir_vstop_title: "Stop lotting every item from {s}?",
  dir_vstop_body:  "Items from {s} will stop being lot-tracked from their receiving day. Lines you marked yourself keep their own mark.",
  dir_vstop_yes:   "Yes — stop lotting every item from {s}",
  dir_unmarked_vendor: "Lot tracking off for every item from {s}.",
};
for(const k of Object.keys(COPY_ADD)) if(!(k in RX.COPY)) RX.COPY[k] = COPY_ADD[k];

const dpos = () => { const d = RX.pack && RX.pack.data; return (d && Array.isArray(d.direct_pos)) ? d.direct_pos.filter(p => p && p.order_id) : []; };
D.pos = dpos;
D.enabled = () => dpos().length > 0;                              // ⛔ the flag: nothing direct shows unless the pack carries one
D.poById = (id) => { const s = String(id == null ? "" : id); return s ? (dpos().find(p => String(p.order_id) === s) || null) : null; };
D.keyOf = (po) => String((po && po.vendor_key) || "");
D.modeKeyForPo = (poId) => { const po = D.poById(poId); return po && D.keyOf(po) ? D.keyOf(po) : null; };
/* the supplier's poster mode, read from poster_status.json `modes[<key>]` (the same reading the drop-off chip uses) */
D.live = (vk) => { const ps = RX.poster; const d = ps && ps.data; const m = d && d.modes && d.modes[vk]; return m === "live"; };
const nameOf = (po) => String(po.supplier_name || po.vendor_name || D.keyOf(po) || "");
const skusOf = (vk) => { const s = new Set(); for(const po of dpos()) if(D.keyOf(po) === vk) for(const l of (po.lines || [])) if(l && l.sku) s.add(String(l.sku)); return [...s]; };
const acct = () => { try{ return account; }catch(_){ return ""; } };
const devOf = () => { try{ return device; }catch(_){ return ""; } };

/* ───────── the active supplier (per day, this tablet) ───────── */
const AK = "rx_direct_active_v1", MK = "rx_direct_marks_v1";
const ls = {
  get(k, d){ try{ const v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? d : v; }catch(_){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(_){} } };
D.active = () => { const j = ls.get(AK, null); return (j && j.day === RX.today() && D.poById(j.po)) ? String(j.po) : ""; };
D.setActive = (oid) => { ls.set(AK, {day: RX.today(), po: oid ? String(oid) : ""}); RX.refresh && RX.refresh(); };
const activePo = () => D.poById(D.active());

/* ───────── PO matching: a direct PO takes part only while it is active ───────── */
const baseCands = PO.cands, basePick = PO.pickOf, baseCaseQty = PO.caseQty, baseSummary = PO.summary;
PO.cands = (sku) => {
  const base = baseCands(sku), po = activePo(), ln = po && PO.line(po, sku);
  return ln ? base.concat([{po, line: ln}]) : base;
};
PO.pickOf = (sku) => { const po = activePo(); return (po && PO.line(po, sku)) ? String(po.order_id) : basePick(sku); };

/* GS1 AI 30 / 37 on the case label. ONLY the last case scan's count is kept: every scan that is not a date-only label clears it, so
   product A's count can never prefill product B (BLOCKER 2). A date label for the open case keeps it. */
let lastCount = null;
const dateOnly = (ais) => !!(ais && !ais["01"] && !ais["30"] && !ais["37"] && (ais["17"] || ais["15"] || ais["16"] || ais["11"] || ais["12"] || ais["13"]));
D.noteScan = function(raw){
  let ais = {}; try{ ais = window.parseElementString ? parseElementString(raw) : {}; }catch(_){}
  if(dateOnly(ais)) return;
  const n = (window.gs1CaseCount || (() => null))(raw);
  lastCount = n ? {n, gtin: ais && ais["01"] ? String(ais["01"]) : ""} : null;
};
D.countFor = (p) => {
  if(!lastCount) return 0;
  const g = String((p && (p.gtin || (p.prod && p.prod.gtin))) || "");
  return (!g || !lastCount.gtin || g === lastCount.gtin) ? lastCount.n : 0;
};
PO.caseQty = function(p){
  const m = PO.matchFor(p);
  if(!(m && m.po && D.keyOf(m.po) && D.poById(m.po.order_id))) return baseCaseQty.call(PO, p);
  const n = D.countFor(p); if(n > 0) return {value: n, basis: "gs1_ai"};       // D6: the label's own count first
  const u = m.line ? +m.line.units_per_case : 0;
  if(u > 0) return {value: u, basis: "finale_std"};                          // then Finale's Std packing on the direct line
  return null;                                                              // never a guessed pack: the card asks for UNITS
};
/* RX.prefill starts from the CATALOG pack when the PO gives no size: a direct line with no label count and no Std packing must start EMPTY */
const basePrefill = RX.prefill;
RX.prefill = function(p, existing){
  let direct = false; try{ const m = PO.matchFor(p); direct = !!(m && m.po && D.poById(m.po.order_id)); }catch(_){}
  if(direct && !PO.caseQty(p)){ p.qtyShown = null; p.qtyBasis = null; RX.state.qtyKindChoice = null; return null; }
  return basePrefill.call(RX, p, existing);
};
const baseExtras = RX.qtyExtras;
RX.qtyExtras = function(p){
  const r = baseExtras.call(RX, p) || {body: "", after: ""};
  try{
    const m = PO.matchFor(p);
    if(m && m.po && D.poById(m.po.order_id) && !PO.caseQty(p)) r.body = (r.body || "") + `<strong class="rx-direct-units" data-direct-units="1" style="display:block;margin:6px 0">${esc(t("dir_count_units"))}</strong>`;
  }catch(_){}
  return r;
};

/* ───────── the PO picker: direct rows after the KeHE rows, labelled by supplier ───────── */
D.row = (po) => {
  const ls2 = (po.lines || []).map(l => PO.lineStatus(po, l));
  const done = ls2.filter(x => (x.state === "done" || x.state === "over" || x.state === "short") && !x.problems).length;
  const crew = ls2.reduce((a, x) => a + x.problems, 0), staged = ls2.reduce((a, x) => a + x.staged, 0), buyer = ls2.reduce((a, x) => a + x.buyer, 0);
  return {po, lines: ls2.length, done, left: ls2.length - done, due: PO.dueText(po), statuses: ls2, crew, staged, buyer, direct: true};
};
PO.summary = function(){
  const base = baseSummary.call(PO);
  return D.enabled() ? base.concat(dpos().map(D.row)) : base;
};
const DO = RX.dropoffs;
if(DO && DO.poLabel){
  const baseLabel = DO.poLabel;
  DO.poLabel = function(po){ return D.poById(po && po.order_id) ? D.poLabel(po) : baseLabel.call(DO, po); };
}

/* a local mark counts only for the day it was made, only until a pack built AFTER it arrives (that pack supersedes it), and never once
   the office refused its write (MAJOR 4) */
const builtAt = () => { const b = RX.pack.data && RX.pack.data.built ? Date.parse(RX.pack.data.built) : NaN; return isNaN(b) ? 0 : b; };
const markLive = (m) => {
  if(!m || m.day !== RX.today()) return null;
  if(!(Date.parse(m.at) >= builtAt())) return null;
  const rec = m.iid && RX.intents.byId ? RX.intents.byId(m.iid) : null;
  if(rec && (rec.denied || rec.cancelled || rec.outcome === "refused")) return null;   /* the office refused this write (403): it is not a mark */
  return m;
};
/* the vendor's lot state: this tablet's own vendor mark while it is live (same day, no newer pack, not refused); otherwise the pack's
   per-PO `vendor_track_lot` — the office's state is the source of truth once a newer pack arrives (re-review 2) */
const liveVendor = (po) => markLive(ls.get(MK, {})["vendor:" + D.keyOf(po)]);
D.vendorLotted = (po) => { const m = liveVendor(po); return m ? !!m.on : !!(po && po.vendor_track_lot === true); };
/* a line is lotted BECAUSE of its vendor (locked against a line-only stop): the vendor is lotted, or the pack says the line's lot came from the vendor and no live local vendor mark says otherwise */
D.lottedByVendor = (po, sku) => {
  if(!po) return false;
  if(D.vendorLotted(po)) return true;
  const ln = PO.line(po, sku);
  return !liveVendor(po) && !!(ln && ln.track_lot_by === "vendor");
};
/* the track-lot state a line shows: lotted by its vendor, else this tablet's live mark on the line, else the pack's track_lot */
D.trackOn = (sku, po) => {
  if(po && D.lottedByVendor(po, sku)) return true;
  const m = markLive(ls.get(MK, {})[String(sku)]);
  if(m) return !!m.on;
  const ln = po && PO.line(po, sku);
  /* PM-5287 item 5: the pack's track_lot is sku OR vendor. With a live local vendor-OFF mark the vendor no longer lots the line, so the
     line's own state is what remains: track_lot_sku (new packs: true only when the SKU itself is marked). An OLD pack has no such field and
     cannot tell an overlapping supplier mark from a SKU mark, so track_lot_by === "sku" is read as the SKU mark (the known ambiguity). */
  const vm = po && liveVendor(po);
  if(ln && vm && !vm.on) return typeof ln.track_lot_sku === "boolean" ? ln.track_lot_sku : ln.track_lot_by === "sku";
  return !!(ln && ln.track_lot);
};
/* rx/intents.js hooks (the only direct code that touches the intent builder): the overrides for a direct PO's intent, and the chip */
D.intentOverrides = (row) => {
  const po = row && row._po ? D.poById(row._po) : null; if(!po) return {};
  const o = {PoPinned: true, Lot: ""};                                    /* ⛔ never Vendor/TrackLot: not columns on ReceivingIntents (plan D19) */
  if(!(row.qtyShown > 0)) { o.Cases = null; o.CaseQty = null; }           /* D6b: no case size ⇒ the count is UNITS, no case fields */
  return o;
};
/* PM-5287 bug 3: the entry being answered (index.html takeQty) is a caseless DIRECT line: its units were asked because there is no case size,
   so it must never teach the session pack (a later KeHE case would pre-fill those loose units) */
D.caselessEntry = (p) => { try{ const m = PO.matchFor(p); return !!(m && m.po && D.poById(m.po.order_id) && !(p && p.qtyShown > 0)); }catch(_){ return false; } };
D.caseless = (row) => { const po = row && row._po ? D.poById(row._po) : null; return !!po && !(row.qtyShown > 0); };   /* MINOR 9: no !PACK evidence for a count with no case size */
D.chipFor = (f) => { const vk = D.modeKeyForPo(f && f.Po); return (vk && !D.live(vk)) ? {text: t("dir_off"), tone: "grey", rank: 31} : null; };
/* staff = whoever is signed in on this tablet; the poster enforces the staff list on every row (receiving_staff.json, NOT_STAFF) */
D.canMark = () => !!acct();
D.poLabel = function(po){
  const vk = D.keyOf(po), nm = nameOf(po), id = esc(String(po.order_id));
  const using = D.active() === String(po.order_id), vOn = D.vendorLotted(po);
  let h = `<div class="hint rx-direct" data-direct="${id}"><strong>${esc(t("dir_label"))} · ${esc(nm)}</strong></div>`;
  h += using
    ? `<div class="hint" data-direct-using="${id}">${esc(t("dir_using"))} <button type="button" class="rx-chipbtn" data-act="direct-stop" data-po="${id}">${esc(t("dir_stop"))}</button></div>`
    : `<button type="button" class="rx-chipbtn" data-act="direct-use" data-po="${id}">${esc(t("dir_use"))}</button>`;
  if(!D.live(vk)) h += `<div class="rx-note rx-amber" data-direct-off="${id}">${esc(t("dir_off"))}</div>`;
  if(D.canMark()){
    if(vOn) h += `<div class="hint" data-vendor-lotted="${id}">${esc(t("dir_vendor_on", {s: nm}))}</div>`;
    h += (po.lines || []).map(l => {
      const on = D.trackOn(l.sku, po);
      const lock = on && D.lottedByVendor(po, l.sku);
      return `<div class="hint" data-track-line="${esc(l.sku)}">${esc(l.name || l.sku)}${on ? " · " + esc(t("dir_track_on")) : ""} ` +
        `<button type="button" class="rx-chipbtn" data-act="direct-track" data-po="${id}" data-sku="${esc(l.sku)}" data-on="${on ? 0 : 1}"${lock ? " disabled" : ""}>${esc(on ? t("dir_untrack") : t("dir_track"))}</button>` +
        (lock ? ` <span class="hint" style="display:inline">${esc(t("dir_by_vendor", {s: nm}))}</span>` : "") + `</div>`;
    }).join("");
    h += vOn
      ? `<button type="button" class="rx-chipbtn" data-act="direct-vendor-stop" data-po="${id}">${esc(t("dir_vstop_btn", {s: nm}))}</button>`
      : `<button type="button" class="rx-chipbtn" data-act="direct-vendor" data-po="${id}">${esc(t("dir_vendor_btn", {s: nm}))}</button>`;
  }
  return h;
};

RX.registerAct("direct-use", ({el}) => { D.setActive(el.getAttribute("data-po") || ""); redraw(); RX.sound && RX.sound("decide"); });
RX.registerAct("direct-stop", () => { D.setActive(""); redraw(); });
/* MAJOR 5: picking a PO that is not a direct one clears the active supplier (called from rx/receive-po.js po-pick) */
D.clearUnless = (oid) => { if(D.active() && !D.poById(oid)) { D.setActive(""); redraw(); } };

/* ───────── D7: an unknown barcode while a direct PO is active — pick from THAT PO's lines, then learn ───────── */
const CODE_OK = (c) => !!(window.RXLearn && RXLearn.validCheck && RXLearn.validCheck(c));
D.unknownScan = function(v, upc){
  const po = activePo(); if(!po || !window.RXLearn) return false;
  const code = String(upc || String(v || "").replace(/\D/g, ""));
  if(!CODE_OK(code)) return false;                                         // a code that fails its check digit is never offered
  const L = RXLearn.state && RXLearn.state.learned && RXLearn.state.learned[code];
  if(L && !L.revoked && L.sku){ RX.toast && RX.toast(t("dir_taken")); return true; }   // ⛔ never overwrite a learned mapping
  if(!(po.lines || []).length){ RX.toast && RX.toast(t("dir_pick_none")); return true; }
  if(!RXLearn.setCandidate({code, raw: String(v)})) return false;
  const rows = po.lines.map(l => `<button type="button" class="rx-btn" data-act="direct-pick" data-po="${esc(String(po.order_id))}" data-sku="${esc(l.sku)}" style="display:block;width:100%;text-align:left;margin:6px 0">` +
    `${esc(l.name || l.sku)} <span class="num">${esc(l.sku)}</span></button>`).join("");
  prompt_("", t("dir_pick_title"), `${esc(t("dir_pick_body"))} <span class="num">${esc(code)}</span> · ${esc(nameOf(po))} · PO ${esc(String(po.order_id))}`,
    rows + `<button type="button" class="rx-btn" data-act="direct-cancel">${esc(t("dir_cancel"))}</button>`, {noClose: true});
  return true;
};
RX.registerAct("direct-pick", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")), sku = el.getAttribute("data-sku") || "";
  if(!po || !PO.line(po, sku) || !window.RXLearn) return;
  RXLearn.start(sku, null);                                                // learn.js: one tick, then learns and replays the case
  return "stop";
});
RX.registerAct("direct-cancel", () => { RXLearn && RXLearn.setCandidate && RXLearn.setCandidate({code: "", raw: ""}); if(typeof clearPrompt === "function") clearPrompt(); });

/* ───────── D5: track-lot marks — intents only (the tablet has no store credentials) ───────── */
/* plan D19: a mark is its own zero-unit row (Kind intent, State skipped, Units 0) and rides on the Lot column as a tag the poster
   reads; the vendor comes from the PO. ⛔ No Vendor or TrackLot field: SharePoint rejects a write with an unknown column. */
function markIntent(po, sku, tag){
  const base = {PoPinned: true, Po: String(po.order_id), Sku: sku ? String(sku) : "", Units: 0, Lot: tag, State: "skipped",
                Operator: acct(), Device: devOf()};
  return RX.intents.create(base);
}
const redraw = () => { RX.call("drawer", "refresh", true); RX.refresh && RX.refresh(); };
/* a mark shows as tracked only once the office has not refused it: redraw when the intents are sent or refused */
RX.on && RX.on("intents", redraw); RX.on && RX.on("denied", redraw);
const remember = (key, on, rec) => { const m = ls.get(MK, {}); m[key] = {on: !!on, at: RX.iso ? RX.iso() : new Date().toISOString(), day: RX.today(), iid: rec && rec.iid}; ls.set(MK, m); };
D.markSku = function(po, sku, on){
  if(!D.canMark()) return RX.toast && RX.toast(t("dir_mark_denied"));
  if(!po || !PO.line(po, sku)) return;
  if(!on && D.lottedByVendor(po, sku)) return;                              // lotted by its supplier: only the supplier's stop can change it
  const rec = markIntent(po, sku, "tracklot:sku:" + (on ? "on" : "off"));
  remember(String(sku), on, rec);
  RX.toast && RX.toast(t("dir_marked_sku", {state: on ? "on" : "off", sku: sku}));
  redraw();
};
D.markVendor = function(po, on){
  if(!D.canMark()) return RX.toast && RX.toast(t("dir_mark_denied"));
  const rec = markIntent(po, "", "tracklot:vendor:" + (on ? "on" : "off"));
  remember("vendor:" + D.keyOf(po), on, rec);
  RX.toast && RX.toast(on ? t("dir_marked_vendor", {s: nameOf(po)}) : t("dir_unmarked_vendor", {s: nameOf(po)}));
  redraw();
};
RX.registerAct("direct-track", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")); if(!po) return;
  D.markSku(po, el.getAttribute("data-sku") || "", el.getAttribute("data-on") === "1");
});
/* PM-5287 bug 4: the vendor confirm is a page prompt (#promptArea), and the drawer is a full-screen overlay above the page. So the drawer
   CLOSES while the confirm is on screen (its buttons were under the backdrop, and a tap hit the backdrop = Cancel), and REOPENS after
   Yes or Cancel. */
const reopenDrawer = () => { if(RX.drawer && RX.drawer.openPo) RX.drawer.openPo(); };
const closeDrawer = () => { if(RX.drawer && RX.drawer.close) RX.drawer.close(); };
RX.registerAct("direct-vendor", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")); if(!po || !D.canMark()) return;
  const nm = nameOf(po), n = skusOf(D.keyOf(po)).length;
  closeDrawer();
  prompt_("", t("dir_vendor_title", {s: nm}), esc(t("dir_vendor_body", {s: nm, n: String(n)})),
    `<button class="primary" id="dirVendorYes" data-act="direct-vendor-yes" data-po="${esc(String(po.order_id))}">${esc(t("dir_vendor_yes", {s: nm}))}</button>` +
    `<button type="button" id="dirVendorNo" data-act="direct-vendor-cancel">${esc(t("dir_cancel"))}</button>`, {noClose: true});
  return "stop";
});
RX.registerAct("direct-vendor-yes", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")); if(!po) return;
  D.markVendor(po, true);
  if(typeof clearPrompt === "function") clearPrompt();
  reopenDrawer();
});
RX.registerAct("direct-vendor-cancel", () => { if(typeof clearPrompt === "function") clearPrompt(); reopenDrawer(); });
RX.registerAct("direct-vendor-stop", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")); if(!po || !D.canMark()) return;
  const nm = nameOf(po);
  closeDrawer();
  prompt_("", t("dir_vstop_title", {s: nm}), esc(t("dir_vstop_body", {s: nm})),
    `<button class="primary" id="dirVendorStopYes" data-act="direct-vendor-stop-yes" data-po="${esc(String(po.order_id))}">${esc(t("dir_vstop_yes", {s: nm}))}</button>` +
    `<button type="button" id="dirVendorStopNo" data-act="direct-vendor-cancel">${esc(t("dir_cancel"))}</button>`, {noClose: true});
  return "stop";
});
RX.registerAct("direct-vendor-stop-yes", ({el}) => {
  const po = D.poById(el.getAttribute("data-po")); if(!po) return;
  D.markVendor(po, false);
  if(typeof clearPrompt === "function") clearPrompt();
  reopenDrawer();
});

})();
