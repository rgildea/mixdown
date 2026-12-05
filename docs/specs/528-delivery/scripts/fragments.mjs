// Sprint 12 mockup pass (#528): the injected markup, as HTML strings. Copy is the proposal (our own words).
import { ICON } from "./common.mjs";

export const EXTRA_CSS = `
.mk-trow{display:grid;grid-template-columns:28px minmax(0,1fr) 300px;gap:4px 12px;padding:10px 0;border-top:1px solid var(--line);align-items:start}
.mk-trow .t{font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-size:13px;color:var(--faint);padding-top:7px}
.mk-trow .n{padding-top:6px;font-size:14px}
.mk-trow .f{grid-column:2 / 4;font-size:12px;color:var(--subtle);display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.mk-xrow{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:4px 10px;padding:9px 0;border-top:1px solid var(--line);align-items:center}
.mk-xrow .w{grid-column:2 / 4}
.mk-dlrow{display:grid;grid-template-columns:28px minmax(0,1fr) auto auto;gap:4px 14px;padding:10px 16px;border-top:1px solid var(--line);align-items:center;font-size:14px}
@media (max-width:640px){
  .mk-trow{grid-template-columns:24px minmax(0,1fr)}
  .mk-trow .p{grid-column:2}
  .mk-trow .f{grid-column:2}
  .mk-dlrow{grid-template-columns:22px minmax(0,1fr) auto;padding:10px 12px}
  .mk-dlrow .sz{display:none}
  .mk-hide-phone{display:none!important}
}
`;

const pick = (v, name, tag = "") =>
  `<span class="mk-pick"><b>${v}</b><span class="mk-ellip">${name}</span>${tag}<span style="color:var(--subtle)">${ICON.chev}</span></span>`;

// The per-track list of what goes out (#103). `menu` opens Low Tide's version picker.
export function tracksBlock({ menu = false } = {}) {
  const menuHtml = menu
    ? `<div class="mk-menu" style="top:40px;right:0">
        <div class="on"><b class="mk-mono" style="font-weight:400;color:var(--accent-text)">v3</b><span>low_tide_master_gapless</span><span class="mk-tag a" style="margin-left:auto">Delivery render of v2</span></div>
        <div><b class="mk-mono" style="font-weight:400;color:var(--accent-text)">v2</b><span>low_tide_mix2</span><span class="mk-tag s" style="margin-left:auto">Approved by J.M.</span></div>
        <div><b class="mk-mono" style="font-weight:400;color:var(--subtle)">v1</b><span style="color:var(--muted)">low_tide_mix1</span></div>
      </div>`
    : "";
  return `
  <section class="mk-col" style="gap:2px">
    <div class="mk-row" style="justify-content:space-between"><h3 class="mk-h3">Tracks</h3><span class="mk-xs mk-hide-phone">The approved version of each, unless you pick another</span></div>
    <div class="mk-trow"><span class="t">01</span><span class="n">Low Tide</span>
      <span class="p" style="position:relative;text-align:right">${pick("v3", "low_tide_master_gapless")}${menuHtml}</span>
      <span class="f"><span class="mk-tag a">Delivery render of approved v2</span><span class="mk-mono">5.5 MB · sha 3f9a…c21e</span></span></div>
    <div class="mk-trow"><span class="t">02</span><span class="n">Paper Lanterns</span>
      <span class="p" style="text-align:right">${pick("v2", "paper_lanterns_mix2_brighter")}</span>
      <span class="f"><span class="mk-tag s">Approved by J.M.</span><span class="mk-mono">5.5 MB · sha 81c0…7e44</span></span></div>
    <div class="mk-trow"><span class="t">03</span><span class="n">Glasshouse</span>
      <span class="p" style="text-align:right">${pick("v1", "glasshouse_mix1")}</span>
      <span class="f"><span class="mk-tag s">Approved by J.M.</span><span class="mk-mono">5.5 MB · sha 0d27…b913</span></span></div>
    <div class="mk-trow"><span class="t">04</span><span class="n">Northbound</span>
      <span class="p" style="text-align:right">${pick("v1", "northbound_mix1")}</span>
      <span class="f"><span class="mk-tag s">Approved by J.M.</span><span class="mk-mono">5.5 MB · sha c4e8…19af</span></span></div>
    <div class="mk-trow"><span class="t">05</span><span class="n">Coda</span>
      <span class="p" style="text-align:right">${pick("v1", "coda_rough")}</span>
      <span class="f" style="display:block"><div class="mk-warn">${ICON.warn}<span>Not approved: J.M. asked for changes on v1. It goes out as it is if you release now.</span></div></span></div>
  </section>`;
}

// Extra files (#358). `state`: "done" (all uploaded) or "busy" (uploading, retrying, over the cap).
export function extrasBlock(state = "done") {
  const done = (name, size, sha) =>
    `<div class="mk-xrow">${ICON.file}<span class="mk-ellip mk-mono" style="font-size:13px">${name}</span><a class="mk-a" style="font-size:13px">Remove</a>
     <span class="w mk-xs mk-mono">${size} · sha ${sha}</span></div>`;
  const rows =
    state === "done"
      ? done("hollow_pines_stems.zip", "1.8 GB", "77b2…0e3d") +
        done("paper_lanterns_ddp.zip", "640 MB", "e91a…4c02") +
        done("artwork_3000px.jpg", "4.2 MB", "9c1e…a8f7") +
        done("credits_and_splits.pdf", "180 KB", "2b6d…51c9")
      : `<div class="mk-xrow">${ICON.file}<span class="mk-ellip mk-mono" style="font-size:13px">hollow_pines_stems.zip</span><a class="mk-a" style="font-size:13px">Cancel</a>
          <span class="w mk-col" style="gap:4px"><span class="mk-bar"><i style="width:64%"></i></span><span class="mk-muted" style="font-size:13px">Uploading… 1.15 of 1.8 GB (64%). About 3 min left.</span></span></div>
         <div class="mk-xrow">${ICON.file}<span class="mk-ellip mk-mono" style="font-size:13px">paper_lanterns_ddp.zip</span><a class="mk-a" style="font-size:13px">Cancel</a>
          <span class="w mk-col" style="gap:4px"><span class="mk-bar"><i style="width:3%"></i></span><span class="mk-muted" style="font-size:13px">Retrying (1 of 2): the connection dropped, so this file is starting again. 18 of 640 MB.</span></span></div>
         ${done("artwork_3000px.jpg", "4.2 MB", "9c1e…a8f7")}
         <div class="mk-xrow" style="align-items:start">${ICON.file}<span class="mk-ellip mk-mono" style="font-size:13px;color:var(--muted)">all_stems_96k.zip</span><a class="mk-a" style="font-size:13px">Dismiss</a>
          <span class="w mk-err">all_stems_96k.zip is 2.4 GB. Each file can be up to 2 GB: split it into smaller zips.</span></div>`;
  const used = state === "done" ? "2.4 GB of 20 GB" : "2.4 GB of 20 GB, 1.1 GB still uploading";
  return `
  <section class="mk-col" style="gap:8px">
    <div class="mk-row" style="justify-content:space-between;gap:12px"><h3 class="mk-h3">Extra files <span style="font-weight:400;color:var(--subtle)">(optional)</span></h3><span class="mk-xs mk-mono">${used}</span></div>
    <div class="mk-drop">Drop stems, artwork, PDFs or a DDP here, or <span class="mk-a">choose files</span><div class="mk-xs" style="margin-top:4px">Any type, up to 2 GB each. Clients download them as they are.</div></div>
    <div class="mk-col">${rows}</div>
  </section>`;
}

// Free or Require payment (#103): one visible choice, no default. `choice`: null | "free" | "paid".
export function paymentBlock(choice, mode = "listen") {
  if (mode === "open")
    return `
  <section class="mk-col" style="gap:8px">
    <h3 class="mk-h3">Payment</h3>
    <div class="mk-radio ${choice === "free" ? "on" : ""}"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span style="font-size:14px;font-weight:500">Free download</span><span class="mk-sub">J.M. can download the files as soon as you release them.</span></span></div>
    <div class="mk-radio" style="opacity:.5"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span style="font-size:14px;font-weight:500">Require payment</span><span class="mk-sub">Clients can already download every track on this project.</span></span></div>
    <p class="mk-xs">To require payment, turn off “Allow downloads before release” in <span class="mk-a" style="font-size:12px">Share</span> first.</p>
  </section>`;
  return `
  <section class="mk-col" style="gap:8px">
    <h3 class="mk-h3">Payment</h3>
    <div class="mk-radio ${choice === "free" ? "on" : ""}"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span style="font-size:14px;font-weight:500">Free download</span><span class="mk-sub">J.M. can download the files as soon as you release them.</span></span></div>
    <div class="mk-radio ${choice === "paid" ? "on" : ""}"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span style="font-size:14px;font-weight:500">Require payment</span><span class="mk-sub">The files stay locked until you mark the project paid. On this project clients already hear full quality before they pay (Listen only).</span></span></div>
  </section>`;
}

export function releaseFooter({ ready, hint }) {
  return `<div class="mk-row" style="justify-content:space-between;gap:12px;flex-wrap:wrap">
    <span class="mk-xs" style="max-width:340px">${hint}</span>
    <span class="mk-row" style="gap:12px;margin-left:auto"><span class="mk-btn">Cancel</span><span class="mk-btn p ${ready ? "" : "dis"}">Release to J.M.</span></span></div>`;
}

export function releaseBody({ menu = false, extras = "done", payment = "free", mode = "listen" } = {}) {
  const ready = extras === "done" && payment;
  const hint = extras !== "done" ? "Release waits for the extra files to finish uploading." : !payment ? "Pick Free download or Require payment." : "J.M. gets an email if they asked for one. You can withdraw or release again later.";
  return `${tracksBlock({ menu })}<div class="mk-rule"></div>${extrasBlock(extras)}<div class="mk-rule"></div>${paymentBlock(payment, mode)}<div class="mk-rule"></div>${releaseFooter({ ready, hint })}`;
}

export const releaseIntro = `<div class="mk-col" style="gap:4px"><h2 class="mk-h2">Release files</h2>
  <p class="mk-sub">What J.M. can download from the review link once you release. 4 of 5 tracks are approved.</p></div>`;

// The active delivery, once released (#103): summary, items, withdraw and release again.
export function releasedBody() {
  const it = (n, t, f, s) => `<div class="mk-xrow"><span class="mk-mono" style="font-size:13px;color:var(--faint)">${n}</span><span class="mk-col" style="gap:2px;min-width:0"><span style="font-size:14px">${t}</span><span class="mk-xs mk-mono mk-ellip">${f}</span></span><span class="mk-xs mk-mono">${s}</span></div>`;
  return `
  <div class="mk-row" style="gap:10px;flex-wrap:wrap"><span class="mk-tag s">Released</span><span class="mk-sub">Dec 5, 14:02 · Free download · 5 tracks and 4 extra files, 2.4 GB</span></div>
  <div class="mk-note a">Paper Lanterns has a newer version (v3) than the one delivered (v2). Release again to send it.</div>
  <section class="mk-col">
    ${it("01", "Low Tide", "low_tide_master_gapless.mp3 · stands for approved v2", "sha 3f9a…c21e")}
    ${it("02", "Paper Lanterns", "paper_lanterns_mix2_brighter.mp3", "sha 81c0…7e44")}
    ${it("03", "Glasshouse", "glasshouse_mix1.mp3", "sha 0d27…b913")}
    ${it("04", "Northbound", "northbound_mix1.mp3", "sha c4e8…19af")}
    ${it("05", "Coda", "coda_rough.mp3 · not approved", "sha 5a10…d2e6")}
    ${it("+4", "Extra files", "stems, DDP, artwork, credits", "2.4 GB")}
  </section>
  <p class="mk-xs">Downloads so far: J.M. took 3 files. Withdrawing stops new downloads; files already downloaded stay with them.</p>
  <div class="mk-row" style="justify-content:space-between;gap:12px;flex-wrap:wrap"><a class="mk-a d">Withdraw…</a><span class="mk-row" style="gap:12px"><span class="mk-btn">Done</span><span class="mk-btn">Release again…</span></span></div>`;
}

// #427: the first-share questions. q1: null | "yes" | "no"; lossless: Yes but switched to full quality; dl: downloads on.
export function accessBlock({ q1 = null, lossless = false, dl = false, unpaid = false, title = "Before you share" } = {}) {
  const preview = q1 === "yes" && !lossless;
  let q1line = "";
  if (q1 === "yes" && !lossless)
    q1line = `<p class="mk-note a">Clients hear a 192 kbit/s preview copy until you release the files, so the masters stay with you. They can still record what they hear. <a class="mk-a" style="font-size:13px">Let them hear full quality</a></p>`;
  if (q1 === "yes" && lossless)
    q1line = `<div class="mk-warn">${ICON.warn}<span>Clients hear full quality before they pay. Anyone with the link could save the files from the player. <a class="mk-a" style="font-size:13px">Use the preview copy</a></span></div>`;
  if (q1 === "no")
    q1line = `<p class="mk-note">Clients hear full quality. Want to keep the masters back until release? <a class="mk-a" style="font-size:13px">Use a preview copy</a></p>`;
  const q2 = preview
    ? ""
    : `<div class="mk-col" style="gap:6px">
        <div class="mk-row" style="justify-content:space-between;gap:16px"><span class="mk-col" style="gap:2px"><span class="mk-h3">Allow downloads before release?</span>
          <span class="mk-sub">${unpaid ? "Not while the released files wait for payment. Mark the delivery paid, or withdraw it, first." : q1 === "yes" ? "Turn off “Get paid” to allow downloads." : "Clients can download the current version of each track."}</span></span>
          <span class="mk-row" style="gap:8px;font-size:14px;${q1 === "yes" || unpaid ? "color:var(--faint)" : ""}"><span class="mk-sw ${dl ? "on" : ""} ${q1 === "yes" || unpaid ? "dis" : ""}"></span>${dl ? "On" : "Off"}</span></div>
        ${dl ? `<div class="mk-warn">${ICON.warn}<span>Clients can download every track's current version now, before you release or get paid, and pass it on.</span></div>` : ""}
      </div>`;
  return `
  <section class="mk-col" style="gap:12px">
    <h3 class="mk-h3" style="color:var(--subtle);font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-size:12px;font-weight:400">${title.toUpperCase()}</h3>
    <div class="mk-col" style="gap:8px">
      <div class="mk-row" style="justify-content:space-between;gap:16px;flex-wrap:wrap"><span class="mk-h3">Get paid before files go out?</span>
        <span class="mk-seg"><span class="${q1 === "yes" ? "on" : ""}">Yes</span><span class="${q1 === "no" ? "on" : ""}">No</span></span></div>
      ${q1line}
    </div>
    ${q2}
  </section>`;
}

export function firstShareBody(opts) {
  const ready = Boolean(opts.q1);
  return `<div class="mk-col" style="gap:12px">
    <div class="mk-col" style="gap:4px"><h2 class="mk-h2">Share with your client</h2>
    <p class="mk-sub">One link for every track in Harbour Lights, including tracks you add later. Anyone with it can listen and leave comments without an account.</p></div>
    <div class="mk-rule"></div>
    ${accessBlock(opts)}
    <div class="mk-rule"></div>
    <div class="mk-row" style="justify-content:space-between;gap:12px;flex-wrap:wrap"><span class="mk-xs">${ready ? "You can change these later, here." : "Answer the first question to create the link."}</span>
      <span class="mk-row" style="gap:12px;margin-left:auto"><span class="mk-btn">Done</span><span class="mk-btn p ${ready ? "" : "dis"}">Create share link</span></span></div>
  </div>`;
}

// #427 client side: the Preview line under the player's details.
export const previewLine = `<p class="mk-note a" data-mk="preview" style="margin-top:6px">You're hearing a preview copy (192 kbit/s). Full-quality files come when Northside Studio releases them.</p>`;

// #359 client delivery card. state: "released" | "paid" | "withdrawn".
export function clientDelivery(state) {
  const files = [
    ["01", "Low Tide", "low_tide_master_gapless.mp3", "5.5 MB"],
    ["02", "Paper Lanterns", "paper_lanterns_mix2_brighter.mp3", "5.5 MB"],
    ["03", "Glasshouse", "glasshouse_mix1.mp3", "5.5 MB"],
    ["04", "Northbound", "northbound_mix1.mp3", "5.5 MB"],
    ["05", "Coda", "coda_rough.mp3", "5.5 MB"],
    ["", "Stems", "hollow_pines_stems.zip", "1.8 GB"],
    ["", "DDP image", "paper_lanterns_ddp.zip", "640 MB"],
    ["", "Artwork", "artwork_3000px.jpg", "4.2 MB"],
    ["", "Credits", "credits_and_splits.pdf", "180 KB"],
  ];
  if (state === "withdrawn")
    return `<section class="mk-card" data-mk="delivery" style="padding:16px;display:flex;flex-direction:column;gap:4px">
      <h2 class="mk-h3" style="font-size:16px">Files</h2>
      <p class="mk-sub">Northside Studio withdrew the files on Dec 6, so they can't be downloaded any more. Ask the studio if you still need them.</p></section>`;
  const locked = state === "paid";
  const rows = files
    .map(([n, t, f, s]) => `<div class="mk-dlrow"><span class="mk-mono" style="font-size:13px;color:var(--faint)">${n || ICON.file}</span>
      <span class="mk-col" style="gap:2px;min-width:0"><span>${t}</span><span class="mk-xs mk-mono mk-ellip">${f}</span></span>
      <span class="sz mk-xs mk-mono">${s}</span>
      ${locked ? `<span style="color:var(--faint)">${ICON.lock}</span>` : `<span class="mk-btn sm icon" style="width:30px" aria-label="Download">${ICON.down}</span>`}</div>`)
    .join("");
  const head = locked
    ? `<div class="mk-col" style="gap:4px"><div class="mk-row" style="gap:8px"><h2 class="mk-h3" style="font-size:16px">Files</h2><span class="mk-tag a">Ready once paid</span></div>
        <p class="mk-sub">Northside Studio has the final files ready. They unlock here once the studio marks your payment as received.</p></div>`
    : `<div class="mk-row" style="justify-content:space-between;gap:12px;flex-wrap:wrap"><div class="mk-col" style="gap:4px"><div class="mk-row" style="gap:8px"><h2 class="mk-h3" style="font-size:16px">Files</h2><span class="mk-tag s">Released</span></div>
        <p class="mk-sub">From Northside Studio, Dec 5 · 9 files, 2.4 GB</p></div>
        <span class="mk-btn p mk-hide-phone">${ICON.down}Download all (zip)</span></div>`;
  return `<section class="mk-card" data-mk="delivery" style="display:flex;flex-direction:column">
    <div style="padding:16px">${head}</div>${rows}
    ${locked ? "" : `<p class="mk-xs" style="padding:10px 16px;border-top:1px solid var(--line)">Each file is exactly what the studio released: the checksum is on the <span class="mk-a" style="font-size:12px">approval record</span>.</p>`}</section>`;
}
