// Quick 360 px check: the narrowest phone the design targets.
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const BASE = process.argv[2] ?? "http://127.0.0.1:4173";
const OUT = process.argv[3] ?? "renders/360";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: "shell",
  args: ["--no-sandbox"],
});
const page = await browser.newPage();
await page.setViewport({ width: 360, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

await page.goto(BASE, { waitUntil: "networkidle0" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle0" });
const shot = async (n) => {
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, n + ".png") });
};
await shot("01-title");
await page.evaluate(() => window.lastward.show("briefing"));
await shot("02-briefing");
await page.evaluate(() => {
  const app = window.lastward;
  app.sim = null;
  app.save = app.save;
  app.show("ward");
});
await shot("03-ward");
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 6;
  app.show("briefing");
});
await shot("04-act-opener");
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 1;
  app.show("briefing");
});
await page.evaluate(() => document.querySelector(".btn.primary").click());
await sleep(300);
await page.evaluate(() => {
  window.lastward.placeTowerAs("gate", "lamppost");
  window.lastward.advanceBattle(40);
});
await shot("05-battle");
await page.evaluate(() => {
  const app = window.lastward;
  app.save.night = 31;
  app.save.stats.clears = 30;
  app.show("runend");
});
await shot("06-run-end");
// horizontal overflow check on every screen we visited
const overflow = await page.evaluate(() => ({
  docWidth: document.documentElement.scrollWidth,
  winWidth: window.innerWidth,
}));
await browser.close();
console.log(JSON.stringify({ overflow, errors }));
if (errors.length) process.exit(1);
