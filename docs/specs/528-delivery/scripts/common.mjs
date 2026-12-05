// Sprint 12 mockup pass (#528): shared helpers. Not app code, not a test: run by hand.
// Data: seed.spec.ts (see its header). Then `node mock.mjs <out>` with the app on http://localhost:3000.
// Each shot is the real page (local stack) with injected markup styled by the design system's tokens: no app code
// changes. Paths are absolute to the cloud session that made them.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
export { chromium };
export const B = "http://localhost:3000";
export const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
export const id = (path) => path.split("/").pop();
export const S = "/tmp/claude-0/audit/state.json", C = "/tmp/claude-0/audit/client-state.json";
export const out = (d) => (mkdirSync(d, { recursive: true }), d);
export const PHONE = devices["iPhone 13"];

export const CSS = `
nextjs-portal{display:none!important}
.mk-hidden{display:none!important}
.mk-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 16px;border-radius:6px;font-size:14px;font-weight:500;white-space:nowrap;background:var(--surface);color:var(--foreground);box-shadow:inset 0 0 0 1px var(--line-strong)}
.mk-btn.p{background:var(--primary);color:var(--on-primary);box-shadow:none}
.mk-btn.dis{opacity:.5}
.mk-btn.sm{height:30px;padding:0 10px;font-size:13px}
.mk-btn.icon{width:36px;padding:0}
.mk-a{font-size:14px;color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px;white-space:nowrap}
.mk-a.d{color:var(--danger)}
.mk-tag{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;font-size:12px;font-weight:500;line-height:16px;white-space:nowrap;background:var(--surface-raised);color:var(--muted);box-shadow:inset 0 0 0 1px var(--line-strong)}
.mk-tag.s{background:var(--success-surface);color:var(--success);box-shadow:inset 0 0 0 1px var(--success-line)}
.mk-tag.d{background:var(--danger-surface);color:var(--danger-strong);box-shadow:inset 0 0 0 1px var(--danger-line)}
.mk-tag.a{background:var(--accent-surface);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-mono{font-family:var(--font-jetbrains-mono),ui-monospace,monospace}
.mk-sub{font-size:14px;color:var(--subtle)}
.mk-xs{font-size:12px;color:var(--subtle)}
.mk-muted{font-size:14px;color:var(--muted)}
.mk-h2{font-size:18px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.mk-h3{font-size:14px;font-weight:500}
.mk-col{display:flex;flex-direction:column}
.mk-row{display:flex;align-items:center}
.mk-rule{border-top:1px solid var(--line);margin:4px -20px}
.mk-card{border:1px solid var(--line);border-radius:10px;background:var(--surface)}
.mk-note{border-left:2px solid var(--line-strong);padding-left:10px;font-size:13px;color:var(--subtle)}
.mk-note.a{border-left-color:var(--accent-line);color:var(--muted)}
.mk-warn{display:flex;gap:8px;align-items:flex-start;border-radius:6px;padding:8px 10px;font-size:13px;background:var(--accent-surface);color:var(--muted);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-err{border-radius:6px;padding:8px 10px;font-size:13px;background:var(--danger-surface);color:var(--danger-strong);box-shadow:inset 0 0 0 1px var(--danger-line)}
.mk-seg{display:inline-flex;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line-strong);overflow:hidden}
.mk-seg span{padding:0 14px;height:32px;display:inline-flex;align-items:center;font-size:14px;color:var(--muted)}
.mk-seg span+span{box-shadow:inset 1px 0 0 var(--line-strong)}
.mk-seg span.on{background:var(--accent-surface);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-sw{position:relative;display:inline-block;height:18px;width:30px;border-radius:99px;background:var(--surface-sunken);box-shadow:inset 0 0 0 1px var(--line-strong);flex-shrink:0}
.mk-sw::after{content:"";position:absolute;top:3px;left:3px;width:12px;height:12px;border-radius:99px;background:var(--subtle)}
.mk-sw.on{background:var(--accent-surface);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-sw.on::after{left:15px;background:var(--accent-text)}
.mk-sw.dis{opacity:.45}
.mk-radio{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line-strong);background:var(--surface)}
.mk-radio.on{box-shadow:inset 0 0 0 1px var(--accent-line);background:var(--accent-surface)}
.mk-dot{width:16px;height:16px;border-radius:99px;box-shadow:inset 0 0 0 1px var(--line-active);flex-shrink:0;margin-top:2px;position:relative;background:var(--surface-sunken)}
.mk-radio.on .mk-dot::after{content:"";position:absolute;inset:4px;border-radius:99px;background:var(--accent-text)}
.mk-bar{height:6px;border-radius:2px;background:var(--line);overflow:hidden}
.mk-bar i{display:block;height:100%;background:var(--primary)}
.mk-bar.paused i{background:var(--line-active)}
.mk-drop{border:1px dashed var(--line-strong);border-radius:10px;padding:14px;text-align:center;font-size:14px;color:var(--muted);background:var(--surface-sunken)}
.mk-tbl{width:100%;border-collapse:collapse;text-align:left;table-layout:fixed}
.mk-tbl th{font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-size:12px;color:var(--faint);font-weight:400;padding:8px 12px;background:var(--surface-sunken);border-bottom:1px solid var(--line)}
.mk-tbl td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}
.mk-tbl tr:last-child td{border-bottom:0}
.mk-pick{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line-strong);background:var(--surface);font-size:13px;white-space:nowrap;max-width:100%;overflow:hidden}
.mk-pick b{font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-weight:400;color:var(--accent-text)}
.mk-menu{position:absolute;z-index:5;min-width:320px;border-radius:10px;border:1px solid var(--line-strong);background:var(--surface-raised);box-shadow:var(--shadow-popover);padding:4px}
.mk-menu div{padding:8px 10px;border-radius:6px;font-size:13px;display:flex;gap:8px;align-items:center}
.mk-menu div.on{background:var(--accent-surface)}
.mk-ellip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.mk-greendot{width:7px;height:7px;border-radius:9px;background:var(--success);display:inline-block}
.mk-label{position:fixed;z-index:99;right:8px;bottom:8px;font:500 11px var(--font-mono);color:var(--faint);background:var(--surface);padding:2px 6px;border-radius:4px;box-shadow:inset 0 0 0 1px var(--line)}
`;

export const ICON = {
  down: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 2v8m0 0 3.5-3.5M8 10 4.5 6.5M3 13.5h10"/></svg>`,
  lock: `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>`,
  chev: `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>`,
  warn: `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="var(--accent-text)" stroke-width="1.6" aria-hidden="true" style="flex-shrink:0;margin-top:1px"><path d="M8 2 1.5 13.5h13L8 2Z"/><path d="M8 6.5v3.2M8 11.6v.1"/></svg>`,
  file: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" style="flex-shrink:0"><path d="M4 1.5h5l3.5 3.5v9.5H4z"/><path d="M9 1.5V5h3.5"/></svg>`,
};

export async function open(browser, { state, url, phone, theme, w = 1280, h = 900 }) {
  const opts = phone ? { ...PHONE } : { viewport: { width: w, height: h }, deviceScaleFactor: 2 };
  const ctx = await browser.newContext({ ...opts, colorScheme: theme, ...(state ? { storageState: state } : {}) });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  const p = await ctx.newPage();
  await p.goto(B + url, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: CSS });
  await p.waitForTimeout(800);
  return { ctx, p };
}
