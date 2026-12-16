/* receiving/rx/rx-config.js — timings, flags and the COPY table for the receiving upgrade.
   OWNER: Procurement & Merchandising (hosted in ProductPipeline/receiving).  Classic script: no modules, no build.

   ⭐ LOAD ORDER (index.html <script src> tags, all BEFORE the inline script):
        gs1.js  rx/rx-config.js  rx/rx-core.js  rx/receive-pack.js  rx/intents.js  rx/receive-po.js
        rx/start.js  rx/po-drawer.js   [WP4b adds: rx/recommend.js  rx/putaway.js  rx/staging.js]
   ⛔ This file does NOT create `window.RX`. It parks its tables on `window.__RXBOOT`, and `rx-core.js`
      creates `window.RX` ONLY after its own hooks exist — so `window.RX && RX.intercept(v)` in index.html can
      never hit "RX exists but the function does not". Everything else attaches to `window.RX` afterwards.

   ═══ WHAT LIVES HERE ═══
   RX.CFG     timings (ms), flags, locations. Read at call time, so a test or a hot-fix can change a value.
   RX.COPY    EVERY user-visible string the new code writes (UX design §8). One place, so copy is edited once.
   RX.t(key, vars)   → COPY[key] with {name} placeholders replaced. A missing key returns the key itself and
                       is logged — ⛔ never "undefined" on a crew member's screen.

   ═══ FLAGS (RX.CFG.flags) ═══
   gs1_split_autofill  false  ⛔ a date obtained by the GS1 lot-swallow split is PREFILLED and needs one Enter
                              until the replay shows 0 wrong splits on ≥30 known cases (MASTER-PLAN §9.7, D25).
                              Mirrored onto `window.GS1_SPLIT_AUTOFILL`, which gs1.js reads.
   practice_toggle     true   the "Practice: also scan the shelf tag" session toggle (shadow only).
   rollback_off        false  true ⇒ the page behaves exactly as it did before the upgrade (RX.mode() === "off").
                              Same effect as `?rx=off` on the URL or localStorage `rx_off=1` on one tablet.
   sentinel_page_mode  "shadow"   what the page SHOWS while the poster is in sentinel mode (it is not "live"
                              for the crew: every scan is still also received in the Finale app).
*/
(function(){
"use strict";

const CFG = {
  /* ── timings (ms unless the name says otherwise) ── */
  WAIT_SAVED:      15*1000,         // an intent younger than this reads "Saved", then "Waiting for Finale m:ss"
  WAIT_USUAL:     120*1000,         // "usually under 2 min" (drill-down text only)
  WAIT_SLOW:      5*60*1000,        // "Waiting 6:12 — slow"
  WAIT_ALERT:     15*60*1000,       // "Waiting 16:02 — purchasing told"
  /* ⭐ ONE stale threshold. PM-3116 (2026-10-23): MEASURED, not chosen — the poster writes its status at the END of each run, and the 500
     status writes 10-21 20:56Z → 10-24 02:32Z (the file's SharePoint version history) are 382 s apart at the median, 455 s at p95 and
     518 s at most (10-23 14:12 → 14:21, the "delayed 8:19" Eli saw); 475 of the 500 gaps were over the old 5 min, so the banner fired on
     almost every normal cycle. Worst age a tablet can show on a healthy mini = 518 s + `at` written ~9 s before upload + POLL_IDLE 60 s
     ≈ 587 s; ONE missed run ≈ 2 × 382 s = 764 s. 12 min sits between them with ~2 min to spare for a tablet clock that runs fast
     (adversarial review 2026-10-23: 11 left 73 s): no false alarm in the measured history (2.5 days), a missed run still shows. Re-measure from the version history before changing it (Procurement & Merchandising/plans/2026-10-23-receiving-fix-receive-rest-PLAN.md). */
  POSTER_STALE:   12*60*1000,
  POLL_OPEN:      20*1000,          // read this tablet's intents while any is not final
  POLL_IDLE:      60*1000,
  POLL_LIMIT:     10*1000,          // every read has a time limit and a generation guard
  PACK_STALL:     10*1000,          // no bytes for this long ⇒ give up and use the cached copy
  PACK_TOTAL:     30*1000,
  SUBST_POLL_MS:  300000,           // PM-3701: re-read the supplemental order's status file every 5 min while the page is open
  PACK_REFRESH:   30*60*1000,       // silent refresh while the page is in use (applied only at an idle moment)
  /* ⭐ PM-3919 F (2026-11-11): "Refresh from Finale" — rx/refresh.js. The job contract is Procurement & Merchandising/routines/job-receiving-refresh-tablet-data.md
     ("Page contract"). Limits live HERE, never as literals (_shared/APP-PROGRESS-STATUS.md rule 3). */
  REFRESH_INSTALLED:    true,       // ⭐ ON 2026-11-17 (bundle 20261117-203728-f1c1 applied: kind installed, switch receiving-refresh pack+catalog ON). ⛔ NEVER OFFER A CONTROL THAT CANNOT WORK (2026-11-12, review S7): the job kind `receiving.refresh_tablet_data` is STAGED on the mini until Jack signs
                                    // the bundle; until then a pressed row is REFUSED within seconds and opens an error-board row. While false NO "Refresh from Finale" button or menu item is
                                    // drawn anywhere — the list-age line and the stale lead still show, with the plain "Refresh delivery list" re-read instead. To turn it on: set true
                                    // and deploy (a test/preview tablet can set localStorage rx_refresh_on = "1"). Same pattern as READER_INSTALLED in rx/photocap.js.
  /* ⭐ PM5 (dropoff-planner, 2026-11-12): vendor drop-off POs — rx/dropoffs.js. "Lock now" posts job `receiving.vendor_po_lock_now`. */
  LOCKNOW_INSTALLED:    true,       // ON 2026-11-17 (Jack: "get the switch on so it fully works"; mini switch receiving-dropoffs pack+post ON, bundle 20261117-110736-3776; job kind receiving.vendor_po_lock_now installed). ⛔ NEVER OFFER A CONTROL THAT CANNOT WORK: the job kind is STAGED until the lead's signed bundle installs it on the mini; while false
                                    // a not-ready drop-off says "ask purchasing to lock it" and has NO button. A test tablet can set localStorage rx_locknow_on = "1".
  LOCK_POLL_MS:         3*1000,     // read the lock job row this often
  LOCK_PICKUP_MS:       60*1000,    // the Mac mini must pick the lock job up within this
  LOCK_TOTAL_MS:        240*1000,   // total, from the press (the job's own timeout is 240 s)
  REFRESH_RESUME_MAX_MS: 6*3600*1000, // a saved job id older than this is dropped on reload (the row is long finished and its answer no longer matters)
  REFRESH_CAT_FALLBACK_MS: 60*1000, // when the RESULT carries no usable finished_utc / pages_ready_utc pair: the documented push + ~60 s for the barcode page
  REFRESH_CAT_FETCH_MS: 20*1000,    // one read of the barcode list (catalog.json) has this long, then "did not load" (the old list stays in use)
  CLOCK_SKEW_MS:        5*60*1000,  // a list "built" more than this much in the FUTURE by the tablet clock means the clock is wrong: its age is not known
  LIST_STALE_MS:        60*60*1000, // the delivery list is "may be out of date" past this age (the Not-on-the-KeHE-order card leads with it)
  REFRESH_POLL_MS:      3*1000,     // read the job row this often
  REFRESH_PICKUP_MS:    60*1000,    // the Mac mini must pick the job up within this (fast lane ~13 s)
  REFRESH_TOTAL_MS:     300*1000,   // total, from the press (the handler ends itself by 215 s; one retry is possible)
  REFRESH_STAGE_MS:     [10*1000, 40*1000], // while RUNNING: reading POs until 10 s, publishing until 40 s, then rebuilding barcodes (a time estimate — the row has no mid-run message)
  REFRESH_PACK_TRY_MS:  10*1000,    // after "done": re-read the delivery list this often ...
  REFRESH_PACK_WAIT_MS: 120*1000,   // ... for this long (OneDrive has to upload the new pack.json first)
  REFRESH_CAT_WAIT_MS:  120*1000,   // the longest we wait for the barcode page to publish (push + ~60 s)
  REFRESH_DONE_MS:      20*1000,    // a success message hides itself after this; a problem stays until OK
  FLOW_STALE:     6*3600*1000,      // the same clock as the mode question (MODE_STALE_HOURS)
  FLUSH_TICK:     15*1000,          // outbox retry cadence (the page's own retry is 45 s)
  TOAST_MS:       4000,
  AUTH_401_LIMIT: 10*60*1000,       // ROUND-2 (3): a 401 that survives a fresh token for this long ⇒ §9.12 "receive in the Finale app"
  /* ── locations ── */
  intents: { site: "tcfarm0.sharepoint.com:/sites/ClaudeAgents", list: "ReceivingIntents" },
  poster:  { path: "Receiving/poster_status.json" },        // on the ClaudeAgents site drive (§9.3)
  /* The pack lives in info@tc.farm's OneDrive (the staff app's `data.drive_id`, shell/config.json). ⛔ Never on
     GitHub Pages: PO quantities and the bin map must not be public (DECISIONS D3). */
  pack: { drive_id: "b!hJk_LsjqhE2esYNJF9MH7efG2Lh45dlNkuzHXebLE1NuSPSlvXdrRpSEUMpTF9I7",
          path: "TC Farm/Claude Files/Procurement & Merchandising/app/receiving/pack.json",
          schema: "tcfarm.receiving.pack/1", cache_key: "rx_pack_v1" },
  floorcount_url: "",             // the "Counting a shelf? Use Floor Count" link; empty ⇒ the link is not shown
  vendor: "kehe",
  flags: {
    gs1_split_autofill: false,
    practice_toggle: true,
    rollback_off: false,
    sentinel_page_mode: "shadow",
  },
  /* the flows RX knows and the steps each runs between "qty saved" and "commit".
     ⭐ A step with no registered handler is SKIPPED, so a flow whose steps have not shipped degrades to today's
     best-by-only commit instead of breaking. WP4b registers `shelf`, `stage`, `tray` (and may add `exceptions`). */
  flows: { bestby: [], direct: ["oncart","damage","overship","exceptions","nopo","shelf"], sort: ["oncart","damage","overship","exceptions","nopo","stage"], staged: ["damage","overship","nopo","tray"] },
  scan_log_max: 12,
  PHOTO_WAIT:     10*1000,          // round 5: Continue on the damage-photo card waits this long (twice) for an upload in flight
  SHELF_IDLE:     10*60*1000,       // round 4 (D12): shelf mode clears after this long with no case put away
  DRY_FALLBACK_BIN: "DZ-STOCK-11",  // PM-3919 (ruling R1, Jake 2026-11-11): the Dry shelf the panel names ONLY when an item has no shelf on record and nothing fits better.
                                    // ⛔ Refrigerated / Frozen never get a fallback — the panel says "Ask where this goes". Used only if the pack holds this bin and it is switched on.
};

/* ═══ COPY — UX design §8 plus the chip / pack / start strings ═══ */
const COPY = {
  /* scan + steps */
  scan_label_d0:   "Scan the item, then the shelf tag where you put it",   // PM-3333: one instruction, not "this OR that"
  d2_title:        "Now scan the shelf tag",
  split_rest:      "{n} units left — scan the next shelf tag",
  stage_title:     "Which cart? (Enter = top)",
  staged_flash:    "STAGED → {area} ({bin}) — not in Finale yet",
  put_flash:       "✓ {n} × {name} → {bin} · best by {yearFirst}",
  tray_hint:       "Scan the item, then the shelf tag where you put it.",
  wrong_product:   "Finish this case first — scan the shelf tag for {name}.",
  unknown_tag:     "That's not a shelf tag we know: {code}.",
  inactive:        "{bin} is switched off in Finale. Use another shelf, or tell purchasing.",
  temp:            "This is a {CLASS} shelf. {name} is {CLASS}.",
  fefo:            "Older stock is in backstock. Newer stock goes behind it.",
  over:            "{k} of {n} {unit} — {over} more than ordered. Put it away; purchasing sorts out the extra.",
  complete:        "this completes the line ({k} of {n} {unit})",
  makes:           "this makes {k} of {n} {unit}",
  prog:            "This order: {k} of {n} {unit} scanned in so far",      // PM-3297: before THIS case (misuse review: "scanned", not "received")
  prog_left:       "{l} to go",
  prog_done:       "the line is already complete",
  prog_over:       "already {o} {unit} over",
  no_po:           "Not on the KeHE order. You will be asked to set it aside.",
  no_po_short:     "Not on the KeHE order.",
  /* ⭐ PM-2907 / the PO picker (Jack 2026-11-02: "they should be able to select what PO they are working on"; flag an older PO) */
  po_chip:         "PO {po} · {due}",
  po_change:       "Change PO",
  po_older:        "Older order. This week's KeHE order is PO {newest}. Only keep PO {po} if this case is late from that order.",
  po_picked:       "picked by you",
  po_pick_title:   "Which order did this case come on?",
  po_pick_row:     "PO {po} · {due} · {left} {unit} still to come",
  po_pick_newest:  "this week's",
  po_pick_newest_item: "newest with this item",
  po_older_only:   "Only last week's PO {po} has this item. It is not on this week's order (PO {newest}), so this case is late from PO {po}.",
  po_pick_cancel:  "Keep PO {po}",
  poster_down:     "Finale posting is delayed. Your scans are safe — keep going.",
  poster_down_det: "Last check {ago} ago.",
  practice:        "Practice run — also receive these in the Finale app.",
  practice_quiet:  "Practice run — the Finale app is still how you receive.",
  denied:          "Finale queue unreachable — receive in the Finale app.",
  rx_off:          "Receiving into Finale is OFF on this tablet. These scans save best-by dates only — they do NOT receive the PO. Stop and tell the buyer.",
  rx_off_forced:   "Receiving into Finale is switched off on this tablet. These scans save best-by dates only — they do NOT receive the PO.",
  denied_detail:   "This put-away was not sent to Finale. Receive it in the Finale app.",
  /* start screen */
  start_h:         "Today's delivery",
  start_how:       "How are you receiving?",
  start_direct_only: "Receive and put away",
  tile_bestby:     "Best-by only (as before)",
  tile_bestby_sub: "Scan case, date, count. No shelf step.",
  tile_direct:     "Receive and put away — one scan",
  tile_direct_sub: "Scan the item, date and count, then the shelf tag. In Finale right away. Scan a shelf tag first to fill one shelf.",
  tile_sort:       "Sort to carts — two scans",
  tile_sort_sub:   "At the pallet: scan, date and count, it names the cart. At the shelf: scan it again, then the tag. In Finale at the second scan.",
  practice_toggle: "Practice: also scan the shelf tag",
  practice_hint:   "For one volunteer. Nothing is posted to Finale — receive in the Finale app as usual. Turns off at midnight.",
  shadow_note:     "Practice period: scans are saved as before. Nothing from here is posted to Finale yet.",
  audit_link:      "Old audit here",
  btn_change:      "Change",
  btn_hide:        "Hide",
  mini_practice_on:  "practice on",
  mini_practice_off: "practice off",
  floorcount_link: "Counting a shelf? Use Floor Count",
  pick_flow_first: "Choose how you are receiving first — put away here, or sort first.",
  pick_flow_not_recorded: "That scan was not recorded.",
  finish_first:    "Finish this case first.",
  po_one:          "KeHE PO {po} · {due} · {lines} lines · {recv} received",
  po_many_h:       "{n} KeHE deliveries open",
  po_many_row:     "{po} · {due} · {left} left",
  po_many_hint:    "Scans match the right one automatically.",
  po_none_h:       "No KeHE delivery is due today.",
  po_none_b:       "Best-by dates still save. Nothing goes into Finale. If a truck is here, tell purchasing.",
  subst_h:         "Supplemental order lines expected —",
  subst_b:         "they appear on the Finale order once KeHE confirms.",
  subst_c:         "If it is on the truck, scan it as usual; nothing is wrong.",
  subst_po:        "Supplemental order (PO {po})",
  due_today:       "due today",
  due_tomorrow:    "due tomorrow",
  due_late:        "due {dow} (late)",
  pack_from:       "Delivery list from {at}",
  pack_from_ago:   "Delivery list from {at} ({ago} ago)",
  pack_not_today:  "Delivery list is from {when} — not built today yet.",
  pack_none:       "Today's delivery list didn't load. Scans save on this tablet; PO matching is off until it loads.",
  pack_step1:      "Step 1 of 2 · Reading today's delivery list",
  pack_step2:      "Step 2 of 2 · Saving it on this tablet",
  pack_limit_cached: "Couldn't load it ({why}). Using the copy from {at} today.",
  pack_limit_cached_old: "Couldn't load it ({why}). Using the copy from {when}.",
  pack_offline:    "Offline — using the delivery list saved at {at}.",
  pack_bad:        "the list on the server isn't a delivery list",
  pack_denied:     "this tablet isn't allowed to read it",
  pack_missing:    "no delivery list has been built yet",
  pack_nonet:      "no network",
  pack_timeout:    "it took too long",
  btn_refresh:     "Refresh",
  btn_try_again:   "Try again",
  btn_details:     "Details",
  /* strip */
  strip_po:        "PO {po} · {done}/{total} lines",
  strip_older:     "· +{n} older ({what})",
  strip_nopo:      "No PO on this list",
  strip_live:      "Finale LIVE · checked {ago} ago",
  strip_practice:  "Practice (not posting)",
  strip_off:       "Finale off",
  strip_delayed:   "Finale posting delayed · {ago}",
  strip_staged:    "Staged {n}",
  strip_tablet:    "On tablet {n}",
  /* menu */
  menu_sounds_on:  "Sounds on",
  menu_sounds_off: "Sounds off",
  menu_refresh:    "Refresh delivery list",
  menu_signout:    "Sign out",
  menu_fixes:      "Barcode corrections",
  menu_flow:       "Change how I'm receiving",
  /* chips (UX §3.4) */
  chip_ontablet:   "On tablet",
  chip_ontablet_t: "Saved on this tablet. Sends when the network is back.",
  chip_sending:    "Sending…",
  chip_saved:      "Saved",
  chip_waiting:    "Waiting for Finale {clock}",
  chip_slow:       "Waiting {clock} — slow",
  chip_alert:      "Waiting {clock} — purchasing told",
  chip_waiting_t:  "Usually under 2 minutes. Your scan is safe.",
  chip_infinale:   "In Finale ✓",
  chip_reversed:   "Taken back out of Finale (receipt cancelled)",
  chip_held:       "Held for purchasing",
  chip_refused:    "Refused",
  chip_practice:   "Not posted (practice)",
  chip_staged:     "Staged → {area}",
  chip_receive_app:"Receive in Finale app",
  chip_denied_unsure:"Not confirmed — tell purchasing",
  denied_unsure_detail:"This put-away may already be on Finale's list, but this tablet could not confirm it. Don't receive it again — purchasing checks it.",
  chip_signin:     "Held — sign in again",
  chip_signin_t:   "Kept on this tablet. It sends after you sign in again (the banner at the top).",
  chip_cancelled:  "Cancelled",
  chip_checking:   "Checking with Finale",
  chip_damaged:    "{n} damaged",
  chip_fixsent:    "correction sent",
  /* history */
  hist_all: "All", hist_waiting: "Waiting", hist_problems: "Problems", hist_staged: "Staged",
  hist_show_all:   "Show all",
  col_shelf: "Shelf", col_status: "Status",
  shelf_none:      "—",
  shelf_typed:     "typed, not scanned",
  tile_cases: "Cases", tile_infinale: "In Finale", tile_waiting: "Waiting", tile_problems: "Problems", tile_notyping: "No typing",
  /* drawer */
  drawer_close:    "Close",
  drawer_po:       "PO {po} · line {line} · {k} of {n} {unit}",
  drawer_change_shelf: "Change shelf",
  drawer_tell_julia:   "Moved it? Tell purchasing",
  drawer_not_all_fit:  "Not all fit?",
  drawer_shelf_prompt: "Scan or type the new shelf tag",
  drawer_shelf_save:   "Save",
  drawer_shelf_unknown:"That's not a shelf tag we know: {code}.",
  drawer_shelf_off:    "{bin} is switched off in Finale. Use another shelf, or tell purchasing.",
  fix_sent:        "Finale already has this — sent to purchasing to correct there.",
  cancel_too_late: "This is already in Finale. Purchasing will reverse it there.",
  split_refused:   "That split could not be recorded — Finale already had the whole case. Purchasing will fix it.",
  last_split_kept: "Not split — all {n} units stay on {bin}.",
  store_full:      "This tablet's storage is full — keep this page open until \"On tablet\" is 0, then tell purchasing.",
  undone:          "Cancelled — nothing was sent to Finale.",
  /* PO drawer */
  po_progress:     "{done} of {total} lines · {pct}%",
  po_f_notstarted: "Not started", po_f_partial: "Partial", po_f_done: "Done", po_f_over: "Over",
  po_f_problems:   "Problems", po_f_notpo: "Not on PO", po_f_all: "All",
  po_search_ph:    "Find an item",
  po_line_of:      "{k} of {n} {unit}",
  po_empty:        "No lines match.",
  po_loading:      "Reading the delivery list…",
  /* qty card */
  qty_from_po:     "from the PO",
  qty_learned:     "learned from earlier cases",
  qty_finale:      "Finale case size",
  qty_kehe:        "KeHE case pack",
  qty_session:     "you entered it earlier today",
  qty_full:        "Full case",
  qty_part:        "Part case",
  qty_full_hint:   "Full case teaches us the case size.",
  qty_size_changed:"Case size changed",
  qty_size_q:      "Use {n} per case from now on for this item? (Today on this tablet; everywhere after the next update.)",
  qty_size_yes:    "Yes, use {n}",
  qty_size_no:     "No",
  qty_damaged:     "Some damaged",
  /* PM-3916: the live readout under the box (display only) + the helper that names the case size */
  qty_help:        "{c} per case.",
  qty_read_full:   "{k} full {cases}",
  qty_read_mix:    "{k} {cases} + {r} {units}",
  qty_read_part:   "Part case, {n} of {c}",
  /* PM-3917: a PO line counted in packs (1 on the PO) that stocks N selling units */
  po_pack_note:    "{q} on the PO = {n} units",
  dmg_q:           "How many units are damaged?",
  dmg_save:        "Save",
  dmg_cancel:      "Cancel",
  dmg_all:         "Nothing to put away — recorded as damaged for purchasing.",
  dmg_unknown:     "You entered {k} damaged. Without a count they would be lost from the KeHE credit list. Type how many came in GOOD, or:",
  dmg_all_yes:     "All {k} are damaged — none good",
  dmg_clear:       "Clear the damaged number",
  notpo_setaside:  "Set it aside",
  setaside_flash:  "Set aside — tell purchasing.",
  unnamed_flash:   "Saved unnamed — this one goes into Finale by hand (purchasing).",
  noqty_flash:     "Saved without a quantity — purchasing sorts it out.",
  btn_undo:        "Undo",
  btn_notallfit:   "Not all fit?",
  /* round 3 (Jack, 2026-10-19) */
  link_bestby_live: "Best-by only (no shelf scan)",
  bestby_live_on:   "On now — change it above.",
  menu_close:      "Close",
  overship_title:  "You've now received {n} of {item}.",
  overship_body:   "KeHE says it shipped {m}. Is {n} right?",
  overship_body_ordered: "The purchase order expects {m}. Is {n} right? (A typo here changes our inventory.)",
  overship_yes:    "Yes, {n} is right",
  overship_fix:    "Fix the count",
  /* PM-4236 (Jack 2026-11-17): units already received in the Finale app on this line */
  overout_title:   "{n} units were already received in Finale.",
  overout_title1:  "1 unit was already received in Finale.",
  overout_body:    "Is {t} the total, or {t} more ({all} in total)?",
  overout_total:   "{t} units is the total",
  overout_more:    "{t} more \u2014 {all} in total",
  overout_other:   "A different total",
  overtot_title:   "Confirm the total received",
  overtot_conflict: "{t} can't be the total: {n} units are already received in Finale.",
  overtot_body:    "{n} units of {item} are already received in Finale (outside the tablet){prior}. Type the total received for this order line, in units, including the {n} in Finale.",
  overtot_body1:   "1 unit of {item} is already received in Finale (outside the tablet){prior}. Type the total received for this order line, in units, including that 1.",
  overtot_prior:   ", and {p} more units were scanned before this case",
  overtot_label:   "Total received for this order line (units)",
  overtot_save:    "Confirm this total",
  overtot_low:     "The total can't be less than {min}: {n} units are already in Finale{prior}.",
  overtot_scan:    "That looked like a scan, not a number. Type the total by hand.",
  overtot_big:     "{v} units is far more than the {c} counted. Is {v} right? Press Confirm again to record it, or change the number.",
  overtot_bad:     "Type a whole number.",
  overtot_none:    "Finale already has all {n} \u2014 nothing recorded for this case.",
  /* 2026-11-25 (Jack): the over-count card asks for the real TOTAL instead of "Yes, {n} is right" (a double scan made Yes too easy) */
  overcount_title:  "More than KeHE shipped",
  overcount_title_ordered: "More than ordered",
  overcount_line:   "KeHE shipped {m} · you've scanned {n}",
  overcount_line_ordered: "Ordered {m} · you've scanned {n}",
  overcount_prompt: "Count what's in front of you. How many units in total for this order?",
  overcount_label:  "units",
  overcount_case:   "(1 case = {k} units)",
  overcount_undo:   "Undo last scan",
  overcount_save:   "Save count",
  overcount_qty:    "Change the last scan's quantity",
  overcount_bad:    "Type a whole number.",
  overcount_scan:   "That looked like a scan, not a number. Type the total by hand.",
  overcount_none:   "Already {prior} counted before this case — nothing recorded for it. To lower the count, fix the earlier scans in History.",
  overcount_short:  "That's {x} short of what KeHE shipped — it'll go on the shortage list.",
  overcount_short_ordered: "That's {x} short of what was ordered — it'll go on the shortage list.",
  overcount_rec_title: "Record {T}?",
  overcount_rec:    "Record {T}, {x} more than KeHE shipped?",
  overcount_rec_ordered: "Record {T}, {x} more than ordered?",
  overcount_rec_yes: "Yes, record {T}",
  overcount_recount: "Recount",
  overship_unknown:"We could not check what was received in the Finale app on this line.",
  btn_back_count:  "Back to the count",
  btn_close:       "Close",
  btn_cancel:      "Cancel",
  btn_back:        "Back",
  notput_area:     "Not put away yet",
  /* ⭐ PM-3919 F: Refresh from Finale + the age of the delivery list */
  rf_btn:          "Refresh from Finale",
  rf_btn_busy:     "Refreshing from Finale…",
  rf_menu_hint_in: "Sign in first",
  rf_why_signin:   "Sign in again first.",
  rf_why_offline:  "No signal. Connect to refresh.",
  rf_why_missing:  "This page is missing a part. Reload the page.",
  rf_step:         "Step {n} of 4 · {what}",
  rf_wait_pickup:  "Waiting for the Mac mini to pick it up…",
  rf_run1:         "Reading the purchase orders from Finale",
  rf_run2:         "Publishing the delivery list",
  rf_run3:         "Rebuilding barcodes",
  rf_apply_pack:   "Loading the new delivery list on this tablet",
  rf_apply_cat:    "Loading the new barcodes on this tablet",
  rf_wait_cat:     "Waiting for the new barcodes to publish",
  rf_retrying:     "The first try did not work ({why}). Trying once more…",
  rf_scanning:     "You can keep scanning. Usually under a minute, at most 5 minutes.",
  rf_old_stays:    "The old list stays in use.",
  rf_try_again:    "Try again",
  rf_ok:           "OK",
  rf_details:      "Details",
  rf_reload_pack:  "Reload the list now",
  rf_posting:      "Sending the request…",
  rf_post_failed:  "The request did not go through ({why}). {stays}",
  rf_lim_pickup:   "The Mac mini has not picked this up after 1 minute. {stays}",
  rf_lim_total:    "This is taking longer than 5 minutes. {stays} Scanning is not affected.",
  rf_refused:      "Refresh is not available on this tablet yet — tell the office.",
  rf_why_unavailable: "Refresh is not available on this tablet yet — tell the office.",
  rf_nosignal:     "No signal — still trying",
  rf_failed:       "The refresh did not work. {stays}",
  rf_off:          "Refresh is not switched on yet — ask the office. {stays}",
  rf_busy:         "A refresh is already running. Give it a minute, then try again.",
  rf_pack_built:   "Delivery list updated — built {at}",
  rf_pack_fresh:   "The delivery list was already up to date — built {at}",
  rf_pack_queued:  "The new delivery list is ready — it loads when you finish this case.",
  rf_pack_found:   "A newer delivery list was found — built {at}.",
  rf_pack_found_queued: "A newer delivery list was found (built {at}) — it loads when you finish this case.",
  rf_pack_late:    "The new list is still on its way — reload in a minute. {stays}",
  rf_pack_old:     "The delivery list did not change: {words}",
  rf_pack_after:   "Try again after {at}.",
  rf_cat_new:      "Barcodes updated",
  rf_cat_same:     "Barcodes were already up to date",
  rf_cat_reloaded: "Barcodes reloaded",
  rf_cat_late:     "The new barcodes are still publishing — reload in a minute.",
  rf_cat_old:      "Barcodes did not change: {words}",
  rf_cat_notloaded:"The new barcodes did not load. {stays}",
  rf_partial:      "Only part of the refresh worked.",
  rf_known:        "The office was told about this problem at {at} \u2014 no need to keep pressing Refresh.",
  list_built:      "The delivery list was built at {at} ({ago}).",
  list_none:       "No delivery list is loaded on this tablet.",
  list_unknown:    "The delivery list's build time is not known.",
  list_clock_wrong:"The delivery list was built at {at} — this tablet's clock looks wrong, so its age is not known.",
  list_future_srv: "The delivery list was built at {at}, which is later than the time now, so its age is not known.",
  list_stale_lead: "The list may be out of date — refresh it before setting this aside.",
  ago_now:         "just now",
};

function t(key, vars){
  let s = COPY[key];
  if(typeof s !== "string"){ try{ console.warn("rx COPY missing:", key); }catch(_){} return String(key); }
  if(vars) s = s.replace(/\{(\w+)\}/g, (m,k)=> (vars[k] === undefined || vars[k] === null) ? "" : String(vars[k]));
  return s;
}

window.GS1_SPLIT_AUTOFILL = !!CFG.flags.gs1_split_autofill;   // gs1.js only sets a default when undefined
window.__RXBOOT = { CFG, COPY, t };
})();
