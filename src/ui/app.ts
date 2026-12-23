import { MINIGAME_CONFIG, nightData, RESEARCH, TOWERS, TOWER_LIST, POWERS } from "../content";
import { TUNING } from "../content/tuning";
import type { CurrencyId } from "../content/types";
import { endSound, getMiniGame, listMiniGames, registerMiniGames } from "../minigames";
import type { MiniGame } from "../minigames/types";
import {
  affordableTowerDps,
  altarMaxHp,
  availableBuildings,
  availableBuildings as buildingsList,
  buildingCostFor,
  buildingGateReason,
  build,
  buildsLeft,
  forecastFor,
  heroLevel,
  heroLevelUpCost,
  income,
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
  ashNodeAvailable,
  buyAshNode,
  buyResearch,
  clearWorker,
  craftGear,
  crateTotal,
  equipGear,
  gearCraftCost,
  gearTierGate,
  GEAR_ITEMS,
  GEAR_SLOTS,
  heroModifiers,
  infectionGain,
  infectionSquadMul,
  ownedRelics,
  prestigeReady,
  rarityName,
  reckoning,
  reckoningPreview,
  relicCounts,
  relicStatLines,
  RELIC_SETS,
  researchView,
  ashesFor,
  assignWorker,
  ASH_NODES,
  stockpileCap,
  treatInfection,
  workerPool,
  workersFree,
  workerSlotsFor,
  infectionHealCost,
  STAT_LABEL,
  type Cost,
} from "../meta/ward";
import { NightSim, type NightResult } from "../sim/night";
import { drawBoard, drawLanePreview, projectPoint, unprojectPoint } from "../render/scene";
import { Rng } from "../sim/rng";
import { createStore, type SaveStore } from "../save/store";
import { newSave, type SaveState } from "../save/schema";
import { TOWER_SLOTS } from "../sim/lane";
import { ACTS, RUN_END_NIGHT, actBanner, arcProgress, reckoningOffer } from "../meta/arc";
import { audio, nightAudio } from "../audio";

type Screen =
  | "title"
  | "ward"
  | "briefing"
  | "battle"
  | "dawn"
  | "backroom"
  | "minigame"
  | "runend"
  | "book"
  | "reckoning";

const BUILDING_NAMES: Record<string, string> = {
  granary: "Granary",
  sawpit: "Sawpit",
  herb_garden: "Herb Garden",
  infirmary: "Infirmary",
};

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

export class App {
  readonly store: SaveStore;
  readonly root: HTMLElement;
  save: SaveState;
  screen: Screen = "title";
  sim: NightSim | null = null;
  lastResult: { result: NightResult; loot: ReturnType<typeof applyNightResult> } | null = null;
  private raf = 0;
  private minigame: { destroy(): void } | null = null;
  private pendingGame: MiniGame | null = null;

  constructor(root: HTMLElement, store = createStore()) {
    this.root = root;
    this.store = store;
    this.save = store.load() ?? newSave(Date.now());
    registerMiniGames();
  }

  persist(): void {
    this.store.save(this.save);
  }

  show(screen: Screen): void {
    this.screen = screen;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.minigame) {
      this.minigame.destroy();
      this.minigame = null;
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
      case "minigame":
        return this.miniGameScreen();
      case "runend":
        return this.runEndScreen();
      case "book":
        return this.bookScreen();
      case "reckoning":
        return this.reckoningScreen();
    }
  }

  private toast(message: string): void {
    const existing = document.querySelector(".toast");
    existing?.remove();
    const t = el("div", "toast", message);
    document.getElementById("app")?.appendChild(t);
    window.setTimeout(() => t.remove(), 1800);
  }

  // ------------------------------------------------------------------ title

  private titleScreen(): HTMLElement {
    const wrap = el("div", "title-screen");
    wrap.appendChild(el("div", "lamp-glyph"));
    wrap.appendChild(el("div", "kicker", "A plague asylum, eleven nights of rats"));
    wrap.appendChild(el("h1", "title", "Last Ward"));
    const hasSave = this.save.night > 1 || this.save.day > 0;
    const summary = relaunchSummary(this.save);
    wrap.appendChild(
      el(
        "p",
        "body-copy muted",
        hasSave
          ? `${summary.headline}<br/><span class="tiny">${summary.detail}</span>`
          : "They are already at the gate. You are the only one left.<br/><span class='tiny'>Nothing here runs on a timer. Every night is three minutes.</span>",
      ),
    );

    const col = el("div", "col");
    if (hasSave) {
      col.appendChild(button(this.save.dawnPending ? "Open the dawn" : `Night ${this.save.night}`, "primary", () => {
        this.show(this.save.dawnPending ? "dawn" : "ward");
      }));
    }
    col.appendChild(
      button(hasSave ? "Start a new ward" : "Light the lamp", hasSave ? "ghost" : "primary", () => {
        if (hasSave && !window.confirm("Burn this ward and start again at Night 1?")) return;
        this.save = newSave(Date.now());
        this.show("briefing");
      }),
    );
    wrap.appendChild(col);
    return wrap;
  }

  // ------------------------------------------------------------------- hub

  private resourceStrip(): HTMLElement {
    const strip = el("div", "resource-strip");
    const keys: CurrencyId[] = ["grain", "timber", "herbs", "antitoxin"];
    for (const k of keys) {
      const cell = el("div", "resource");
      cell.appendChild(el("div", "amount", fmt(this.save.resources[k] ?? 0)));
      cell.appendChild(el("div", "label", CURRENCY_LABEL[k] ?? k));
      strip.appendChild(cell);
    }
    return strip;
  }

  private wardScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    const data = nightData(this.save.night);

    const arc = arcProgress(this.save.night, this.save.stats.bestNight);
    body.appendChild(
      el(
        "div",
        "kicker",
        `Night ${this.save.night} of ${RUN_END_NIGHT} · Act ${arc.act.act} of ${ACTS.length} · ${arc.act.name}`,
      ),
    );
    body.appendChild(el("h2", "", "The Ward"));
    const ladder = el("div", "tiny muted");
    ladder.textContent = ACTS.map(
      (a) => (a.act === arc.act.act ? `[${a.name}]` : a.act < arc.act.act ? `${a.name} ✓` : a.name),
    ).join(" · ");
    body.appendChild(ladder);
    body.appendChild(this.resourceStrip());

    if (this.save.dawnPending) {
      const banner = el("div", "panel");
      banner.innerHTML = `<div class="row between"><span>Dawn is unspent</span><span class="chip lamp">1 build ready</span></div>
        <div class="tiny muted" style="margin-top:6px">Income: ${todayIncomeLabel(this.save)}</div>`;
      body.appendChild(banner);
    }

    const squadHead = el("div", "row between");
    squadHead.appendChild(el("div", "kicker", "Squad"));
    const bonus = squadFactionBonusOf(this.save);
    squadHead.appendChild(
      el("div", "chip " + (bonus > 0 ? "lamp" : ""), bonus > 0 ? `+${Math.round(bonus * 100)}% faction` : "mixed factions"),
    );
    body.appendChild(squadHead);

    for (const hero of squadDefs(this.save)) {
      const card = el("div", "hero-card");
      const dot = el("div", `hero-dot ${hero.faction}`);
      dot.textContent = hero.role === "tank" ? "⛨" : hero.role === "dps" ? "✦" : "✚";
      card.appendChild(dot);
      const info = el("div", "col");
      info.style.gap = "2px";
      info.appendChild(el("div", "", `${hero.name} <span class="muted tiny">L${heroLevel(this.save, hero.id)} · ${hero.faction}</span>`));
      info.appendChild(el("div", "tiny muted", hero.skills.map((s) => s.name).join(" · ")));
      card.appendChild(info);
      body.appendChild(card);
    }

    const built = Object.values(this.save.buildings).reduce((a, b) => a + b, 0);
    body.appendChild(el("div", "divider"));
    body.appendChild(
      el(
        "div",
        "tiny muted",
        `${built} building levels · ${buildsLeft(this.save)} crew free · altar ${altarMaxHp(this.save)} HP · ${startLanterns(this.save)} lanterns`,
      ),
    );

    const others = el("div", "row");
    others.style.flexWrap = "wrap";
    for (const k of ["silver", "shards", "oil", "study"] as CurrencyId[]) {
      others.appendChild(el("span", "chip", `${fmt(this.save.resources[k] ?? 0)} ${CURRENCY_LABEL[k]}`));
    }
    body.appendChild(others);

    const footer = el("div", "footer");
    footer.appendChild(button(`Begin Night ${this.save.night}`, "primary", () => this.show("briefing")));
    const row = el("div", "row");
    const oil = this.save.resources.oil ?? 0;
    const room = button(`Back Room · ${oil} oil`, "ghost", () => this.show("backroom"));
    row.appendChild(room);
    row.appendChild(button(`Ward Book · ${ownedRelics(this.save).length} relics`, "ghost", () => this.show("book")));
    if (this.save.dawnPending) {
      row.appendChild(button("Dawn", "ghost", () => this.show("dawn")));
    }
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

    const arc = arcProgress(data.id, this.save.stats.bestNight);
    if (arc.opensAct) {
      const banner = actBanner(data.id);
      const box = el("div", "panel");
      box.innerHTML =
        `<div class="kicker">${banner.title}</div>` +
        `<div class="body-copy" style="margin-top:6px">${banner.line}</div>`;
      body.appendChild(box);
    }
    body.appendChild(el("div", "kicker", `Act ${data.act} · ${data.actName} · Night ${data.id}`));
    body.appendChild(el("h2", "", data.isBossNight ? `${forecast.bossName} comes` : "The lane is quiet"));
    if (arc.peaksAct) {
      body.appendChild(el("div", "chip rust", "the hardest night of this act"));
    }

    const compare = el("div", "dps-compare");
    const youCell = el("div", "dps-cell you");
    youCell.appendChild(el("div", "num", String(you)));
    youCell.appendChild(el("div", "tiny muted", "your DPS tonight"));
    const reqCell = el("div", "dps-cell req");
    reqCell.appendChild(el("div", "num", String(forecast.requiredDps)));
    reqCell.appendChild(el("div", "tiny muted", "DPS the night demands"));
    compare.appendChild(youCell);
    compare.appendChild(reqCell);
    body.appendChild(compare);

    body.appendChild(
      el(
        "div",
        `verdict ${verdict}`,
        ratio >= 1
          ? `You can hold this. ${forecast.enemyCount} bodies across ${forecast.waves} waves, ${fmt(forecast.totalHp)} HP.`
          : ratio >= 0.7
            ? `Tight. ${Math.round(ratio * 100)}% of the DPS the peak wave wants — use Flare on the thick waves.`
            : `You will probably be routed. ${Math.round(ratio * 100)}% of the DPS needed. Build first if you can.`,
      ),
    );

    if (forecast.bossName && forecast.bossReadable) {
      const boss = el("div", "panel");
      boss.innerHTML = `<div class="row between"><strong>${forecast.bossName}</strong><span class="chip rust">${fmt(forecast.bossHp)} HP</span></div>
        <div class="tiny muted" style="margin-top:6px">${forecast.bossReadable}</div>`;
      body.appendChild(boss);
    }

    const preview = el("div", "panel");
    preview.style.padding = "6px";
    const previewCanvas = el("canvas");
    previewCanvas.style.width = "100%";
    previewCanvas.style.height = "210px";
    previewCanvas.style.display = "block";
    preview.appendChild(previewCanvas);
    body.appendChild(preview);
    const squadLen = squadDefs(this.save).length;
    requestAnimationFrame(() => drawLanePreview(previewCanvas, squadLen));

    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Squad"));
    for (const hero of this.squadPreview()) body.appendChild(hero);

    body.appendChild(el("div", "kicker", "In the run"));
    const kit = el("div", "panel tiny muted");
    kit.innerHTML = `${TOWER_LIST.map((t) => `${t.name} ${t.cost}`).join(" · ")} <br/>Powers: ${POWERS.flare.name} every ${POWERS.flare.cooldown}s · ${POWERS.antitoxin.name} every ${POWERS.antitoxin.cooldown}s<br/>Lanterns to spend: ${startLanterns(this.save)} · Altar ${altarMaxHp(this.save)} HP`;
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
    const take = el("div", "panel tiny muted");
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
    footer.appendChild(
      button("Light the lamps", "primary", () => {
        this.sim = new NightSim(nightSetup(this.save));
        this.show("battle");
      }),
    );
    footer.appendChild(button("Back to the ward", "ghost", () => this.show("ward")));
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  private squadPreview(): HTMLElement[] {
    const out: HTMLElement[] = [];
    for (const hero of squadDefs(this.save)) {
      const card = el("div", "hero-card");
      const dot = el("div", `hero-dot ${hero.faction}`);
      dot.textContent = hero.role === "tank" ? "⛨" : hero.role === "dps" ? "✦" : "✚";
      card.appendChild(dot);
      const info = el("div", "col");
      info.style.gap = "2px";
      info.appendChild(el("div", "", `${hero.name} <span class="muted tiny">L${heroLevel(this.save, hero.id)}</span>`));
      info.appendChild(el("div", "tiny muted", `${hero.role} · ${Math.round(hero.hp)} HP · ${Math.round(hero.atk)} ATK`));
      card.appendChild(info);
      out.push(card);
    }
    return out;
  }

  // ---------------------------------------------------------------- battle

  private battleScreen(): HTMLElement {
    const sim = this.sim;
    if (!sim) {
      this.show("ward");
      return el("div");
    }
    const wrap = el("div", "screen");
    const field = el("div", "battlefield");
    const canvas = el("canvas");
    canvas.id = "board";
    field.appendChild(canvas);

    const hud = el("div", "hud");
    const top = el("div", "hud-top");
    const line = el("div", "hud-line");
    const left = el("div", "", `Night ${sim.setup.night} · Wave <span id="waveNow">1</span>/${sim.waves.length}`);
    const right = el("div", "row");
    right.style.gap = "6px";
    const lanterns = el("span", "chip lamp", `${sim.lanterns} lanterns`);
    const dps = el("span", "chip", `${sim.currentDps()} dps`);
    const speedWrap = el("div", "speed-toggle");
    let speed = 1;
    for (const s of [1, 2, 3]) {
      const b = el("button", s === 1 ? "on" : "");
      b.textContent = `${s}×`;
      b.addEventListener("click", () => {
        speed = s;
        [...speedWrap.children].forEach((c) => c.classList.remove("on"));
        b.classList.add("on");
      });
      speedWrap.appendChild(b);
    }
    right.appendChild(lanterns);
    right.appendChild(dps);
    right.appendChild(speedWrap);
    line.appendChild(left);
    line.appendChild(right);
    top.appendChild(line);

    const bar = el("div", "altar-bar");
    const fill = el("div", "altar-fill");
    fill.style.width = "100%";
    bar.appendChild(fill);
    top.appendChild(bar);

    const pips = el("div", "wave-pips");
    for (let i = 0; i < sim.waves.length; i++) pips.appendChild(el("div", "pip"));
    top.appendChild(pips);
    hud.appendChild(top);

    const bottom = el("div", "hud-bottom");
    const powerRow = el("div", "power-row");
    const flareBtn = el("button", "power");
    flareBtn.innerHTML = `<span class="lbl">Flare</span><small>${POWERS.flare.cooldown}s</small><span class="cd"></span>`;
    const antiBtn = el("button", "power");
    antiBtn.innerHTML = `<span class="lbl">Antitoxin</span><small>${POWERS.antitoxin.cooldown}s</small><span class="cd"></span>`;
    const orderBtn = el("button", "power");
    orderBtn.innerHTML = `<span class="lbl">Hold</span><small>squad order</small>`;
    powerRow.appendChild(flareBtn);
    powerRow.appendChild(antiBtn);
    powerRow.appendChild(orderBtn);

    const callBtn = button("Call next wave · +6 lanterns", "small ghost", () => {
      if (!sim.callNextWave()) this.toast("No wave to call");
    });
    callBtn.style.letterSpacing = "0.08em";
    bottom.appendChild(callBtn);
    bottom.appendChild(powerRow);
    hud.appendChild(bottom);

    let flareArmed = false;
    flareBtn.addEventListener("click", () => {
      if (sim.flareCd > 0) {
        this.toast("Flare is not ready");
        return;
      }
      flareArmed = !flareArmed;
      flareBtn.classList.toggle("ready", flareArmed);
      this.drawNow();
    });
    antiBtn.addEventListener("click", () => {
      if (!sim.castAntitoxin()) this.toast("Antitoxin is not ready");
    });
    orderBtn.addEventListener("click", () => {
      const next = sim.stance === "hold" ? "push" : "hold";
      if (sim.setOrder(next)) orderBtn.querySelector(".lbl")!.textContent = next === "push" ? "Push" : "Hold";
      else this.toast("The squad is still moving");
    });

    let sheet: HTMLElement | null = null;
    const closeSheet = () => {
      sheet?.remove();
      sheet = null;
      callBtn.style.visibility = "";
      this.drawNow();
    };

    const openSheet = (slotId: string) => {
      closeSheet();
      const existing = sim.towers.find((t) => t.slotId === slotId);
      sheet = el("div", "tower-sheet");
      if (existing) {
        const def = TOWERS[existing.defId];
        const cost = def.costL2 - def.cost;
        const head = el("div", "row between");
        head.appendChild(el("div", "", `${def.name} <span class="muted tiny">L${existing.level}</span>`));
        head.appendChild(el("div", "tiny muted", def.desc));
        sheet.appendChild(head);
        if (existing.level < 2) {
          const b = button(`Upgrade to L2 · ${cost}`, "primary", () => {
            if (sim.upgradeTower(existing.id)) closeSheet();
            else this.toast("Not enough lanterns");
          });
          (b as HTMLButtonElement).disabled = sim.lanterns < cost;
          sheet.appendChild(b);
        } else {
          sheet.appendChild(el("div", "tiny muted", "Fully built."));
        }
      } else {
        const head = el("div", "tiny muted", "Place a tower here");
        sheet.appendChild(head);
        for (const def of TOWER_LIST) {
          const option = el("button", "tower-option");
          option.innerHTML = `<span><strong>${def.name}</strong><br/><span class="tiny muted">${def.desc}</span></span><span class="cost">${def.cost}</span>`;
          option.disabled = sim.lanterns < def.cost;
          option.addEventListener("click", () => {
            if (sim.placeTower(slotId, def.id)) closeSheet();
            else this.toast("Not enough lanterns");
          });
          sheet.appendChild(option);
        }
      }
      sheet.appendChild(button("Close", "ghost", closeSheet));
      field.appendChild(sheet);
      callBtn.style.visibility = "hidden";
      this.drawNow();
    };


    let sheetSlot: string | null = null;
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
    const ro = new ResizeObserver(() => {
      fitCanvas();
      this.drawNow();
    });
    ro.observe(canvas);

    const toWorld = (ev: PointerEvent | MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return unprojectPoint(ev.clientX - rect.left, ev.clientY - rect.top, rect.width, rect.height);
    };

    canvas.addEventListener("pointerdown", (ev) => {
      const world = toWorld(ev);
      if (flareArmed) {
        if (sim.castFlare(world)) {
          flareArmed = false;
          flareBtn.classList.remove("ready");
          this.drawNow();
        }
        return;
      }
      const slot = TOWER_SLOTS.find((s) => Math.hypot(s.x - world.x, s.y - world.y) < 1.5);
      if (slot) {
        sheetSlot = slot.id;
        openSheet(slot.id);
        return;
      }
      const tower = sim.towers.find((t) => Math.hypot(t.x - world.x, t.y - world.y) < 1.2);
      if (tower) {
        sheetSlot = tower.slotId;
        openSheet(tower.slotId);
      }
    });

    field.appendChild(hud);
    wrap.appendChild(field);

    const hudState = { lastLanterns: -1 };
    const updateHud = () => {
      const frac = Math.max(0, sim.altarHp / sim.altarMaxHp);
      fill.style.width = `${(frac * 100).toFixed(1)}%`;
      fill.style.background = frac > 0.5 ? "linear-gradient(90deg,#6B7F4A,#93ad6d)" : "linear-gradient(90deg,#7A3B2E,#c9734f)";
      if (hudState.lastLanterns !== sim.lanterns) {
        hudState.lastLanterns = sim.lanterns;
        lanterns.textContent = `${sim.lanterns} lanterns`;
      }
      const wl = Math.max(1, sim.waveIndex + 1);
      (left.querySelector("#waveNow") as HTMLElement).textContent = String(Math.min(wl, sim.waves.length));
      const pipsEls = [...pips.children];
      pipsEls.forEach((p, i) => {
        p.className = "pip" + (i < sim.waveIndex ? " done" : i === sim.waveIndex ? " now" : "");
      });
      const flareCdEl = flareBtn.querySelector(".cd") as HTMLElement;
      flareCdEl.style.transform = `scaleY(${(sim.flareCd / POWERS.flare.cooldown).toFixed(3)})`;
      flareBtn.classList.toggle("ready", sim.flareCd <= 0 && !flareArmed);
      const antiCdEl = antiBtn.querySelector(".cd") as HTMLElement;
      antiCdEl.style.transform = `scaleY(${(sim.antitoxinCd / POWERS.antitoxin.cooldown).toFixed(3)})`;
      antiBtn.classList.toggle("ready", sim.antitoxinCd <= 0);
      const canCall = (sim.phase === "intermission" || sim.phase === "planning") && sim.waveIndex < sim.waves.length - 1;
      callBtn.style.display = canCall ? "block" : "none";
      if (canCall) callBtn.textContent = `Call wave ${sim.waveIndex + 2} in ${Math.ceil(sim.nextWaveIn)}s · +6 lanterns`;
      dps.textContent = `${sim.currentDps()} dps`;
      dps.title = "squad + placed towers";
    };

    const loop = () => {
      const state = { last: performance.now(), acc: 0 };
      const step = (now: number) => {
        const dt = Math.min(0.25, (now - state.last) / 1000);
        state.last = now;
        if (sim.phase !== "won" && sim.phase !== "lost") {
          state.acc += dt * speed;
          let guard = 12;
          while (state.acc >= 1 / TUNING.tickHz && guard-- > 0) {
            sim.update(1 / TUNING.tickHz);
            state.acc -= 1 / TUNING.tickHz;
          }
        }
        nightAudio.sample(sim);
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
      drawBoard(context, sim, {
        selectedSlot: sheetSlot,
        flareArmed,
        clock: performance.now() / 1000,
        width: rect.width,
        height: rect.height,
      });
    };

    requestAnimationFrame(() => {
      fitCanvas();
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
      nightAudio.sample(sim);
    }
    this.drawNow();
  }

  /** Scripted-screenshot helper: the night ends on its own, this only waits for it. */
  get battleState(): { phase: string; kills: number; lanterns: number; wave: number } | null {
    const sim = this.sim;
    return sim ? { phase: sim.phase, kills: sim.kills, lanterns: sim.lanterns, wave: sim.waveIndex + 1 } : null;
  }

  /** Read-only hooks for the headless smoke test. */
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
    const p = projectPoint(slot.x, slot.y, rect.width, rect.height);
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
    if (!field) {
      this.show("ward");
      return;
    }
    const overlay = el("div", "result-overlay");
    const headline =
      result.outcome === "clear" ? "The ward holds" : result.outcome === "held" ? "The altar fell" : "The squad is gone";
    overlay.appendChild(el("div", "kicker", `Night ${result.night} · ${result.seconds}s`));
    overlay.appendChild(el("div", "verdict-line", headline));
    overlay.appendChild(
      el(
        "div",
        "tiny muted",
        result.outcome === "rout"
          ? "A rout costs you three minutes, not progress. The night is still waiting."
          : `Altar ${Math.max(0, Math.round(result.altarHp))}/${result.altarMaxHp} · ${result.kills} kills · ${result.wavesCleared}/${result.wavesTotal} waves held`,
      ),
    );

    const lootBox = el("div", "panel");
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
      r.appendChild(el("span", "", label));
      r.appendChild(el("span", "chip lamp", `+${fmt(amount)}`));
      lootBox.appendChild(r);
    }
    if (applied.income && Object.keys(applied.income).length) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "muted", "Dawn production"));
      r.appendChild(el("span", "tiny", Object.entries(applied.income).map(([k, v]) => `+${v} ${k}`).join(" · ")));
      lootBox.appendChild(r);
    }
    if (applied.drops?.gear) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "", "Gear"));
      r.appendChild(
        el(
          "span",
          "chip lamp",
          applied.drops.gear.silver ? `${applied.drops.gear.item.name} (spare · +${applied.drops.gear.silver} Silver)` : applied.drops.gear.item.name,
        ),
      );
      lootBox.appendChild(r);
    }
    if (applied.drops?.relic) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "", "Relic"));
      const relic = applied.drops.relic;
      r.appendChild(
        el("span", "chip lamp", relic.silver ? `duplicate · +${relic.silver} Silver` : `${relic.id.replace(/_/g, " ")} · L${relic.level}`),
      );
      lootBox.appendChild(r);
    }
    if (applied.joined.length) {
      const r = el("div", "loot-row");
      r.appendChild(el("span", "", "Joined the ward"));
      r.appendChild(el("span", "chip lamp", applied.joined.map((h) => h.name).join(", ")));
      lootBox.appendChild(r);
    }
    overlay.appendChild(lootBox);

    if (result.outcome === "rout") {
      overlay.appendChild(button("Try the night again", "primary", () => this.show("briefing")));
    } else if (this.save.night > RUN_END_NIGHT) {
      overlay.appendChild(button("The Reckoning", "primary", () => this.show("runend")));
    } else {
      overlay.appendChild(
        button(`Night ${this.save.night} waits · Dawn`, "primary", () => {
          this.show("dawn");
        }),
      );
    }
    overlay.appendChild(button("The ward", "ghost", () => this.show("ward")));
    field.appendChild(overlay);
  }

  // ------------------------------------------------------------------ dawn

  private costLabel(cost: Cost): string {
    return Object.entries(cost)
      .map(([k, v]) => `${fmt(v ?? 0)} ${CURRENCY_LABEL[k] ?? k}`)
      .join(" · ");
  }

  private dawnScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    body.appendChild(
      el("div", "kicker", `Dawn · ${this.save.day} night${this.save.day === 1 ? "" : "s"} survived`),
    );
    body.appendChild(el("h2", "", "One build, then the light"));
    body.appendChild(el("div", "tiny muted", `Production so far: ${todayIncomeLabel(this.save)} · crews free ${buildsLeft(this.save)}`));
    body.appendChild(this.resourceStrip());

    body.appendChild(el("div", "kicker", "Build"));
    for (const b of buildingsList(this.save)) {
      const level = this.save.buildings[b.id] ?? 0;
      const gate = buildingGateReason(this.save, b.id);
      const cost = buildingCostFor(this.save, b.id);
      const row = el("div", "building-row" + (gate ? " locked" : ""));
      const info = el("div");
      info.appendChild(el("div", "name", `${b.name} <span class="muted tiny">L${level}</span>`));
      info.appendChild(el("div", "tiny muted", gate ?? b.levels[Math.min(b.levels.length, level + 1) - 1].effect.description ?? ""));
      const right = el("div");
      right.style.textAlign = "right";
      right.appendChild(el("div", "cost", this.costLabel(cost)));
      const b2 = button("Build", "small", () => {
        const res = build(this.save, b.id);
        if (res.ok) {
          this.toast(`${b.name} → L${this.save.buildings[b.id]}`);
          this.show("dawn");
        } else {
          this.toast(res.reason ?? "Cannot build");
        }
      });
      b2.disabled = !!gate || buildsLeft(this.save) <= 0;
      right.appendChild(b2);
      row.appendChild(info);
      row.appendChild(right);
      body.appendChild(row);
    }

    body.appendChild(el("div", "kicker", "Level the squad"));
    for (const hero of squadDefs(this.save)) {
      const lvl = heroLevel(this.save, hero.id);
      const cost = heroLevelUpCost(this.save, hero.id);
      const row = el("div", "building-row");
      const info = el("div");
      info.appendChild(el("div", "name", `${hero.name} <span class="muted tiny">L${lvl}</span>`));
      info.appendChild(el("div", "tiny muted", `${hero.role} · ${Math.round(hero.hp)} HP · ${Math.round(hero.atk)} ATK`));
      const right = el("div");
      right.style.textAlign = "right";
      right.appendChild(el("div", "cost", `${cost} Antitoxin`));
      const b2 = button("Level", "small", () => {
        const res = levelHero(this.save, hero.id);
        if (res.ok) {
          this.toast(`${hero.name} → L${heroLevel(this.save, hero.id)}`);
          this.show("dawn");
        } else {
          this.toast(res.reason ?? "Cannot level");
        }
      });
      b2.disabled = (this.save.resources.antitoxin ?? 0) < cost;
      right.appendChild(b2);
      row.appendChild(info);
      row.appendChild(right);
      body.appendChild(row);
    }

    body.appendChild(el("div", "divider"));
    const room = el("div", "panel tiny muted");
    room.innerHTML = `The Back Room turns spare attention into resources. ${this.save.resources.oil ?? 0} Lamp Oil in the jar. <br/><span style="opacity:.7">Triage: card triples · pays Shards and Antitoxin.</span>`;
    body.appendChild(room);

    const footer = el("div", "footer");
    footer.appendChild(button(`Begin Night ${this.save.night}`, "primary", () => this.show("briefing")));
    const row = el("div", "row");
    row.appendChild(button(`Back Room · ${this.save.resources.oil ?? 0} oil`, "ghost", () => this.show("backroom")));
    row.appendChild(button("Ward Book", "ghost", () => this.show("book")));
    row.appendChild(button("The ward", "ghost", () => this.show("ward")));
    footer.appendChild(row);
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // --------------------------------------------------------------- run end

  /**
   * Night 30 cleared: the run is over. Prestige is the progression seam's job, so
   * this screen shows the ward's own totals and hands off to it without inventing
   * an Ashes number.
   */
  private runEndScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    const offer = reckoningOffer(this.save.stats.clears, null);
    body.appendChild(el("div", "kicker", `Act ${ACTS[ACTS.length - 1].act} — ${offer.actName}`));
    body.appendChild(el("h2", "", "The ward still stands"));
    body.appendChild(
      el(
        "p",
        "body-copy muted",
        `${this.save.stats.clears} nights cleared, ${this.save.stats.runs} attempts, ${fmt(this.save.stats.kills)} dead things in the lane. The lamp is still lit.`,
      ),
    );

    const totals = el("div", "panel");
    const rows: [string, string][] = [
      ["Nights survived", String(this.save.day)],
      ["Best night", String(this.save.stats.bestNight)],
      ["Clears / held / routs", `${this.save.stats.clears} / ${this.save.stats.held} / ${this.save.stats.routs}`],
      ["Kills", fmt(this.save.stats.kills)],
      ["Heroes", squadDefs(this.save).map((h) => `${h.name} L${heroLevel(this.save, h.id)}`).join(", ")],
      ["Building levels", String(Object.values(this.save.buildings).reduce((a, b) => a + b, 0))],
    ];
    for (const [label, value] of rows) {
      const row = el("div", "loot-row");
      row.appendChild(el("span", "", label));
      row.appendChild(el("span", "tiny", value));
      totals.appendChild(row);
    }
    body.appendChild(totals);

    const offerPanel = el("div", "panel");
    offerPanel.innerHTML =
      `<div class="row between"><strong>The Reckoning</strong><span class="chip ${offer.available ? "lamp" : ""}">${offer.available ? `${fmt(ashesFor(this.save))} Ashes` : "locked"}</span></div>` +
      `<div class="tiny muted" style="margin-top:6px">Burning the ward turns thirty nights into Ashes for the Ash tree, ` +
      `keeps your relics, stars and the Medicine line, and turns on the next Echo.</div>`;
    body.appendChild(offerPanel);
    if (offer.available) {
      body.appendChild(button("Reckoning · burn the ward", "small", () => this.show("reckoning")));
    }

    const footer = el("div", "footer");
    footer.appendChild(
      button("Begin a new ward", "primary", () => {
        if (!window.confirm("Burn this ward and start again at Night 1?")) return;
        this.save = newSave(Date.now());
        this.show("title");
      }),
    );
    footer.appendChild(button("Walk the ward once more", "ghost", () => this.show("ward")));
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // -------------------------------------------------------------- ward book

  private studyLine(): string {
    const study = this.save.resources.study ?? 0;
    const sets = RELIC_SETS.filter((s) => (relicCounts(this.save)[s.id] ?? 0) >= 3)
      .map((s) => s.name)
      .join(", ");
    return `${fmt(study)} Study · ${ownedRelics(this.save).length} relics${sets ? ` · ${sets}` : ""}`;
  }

  private statLine(block: Record<string, number> | undefined): string {
    if (!block) return "nothing";
    return Object.entries(block)
      .map(([k, v]) => `${v > 0 ? "+" : ""}${Math.round(v * 1000) / 10}% ${STAT_LABEL[k as never] ?? k}`)
      .join(", ");
  }

  /**
   * The Ward Book: the dawn's second verb. Research, relics, gear, the staff
   * roster and the plague all resolve here, and every number on it is read from
   * the authored data through the meta layer — the screen computes nothing.
   */
  private bookScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    body.appendChild(el("div", "kicker", `The Ward Book · Night ${this.save.night}`));
    body.appendChild(el("h2", "", "What the ward knows"));
    body.appendChild(el("div", "tiny muted", this.studyLine()));

    // ---------------------------------------------------------------- research
    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Research · the Scriptorium"));
    body.appendChild(
      el(
        "div",
        "tiny muted",
        (this.save.buildings.scriptorium ?? 0) < 1
          ? "No Scriptorium yet. Each tier of the tree needs the building to stand that high."
          : "Each tier of the tree needs the Scriptorium to stand that high.",
      ),
    );
    const views = researchView(this.save);
    for (const branch of ["medicine", "sanitation", "doctrine"]) {
      const nodes = views.filter((v) => v.node.branch === branch);
      if (!nodes.length) continue;
      const known = nodes.filter((v) => v.owned).length;
      body.appendChild(el("div", "kicker", `${nodes[0].node.branchName} · ${known}/${nodes.length}`));
      for (const view of nodes) {
        const row = el("div", "building-row" + (view.owned ? "" : view.gate ? " locked" : ""));
        const info = el("div");
        info.appendChild(el("div", "name", `${view.node.label} <span class="muted tiny">T${view.node.tier}</span>`));
        info.appendChild(el("div", "tiny muted", view.owned ? "Known." : (view.gate ?? `${view.node.costStudy} Study`)));
        const right = el("div");
        right.style.textAlign = "right";
        right.appendChild(el("div", "cost", view.owned ? "known" : `${view.node.costStudy} Study`));
        const b = button(view.owned ? "Known" : "Study", "small", () => {
          const res = buyResearch(this.save, view.node.id);
          if (res.ok) this.toast(`${view.node.label} studied`);
          else this.toast(res.reason ?? "Cannot study");
          this.show("book");
        });
        b.disabled = view.owned || !!view.gate;
        right.appendChild(b);
        row.appendChild(info);
        row.appendChild(right);
        body.appendChild(row);
      }
    }

    // ------------------------------------------------------------------ relics
    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Relics"));
    const owned = ownedRelics(this.save);
    for (const set of RELIC_SETS) {
      const pieces = owned.filter((r) => r.relic.set === set.id);
      if (!pieces.length) continue;
      const head = el("div", "row between");
      head.appendChild(el("div", "name", set.name));
      head.appendChild(el("div", "chip" + (pieces.length >= 3 ? " lamp" : ""), `${pieces.length}/6`));
      body.appendChild(head);
      body.appendChild(
        el(
          "div",
          "tiny muted",
          pieces.length >= 6
            ? `Six pieces: ${this.statLine(set.bonus6)} (three: ${this.statLine(set.bonus3)})`
            : pieces.length >= 3
              ? `Three pieces: ${this.statLine(set.bonus3)} · six would give ${this.statLine(set.bonus6)}`
              : `Three pieces give ${this.statLine(set.bonus3)}.`,
        ),
      );
      for (const { relic, level } of pieces) {
        const row = el("div", "building-row relic-row");
        const info = el("div");
        info.appendChild(el("div", "name", `${relic.name} <span class="muted tiny">L${level}</span>`));
        info.appendChild(el("div", "tiny muted", relicStatLines(relic, level).join(" · ")));
        row.appendChild(info);
        row.appendChild(el("div", "chip", `${rarityName(relic.rarity)} L${level}`));
        row.addEventListener("click", () => {
          tip.style.display = tip.style.display === "none" ? "block" : "none";
        });
        body.appendChild(row);
        const tip = el("div", "panel tiny muted relic-tip");
        tip.style.display = "none";
        tip.innerHTML = `<strong>${relic.name}</strong> · ${rarityName(relic.rarity)} L${level}<br/><span style="color:var(--lamp)">${relicStatLines(relic, level).join(" · ")}</span><br/>${relic.blurb}`;
        body.appendChild(tip);
      }
    }
    if (!owned.length) {
      body.appendChild(el("div", "tiny muted", "None yet. Relics come out of the dark on the every-tenth night."));
    }

    // -------------------------------------------------------------------- gear
    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Gear · the Workshop"));
    for (const slot of GEAR_SLOTS) {
      body.appendChild(el("div", "name", slot.name));
      body.appendChild(el("div", "tiny muted", slot.blurb));
      for (const item of GEAR_ITEMS.filter((i) => i.slot === slot.id)) {
        const gate = gearTierGate(this.save, item.tier);
        const line = el("div", "building-row" + (gate ? " locked" : ""));
        const text = el("div");
        text.appendChild(el("div", "tiny", `${item.name} <span class="muted">T${item.tier}</span>`));
        text.appendChild(el("div", "tiny muted", gate ?? `${this.costLabel(gearCraftCost(item))} · ${this.statLine(item.stats)}`));
        const craft = button("Craft", "small", () => {
          const res = craftGear(this.save, item.id);
          if (res.ok) this.toast(`${item.name} crafted`);
          else this.toast(res.reason ?? "Cannot craft");
          this.show("book");
        });
        craft.disabled = !!gate;
        line.appendChild(text);
        line.appendChild(craft);
        body.appendChild(line);
      }
    }
    const bag = this.save.gear.bag;
    body.appendChild(el("div", "kicker", `Bag · ${bag.length}`));
    if (!bag.length) {
      body.appendChild(el("div", "tiny muted", "Empty. Fragments drop from the nights; the Workshop copies them."));
    }
    for (const itemId of bag) {
      const item = GEAR_ITEMS.find((i) => i.id === itemId);
      if (!item) continue;
      const line = el("div", "building-row");
      const text = el("div");
      text.appendChild(el("div", "tiny", `${item.name} <span class="muted">${item.slot} T${item.tier}</span>`));
      text.appendChild(el("div", "tiny muted", this.statLine(item.stats)));
      const pick = document.createElement("select");
      pick.className = "tiny";
      for (const hero of squadDefs(this.save)) {
        const opt = document.createElement("option");
        opt.value = hero.id;
        opt.textContent = hero.name;
        pick.appendChild(opt);
      }
      const wear = button("Wear", "small", () => {
        const res = equipGear(this.save, pick.value, item.id);
        if (res.ok) this.toast("Worn");
        else this.toast(res.reason ?? "Cannot wear");
        this.show("book");
      });
      line.appendChild(text);
      line.appendChild(pick);
      line.appendChild(wear);
      body.appendChild(line);
    }

    // ----------------------------------------------------------- staff + plague
    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Staff"));
    body.appendChild(
      el(
        "div",
        "tiny muted",
        `${workersFree(this.save)} of ${workerPool(this.save)} townsfolk free. A worker adds output; one in the Infirmary takes 6 points of plague off the ward every night.`,
      ),
    );
    for (const id of ["granary", "sawpit", "herb_garden", "infirmary"]) {
      const slots = workerSlotsFor(this.save, id);
      if (!slots) continue;
      const posted = this.save.workers[id] ?? 0;
      const row = el("div", "building-row");
      const info = el("div");
      info.appendChild(el("div", "name", `${BUILDING_NAMES[id] ?? id} <span class="muted tiny">${posted}/${slots}</span>`));
      const right = el("div", "row");
      const post = button("Post", "small", () => {
        const res = assignWorker(this.save, id);
        if (!res.ok) this.toast(res.reason ?? "No one to post");
        this.show("book");
      });
      post.disabled = posted >= slots || workersFree(this.save) <= 0;
      const recall = button("Recall", "small ghost", () => {
        clearWorker(this.save, id);
        this.show("book");
      });
      recall.disabled = posted <= 0;
      right.appendChild(post);
      right.appendChild(recall);
      row.appendChild(info);
      row.appendChild(right);
      body.appendChild(row);
    }

    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "The plague"));
    const infection = Math.round(this.save.infection * 10) / 10;
    body.appendChild(
      el(
        "div",
        "panel tiny",
        `<div class="row between"><strong>Infection ${infection}/100</strong><span class="chip ${infection > 40 ? "rust" : ""}">squad starts at ${Math.round(infectionSquadMul(this.save) * 100)}% HP</span></div>
         <div class="tiny muted" style="margin-top:6px">+${infectionGain(this.save)} tonight · 1 Herb burns 1 point (up to 40 a dawn).</div>`,
      ),
    );
    const burn = button("Burn Herbs · treat the ward", "small", () => {
      const want = Math.min(40, Math.ceil(this.save.infection));
      const res = treatInfection(this.save, want);
      if (res.ok) this.toast(`Burned ${infectionHealCost(res.healed)} Herbs`);
      else this.toast(res.reason ?? "Nothing to burn");
      this.show("book");
    });
    burn.disabled = this.save.infection <= 0 || (this.save.resources.herbs ?? 0) <= 0;
    body.appendChild(burn);

    // ------------------------------------------------------------ stores + ashes
    body.appendChild(el("div", "divider"));
    body.appendChild(el("div", "kicker", "Stores"));
    body.appendChild(
      el(
        "div",
        "tiny muted",
        (["grain", "timber", "herbs"] as CurrencyId[])
          .map((c) => `${CURRENCY_LABEL[c]} ${fmt(this.save.resources[c] ?? 0)}/${fmt(stockpileCap(this.save, c))}`)
          .join(" · "),
      ),
    );
    const crateText = Object.entries(crateTotal(this.save))
      .map(([k, v]) => `${fmt(v ?? 0)} ${CURRENCY_LABEL[k] ?? k}`)
      .join(" · ");
    body.appendChild(
      el(
        "div",
        "tiny muted",
        crateText
          ? `A crate waits for the next dawn you earn: ${crateText}. Nothing arrives with time; it waits for one more night.`
          : "The crate is empty. Production past the cap waits in it until the next dawn you earn.",
      ),
    );

    if (this.save.ashes > 0) {
      body.appendChild(el("div", "kicker", `Ashes · ${fmt(this.save.ashes)}`));
      for (const node of ASH_NODES) {
        if (this.save.ashNodes.includes(node.id)) continue;
        const gate = ashNodeAvailable(this.save, node.id);
        if (gate && (this.save.ashes ?? 0) < node.cost) continue;
        const row = el("div", "building-row" + (gate ? " locked" : ""));
        const info = el("div");
        info.appendChild(el("div", "name", `${node.name} <span class="muted tiny">${node.cost} Ashes</span>`));
        info.appendChild(el("div", "tiny muted", gate ?? node.blurb));
        const burnIn = button("Burn in", "small", () => {
          const res = buyAshNode(this.save, node.id);
          if (res.ok) this.toast(`${node.name} burned in`);
          else this.toast(res.reason ?? "Cannot");
          this.show("book");
        });
        burnIn.disabled = !!gate;
        row.appendChild(info);
        row.appendChild(burnIn);
        body.appendChild(row);
      }
    }

    if (prestigeReady(this.save)) {
      body.appendChild(el("div", "divider"));
      const rec = el("div", "panel");
      rec.innerHTML = `<div class="row between"><strong>Thirty nights survived</strong><span class="chip lamp">${fmt(ashesFor(this.save))} Ashes</span></div>`;
      body.appendChild(rec);
      body.appendChild(button("Reckoning · burn the ward", "small", () => this.show("reckoning")));
    }

    const footer = el("div", "footer");
    footer.appendChild(button(`Begin Night ${this.save.night}`, "primary", () => this.show("briefing")));
    footer.appendChild(button("The ward", "ghost", () => this.show("ward")));
    wrap.appendChild(body);
    wrap.appendChild(footer);
    return wrap;
  }

  // --------------------------------------------------------------- reckoning

  /** §8 Reckoning. Two taps: this screen is the confirmation, not a shortcut. */
  private reckoningScreen(): HTMLElement {
    const wrap = el("div", "screen");
    const body = el("div", "stack");
    const preview = reckoningPreview(this.save);
    body.appendChild(el("div", "kicker", `Reckoning · Echo ${preview.echo}`));
    body.appendChild(el("h2", "", "Burn the ward"));
    body.appendChild(
      el(
        "div",
        "tiny muted",
        "Thirty nights survived. The ward burns; what was learned and what was worn into the dark come forward.",
      ),
    );
    const gain = el("div", "panel");
    gain.innerHTML = `<div class="row between"><strong>Ashes</strong><span class="chip lamp">+${fmt(preview.ashes)}</span></div>
      <div class="tiny muted" style="margin-top:6px">floor(40 × (1 + ${this.save.day}/10) × (1 + ${this.save.echo}))</div>`;
    body.appendChild(gain);

    if (preview.nextCard) {
      const card = el("div", "panel");
      card.innerHTML = `<div class="row between"><strong>Echo ${preview.echo} · ${preview.nextCard.name}</strong><span class="chip rust">the next run</span></div>
        <div class="tiny muted" style="margin-top:6px">${preview.nextCard.blurb}</div>`;
      body.appendChild(card);
    }

    body.appendChild(el("div", "kicker", "Kept"));
    body.appendChild(el("div", "panel tiny muted", preview.keeps.join("<br/>")));
    body.appendChild(el("div", "kicker", "Lost"));
    body.appendChild(el("div", "panel tiny muted", preview.loses.join("<br/>")));

    body.appendChild(el("div", "divider"));
    let armed = false;
    const confirm = button(`Burn the ward · +${fmt(preview.ashes)} Ashes`, "primary", () => {
      if (!armed) {
        armed = true;
        confirm.textContent = "Tap again — this cannot be undone";
        return;
      }
      reckoning(this.save, Date.now());
      this.persist();
      this.toast("The ward is ash. Night 1.");
      this.show("ward");
    });
    body.appendChild(confirm);
    body.appendChild(button("Not yet", "ghost", () => this.show("book")));

    const footer = el("div", "footer");
    footer.appendChild(button("The ward", "ghost", () => this.show("ward")));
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
      el("div", "tiny muted", `${this.save.resources.oil ?? 0} Lamp Oil. Each session costs oil — never a timer, never a purchase.`),
    );

    const games = listMiniGames();
    for (const game of games) {
      const affordable = (this.save.resources.oil ?? 0) >= game.oilCost;
      const row = el("div", "building-row");
      const info = el("div");
      info.appendChild(el("div", "name", game.name));
      info.appendChild(el("div", "tiny muted", game.blurb));
      const right = el("div");
      right.style.textAlign = "right";
      right.appendChild(el("div", "cost", `${game.oilCost} oil · ${game.rewardCurrency}`));
      const b = button("Play", "small", () => {
        if ((this.save.resources.oil ?? 0) < game.oilCost) {
          this.toast("Not enough Lamp Oil");
          return;
        }
        this.save.resources.oil -= game.oilCost;
        this.playMiniGame(game);
      });
      b.disabled = !affordable;
      right.appendChild(b);
      row.appendChild(info);
      row.appendChild(right);
      body.appendChild(row);
    }

    for (const cfg of MINIGAME_CONFIG) {
      if (getMiniGame(cfg.id)) continue;
      const row = el("div", "building-row locked");
      const info = el("div");
      info.appendChild(el("div", "name", cfg.name));
      info.appendChild(el("div", "tiny muted", cfg.status === "launch" ? "Door sealed" : "Not yet carved"));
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
    this.pendingGame = game;
    this.show("minigame");
  }

  private miniGameScreen(): HTMLElement {
    const game = this.pendingGame;
    const wrap = el("div", "screen");
    const head = el("div", "footer");
    head.style.borderTop = "0";
    head.style.borderBottom = "1px solid var(--hair)";
    head.appendChild(
      el("div", "row between", `<span class="kicker">Back Room</span><span class="chip lamp">${game?.name ?? "Sealed"}</span>`),
    );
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
        // The one place a Back Room session ends: a session that is abandoned never
        // reaches here, so leaving early is silent.
        audio.play(endSound(result.won));
        const rewards = result.rewards.filter((r) => r.amount > 0);
        for (const r of rewards) {
          this.save.resources[r.currency] = (this.save.resources[r.currency] ?? 0) + r.amount;
          this.save.ledger.earned[r.currency] = (this.save.ledger.earned[r.currency] ?? 0) + r.amount;
        }
        this.persist();
        const summary = el("div", "panel");
        summary.style.margin = "14px 12px";
        summary.style.alignSelf = "stretch";
        summary.innerHTML = `<div class="row between"><strong>${result.stagesCleared} stage${result.stagesCleared === 1 ? "" : "s"} cleared</strong><span class="chip lamp">${result.score} pts</span></div>`;
        if (result.summary) {
          const line = el("div", "tiny muted");
          line.textContent = result.summary;
          summary.appendChild(line);
        }
        for (const r of rewards) {
          const row = el("div", "loot-row");
          row.appendChild(el("span", "", CURRENCY_LABEL[r.currency] ?? r.currency));
          row.appendChild(el("span", "chip lamp", `+${r.amount}`));
          summary.appendChild(row);
        }
        if (!rewards.length) summary.appendChild(el("div", "tiny muted", "No stage cleared. The oil is spent; the practice is not wasted."));
        host.replaceChildren(summary);
        const back = el("div", "footer");
        back.appendChild(button("Back to the ward", "primary", () => this.show("ward")));
        wrap.appendChild(back);
      },
    });
    this.minigame = instance;
    return wrap;
  }
}

export { newSave };
