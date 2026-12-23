/**
 * Screenshot + smoke test harness.
 *   node tools/shots.mjs [baseUrl] [outDir]
 * Drives the real app in headless Chrome (the copy installed on this machine),
 * plays night 1 with taps, then jumps the ward to the Rat King for the boss shot.
 * Any console error or page error fails the run.
 */
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.argv[2] ?? "http://127.0.0.1:4173";
const OUT = process.argv[3] ?? "renders";
const CHROME = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "shell",
  args: ["--no-sandbox", "--disable-gpu-sandbox"],
});
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const errors = [];
page.on("pageerror", (e) => {
  const lines = String(e.stack ?? "").split(String.fromCharCode(10)).slice(0, 6);
  errors.push(`pageerror: ${e.message} :: ${lines.join(" | ")}`);
});
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

const shot = async (name) => {
  await sleep(220);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(`  ${file}`);
};

const clickText = async (text) => {
  const handle = await page.evaluateHandle((t) => {
    const nodes = [...document.querySelectorAll("button")];
    return nodes.find((n) => n.textContent && n.textContent.trim().includes(t)) ?? null;
  }, text);
  const element = handle.asElement();
  if (!element) throw new Error(`no button containing "${text}"`);
  await element.click();
  await sleep(200);
};

console.log(`opening ${BASE}`);
await page.goto(BASE, { waitUntil: "networkidle0" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle0" });

await shot("01-title");
await clickText("Light the lamp");
await shot("02-briefing");
await clickText("Light the lamps");
await sleep(400);

// Tap a tower slot the way a player would: the sheet opens over the board.
const slot = await page.evaluate(() => window.lastward.slotScreenPos("gate"));
await page.mouse.click(slot.x, slot.y);
await sleep(250);
await shot("03-tower-sheet");

const check = async (label, fn) => {
  const ok = await page.evaluate(fn);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) throw new Error(`interaction failed: ${label}`);
};

// Buy a lamp post from the sheet, exactly as a thumb would.
await clickText("Lamp Post");
await check("tower placed from the sheet", () => window.lastward.battleState.lanterns === 25);

// Flare: arm the power, tap the board, cooldown starts.
await clickText("Flare");
const aim = await page.evaluate(() => {
  const c = document.querySelector("#board").getBoundingClientRect();
  return { x: c.left + c.width / 2, y: c.top + c.height * 0.55 };
});
await page.mouse.click(aim.x, aim.y);
await check("flare cast on tap", () => window.lastward.flare > 0);

// Antitoxin fires immediately.
await clickText("Antitoxin");
await check("antitoxin cast", () => window.lastward.antitoxin > 0);

// Squad order toggles.
await clickText("Hold");
await check("order toggled to push", () => window.lastward.stance === "push");

await page.evaluate(() => {
  window.lastward.placeTowerAs("altar", "lamppost");
  window.lastward.advanceBattle(40);
});
await sleep(300);
await shot("04-battle");
const mid = await page.evaluate(() => window.lastward.battleState);
console.log("  mid-fight:", JSON.stringify(mid));

await page.evaluate(() => window.lastward.advanceBattle(260));
await sleep(1000);
await shot("05-result");
const end = await page.evaluate(() => window.lastward.battleState);
console.log("  end:", JSON.stringify(end));

await clickText("Dawn");
await shot("06-dawn");
await clickText("Back Room");
await shot("07-backroom");
await clickText("Play");
await shot("08-triage");
for (let i = 0; i < 7; i++) {
  const card = await page.$(".triage-card");
  if (!card) break;
  await card.click().catch(() => {});
  await sleep(60);
}
await shot("09-triage-play");
const triage = await page.evaluate(() => ({
  cards: document.querySelectorAll(".triage-card").length,
  slots: document.querySelectorAll(".triage-slot.filled").length,
  status: document.querySelector(".triage-status")?.textContent ?? "",
}));
console.log("  triage:", JSON.stringify(triage));

// ---------------------------------------------------------------------------
// The five newer Back Room doors, each played with real taps.
// ---------------------------------------------------------------------------

const openDoor = async (needle) => {
  await page.evaluate(() => {
    const app = window.lastward;
    app.save.resources.oil = 60;
    app.show("backroom");
  });
  await sleep(200);
  const opened = await page.evaluate((n) => {
    const rows = [...document.querySelectorAll(".building-row")];
    const row = rows.find((r) => r.querySelector(".name")?.textContent?.includes(n));
    const b = row?.querySelector("button");
    if (!b) return null;
    const cost = row.textContent.replace(/\s+/g, " ").trim();
    b.click();
    return cost;
  }, needle);
  if (!opened) throw new Error(`no Back Room door for "${needle}"`);
  await sleep(320);
  return opened;
};

const oilLeft = () => page.evaluate(() => window.lastward.save.resources.oil);

// --- Alchemy: tap a set, tap hexes, watch stacks merge and pop.
const alchemyDoor = await openDoor("Alchemy");
console.log("  alchemy door:", alchemyDoor);
await shot("21-alchemy");
// A thumb-sized policy: for every open hex, put down a set of the colour it already
// holds (or any set on an empty hex). Matching sets merge and pop.
const alchemyPlay = async (rounds) => {
  for (let round = 0; round < rounds; round++) {
    const taps = await page.evaluate(() => {
      const hexes = [...document.querySelectorAll(".alch-hex:not(.alch-locked)")];
      const buttons = [...document.querySelectorAll(".alch-set button")];
      const centre = (node) => {
        const r = node.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      };
      const out = [];
      for (const hex of hexes) {
        const want = hex.querySelector(".c")?.textContent ?? "";
        let setIndex = 0;
        if (want) {
          const found = buttons.findIndex((b) => (b.querySelector("span")?.textContent ?? "").includes(want));
          if (found < 0) continue;
          setIndex = found;
        }
        out.push([centre(buttons[setIndex]), centre(hex)]);
      }
      return out;
    });
    for (const [set, hex] of taps) {
      await page.mouse.click(set.x, set.y);
      await sleep(40);
      await page.mouse.click(hex.x, hex.y);
      await sleep(50);
    }
  }
};
await alchemyPlay(3);
await sleep(200);
await shot("22-alchemy-play");
const alchemy = await page.evaluate(() => ({
  points: document.querySelector(".mg-meters")?.textContent ?? "",
  stacks: [...document.querySelectorAll(".alch-hex .n")].map((n) => n.textContent),
  sets: document.querySelectorAll(".alch-set button").length,
}));
console.log("  alchemy:", JSON.stringify(alchemy));
if (alchemy.stacks.length === 0) throw new Error("alchemy: no stack was placed");
if ((await oilLeft()) !== 59) throw new Error("alchemy: the door charged the wrong oil");

// --- Bottle Sort: lift and pour.
const bottleDoor = await openDoor("Bottle");
console.log("  bottle door:", bottleDoor);
const pourPlan = await page.evaluate(() =>
  [...document.querySelectorAll(".bs-tube")].map((t) => {
    const r = t.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }),
);
const startPours = await page.evaluate(() =>
  Number((document.querySelector(".bs-meta")?.textContent ?? "").match(/(\d+) pours/)?.[1] ?? 0),
);
const poursNow = () =>
  page.evaluate(() =>
    Number((document.querySelector(".bs-meta")?.textContent ?? "").match(/(\d+) pours/)?.[1] ?? 0),
  );
let landed = 0;
for (let i = 0; i < pourPlan.length && landed < 3; i++) {
  await page.mouse.click(pourPlan[i].x, pourPlan[i].y);
  await sleep(60);
  for (let j = 0; j < pourPlan.length; j++) {
    if (i === j) continue;
    await page.mouse.click(pourPlan[j].x, pourPlan[j].y);
    await sleep(60);
    if ((await poursNow()) < startPours) {
      landed++;
      break;
    }
  }
}
await shot("23-bottlesort-play");
const bottle = await page.evaluate(() => ({
  meta: document.querySelector(".bs-meta")?.textContent ?? "",
  lifted: document.querySelectorAll(".bs-tube.lifted").length,
  units: document.querySelectorAll(".bs-unit").length,
}));
const poursLeftNow = await poursNow();
console.log("  bottle sort:", JSON.stringify(bottle), "pours used:", startPours - poursLeftNow);
if (bottle.units === 0) throw new Error("bottle sort: no liquid on the shelf");
if (!(startPours - poursLeftNow >= 2)) throw new Error("bottle sort: no pour landed");

// --- Rat Hunt: throw flasks into a lane, let the fires burn.
const ratDoor = await openDoor("Rat");
console.log("  rat door:", ratDoor);
const arena = await page.evaluate(() => {
  const c = document.querySelector(".rh-canvas").getBoundingClientRect();
  return { left: c.left, top: c.top, w: c.width, h: c.height };
});
for (let i = 0; i < 6; i++) {
  const x = arena.left + arena.w * (0.2 + 0.3 * (i % 3));
  const y = arena.top + arena.h * (0.5 + 0.08 * (i % 4));
  await page.mouse.click(x, y);
  await sleep(150);
}
await sleep(900);
await shot("24-rathunt-play");
const rat = await page.evaluate(() => ({
  meters: document.querySelector(".mg-meters")?.textContent ?? "",
  status: document.querySelector(".mg-status")?.textContent ?? "",
}));
console.log("  rat hunt:", JSON.stringify(rat));
const flaskLeft = Number((rat.meters.match(/flasks\s*(\d+)/i) || [])[1]);
if (!(flaskLeft < 12)) throw new Error("rat hunt: the tap did not throw a flask");

// --- Rune Lock: three guesses with real feedback.
const runeDoor = await openDoor("Rune");
console.log("  rune door:", runeDoor);
// Key positions are re-read every turn: the pad sits under a history list that grows.
const runeTurns = async () => page.evaluate(() => document.querySelectorAll(".rune-turn").length);
for (let turn = 0; turn < 3; turn++) {
  const before = await runeTurns();
  const keys = await page.evaluate(() =>
    [...document.querySelectorAll(".rune-key")].map((k) => {
      const r = k.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }),
  );
  for (const offset of [0, 1, 2, 3]) {
    const key = keys[(offset + turn) % keys.length];
    await page.mouse.click(key.x, key.y);
    await sleep(70);
  }
  await clickText("Turn");
  if ((await runeTurns()) === before) {
    await clickText("Turn");
    await sleep(120);
  }
}
await sleep(250);
await shot("25-runelock-play");
const rune = await page.evaluate(() => ({
  turns: document.querySelectorAll(".rune-turn").length,
  pips: document.querySelectorAll(".pip").length,
  status: document.querySelector(".mg-status")?.textContent ?? "",
}));
console.log("  rune lock:", JSON.stringify(rune));
if (rune.turns < 2) throw new Error("rune lock: guesses did not register");
if (rune.pips === 0) throw new Error("rune lock: no feedback pips");

// --- Steady Hands: drag the needle down the wound, holding at each ring.
const steadyDoor = await openDoor("Steady");
console.log("  steady door:", steadyDoor);
const wound = await page.evaluate(() => {
  const canvas = document.querySelector(".sh-canvas");
  const s = canvas.session;
  const r = canvas.getBoundingClientRect();
  const at = (p) => ({ x: r.left + p.x, y: r.top + p.y });
  const stops = [];
  for (let i = 0; i < s.points.length; i++) {
    stops.push({ ...at(s.pointAt(i)), arc: s.fractions[i] });
  }
  const rings = s.sutures.map((arc) => ({ ...at(s.pointAt(s.sampleIndexFor(arc))), arc }));
  return { stops, rings };
});
if (!wound.stops.length) throw new Error("steady hands: no wound path");
await page.mouse.move(wound.stops[0].x, wound.stops[0].y);
await page.mouse.down();
let held = 0;
for (const stop of wound.stops) {
  await page.mouse.move(stop.x, stop.y);
  await sleep(24);
  const ring = wound.rings[held];
  if (ring && stop.arc >= ring.arc - 0.004) {
    // The ring is the stop: centre the needle and hold still for the data's holdMs.
    await page.mouse.move(ring.x, ring.y);
    await sleep(950);
    held++;
    if (held === 2) {
      for (const ahead of wound.stops.slice(wound.stops.indexOf(stop) + 2, wound.stops.indexOf(stop) + 9)) {
        await page.mouse.move(ahead.x, ahead.y);
        await sleep(24);
      }
      await sleep(120);
      await shot("26-steadyhands-play");
      const mid = await page.evaluate(() => document.querySelector(".mg-meters")?.textContent ?? "");
      console.log("  steady hands (mid):", JSON.stringify(mid));
      if (!(Number((mid.match(/wound\s*(\d+)%/i) || [])[1] ?? 0) > 40))
        throw new Error("steady hands: the drag did not follow the wound");
    }
  }
}
await page.mouse.up();
await sleep(400);
await shot("27-steadyhands-result");
const steady = await page.evaluate(() => ({
  card: document.querySelector(".screen .panel")?.textContent ?? "",
}));
console.log("  steady hands result:", JSON.stringify(steady));
if (!steady.card.includes("wound")) throw new Error("steady hands: no result card");

// --- A session that ends in a fail: empty the flask bag and let the fires die out.
await openDoor("Rat");
const dry = await page.evaluate(() => {
  const c = document.querySelector(".rh-canvas").getBoundingClientRect();
  return { left: c.left, top: c.top, w: c.width, h: c.height };
});
for (let i = 0; i < 12; i++) {
  await page.mouse.click(dry.left + 4, dry.top + dry.h - 4);
  await sleep(120);
}
await sleep(4500);
await shot("28-rathunt-result");
const ratEnd = await page.evaluate(() => ({
  card: document.querySelector(".screen .panel")?.textContent ?? "",
  silver: window.lastward.save.resources.silver,
}));
console.log("  rat hunt result:", JSON.stringify(ratEnd));
if (!ratEnd.card.includes("stages cleared")) throw new Error("rat hunt: the fail card never appeared");

await page.evaluate(() => window.lastward.show("ward"));
await sleep(200);

// Jump the ward to the boss night so the Rat King can be captured on camera.
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 5;
  app.save.resources.grain = 4000;
  app.save.resources.timber = 4000;
  app.save.resources.antitoxin = 4000;
  app.save.buildings.watchtower = 2;
  app.save.buildings.infirmary = 1;
  app.save.heroes.bram = { level: 7, stars: 1 };
  app.save.heroes.ilse = { level: 7, stars: 1 };
  app.save.heroes.agnes = { level: 8, stars: 1 };
  app.show("briefing");
});
await sleep(300);
await shot("10-boss-briefing");
await clickText("Light the lamps");
await sleep(400);
await page.evaluate(() => {
  window.lastward.placeTowerAs("gate", "lamppost");
  window.lastward.placeTowerAs("altar", "lamppost");
  window.lastward.placeTowerAs("east", "lamppost");
  window.lastward.placeTowerAs("mid", "bell");
  window.lastward.advanceBattle(172);
});
await sleep(600);
await shot("11-boss-fight");
const boss = await page.evaluate(() => window.lastward.battleState);
console.log("  boss fight:", JSON.stringify(boss));

await page.evaluate(() => window.lastward.advanceBattle(200));
await sleep(900);
await shot("12-boss-result");
const bossEnd = await page.evaluate(() => window.lastward.battleState);
console.log("  boss end:", JSON.stringify(bossEnd));

// Act II opener: the framing banner and the act's peak flag.
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 6;
  app.save.stats.bestNight = 5;
  app.save.heroes.tobias = { level: 6, stars: 1 };
  app.show("briefing");
});
await sleep(300);
await shot("13-act-opener");

// The run end at night 30, handing off to the Reckoning.
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 31;
  app.save.day = 30;
  app.save.stats.bestNight = 30;
  app.save.stats.clears = 30;
  app.save.stats.runs = 33;
  app.show("runend");
});
await sleep(300);
await shot("14-run-end");

// The Ward Book: research tree, relics, gear, staff, plague, stores.
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 6;
  app.save.day = 5;
  app.save.buildings.scriptorium = 2;
  app.save.buildings.workshop = 6;
  app.save.resources.study = 400;
  app.save.resources.silver = 900;
  app.save.resources.timber = 900;
  app.save.resources.herbs = 60;
  app.save.resources.shards = 40;
  app.save.research = ["medicine_1", "medicine_2"];
  app.save.relics = { tarnished_scalpel: 2, mothers_thimble: 1, gut_suture: 1, bell_clapper: 1 };
  app.save.infection = 34;
  app.save.gear = { equipped: { agnes: { weapon: "bone_lancet" } }, bag: ["silvered_lancet", "linen_mask"] };
  app.show("book");
});
await sleep(300);
await shot("15-ward-book");

// A relic tooltip: tapping the relic row opens the detail inline.
const relicRow = await page.$(".relic-row");
if (!relicRow) throw new Error("no relic row in the Ward Book");
await relicRow.click();
await sleep(250);
await shot("16-relic-tooltip");
const tooltip = await page.evaluate(() => {
  const tip = document.querySelector(".relic-tip");
  return { visible: !!tip && tip.style.display !== "none", text: (tip?.textContent ?? "").slice(0, 80) };
});
console.log("  relic tooltip:", JSON.stringify(tooltip));

// The Reckoning confirm screen (the run is over at night 30).
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 31;
  app.save.day = 30;
  app.show("reckoning");
});
await sleep(300);
await shot("17-reckoning-confirm");

await browser.close();

if (errors.length) {
  console.error("\nERRORS:");
  for (const e of errors) console.error("  " + e);
  process.exit(1);
}
console.log("\nno console errors, no page errors");
