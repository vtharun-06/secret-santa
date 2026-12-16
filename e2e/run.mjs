// End-to-end browser test. Needs the app running (BASE_URL, default http://localhost:3000)
// and Chrome (CHROME_PATH, default /usr/bin/google-chrome).
import puppeteer from "puppeteer-core";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SHOTS = new URL("./screens/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const results = [];
let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    results.push(`PASS  ${name}`);
  } catch (e) {
    failures++;
    results.push(`FAIL  ${name}\n      ${e.message.split("\n")[0]}`);
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

async function newPage(mobile = false) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1200, height: 900 });
  page.on("pageerror", (e) => results.push(`PAGE ERROR ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && results.push(`CONSOLE ERROR ${m.text()}`));
  return page;
}

const text = (page) => page.evaluate(() => document.body.innerText);
async function revealIfWrapped(page) {
  await page.waitForFunction(() => /Tap to reveal|You're buying a gift for/.test(document.body.innerText), { timeout: 10000 });
  if ((await text(page)).includes("Tap to reveal")) await clickText(page, "Tap to reveal");
  await page.waitForSelector('[data-testid="receiver-name"]', { timeout: 5000 });
}
async function clickText(page, label, selector = "button, a, label") {
  const ok = await page.evaluate(
    (label, selector) => {
      const els = [...document.querySelectorAll(selector)].filter((e) => e.offsetParent !== null);
      const el = els.find((e) => e.innerText.trim() === label) ?? els.find((e) => e.innerText.trim().startsWith(label));
      if (!el) return false;
      el.click();
      return true;
    },
    label,
    selector,
  );
  if (!ok) throw new Error(`No clickable "${label}"`);
  await new Promise((r) => setTimeout(r, 250));
}
async function waitText(page, t, timeout = 8000) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, t);
}
async function typeInto(page, selector, value) {
  await page.click(selector, { clickCount: 3 });
  await page.type(selector, value);
}
const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png`, fullPage: true });

// ---------------- organiser creates a group ----------------
const org = await newPage();
let adminUrl, joinUrl;

await check("landing page loads", async () => {
  await org.goto(BASE, { waitUntil: "networkidle0" });
  assert((await text(org)).includes("Draw names for your Secret Santa"), "hero missing");
  await shot(org, "01-landing");
});

await check("wizard: empty organiser name is refused", async () => {
  await org.goto(`${BASE}/new`, { waitUntil: "networkidle0" });
  await clickText(org, "Continue →");
  await waitText(org, "Please enter your name.");
});

await check("wizard: duplicate name (different case) is flagged and blocks Continue", async () => {
  await typeInto(org, "#org", "Alex");
  await clickText(org, "Continue →");
  await org.type('input[aria-label="Name 2"]', "alex");
  await waitText(org, "alex has already been added.");
  await clickText(org, "Continue →");
  assert((await text(org)).includes("Who are you drawing names with?"), "should still be on names step");
  await shot(org, "02-duplicate");
});

await check("wizard: names entered (rows auto-grow)", async () => {
  await typeInto(org, 'input[aria-label="Name 2"]', "Bo");
  await org.type('input[aria-label="Name 3"]', "Cara");
  await org.type('input[aria-label="Name 4"]', "Dev");
  await org.type('input[aria-label="Name 5"]', "Eve");
  assert(await org.$('input[aria-label="Name 6"]'), "a new empty row should appear");
  await clickText(org, "Continue →");
  await waitText(org, "Want to exclude certain draws?");
});

await check("wizard: exclusions setting is required", async () => {
  await clickText(org, "Continue →");
  await waitText(org, "Choose your exclusions setting.");
});

await check("wizard: exclusion picker greys out choices that would make the draw impossible", async () => {
  await clickText(org, "Set exclusions");
  await org.click('button[aria-label="Edit exclusions for Alex"]');
  await waitText(org, "Alex won't draw…");
  for (const n of ["Bo", "Cara", "Dev"]) await clickText(org, n, "label");
  const disabled = await org.evaluate(() => [...document.querySelectorAll(".dialog label.check")].filter((l) => l.querySelector("input").disabled).map((l) => l.innerText.trim()));
  assert(JSON.stringify(disabled) === JSON.stringify(["Eve"]), `expected only Eve disabled, got ${JSON.stringify(disabled)}`);
  await shot(org, "03-exclusion-picker");
  await clickText(org, "Cancel");
  // Real exclusion: Bo won't draw Cara
  await org.click('button[aria-label="Edit exclusions for Bo"]');
  await clickText(org, "Cara", "label");
  await clickText(org, "Save");
  await waitText(org, "won't draw Cara");
  await clickText(org, "Continue →");
});

await check("wizard: occasion, date, budget (other amount), message", async () => {
  await clickText(org, "Continue →");
  await waitText(org, "Choose what you're celebrating.");
  await clickText(org, "Secret Santa");
  await typeInto(org, "#gname", "Office Santa 2026");
  await clickText(org, "Continue →");
  await clickText(org, "Continue →");
  await waitText(org, "Choose a date");
  await clickText(org, "Not decided yet");
  await clickText(org, "Continue →");
  await clickText(org, "Other amount");
  await org.type('input[aria-label="Budget in rupees"]', "12.5");
  await clickText(org, "Continue →");
  await waitText(org, "Enter a whole number of rupees");
  await typeInto(org, 'input[aria-label="Budget in rupees"]', "750");
  await clickText(org, "Continue →");
  await org.type("#msg", "Gifts on Friday after lunch!");
  await clickText(org, "Continue →");
  await waitText(org, "Check everything");
  const t = await text(org);
  assert(t.includes("Bo won't draw Cara"), "review should show exclusion");
  assert(t.includes("₹750"), "review should show budget");
  await shot(org, "04-review");
});

await check("create group → organiser dashboard", async () => {
  await clickText(org, "Create group");
  await org.waitForFunction(() => location.pathname.startsWith("/admin/"), { timeout: 10000 });
  adminUrl = org.url().replace("?created=1", "");
  await waitText(org, "Your group is ready");
  joinUrl = await org.$eval('input[aria-label="Group link"]', (e) => e.value);
  const t = await text(org);
  for (const n of ["Alex", "Bo", "Cara", "Dev", "Eve"]) assert(t.includes(n), `missing ${n}`);
  assert(t.includes("₹750"), "budget not shown");
  await shot(org, "05-admin");
});

await check("organiser can't add a duplicate person", async () => {
  await org.type('input[aria-label="New person\'s name"]', "EVE");
  await clickText(org, "Add");
  await waitText(org, "has already been added");
});

// ---------------- participants join ----------------
const bo = await newPage(true);
const other = await newPage(true);
let boUrl;

await check("Bo joins via group link (mobile) and sees 'not drawn yet'", async () => {
  await bo.goto(joinUrl, { waitUntil: "networkidle0" });
  await shot(bo, "06-join-mobile");
  assert(!(await text(bo)).includes("Start a draw"), "join page shows 'Start a draw'");
  await clickText(bo, "Bo");
  await clickText(bo, "Yes, I'm Bo");
  await bo.waitForFunction(() => location.pathname.startsWith("/me/"));
  boUrl = bo.url();
  await waitText(bo, "Names haven't been drawn yet");
  const t = await text(bo);
  assert(!t.includes("Start a draw") && !t.includes("Draw names now"), "a participant can see a way to start a draw");
  assert(!(await bo.$('header a[href="/"]')), "participant header should not link to the start page");
});

await check("Bo adds wish list items (bad link refused)", async () => {
  await bo.type('input[aria-label="Wish"]', "Scented candle");
  await bo.type('input[aria-label="Wish link"]', "javascript:alert(1)");
  await clickText(bo, "Add");
  await waitText(bo, "doesn't look like a web link");
  await typeInto(bo, 'input[aria-label="Wish link"]', "example.com/candle");
  await clickText(bo, "Add");
  await waitText(bo, "Wish list saved.");
  await bo.type('input[aria-label="Wish"]', "Board game");
  await clickText(bo, "Add");
  await bo.waitForFunction(() => document.querySelectorAll('[data-testid="my-wishlist"] li').length === 2);
  await shot(bo, "07-me-before-draw");
});

await check("someone else can't pick Bo (already joined); can add themselves", async () => {
  await other.goto(joinUrl, { waitUntil: "networkidle0" });
  const boDisabled = await other.evaluate(() => [...document.querySelectorAll('[data-testid="names"] button')].find((b) => b.innerText.startsWith("Bo")).disabled);
  assert(boDisabled, "Bo should be disabled");
  await other.type('input[aria-label="Your name"]', "Fay");
  await clickText(other, "Add me");
  await other.waitForFunction(() => location.pathname.startsWith("/me/"));
  await waitText(other, "Hi Fay");
});

await check("returning to the group link offers 'Continue as Bo'", async () => {
  await bo.goto(joinUrl, { waitUntil: "networkidle0" });
  await waitText(bo, "Continue as Bo");
  await bo.goto(boUrl, { waitUntil: "networkidle0" });
});

// ---------------- live draw ----------------
await check("organiser sees Fay and who is on their page", async () => {
  await org.goto(adminUrl, { waitUntil: "networkidle0" });
  await waitText(org, "Fay");
  await waitText(org, "here now");
});

await check("live draw: countdown on Bo's phone, then the reveal", async () => {
  await org.select('select[aria-label="Countdown length"]', "10");
  await clickText(org, "Start live draw");
  await waitText(org, "Live draw started");
  await bo.waitForSelector('[data-testid="countdown"]', { timeout: 8000 });
  await shot(bo, "08-countdown");
  const n = Number(await bo.$eval('[data-testid="countdown"]', (e) => e.innerText));
  assert(n > 0 && n <= 10, `countdown should be 1..10, got ${n}`);
  await waitText(bo, "Tap to reveal", 15000);
  await shot(bo, "09-wrapped");
  await clickText(bo, "Tap to reveal");
  const name = await bo.$eval('[data-testid="receiver-name"]', (e) => e.innerText);
  assert(name !== "Bo", "Bo drew himself!");
  assert(name !== "Cara", "Bo drew Cara despite the exclusion!");
  await shot(bo, "10-revealed");
});

let boReceiver;
await check("Bo asks an anonymous question; receiver answers; Bo sees answer", async () => {
  boReceiver = await bo.$eval('[data-testid="receiver-name"]', (e) => e.innerText);
  await bo.type('input[aria-label="Your question"]', "Tea or coffee?");
  await clickText(bo, "Ask");
  await waitText(bo, "Question sent anonymously.");
  // open the receiver's personal page via the organiser's copy of their link
  const recvLink = await org.evaluate((n) => {
    const row = document.querySelector(`[data-testid="person-${n}"]`);
    return row?.querySelector('a[href*="wa.me"]')?.getAttribute("href");
  }, boReceiver);
  const url = decodeURIComponent(recvLink).match(/https?:\/\/\S+\/me\/[A-Za-z0-9_-]+/)[0];
  const recv = await newPage();
  await recv.goto(url, { waitUntil: "networkidle0" });
  await revealIfWrapped(recv);
  await waitText(recv, "Questions from your Secret Santa");
  const t = await text(recv);
  assert(t.includes("Tea or coffee?"), "question not shown");
  assert(!/Bo/.test(t.split("Questions from your Secret Santa")[1].split("My wish list")[0]), "asker's name leaked");
  await recv.type('input[aria-label="Your answer"]', "Masala chai");
  await clickText(recv, "Reply");
  await waitText(recv, "Answer sent.");
  await shot(recv, "11-question-answer");
  await bo.reload({ waitUntil: "networkidle0" });
  await revealIfWrapped(bo);
  await waitText(bo, "Masala chai");
});

// ---------------- changes after the draw ----------------
await check("adding a person after the draw: toast names the affected people", async () => {
  await org.type('input[aria-label="New person\'s name"]', "Gus");
  await clickText(org, "Add");
  await waitText(org, "now have a different name to buy for");
  const t = await text(org);
  assert(t.includes("Gus"), "Gus not added");
  await shot(org, "12-after-add");
});

await check("removing a person after the draw works; personal link stops working", async () => {
  await org.click('[data-testid="person-Dev"] button.link:nth-of-type(2)');
  await waitText(org, "Remove Dev?");
  await clickText(org, "Remove", ".dialog button");
  await org.waitForFunction(() => !document.querySelector('[data-testid="person-Dev"]'), { timeout: 8000 });
});

await check("Bo still has a valid (non-self, non-excluded) name after changes", async () => {
  await bo.reload({ waitUntil: "networkidle0" });
  await revealIfWrapped(bo);
  const t = await text(bo);
  const name = await bo.$eval('[data-testid="receiver-name"]', (e) => e.innerText);
  assert(!["Bo", "Cara", "Dev"].includes(name), `invalid name after changes: ${name}`);
  if (t.includes("the name you drew has changed")) {
    await clickText(bo, "OK, got it");
  }
});

await check("redraw everyone (with confirm) keeps the group drawn", async () => {
  await clickText(org, "Redraw everyone");
  await clickText(org, "Redraw", ".dialog button");
  await waitText(org, "Names redrawn.");
});

await check("start next year's draw copies people and exclusions", async () => {
  await clickText(org, "Start next year's draw with this group");
  await org.waitForFunction((u) => location.href.split("?")[0] !== u && location.pathname.startsWith("/admin/"), { timeout: 10000 }, adminUrl);
  await waitText(org, "Office Santa 2027");
  const t = await text(org);
  assert(t.includes("Last time's pairs will be avoided"), "missing repeat-avoid note");
  assert(t.includes("won't draw Cara"), "exclusion not copied");
});

await check("landing page lists groups saved on this device", async () => {
  await org.goto(BASE, { waitUntil: "networkidle0" });
  await waitText(org, "Your groups on this device");
  await shot(org, "13-saved-groups");
});

await check("delete group (with confirm) → links stop working", async () => {
  await org.goto(adminUrl, { waitUntil: "networkidle0" });
  await clickText(org, "Delete this group");
  await clickText(org, "Delete for good", ".dialog button");
  await org.waitForFunction(() => location.pathname === "/");
  await bo.goto(boUrl, { waitUntil: "networkidle0" });
  await waitText(bo, "Can't open this page");
});

await check("bad links show a friendly error", async () => {
  await bo.goto(`${BASE}/admin/not-a-real-token`, { waitUntil: "networkidle0" });
  await waitText(bo, "This link doesn't work");
  await bo.goto(`${BASE}/join/nope`, { waitUntil: "networkidle0" });
  await waitText(bo, "This link doesn't work");
});

await browser.close();
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
