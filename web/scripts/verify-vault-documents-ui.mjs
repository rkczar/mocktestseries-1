// Browser check of Admin → Original Paper Vault uploads (SCRATCH server only). Env: BASE, ADMIN_USER, ADMIN_PASS, FIXTURE.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // NODE_PATH=<playwright> as in the other UI suites
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const { BASE, ADMIN_USER, ADMIN_PASS, FIXTURE } = process.env;
let fails = 0;
const check = (n, ok, info = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : ` — ${info}`}`); };
const sha = (b) => createHash("sha256").update(b).digest("hex");
for (const [m, u] of [["POST", "/api/admin/vault/documents"], ["PUT", "/api/admin/vault/documents/x/chunks/0"], ["GET", "/api/admin/vault/documents/x/download"], ["DELETE", "/api/admin/vault/documents/x"]]) {
  const r = await fetch(BASE + u, { method: m, redirect: "manual" });
  check(`unauthenticated ${m} ${u} refused (${r.status})`, [401, 403].includes(r.status) || (r.status >= 300 && r.status < 400));
}
const browser = await chromium.launch();
const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
await page.goto(`${BASE}/admin/login`);
await page.fill("input[name=username]", ADMIN_USER);
await page.fill("input[name=password]", ADMIN_PASS);
await Promise.all([page.waitForURL(/\/admin(?!\/login)/, { timeout: 30000 }), page.locator("form button[type=submit]").click()]);
await page.goto(`${BASE}/admin/ai-importer/vault`);
check("Upload Original File button + disk usage shown", (await page.getByRole("button", { name: "Upload Original File" }).count()) === 1 && /free of/.test(await page.locator("[data-testid=vault-disk]").innerText()));
// Upload, pause after the first parts, resume.
await page.setInputFiles("[data-testid=vault-file-input]", FIXTURE);
await page.waitForFunction(() => /\d+%/.test(document.querySelector("[data-testid=vault-upload-list]")?.textContent ?? "") && !/ 0%/.test(document.querySelector("[data-testid=vault-upload-list]")?.textContent ?? ""), null, { timeout: 60000 });
const paused = await page.getByRole("button", { name: "Pause" }).click({ timeout: 3000 }).then(() => page.getByRole("button", { name: "Resume" }).waitFor({ timeout: 10000 })).then(() => true, () => false);
if (paused) {
  check("upload paused mid-way shows Resume", true);
  await page.getByRole("button", { name: "Resume" }).click();
} else console.log("SKIP pause/resume in the browser (upload finished before Pause; resume is covered by verify-vault-documents.ts phase1/phase2)");
await page.waitForFunction(() => /Stored\. SHA-256/.test(document.querySelector("[data-testid=vault-upload-list]")?.textContent ?? ""), null, { timeout: 300000 });
const want = sha(readFileSync(FIXTURE));
check("upload completed with the file's SHA-256", (await page.locator("[data-testid=vault-upload-list]").innerText()).includes(want));
await page.reload();
check("file listed after reload", (await page.locator("[data-testid=vault-document-row]").count()) === 1);
page.once("dialog", (d) => d.accept("Renamed Book"));
await page.locator("[data-testid=vault-rename]").click();
await page.waitForFunction(() => /Renamed Book/.test(document.querySelector("[data-testid=vault-documents-table]")?.textContent ?? ""), null, { timeout: 15000 });
check("rename shows the new display name and keeps the original", /Original: /.test(await page.locator("[data-testid=vault-documents-table]").innerText()));
await page.fill("[data-testid=vault-search]", "zzz-nomatch");
check("search filters the list", /No file matches/.test(await page.locator("[data-testid=vault-documents-table]").innerText()));
await page.fill("[data-testid=vault-search]", "renamed");
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download" }).first().click()]);
check("download is the exact original, named after the display name", sha(readFileSync(await dl.path())) === want && /^Renamed Book\.pdf$/.test(dl.suggestedFilename()), dl.suggestedFilename());
await page.getByRole("button", { name: "Details" }).first().click();
await page.locator("[data-testid=vault-verify]").click();
await page.waitForFunction(() => /intact|MISMATCH/.test(document.querySelector("[data-testid=vault-verify-result]")?.textContent ?? ""), null, { timeout: 60000 });
check("details: verify checksum reports intact", /intact/.test(await page.locator("[data-testid=vault-verify-result]").innerText()));
check("details show the full SHA-256 and file ID", (await page.locator("[data-testid=vault-details]").innerText()).includes(want));
await browser.close();
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
