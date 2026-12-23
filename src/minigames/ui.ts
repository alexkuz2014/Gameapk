/**
 * Shared chrome for the Back Room games. Everything here is DOM + styling, so the
 * session classes in each game file stay importable from a node test.
 *
 * Styles live in this folder and are injected once into `<head>`, so a new game
 * never has to touch `src/styles.css` (the UI seam).
 */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

export function injectStyle(id: string, css: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

const BASE_CSS = `
.mg { display:flex; flex-direction:column; height:100%; min-height:0; padding:10px 12px 12px; gap:8px; }
.mg-head { display:flex; align-items:baseline; justify-content:space-between; gap:8px; flex-wrap:wrap; }
.mg-name { font-size:13px; letter-spacing:.14em; text-transform:uppercase; color:var(--lamp); white-space:nowrap; }
.mg-meters { display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
.mg-meters .chip { font-size:11px; padding:3px 7px; }
.mg-status { min-height:18px; font-size:13px; color:var(--bone); opacity:.86; }
.mg-status.bad { color:#e0a08a; }
.mg-status.good { color:var(--lamp); }
.mg-body { flex:1; min-height:0; display:flex; flex-direction:column; gap:8px; }
.mg-foot { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.mg-bar { height:6px; border-radius:3px; background:rgba(232,223,206,.14); overflow:hidden; }
.mg-bar > i { display:block; height:100%; background:var(--lamp); transition:width .12s linear; }
.mg-bar.rot > i { background:var(--rot); }
.mg-bar.rust > i { background:var(--rust); }
.mg-hint { font-size:11px; letter-spacing:.06em; text-transform:uppercase; opacity:.5; }
`;

export function injectBaseStyle(): void {
  injectStyle("mg-base-css", BASE_CSS);
}

export interface Shell {
  wrap: HTMLDivElement;
  status: HTMLDivElement;
  body: HTMLDivElement;
  foot: HTMLDivElement;
  meters: HTMLDivElement;
  setStatus(text: string, tone?: "bad" | "good" | ""): void;
}

/** Head (name + meters) / status line / body / footer, the same in all five games. */
export function makeShell(host: HTMLElement, name: string): Shell {
  injectBaseStyle();
  const wrap = el("div", "mg");
  const head = el("div", "mg-head");
  head.appendChild(el("div", "mg-name", name));
  const meters = el("div", "mg-meters");
  head.appendChild(meters);
  const status = el("div", "mg-status");
  const body = el("div", "mg-body");
  const foot = el("div", "mg-foot");
  wrap.append(head, status, body, foot);
  host.replaceChildren(wrap);
  return {
    wrap,
    status,
    body,
    foot,
    meters,
    setStatus(text, tone = "") {
      status.textContent = text;
      status.className = "mg-status" + (tone ? " " + tone : "");
    },
  };
}

export function meter(label: string, value: string): HTMLSpanElement {
  const chip = el("span", "chip", `${label} ${value}`);
  return chip;
}

export function bar(fraction: number, tone?: "rot" | "rust"): HTMLDivElement {
  const outer = el("div", "mg-bar" + (tone ? " " + tone : ""));
  const fill = el("i");
  fill.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
  outer.appendChild(fill);
  return outer;
}

/**
 * Frame driver. Uses the timestamp requestAnimationFrame hands you, so no game
 * ever reads the wall clock itself: same dt sequence + same taps = same result.
 */
export function rafLoop(step: (dtMs: number) => void): () => void {
  let last = -1;
  let running = true;
  let handle = 0;
  const frame = (ts: number): void => {
    if (!running) return;
    if (last < 0) last = ts;
    const dt = Math.min(64, ts - last);
    last = ts;
    step(dt);
    handle = requestAnimationFrame(frame);
  };
  handle = requestAnimationFrame(frame);
  return () => {
    running = false;
    cancelAnimationFrame(handle);
  };
}
