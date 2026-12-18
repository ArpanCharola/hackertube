import { chromium } from "@playwright/test";
const browser = await chromium.launch({ executablePath: `${process.env.USERPROFILE}/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe` });
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage();
await page.goto("http://localhost:3000/onboarding");
await page.getByLabel("Email").fill("dyn-m@hackertube.test");
await page.getByLabel("Password").fill("claude-test-pass-1");
await page.getByRole("button", { name: "Create account" }).click();
await page.waitForSelector(".ob-more");
for (const t of ["Bhajan", "Formula 1"]) { await page.getByLabel("Add an interest").fill(t); await page.getByRole("button", { name: "Add", exact: true }).click(); await page.waitForTimeout(400); }
await page.screenshot({ path: "docs/shots/dynamic/m-interests.png", fullPage: true });
const w = await page.evaluate(() => document.documentElement.scrollWidth);
console.log("scrollWidth", w);
await browser.close();
