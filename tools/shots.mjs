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
