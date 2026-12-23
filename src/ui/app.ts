import { BOSS_BY_ID, nightData, TOWERS, TOWER_LIST, POWERS } from "../content";
import { TUNING } from "../content/tuning";
import type { CurrencyId } from "../content/types";
import { getMiniGame, listMiniGames, registerMiniGame } from "../minigames/registry";
import { TRIAGE } from "../minigames/triage";
import type { MiniGame } from "../minigames/types";
import {
  affordableTowerDps,
  altarMaxHp,
  availableBuildings as buildingsList,
  buildingCostFor,
  buildingGateReason,
  build,
  buildsLeft,
  forecastFor,
  heroLevel,
  heroLevelUpCost,
  levelHero,
  nightLoot,
  nightSetup,
  relaunchSummary,
  squadDefs,
  squadDps,
  squadFactionBonusOf,
  startLanterns,
  todayIncomeLabel,
  applyNightResult,
  type Cost,
} from "../meta/ward";
import { NightSim, type NightResult } from "../sim/night";
import { drawBoard, drawLanePreview, projectPoint, unprojectPoint, type BoardInsets } from "../render/scene";
import { Rng } from "../sim/rng";
import { createStore, type SaveStore } from "../save/store";
import { newSave, type SaveState } from "../save/schema";
import { TOWER_SLOTS } from "../sim/lane";
import { BattleFeel, CalloutFeed, loadMotionPref, saveMotionPref, type MotionPref } from "./fx";
import * as heroSeam from "../sim/heroes";

type Screen = "title" | "ward" | "briefing" | "battle" | "dawn" | "backroom" | "triage";

const CURRENCY_LABEL: Record<string, string> = {
  grain: "Grain",
  timber: "Timber",
  herbs: "Herbs",
  silver: "Silver",
  antitoxin: "Antitoxin",
  shards: "Shards",
  oil: "Lamp Oil",
  study: "Study",
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html) node.innerHTML = html;
  return node;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", `btn ${cls}`);
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** Inline tower marks: three shapes, drawn in the six locked colours, no assets. */
const TOWER_GLYPH: Record<string, string> = {
  lamppost: `<svg viewBox="0 0 40 40" aria-hidden="true">
    <path d="M20 34 L20 14 M12 34 L28 34" stroke="#4A5259" stroke-width="3" stroke-linecap="round"/>
    <circle cx="20" cy="11" r="9" fill="rgba(242,183,100,0.16)"/>
    <rect x="15" y="5" width="10" height="12" rx="1" fill="#2A2724" stroke="#4A5259" stroke-width="1.6"/>
    <circle cx="20" cy="11" r="3" fill="#F2B764"/>
  </svg>`,
  bell: `<svg viewBox="0 0 40 40" aria-hidden="true">
    <path d="M9 34 L13 8 M31 34 L27 8 M13 8 L27 8" stroke="#4A5259" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M16 10 Q12 12 12 20 L28 20 Q28 12 24 10 Z" fill="#4A5259" stroke="#E8DFCE" stroke-opacity="0.5" stroke-width="1.2"/>
    <path d="M10 20 L30 20" stroke="#4A5259" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="20" cy="23" r="2.4" fill="#E8DFCE" fill-opacity="0.8"/>
  </svg>`,
  barricade: `<svg viewBox="0 0 40 40" aria-hidden="true">
    <rect x="6" y="16" width="28" height="14" fill="#3B342C" stroke="#E8DFCE" stroke-opacity="0.45" stroke-width="1.4"/>
    <path d="M6 21 L34 21 M6 26 L34 26" stroke="#E8DFCE" stroke-opacity="0.25" stroke-width="1.2"/>
    <path d="M12 16 L12 6 M20 16 L20 4 M28 16 L28 6" stroke="#4A5259" stroke-width="2.4" stroke-linecap="round"/>
    <ellipse cx="30" cy="28" rx="4" ry="3" fill="#6B7F4A" fill-opacity="0.45"/>
  </svg>`,
};

const ROLE_GLYPH: Record<string, string> = { tank: "⛨", dps: "✦", support: "✚" };

/**
 * The squad orders come from the sim's own table, so a new order is a button
 * the moment the sim gains it — no UI change, no stale list.
 */
const orderSeam = heroSeam as unknown as Record<string, unknown>;
const ORDER_TABLE = orderSeam["ORDERS"] as Record<string, { label: string; blurb?: string }> | undefined;
const ORDER_IDS: string[] = ORDER_TABLE ? Object.keys(ORDER_TABLE) : ["hold", "push"];
const ORDER_LABEL: Record<string, string> = ORDER_TABLE
  ? Object.fromEntries(Object.entries(ORDER_TABLE).map(([id, def]) => [id, def.label]))
  : { hold: "Hold", push: "Push" };
const ORDER_GLYPH: Record<string, string> = { hold: "⛨", push: "▲", focus: "◎" };

export class App {
  readonly store: SaveStore;
  readonly root: HTMLElement;
  save: SaveState;
  screen: Screen = "title";
  sim: NightSim | null = null;
  lastResult: { result: NightResult; loot: ReturnType<typeof applyNightResult> } | null = null;
  motion: MotionPref = loadMotionPref();
  private raf = 0;
  private triage: { destroy(): void } | null = null;
  private feel: BattleFeel | null = null;
  private dawnFromWin = false;
  private insets: BoardInsets = { top: 96, bottom: 130 };

  constructor(root: HTMLElement, store = createStore()) {
    this.root = root;
    this.store = store;
    this.save = store.load() ?? newSave(Date.now());
    if (!getMiniGame("triage")) registerMiniGame(TRIAGE);
    this.applyMotionClass();
  }

  persist(): void {
    this.store.save(this.save);
  }

  private applyMotionClass(): void {
    document.documentElement.classList.toggle("reduce-motion", this.motion === "reduced");
  }

  toggleMotion(): void {
    this.motion = this.motion === "full" ? "reduced" : "full";
    saveMotionPref(this.motion);
    this.applyMotionClass();
    this.feel?.setMotion(this.motion);
    this.show(this.screen);
  }

  show(screen: Screen): void {
    this.screen = screen;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.triage) {
      this.triage.destroy();
      this.triage = null;
    }
    const view = this.render();
    this.root.replaceChildren(view);
    this.persist();
  }

  private render(): HTMLElement {
    switch (this.screen) {
      case "title":
        return this.titleScreen();
      case "ward":
        return this.wardScreen();
      case "briefing":
        return this.briefingScreen();
      case "battle":
        return this.battleScreen();
      case "dawn":
        return this.dawnScreen();
      case "backroom":
        return this.backRoomScreen();
      case "triage":
        return this.triageScreen();
    }
  }

  private toast(message: string): void {
    document.querySelector(".toast")?.remove();
    const t = el("div", "toast", message);
    document.getElementById("app")?.appendChild(t);
    window.setTimeout(() => t.remove(), 1800);
  }

  // ------------------------------------------------------------------ title

  private titleScreen(): HTMLElement {
    const wrap = el("div", "title-screen");
    wrap.appendChild(el("div", "lamp-glyph"));
    wrap.appendChild(el("div", "kicker", "A plague asylum · thirty nights"));
    wrap.appendChild(el("h1", "title", "Last Ward"));
    const hasSave = this.save.night > 1 || this.save.day > 0;
    const summary = relaunchSummary(this.save);
    const copy = el("p", "body-copy");
    copy.style.margin = "0";
    copy.style.maxWidth = "330px";
    if (hasSave) {
      copy.innerHTML = `${summary.headline}<br/><span class="tiny">${summary.detail}</span>`;
    } else {
      copy.innerHTML =
        "They are already at the gate. You are the only one left.<br/><span class='tiny'>Nothing here runs on a timer. Every night is three minutes.</span>";
    }
    wrap.appendChild(copy);

    const col = el("div", "col");
    if (hasSave) {
      col.appendChild(
        button(this.save.dawnPending ? "Open the dawn" : `Night ${this.save.night}`, "primary", () => {
          this.show(this.save.dawnPending ? "dawn" : "ward");
        }),
      );
    }
    col.appendChild(
      button(hasSave ? "Start a new ward" : "Light the lamp", hasSave ? "ghost" : "primary", () => {
        if (hasSave && !window.confirm("Burn this ward and start again at Night 1?")) return;
        this.save = newSave(Date.now());
        this.dawnFromWin = false;
        this.show("briefing");
      }),
    );
    wrap.appendChild(col);

    const a11y = el("div", "a11y-row");
    const motionBtn = button(this.motion === "reduced" ? "Motion: reduced" : "Motion: full", "ghost", () =>
      this.toggleMotion(),
    );
    motionBtn.setAttribute("aria-pressed", String(this.motion === "reduced"));
    a11y.appendChild(motionBtn);
    a11y.appendChild(el("span", "tiny", this.motion === "reduced" ? "no shake, no flicker" : "shake, sparks, dawn bloom"));
    wrap.appendChild(a11y);
    return wrap;
  }

  // ------------------------------------------------------------------- hub

  private resourceStrip(): HTMLElement {
    const strip = el("div", "resource-strip");
    const keys: CurrencyId[] = ["grain", "timber", "herbs", "antitoxin"];
    for (const k of keys) {
      const cell = el("div", "resource");
      cell.appendChild(el("div", "amount num", fmt(this.save.resources[k] ?? 0)));
      cell.appendChild(el("div", "label", CURRENCY_LABEL[k] ?? k));
      strip.appendChild(cell);
    }
    return strip;
  }

  private heroCard(hero: ReturnType<typeof squadDefs>[number], mode: "ward" | "briefing"): HTMLElement {
    const card = el("div", "hero-card");
    const dot = el("div", `hero-dot ${hero.faction}`);
    dot.textContent = ROLE_GLYPH[hero.role] ?? "✦";
    card.appendChild(dot);
    const info = el("div", "col hero-meta");
    info.style.gap = "2px";
    const name = el("div");
    name.innerHTML = `${hero.name} <span class="chip plain">L${heroLevel(this.save, hero.id)}</span>`;
    info.appendChild(name);
    info.appendChild(
      el(
        "div",
        "tiny",
        mode === "briefing"
          ? `${hero.role} · ${Math.round(hero.hp)} HP · ${Math.round(hero.atk)} ATK`
          : `${hero.skills.map((s) => s.name).join(" · ")}`,
      ),
    );
    card.appendChild(info);
    return card;
  }

  private wardScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    const data = nightData(this.save.night);

    body.appendChild(el("div", "kicker", `Night ${this.save.night} · Act ${data.act} · ${data.actName}`));
    body.appendChild(el("h2", "", "The Ward"));
    body.appendChild(this.resourceStrip());

    if (this.save.dawnPending) {
      const banner = el("div", "panel");
      banner.innerHTML = `<div class="row between"><span>Dawn is unspent</span><span class="chip lamp">1 build ready</span></div>
        <div class="tiny" style="margin-top:6px">Income: ${todayIncomeLabel(this.save)}</div>`;
      body.appendChild(banner);
    }

    const squadHead = el("div", "section-head");
    squadHead.appendChild(el("div", "kicker plain", "Squad"));
    const bonus = squadFactionBonusOf(this.save);
    squadHead.appendChild(
      el("div", "chip " + (bonus > 0 ? "lamp" : "plain"), bonus > 0 ? `+${Math.round(bonus * 100)}% faction` : "mixed factions"),
    );
    body.appendChild(squadHead);

    for (const hero of squadDefs(this.save)) body.appendChild(this.heroCard(hero, "ward"));

    const built = Object.values(this.save.buildings).reduce((a, b) => a + b, 0);
    body.appendChild(el("div", "divider"));
    body.appendChild(
      el(
        "div",
        "tiny",
        `${built} building levels · ${buildsLeft(this.save)} crew free · altar ${altarMaxHp(this.save)} HP · ${startLanterns(this.save)} lanterns`,
      ),
    );

    // the one number the hub should answer: can tonight be held?
    const forecast = forecastFor(this.save);
    const you = squadDps(this.save) + affordableTowerDps(this.save);
    const ratio = you / Math.max(1, forecast.requiredDps);
    const tone = ratio >= 1 ? "good" : ratio >= 0.7 ? "amber" : "red";
    const brass = el("div", "panel tonight");
    const top = el("div", "row between");
    top.appendChild(el("span", "kicker plain", `Tonight · night ${this.save.night}`));
    top.appendChild(el("span", "chip " + (ratio >= 1 ? "rot" : ratio >= 0.7 ? "lamp" : "rust"), ratio >= 1 ? "holds" : `${Math.round(ratio * 100)}% of the line`));
    brass.appendChild(top);
    const fight = el("div", "tonight-line");
    fight.innerHTML = `<span class="num">${you}</span> <span class="tiny">DPS against</span> <span class="num">${forecast.requiredDps}</span> <span class="tiny">demanded</span>`;
    brass.appendChild(fight);
    const note = el("div", "tiny");
    note.textContent =
      tone === "good"
        ? `${forecast.enemyCount} bodies, ${forecast.waves} waves. The lane will keep.`
        : tone === "amber"
          ? `${forecast.enemyCount} bodies, ${forecast.waves} waves. Thin — keep Flare for the thick wave.`
          : `${forecast.enemyCount} bodies, ${forecast.waves} waves. Build or level before you light the lamps.`;
    brass.appendChild(note);
    body.appendChild(brass);

    const others = el("div", "tiny");
    others.style.color = "var(--ink-faint)";
    others.textContent = (["silver", "shards", "oil", "study"] as CurrencyId[])
      .map((k) => `${fmt(this.save.resources[k] ?? 0)} ${CURRENCY_LABEL[k]}`)
      .join(" · ");
    body.appendChild(others);

    const footer = el("div", "footer");
    footer.appendChild(button(`Begin Night ${this.save.night}`, "primary", () => this.show("briefing")));
    const row = el("div", "row");
    row.appendChild(button(`Back Room · ${this.save.resources.oil ?? 0} oil`, "ghost", () => this.show("backroom")));
    if (this.save.dawnPending) row.appendChild(button("Dawn", "ghost", () => this.show("dawn")));
    footer.appendChild(row);
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // -------------------------------------------------------------- briefing

  private briefingScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    const data = nightData(this.save.night);
    const forecast = forecastFor(this.save);
    const you = squadDps(this.save) + affordableTowerDps(this.save);
    const ratio = you / Math.max(1, forecast.requiredDps);
    const verdict = ratio >= 1 ? "good" : ratio >= 0.7 ? "amber" : "red";

    body.appendChild(el("div", "kicker", `Act ${data.act} · ${data.actName} · Night ${data.id}`));
    body.appendChild(el("h2", "", data.isBossNight ? `${forecast.bossName} comes` : "The lane is quiet"));

    const meter = el("div", "dps-meter");
    const compute = el("div", "dps-compute");
    const youCell = el("div", "dps-cell you");
    youCell.appendChild(el("span", "num", String(you)));
    youCell.appendChild(el("span", "cap", "your DPS"));
    const reqCell = el("div", "dps-cell req");
    reqCell.appendChild(el("span", "num", String(forecast.requiredDps)));
    reqCell.appendChild(el("span", "cap", "demanded"));
    compute.appendChild(youCell);
    compute.appendChild(reqCell);
    meter.appendChild(compute);

    // the bar is scaled to whichever is larger, so the demand line is always on-screen
    const scale = Math.max(1.3, ratio * 1.12);
    const track = el("div", "ratio-track");
    const fill = el("div", "ratio-fill" + (ratio < 1 ? " short" : ""));
    fill.style.width = `${Math.min(100, (ratio / scale) * 100).toFixed(1)}%`;
    const mark = el("div", "ratio-mark");
    mark.style.left = `${((1 / scale) * 100).toFixed(1)}%`;
    track.appendChild(fill);
    track.appendChild(mark);
    meter.appendChild(track);
    const legend = el("div", "ratio-legend");
    legend.appendChild(el("span", "", `${Math.round(ratio * 100)}% of the line`));
    legend.appendChild(el("span", "", ratio >= 1 ? "holds" : "short"));
    meter.appendChild(legend);
    body.appendChild(meter);

    const vBox = el("div", `verdict ${verdict}`);
    vBox.appendChild(el("span", "mark", ratio >= 1 ? "✓" : ratio >= 0.7 ? "!" : "✕"));
    vBox.appendChild(
      el(
        "span",
        "",
        ratio >= 1
          ? `You can hold this. ${forecast.enemyCount} bodies across ${forecast.waves} waves, ${fmt(forecast.totalHp)} HP.`
          : ratio >= 0.7
            ? `Tight. ${Math.round(ratio * 100)}% of the DPS the peak wave wants — use Flare on the thick waves.`
            : `You will probably be routed. ${Math.round(ratio * 100)}% of the DPS needed. Build first if you can.`,
      ),
    );
    body.appendChild(vBox);

    if (forecast.bossName && forecast.bossReadable) {
      const boss = el("div", "boss-card");
      const head = el("div", "boss-name");
      head.appendChild(el("span", "", forecast.bossName));
      head.appendChild(el("span", "chip rust num", `${fmt(forecast.bossHp)} HP`));
      boss.appendChild(head);
      boss.appendChild(el("div", "boss-tag", "boss · mechanic"));
      boss.appendChild(el("div", "tiny", forecast.bossReadable));
      body.appendChild(boss);
    }

    const preview = el("div", "schematic");
    const previewCanvas = el("canvas");
    preview.appendChild(previewCanvas);
    body.appendChild(preview);
    const squadLen = squadDefs(this.save).length;
    requestAnimationFrame(() => drawLanePreview(previewCanvas, squadLen));

    body.appendChild(el("div", "section-head"));
    const squadKick = el("div", "kicker plain", "Squad");
    body.lastChild!.appendChild(squadKick);
    body.lastChild!.appendChild(el("span", "chip plain", `${squadLen} in the lane`));
    for (const hero of squadDefs(this.save)) body.appendChild(this.heroCard(hero, "briefing"));

    const kit = el("div", "panel");
    const kitHead = el("div", "kicker plain", "In the run");
    kitHead.style.marginBottom = "8px";
    kit.appendChild(kitHead);
    const kitList = el("div", "kit-list");
    const kitLine = (k: string, v: string) => {
      const line = el("div", "kit-line");
      line.appendChild(el("span", "k", k));
      line.appendChild(el("span", "v", v));
      kitList.appendChild(line);
    };
    kitLine("towers", TOWER_LIST.map((t) => `${t.name} ${t.cost}`).join(" · "));
    kitLine("powers", `${POWERS.flare.name} ${POWERS.flare.cooldown}s · ${POWERS.antitoxin.name} ${POWERS.antitoxin.cooldown}s`);
    kitLine("ward", `${startLanterns(this.save)} lanterns · altar ${altarMaxHp(this.save)} HP`);
    kit.appendChild(kitList);
    body.appendChild(kit);

    const estimated = nightLoot(
      this.save.night,
      {
        outcome: "clear",
        night: this.save.night,
        kills: forecast.enemyCount,
        bossKilled: !!forecast.bossName,
        lanternsLeft: 0,
        wavesCleared: forecast.waves,
        wavesTotal: forecast.waves,
        altarHp: altarMaxHp(this.save),
        altarMaxHp: altarMaxHp(this.save),
        seconds: 0,
        enemiesAlive: 0,
      },
      this.save.wardSeed,
    );
    const take = el("div", "tiny");
    take.innerHTML =
      "If the ward holds, tonight pays about " +
      '<span style="color:var(--lamp)">' +
      estimated.grain +
      " Grain · " +
      estimated.timber +
      " Timber · " +
      estimated.antitoxin +
      " Antitoxin · " +
      estimated.shards +
      " Shard" +
      (estimated.shards === 1 ? "" : "s") +
      "</span>, plus 1 Silver per unspent lantern.";
    body.appendChild(take);

    const footer = el("div", "footer");
    const launchRow = el("div", "row");
    const back = button("Ward", "ghost back-btn", () => this.show("ward"));
    back.innerHTML = "‹ Ward";
    launchRow.appendChild(back);
    const launch = button("Light the lamps", "primary", () => {
      this.sim = new NightSim(nightSetup(this.save));
      this.feel = new BattleFeel(this.motion, this.sim.altarHp);
      this.show("battle");
    });
    launch.style.flex = "1";
    launchRow.appendChild(launch);
    footer.appendChild(launchRow);
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // ---------------------------------------------------------------- battle

  private battleScreen(): HTMLElement {
    const sim = this.sim;
    if (!sim) {
      this.show("ward");
      return el("div");
    }
    if (!this.feel) this.feel = new BattleFeel(this.motion, sim.altarHp);
    const feel = this.feel;

    const wrap = el("div", "screen");
    const field = el("div", "battlefield");
    const canvas = el("canvas");
    canvas.id = "board";
    field.appendChild(canvas);

    const hud = el("div", "hud");
    const top = el("div", "hud-top");

    const line = el("div", "hud-line");
    const left = el("div", "night", `Night ${sim.setup.night} · Wave <span id="waveNow">1</span>/${sim.waves.length}`);
    const right = el("div", "right");
    const speedWrap = el("div", "speed-toggle");
    speedWrap.setAttribute("role", "group");
    speedWrap.setAttribute("aria-label", "game speed");
    let speed = 1;
    for (const s of [1, 2, 3]) {
      const b = el("button", s === 1 ? "on" : "");
      b.textContent = `${s}×`;
      b.setAttribute("aria-label", `speed ${s} times`);
      b.addEventListener("click", () => {
        speed = s;
        [...speedWrap.children].forEach((c) => c.classList.remove("on"));
        b.classList.add("on");
      });
      speedWrap.appendChild(b);
    }
    right.appendChild(speedWrap);
    line.appendChild(left);
    line.appendChild(right);
    top.appendChild(line);

    // the Altar's danger state: a number, a hatched bar and a labelled alarm —
    // three cues, so nothing depends on telling rust from rot.
    const meter = el("div", "altar-meter");
    const meterLine = el("div", "meter-line");
    const meterLeft = el("div", "row");
    meterLeft.style.gap = "6px";
    const danger = el("span", "danger-tag", "▲ FRAYED");
    meterLeft.appendChild(el("span", "", "Altar"));
    meterLeft.appendChild(danger);
    const meterVal = el("span", "meter-value num", `${Math.round(sim.altarHp)}`);
    meterLine.appendChild(meterLeft);
    meterLine.appendChild(meterVal);
    meter.appendChild(meterLine);
    const bar = el("div", "altar-bar");
    const fill = el("div", "altar-fill");
    fill.style.width = "100%";
    bar.appendChild(fill);
    meter.appendChild(bar);
    top.appendChild(meter);

    const pipsRow = el("div", "row between");
    pipsRow.style.gap = "8px";
    const pips = el("div", "wave-pips");
    pips.style.flex = "1";
    for (let i = 0; i < sim.waves.length; i++) pips.appendChild(el("div", "pip"));
    pipsRow.appendChild(pips);
    const dps = el("span", "chip num", `${sim.currentDps()} dps`);
    dps.title = "squad + placed towers";
    pipsRow.appendChild(dps);
    const lanterns = el("span", "chip lamp num");
    lanterns.innerHTML = `<span class="lamp-dot"></span><span class="lamp-count">${sim.lanterns}</span>`;
    lanterns.title = "lanterns";
    pipsRow.appendChild(lanterns);
    top.appendChild(pipsRow);

    const bossHud = el("div", "boss-hud");
    const bossLine = el("div", "boss-line");
    const bossName = el("span", "bname", "");
    const bossMech = el("span", "mech", "");
    bossLine.appendChild(bossName);
    bossLine.appendChild(bossMech);
    const bossBar = el("div", "boss-bar");
    const bossFill = el("div", "boss-fill");
    const bossTick = el("div", "boss-tick");
    bossBar.appendChild(bossFill);
    bossBar.appendChild(bossTick);
    bossHud.appendChild(bossLine);
    bossHud.appendChild(bossBar);
    top.appendChild(bossHud);
    hud.appendChild(top);

    const bottom = el("div", "hud-bottom");
    const callRow = el("div", "call-row");
    const callBtn = el("button", "call-btn");
    callBtn.innerHTML = `<span class="lamp-dot"></span><span class="call-label">Call next wave</span>`;
    callBtn.addEventListener("click", () => {
      if (!sim.callNextWave()) this.toast("No wave to call");
    });
    callRow.appendChild(callBtn);
    bottom.appendChild(callRow);

    // callouts own a strip under the HUD: words never sit on top of numbers
    const calloutStrip = el("div", "callout-strip");
    calloutStrip.setAttribute("aria-live", "polite");
    top.appendChild(calloutStrip);
    const feed = new CalloutFeed();

    const powerRow = el("div", "power-row");
    const flareBtn = el("button", "power");
    flareBtn.innerHTML = `<span class="lbl">Flare</span><small>${POWERS.flare.cooldown}s</small><span class="cd"></span>`;
    const antiBtn = el("button", "power");
    antiBtn.innerHTML = `<span class="lbl">Antitoxin</span><small>${POWERS.antitoxin.cooldown}s</small><span class="cd"></span>`;
    powerRow.appendChild(flareBtn);
    powerRow.appendChild(antiBtn);
    bottom.appendChild(powerRow);

    // squad order: one labelled button per order the sim declares. No cycling,
    // so Focus is a choice a thumb makes, not something it falls into.
    const orderRow = el("div", "order-row");
    const orderCap = el("div", "order-cap", "Order");
    orderRow.appendChild(orderCap);
    const orderChoices = el("div", "order-choices");
    orderChoices.setAttribute("role", "group");
    orderChoices.setAttribute("aria-label", "squad order");
    const orderBtns = new Map<string, HTMLButtonElement>();
    for (const id of ORDER_IDS) {
      const b = el("button", "order");
      b.dataset.order = id;
      const def = ORDER_TABLE?.[id];
      b.innerHTML = `<span class="og" aria-hidden="true">${ORDER_GLYPH[id] ?? "•"}</span><span class="on-lbl">${ORDER_LABEL[id] ?? id}</span>`;
      b.title = def?.blurb ?? "";
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => {
        const applied = (sim.setOrder as unknown as (s: string) => boolean).call(sim, id);
        if (!applied) this.toast(sim.orderCd > 0 ? "The squad is still moving" : `${ORDER_LABEL[id] ?? id} already`);
      });
      orderBtns.set(id, b);
      orderChoices.appendChild(b);
    }
    orderRow.appendChild(orderChoices);
    const orderCd = el("div", "order-cd");
    orderRow.appendChild(orderCd);
    bottom.appendChild(orderRow);
    hud.appendChild(bottom);

    let flareArmed = false;
    flareBtn.addEventListener("click", () => {
      if (sim.flareCd > 0) {
        this.toast("Flare is not ready");
        return;
      }
      flareArmed = !flareArmed;
      flareBtn.classList.toggle("armed", flareArmed);
      flareBtn.querySelector(".lbl")!.textContent = flareArmed ? "Aim" : "Flare";
      this.drawNow();
    });
    antiBtn.addEventListener("click", () => {
      if (!sim.castAntitoxin()) this.toast("Antitoxin is not ready");
    });

    let dock: HTMLElement | null = null;
    let dockSlot: string | null = null;
    const closeDock = () => {
      dock?.remove();
      dock = null;
      dockSlot = null;
      callRow.style.display = "";
      this.drawNow();
    };

    const openDock = (slotId: string) => {
      closeDock();
      dockSlot = slotId;
      const label = TOWER_SLOTS.find((s) => s.id === slotId)?.label ?? "Slot";
      const existing = sim.towers.find((t) => t.slotId === slotId);
      dock = el("div", "tower-dock");

      const head = el("div", "dock-head");
      head.appendChild(el("span", "", existing ? `${TOWERS[existing.defId].name} · L${existing.level}` : label));
      const closeX = el("button", "btn icon ghost", "✕");
      closeX.setAttribute("aria-label", "close");
      closeX.addEventListener("click", closeDock);
      head.appendChild(closeX);
      dock.appendChild(head);

      if (existing) {
        const def = TOWERS[existing.defId];
        const cost = def.costL2 - def.cost;
        const note = el("div", "tiny", def.desc);
        dock.appendChild(note);
        if (existing.level < 2) {
          const b = button(`Raise to L2 · ${cost}`, "primary", () => {
            if (sim.upgradeTower(existing.id)) closeDock();
            else this.toast("Not enough lanterns");
          });
          b.disabled = sim.lanterns < cost;
          dock.appendChild(b);
        } else {
          dock.appendChild(el("div", "tiny", "Fully built."));
        }
      } else {
        const options = el("div", "dock-options");
        for (const def of TOWER_LIST) {
          const card = el("button", "tower-card");
          card.innerHTML = `${TOWER_GLYPH[def.id] ?? ""}<span class="tname">${def.name}</span><span class="tcost num">${def.cost}</span>`;
          card.disabled = sim.lanterns < def.cost;
          card.title = def.desc;
          card.addEventListener("click", () => {
            if (sim.placeTower(slotId, def.id)) closeDock();
            else this.toast("Not enough lanterns");
          });
          options.appendChild(card);
        }
        dock.appendChild(options);
        const hint = el(
          "div",
          "tiny",
          "Lamp Post hits one hard. Bell slows the pack. Barricade gets chewed instead of the altar.",
        );
        hint.style.fontSize = "11px";
        dock.appendChild(hint);
      }
      bottom.insertBefore(dock, callRow);
      callRow.style.display = "none";
      this.drawNow();
    };

    const context = canvas.getContext("2d")!;
    const fitCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(rect.width * dpr));
      const h = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      return { dpr, rect };
    };

    const measureInsets = () => {
      const fieldRect = field.getBoundingClientRect();
      const topRect = top.getBoundingClientRect();
      const powerRect = powerRow.getBoundingClientRect();
      const topInset = Math.max(0, Math.round(topRect.bottom - fieldRect.top + 6));
      const bottomInset = Math.max(0, Math.round(fieldRect.bottom - powerRect.top + 6));
      this.insets = { top: topInset, bottom: bottomInset };
    };

    const ro = new ResizeObserver(() => {
      fitCanvas();
      measureInsets();
      this.drawNow();
    });
    ro.observe(canvas);
    ro.observe(top);
    ro.observe(bottom);

    const toWorld = (ev: PointerEvent | MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return unprojectPoint(ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height, this.insets);
    };

    canvas.addEventListener("pointerdown", (ev) => {
      const world = toWorld(ev);
      if (flareArmed) {
        if (sim.castFlare(world)) {
          flareArmed = false;
          flareBtn.classList.remove("armed");
          flareBtn.querySelector(".lbl")!.textContent = "Flare";
          this.drawNow();
        }
        return;
      }
      const slot = TOWER_SLOTS.find((s) => Math.hypot(s.x - world.x, s.y - world.y) < 1.7);
      if (slot) {
        openDock(slot.id);
        return;
      }
      const tower = sim.towers.find((t) => Math.hypot(t.x - world.x, t.y - world.y) < 1.4);
      if (tower) openDock(tower.slotId);
    });

    field.appendChild(hud);
    wrap.appendChild(field);

    const hudState = { lastLanterns: sim.lanterns, spentUntil: -1, lastAltar: sim.altarHp, calloutSig: "" };
    const updateHud = () => {
      const frac = Math.max(0, sim.altarHp / Math.max(1, sim.altarMaxHp));
      fill.style.width = `${(frac * 100).toFixed(1)}%`;
      meter.classList.toggle("warn", frac <= 0.55 && frac > 0.3);
      meter.classList.toggle("critical", frac <= 0.3);
      const hitRecently = sim.time - feel.altarHitAge < 0.22;
      meter.classList.toggle("hit", hitRecently && !feel.reduced);
      meterVal.textContent = `${Math.round(sim.altarHp)} / ${sim.altarMaxHp}`;

      if (hudState.lastLanterns !== sim.lanterns) {
        if (sim.lanterns < hudState.lastLanterns) hudState.spentUntil = sim.time + 0.55;
        hudState.lastLanterns = sim.lanterns;
        (lanterns.querySelector(".lamp-count") as HTMLElement).textContent = String(sim.lanterns);
      }
      lanterns.classList.toggle("spent", sim.time < hudState.spentUntil);

      const wl = Math.max(1, sim.waveIndex + 1);
      (left.querySelector("#waveNow") as HTMLElement).textContent = String(Math.min(wl, sim.waves.length));
      const pipsEls = [...pips.children];
      pipsEls.forEach((p, i) => {
        const state = i < sim.waveIndex ? "done" : i === sim.waveIndex ? (sim.phase === "wave" ? "foe now" : "now") : "";
        p.className = "pip " + state;
      });

      const flareCdEl = flareBtn.querySelector(".cd") as HTMLElement;
      flareCdEl.style.transform = `scaleY(${(sim.flareCd / POWERS.flare.cooldown).toFixed(3)})`;
      flareBtn.classList.toggle("ready", sim.flareCd <= 0 && !flareArmed);
      const antiCdEl = antiBtn.querySelector(".cd") as HTMLElement;
      antiCdEl.style.transform = `scaleY(${(sim.antitoxinCd / POWERS.antitoxin.cooldown).toFixed(3)})`;
      antiBtn.classList.toggle("ready", sim.antitoxinCd <= 0);

      const canCall = (sim.phase === "intermission" || sim.phase === "planning") && sim.waveIndex < sim.waves.length - 1;
      callRow.style.display = canCall && !dock ? "" : "none";
      if (canCall) {
        (callBtn.querySelector(".call-label") as HTMLElement).textContent =
          `Call wave ${sim.waveIndex + 2} · ${Math.ceil(sim.nextWaveIn)}s · +${TUNING.callEarlyBonus} lanterns`;
      }
      dps.textContent = `${sim.currentDps()} dps`;

      for (const [id, b] of orderBtns) {
        const active = sim.stance === id;
        b.classList.toggle("on", active);
        b.setAttribute("aria-pressed", String(active));
        b.disabled = sim.orderCd > 0 && !active;
      }
      orderCd.style.width = `${Math.min(100, (sim.orderCd / TUNING.orderCooldown) * 100).toFixed(1)}%`;
      orderRow.classList.toggle("moving", sim.orderCd > 0);

      feed.ingest(sim.floats, sim.time);
      const live = feed.current();
      const signature = live.map((c) => `${c.id}:${c.text}`).join("|");
      if (signature !== hudState.calloutSig) {
        hudState.calloutSig = signature;
        calloutStrip.replaceChildren(
          ...live.map((c) => {
            const pill = el("div", `callout ${c.category}`, c.text);
            return pill;
          }),
        );
      }

      const boss = sim.enemies.find((e) => e.boss && e.state !== "die");
      if (boss) {
        const kit = BOSS_BY_ID[boss.defId];
        const hpFrac = Math.max(0, boss.hp / Math.max(1, boss.maxHp));
        bossHud.classList.add("show");
        bossName.textContent = boss.name;
        bossFill.style.width = `${(hpFrac * 100).toFixed(1)}%`;
        const splitAt = boss.splitAt;
        bossTick.style.display = splitAt === null ? "none" : "block";
        if (splitAt !== null) bossTick.style.left = `${(splitAt * 100).toFixed(1)}%`;
        bossHud.classList.toggle("split", splitAt !== null && hpFrac <= splitAt);
        const mechanic = kit?.mechanic?.id ? String(kit.mechanic.id).replace(/_/g, " ") : "boss";
        bossMech.textContent =
          splitAt !== null
            ? boss.splitDone
              ? `${mechanic} · three rats loose`
              : `${mechanic} at ${Math.round(splitAt * 100)}%`
            : mechanic;
      } else {
        bossHud.classList.remove("show");
        bossHud.classList.remove("split");
      }
    };

    const loop = () => {
      const state = { last: performance.now(), acc: 0 };
      const step = (now: number) => {
        const dt = Math.min(0.25, (now - state.last) / 1000);
        state.last = now;
        if (sim.phase !== "won" && sim.phase !== "lost") {
          if (!feel.consumeHitStop()) {
            state.acc += dt * speed;
            let guard = 24;
            while (state.acc >= 1 / TUNING.tickHz && guard-- > 0) {
              sim.update(1 / TUNING.tickHz);
              state.acc -= 1 / TUNING.tickHz;
            }
          }
          feel.observe(sim);
        }
        updateHud();
        this.drawNow();
        if (sim.phase === "won" || sim.phase === "lost") {
          cancelAnimationFrame(this.raf);
          this.finishNight();
          return;
        }
        this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    };

    this.drawNow = () => {
      const { dpr, rect } = fitCanvas();
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const shake = feel.shake(sim.time);
      drawBoard(context, sim, {
        selectedSlot: dockSlot,
        flareArmed,
        width: rect.width,
        height: rect.height,
        insetTop: this.insets.top,
        insetBottom: this.insets.bottom,
        shake,
        altarHitAt: feel.altarHitAge,
        lanternLevel: feel.lanternLevel(sim.lanterns, sim.setup.startLanterns),
        reduced: feel.reduced,
      });
    };

    requestAnimationFrame(() => {
      fitCanvas();
      measureInsets();
      updateHud();
      loop();
    });
    return wrap;
  }

  private drawNow: () => void = () => {};

  /** Scripted-screenshot hook: step the live night forward without waiting. */
  advanceBattle(seconds: number): void {
    const sim = this.sim;
    if (!sim) return;
    const steps = Math.round(seconds * TUNING.tickHz);
    for (let i = 0; i < steps; i++) {
      if (sim.phase === "won" || sim.phase === "lost") break;
      sim.update(1 / TUNING.tickHz);
      this.feel?.observe(sim);
    }
    this.drawNow();
  }

  /** Scripted-screenshot helper: the night ends on its own, this only waits for it. */
  get battleState(): { phase: string; kills: number; lanterns: number; wave: number } | null {
    const sim = this.sim;
    return sim ? { phase: sim.phase, kills: sim.kills, lanterns: sim.lanterns, wave: sim.waveIndex + 1 } : null;
  }

  /** Read-only hooks for the headless smoke test. */
  get feelState(): { shake: number; reduced: boolean; hitStop: boolean } {
    const sim = this.sim;
    if (!sim || !this.feel) return { shake: 0, reduced: this.motion === "reduced", hitStop: false };
    const s = this.feel.shake(sim.time);
    return { shake: Math.hypot(s.x, s.y), reduced: this.feel.reduced, hitStop: false };
  }

  get flare(): number {
    return this.sim?.flareCd ?? 0;
  }

  get antitoxin(): number {
    return this.sim?.antitoxinCd ?? 0;
  }

  get stance(): string {
    return this.sim?.stance ?? "hold";
  }

  /** Screenshot helper: viewport coordinates of a tower slot on the battle board. */
  slotScreenPos(slotId: string): { x: number; y: number } | null {
    const canvas = document.querySelector<HTMLCanvasElement>("#board");
    const slot = TOWER_SLOTS.find((s) => s.id === slotId);
    if (!canvas || !slot) return null;
    const rect = canvas.getBoundingClientRect();
    const p = projectPoint(slot.x, slot.y, rect.width, rect.height, this.insets);
    return { x: rect.left + p.x, y: rect.top + p.y };
  }

  /** Screenshot helper: play a tower into a slot the way a tap would. */
  placeTowerAs(slotId: string, defId: string): boolean {
    return this.sim ? this.sim.placeTower(slotId, defId) : false;
  }

  private finishNight(): void {
    const sim = this.sim;
    if (!sim) return;
    const result = sim.result();
    const applied = applyNightResult(this.save, result);
    this.lastResult = { result, loot: applied };
    this.persist();
    this.showResult(result, applied);
  }

  private showResult(result: NightResult, applied: ReturnType<typeof applyNightResult>): void {
    const field = document.querySelector(".battlefield");
    const hud = document.querySelector(".hud");
    if (!field) {
      this.show("ward");
      return;
    }
    hud?.classList.add("hidden");
    const clear = result.outcome === "clear";
    this.dawnFromWin = clear;
    const overlay = el("div", `result-overlay ${clear ? "clear" : result.outcome === "held" ? "held" : "rout"}`);
    const headline = clear ? "The ward holds" : result.outcome === "held" ? "The altar fell" : "The squad is gone";

    if (clear) overlay.appendChild(el("div", "dawn-wash"));

    const head = el("div", "result-head");
    head.appendChild(el("div", "kicker", `Night ${result.night} · ${result.seconds}s`));
    head.appendChild(el("div", "verdict-line", headline));
    head.appendChild(
      el(
        "div",
        "result-sub",
        result.outcome === "rout"
          ? "A rout costs you three minutes, not progress. The night is still waiting."
          : rigorLine(result.altarHp, result.altarMaxHp),
      ),
    );
    overlay.appendChild(head);

    const stats = el("div", "result-stats");
    const stat = (v: string, k: string) => {
      const s = el("div", "stat");
      s.appendChild(el("div", "v num", v));
      s.appendChild(el("div", "k", k));
      stats.appendChild(s);
    };
    stat(`${Math.max(0, Math.round(result.altarHp))}`, "altar HP");
    stat(String(result.kills), "kills");
    stat(`${result.wavesCleared}/${result.wavesTotal}`, "waves");
    overlay.appendChild(stats);

    const lootBox = el("div", "panel loot-box");
    const rows: [string, number][] = [
      ["Grain", applied.loot.grain],
      ["Timber", applied.loot.timber],
      ["Herbs", applied.loot.herbs],
      ["Silver", applied.loot.silver],
      ["Antitoxin", applied.loot.antitoxin],
      ["Shards", applied.loot.shards],
      ["Lamp Oil", applied.loot.oil],
    ];
    for (const [label, amount] of rows) {
      if (!amount) continue;
      const r = el("div", "loot-row");
      r.appendChild(el("span", "lbl", label));
      r.appendChild(el("span", "amount", `+${fmt(amount)}`));
      lootBox.appendChild(r);
    }
    if (applied.income && Object.keys(applied.income).length) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "lbl muted", "Dawn production"));
      r.appendChild(el("span", "tiny", Object.entries(applied.income).map(([k, v]) => `+${v} ${k}`).join(" · ")));
      lootBox.appendChild(r);
    }
    if (applied.joined.length) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "lbl", "Joined the ward"));
      r.appendChild(el("span", "amount", applied.joined.map((h) => h.name).join(", ")));
      lootBox.appendChild(r);
    }
    overlay.appendChild(lootBox);

    const flavour = el("div", "result-flavour");
    flavour.appendChild(el("div", "rule"));
    const p1 = el("p");
    p1.textContent =
      clear
        ? `The last rat stops moving at ${result.seconds}s. Somebody puts the kettle on the brazier.`
        : result.outcome === "held"
          ? `The candle guttered at ${result.seconds}s. The ward kept the plague and lost the night.`
          : `The squad broke at ${result.seconds}s. Three minutes, and the gate is still open.`;
    flavour.appendChild(p1);
    if (result.bossKilled) flavour.appendChild(el("p", "tiny", "The knot came apart. Whatever was wearing it stopped."));
    overlay.appendChild(flavour);

    const actions = el("div", "result-actions");
    if (result.outcome === "rout") {
      actions.appendChild(button("Try the night again", "primary", () => this.show("briefing")));
    } else {
      actions.appendChild(
        button(`Night ${this.save.night} waits · Dawn`, "primary", () => {
          this.show("dawn");
        }),
      );
    }
    actions.appendChild(button("The ward", "ghost", () => this.show("ward")));
    overlay.appendChild(actions);
    field.appendChild(overlay);
  }

  // ------------------------------------------------------------------ dawn

  private costLabel(cost: Cost): string {
    return Object.entries(cost)
      .map(([k, v]) => `${fmt(v ?? 0)} ${CURRENCY_LABEL[k] ?? k}`)
      .join(" · ");
  }

  /** One card per action: name, what it does, price under it, and a 48 dp verb. */
  private entryCard(opts: {
    name: string;
    level?: number;
    desc: string;
    cost: string;
    short?: boolean;
    verb: string;
    locked?: boolean;
    disabled?: boolean;
    onAction: () => void;
  }): HTMLElement {
    const row = el("div", "entry" + (opts.locked ? " locked" : ""));
    const bodyCell = el("div", "entry-body");
    const name = el("div", "entry-name");
    name.appendChild(el("span", "", opts.name));
    if (opts.level !== undefined) name.appendChild(el("span", "lvl", `L${opts.level}`));
    bodyCell.appendChild(name);
    bodyCell.appendChild(el("div", "entry-desc", opts.desc));
    const cost = el("div", "entry-cost" + (opts.short ? " short" : ""));
    cost.appendChild(el("span", "", opts.cost));
    bodyCell.appendChild(cost);
    row.appendChild(bodyCell);
    const b = button(opts.verb, "small", opts.onAction);
    b.disabled = !!opts.disabled;
    b.classList.add("entry-btn");
    row.appendChild(b);
    return row;
  }

  private dawnScreen(): HTMLElement {
    const wrap = el("div", "screen" + (this.dawnFromWin ? " dawn-page" : ""));
    const body = el("div", "stack");
    body.appendChild(el("div", "kicker", `Dawn · ${this.save.day} night${this.save.day === 1 ? "" : "s"} survived`));
    body.appendChild(el("h2", "", "One build, then the light"));
    const incomeRow = el("div", "row wrap");
    incomeRow.appendChild(el("span", "chip plain", `production ${todayIncomeLabel(this.save)}`));
    incomeRow.appendChild(el("span", "chip " + (buildsLeft(this.save) > 0 ? "lamp" : "plain"), `${buildsLeft(this.save)} crew free`));
    body.appendChild(incomeRow);
    body.appendChild(this.resourceStrip());

    body.appendChild(el("div", "section-head"));
    const buildHead = el("div", "kicker plain", "Build");
    body.lastChild!.appendChild(buildHead);
    for (const b of buildingsList(this.save)) {
      const level = this.save.buildings[b.id] ?? 0;
      const gate = buildingGateReason(this.save, b.id);
      const cost = buildingCostFor(this.save, b.id);
      const nextLevel = Math.min(b.levels.length, level + 1);
      const desc = gate ?? b.levels[Math.max(0, nextLevel - 1)].effect.description ?? "";
      body.appendChild(
        this.entryCard({
          name: b.name,
          level,
          desc,
          cost: this.costLabel(cost),
          verb: "Build",
          locked: !!gate,
          disabled: !!gate || buildsLeft(this.save) <= 0,
          onAction: () => {
            const res = build(this.save, b.id);
            if (res.ok) {
              this.toast(`${b.name} → L${this.save.buildings[b.id]}`);
              this.show("dawn");
            } else this.toast(res.reason ?? "Cannot build");
          },
        }),
      );
    }

    body.appendChild(el("div", "section-head"));
    body.lastChild!.appendChild(el("div", "kicker plain", "Level the squad"));
    for (const hero of squadDefs(this.save)) {
      const lvl = heroLevel(this.save, hero.id);
      const cost = heroLevelUpCost(this.save, hero.id);
      const canPay = (this.save.resources.antitoxin ?? 0) >= cost;
      body.appendChild(
        this.entryCard({
          name: hero.name,
          level: lvl,
          desc: `${hero.role} · ${Math.round(hero.hp)} HP · ${Math.round(hero.atk)} ATK`,
          cost: `${cost} Antitoxin`,
          short: !canPay,
          verb: "Level",
          disabled: !canPay,
          onAction: () => {
            const res = levelHero(this.save, hero.id);
            if (res.ok) {
              this.toast(`${hero.name} → L${heroLevel(this.save, hero.id)}`);
              this.show("dawn");
            } else this.toast(res.reason ?? "Cannot level");
          },
        }),
      );
    }

    body.appendChild(el("div", "divider"));
    const room = el("div", "panel tiny");
    room.innerHTML = `The Back Room turns spare attention into resources. ${this.save.resources.oil ?? 0} Lamp Oil in the jar. <br/><span style="opacity:.75">Triage: card triples · pays Shards and Antitoxin.</span>`;
    body.appendChild(room);

    const footer = el("div", "footer");
    footer.appendChild(button(`Begin Night ${this.save.night}`, "primary", () => this.show("briefing")));
    const row = el("div", "row");
    row.appendChild(button(`Back Room · ${this.save.resources.oil ?? 0} oil`, "ghost", () => this.show("backroom")));
    row.appendChild(button("The ward", "ghost", () => this.show("ward")));
    footer.appendChild(row);
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // -------------------------------------------------------------- back room

  private backRoomScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    body.appendChild(el("div", "kicker", "The Back Room"));
    body.appendChild(el("h2", "", "What the lamp oil buys"));
    body.appendChild(
      el("div", "tiny", `${this.save.resources.oil ?? 0} Lamp Oil. Each session costs oil — never a timer, never a purchase.`),
    );

    for (const game of listMiniGames()) {
      const affordable = (this.save.resources.oil ?? 0) >= game.oilCost;
      body.appendChild(
        this.entryCard({
          name: game.name,
          desc: game.blurb,
          cost: `${game.oilCost} oil · pays ${CURRENCY_LABEL[game.rewardCurrency] ?? game.rewardCurrency}`,
          short: !affordable,
          verb: "Play",
          disabled: !affordable,
          onAction: () => {
            if ((this.save.resources.oil ?? 0) < game.oilCost) {
              this.toast("Not enough Lamp Oil");
              return;
            }
            this.save.resources.oil -= game.oilCost;
            this.playMiniGame(game);
          },
        }),
      );
    }

    for (const name of ["Alchemy Table", "Bottle Sort", "Rat Hunt", "Rune Lock", "Steady Hands", "The Ledger"]) {
      const row = el("div", "entry locked");
      const info = el("div", "entry-body");
      info.appendChild(el("div", "entry-name", name));
      info.appendChild(el("div", "entry-desc", "Door sealed — next wave"));
      row.appendChild(info);
      row.appendChild(el("div", "chip", "soon"));
      body.appendChild(row);
    }

    const footer = el("div", "footer");
    footer.appendChild(button("Back to the ward", "primary", () => this.show("ward")));
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  private playMiniGame(game: MiniGame): void {
    this.persist();
    this.show("triage");
    void game;
  }

  private triageScreen(): HTMLElement {
    const game = getMiniGame("triage");
    const wrap = el("div", "screen");
    const head = el("div", "footer");
    head.style.borderTop = "0";
    head.style.borderBottom = "1px solid var(--hair)";
    const headRow = el("div", "row between");
    headRow.appendChild(el("span", "kicker", "Back Room"));
    const meta = el("div", "row");
    meta.style.gap = "6px";
    meta.appendChild(el("span", "chip lamp", game?.name ?? "Triage"));
    const exit = el("button", "btn small ghost", "Leave");
    exit.addEventListener("click", () => this.show("backroom"));
    meta.appendChild(exit);
    headRow.appendChild(meta);
    head.appendChild(headRow);
    const host = el("div");
    host.style.flex = "1";
    host.style.minHeight = "0";
    host.style.display = "flex";
    wrap.appendChild(head);
    wrap.appendChild(host);

    if (!game) {
      host.appendChild(el("div", "empty-note", "No mini-game registered."));
      return wrap;
    }
    const rng = new Rng((this.save.wardSeed ^ (this.save.day * 7919)) >>> 0);
    const instance = game.mount(host, {
      rng: () => rng.next(),
      stage: 1,
      finish: (result) => {
        const rewards = result.rewards.filter((r) => r.amount > 0);
        for (const r of rewards) {
          this.save.resources[r.currency] = (this.save.resources[r.currency] ?? 0) + r.amount;
          this.save.ledger.earned[r.currency] = (this.save.ledger.earned[r.currency] ?? 0) + r.amount;
        }
        this.persist();
        const summary = el("div", "panel");
        summary.innerHTML = `<div class="row between"><strong>${result.stagesCleared} stage${result.stagesCleared === 1 ? "" : "s"} cleared</strong><span class="chip lamp">${result.score} pts</span></div>`;
        for (const r of rewards) {
          const row = el("div", "loot-row");
          row.appendChild(el("span", "lbl", CURRENCY_LABEL[r.currency] ?? r.currency));
          row.appendChild(el("span", "amount", `+${r.amount}`));
          summary.appendChild(row);
        }
        if (!rewards.length) summary.appendChild(el("div", "tiny", "No stage cleared. The oil is spent; the practice is not wasted."));
        host.replaceChildren(summary);
        const back = el("div", "footer");
        back.appendChild(button("Back to the ward", "primary", () => this.show("ward")));
        wrap.appendChild(back);
      },
    });
    this.triage = instance;
    return wrap;
  }
}

function rigorLine(hp: number, maxHp: number): string {
  const frac = maxHp > 0 ? Math.max(0, hp / maxHp) : 0;
  if (frac >= 0.75) return "Scarcely a scratch on the stones.";
  if (frac >= 0.4) return "The altar held, but the mortar is cracked.";
  if (frac > 0) return "A hand's width of candle left. That was close.";
  return "Nothing left to burn.";
}

export { newSave };
