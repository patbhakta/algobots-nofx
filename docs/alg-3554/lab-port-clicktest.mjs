// ALG-3554 port click-test on the Nautilus backtest lab (ebf54195c base + 31b4b9348).
// template -> create+compile -> deploy DISABLED -> 5m Nautilus backtest -> fills +
// provenance -> deploy ARMED -> PATCH revision 200 (deploy disarmed again) ->
// stale-revision 409 -> "Indicator preview" label on the Pine panel. Never clicks Deploy.
// Usage: node lab-port-clicktest.mjs <baseURL> <outDir>
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const require = createRequire(process.env.PW_REQUIRE || '/w/package.json')
const { chromium } = require('playwright')

const [base = 'http://100.82.57.72:8223', out = '/w/lab-port'] = process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const log = []
const note = (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); log.push(l) }
const fail = (m) => { note(`FAIL ${m}`); throw new Error(m) }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 2200 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const calls = []
page.on('response', (r) => {
  const u = new URL(r.url())
  if (/\/api\/(studio|accounts|deployments)/.test(u.pathname)) calls.push(`${r.request().method()} ${u.pathname} ${r.status()}`)
})

const login = await (await fetch(`${base}/api/login`, { method: 'POST' })).json()
await page.goto(`${base}/login`)
await page.evaluate((l) => {
  localStorage.setItem('auth_token', l.token)
  localStorage.setItem('api_token', l.api_token)
  localStorage.setItem('user_id', l.user_id)
  localStorage.setItem('auth_user', JSON.stringify({ id: l.user_id, email: l.email }))
}, login)
await page.goto(`${base}/strategy`)
const lab = page.locator('section', { has: page.getByRole('heading', { name: 'Nautilus backtest lab' }) })
await lab.waitFor({ timeout: 30000 })
note('lab rendered on /strategy')
const shot = (n) => lab.screenshot({ path: path.join(out, n) })
const gateText = () => page.getByTestId('lab-deploy-gate').innerText()
const deployEnabled = () => page.getByTestId('lab-deploy').isEnabled()

// 1. template (RSI momentum, 5m) on the BTC instrument
await lab.getByRole('button', { name: 'Use template' }).nth(2).click()
const name = `ALG-3554 port RSI momentum 5m ${Date.now().toString(36)}`
await lab.getByLabel('Draft name').fill(name)
await lab.getByLabel(/^Symbol/).selectOption('KXBTC15M.KALSHI')
await shot('1-edit.png')
await lab.getByRole('button', { name: /Create draft and compile/ }).click()
await page.getByTestId('lab-compile-status').waitFor({ timeout: 90000 })
note(`compile: ${await page.getByTestId('lab-compile-status').innerText()} · ${await page.getByTestId('lab-draft').innerText()}`)
const gate0 = { enabled: await deployEnabled(), text: await gateText() }
note(`deploy gate BEFORE backtest: enabled=${gate0.enabled} · ${gate0.text}`)
if (gate0.enabled) fail('deploy armed without evidence')
await shot('2-compiled-gate-disabled.png')

// 2. backtest on the auto-matched 5m snapshot
const t0 = Date.now()
await lab.getByRole('button', { name: /Run backtest/ }).click()
let raceDone = false // the error watcher must not fire later on the expected 409 banner
await Promise.race([
  page.getByTestId('lab-fills').waitFor({ state: 'attached', timeout: 480000 }),
  page.getByTestId('lab-error').waitFor({ timeout: 480000 }).then(async () => {
    if (!raceDone) fail(await page.getByTestId('lab-error').innerText())
  }),
])
raceDone = true
const receipt = {
  seconds: Math.round((Date.now() - t0) / 1000),
  dataset: await page.getByTestId('prov-dataset').innerText(),
  sha256: await page.getByTestId('prov-sha256').innerText(),
  fillRows: (await page.getByTestId('lab-fills').locator('tbody tr').count()),
}
note(`backtest: ${JSON.stringify(receipt)}`)
await lab.locator('summary', { hasText: 'FILLS' }).click() // >20 fills start collapsed
note(`fills summary: ${await lab.locator('summary', { hasText: 'FILLS' }).innerText()}`)
const gate1 = { enabled: await deployEnabled(), text: await gateText() }
note(`deploy gate AFTER backtest: enabled=${gate1.enabled} · ${gate1.text}`)
if (!gate1.enabled) fail('deploy not armed with evidence')
await page.getByTestId('lab-deploy').scrollIntoViewIfNeeded()
await shot('3-results-fills-gate-armed.png')

// 3. PATCH revision (UI)
await lab.getByRole('button', { name: '2 · Edit' }).click()
await lab.getByLabel(/^Period/).fill('21')
const patchResp = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes('/api/studio/strategies/'))
await lab.getByRole('button', { name: /Save revision 2/ }).click()
const pr = await patchResp
note(`PATCH revision -> ${pr.status()}`)
if (pr.status() !== 200) fail('PATCH not 200')
await page.getByTestId('lab-notice').waitFor({ timeout: 90000 })
await page.getByTestId('lab-compile-status').waitFor({ timeout: 90000 })
note(`after save: ${await page.getByTestId('lab-notice').innerText()} · ${await page.getByTestId('lab-draft').innerText()}`)
const gate2 = { enabled: await deployEnabled(), text: await gateText() }
note(`deploy gate after new revision (no backtest yet): enabled=${gate2.enabled} · ${gate2.text}`)
if (gate2.enabled) fail('deploy armed on an unbacktested revision')
await shot('4-revision-2-gate-disabled.png')

// 4. stale revision 409: another client bumps the draft to rev 3 behind the UI's back
const draftId = (await page.getByTestId('lab-draft').innerText()).match(/id ([0-9a-f-]{36})/)[1]
const bump = await page.evaluate(async (id) => {
  const auth = { Authorization: 'Bearer ' + localStorage.getItem('api_token') }
  const d = await (await fetch('/api/studio/strategies/' + id, { headers: auth })).json()
  const r = await fetch('/api/studio/strategies/' + id, {
    method: 'PATCH',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: d.revision, draft: d.draft }),
  })
  return { from: d.revision, status: r.status, to: (await r.json()).revision }
}, draftId)
note(`out-of-band PATCH (other client): ${JSON.stringify(bump)}`)
await lab.getByRole('button', { name: '2 · Edit' }).click()
await lab.getByLabel(/^Period/).fill('9')
const staleResp = page.waitForResponse((r) => r.request().method() === 'PATCH' && r.url().includes(draftId))
await lab.getByRole('button', { name: /Save revision 3/ }).click()
const sr = await staleResp
await page.getByTestId('lab-error').waitFor({ timeout: 30000 })
note(`stale PATCH -> ${sr.status()} · UI: ${await page.getByTestId('lab-error').innerText()}`)
if (sr.status() !== 409) fail('stale PATCH not 409')
await shot('5-stale-409.png')

// 5. Pine panel label
await page.goto(`${base}/data`)
await page.waitForTimeout(6000)
let pine = await page.locator('[title="Indicator preview"], [aria-label="Indicator preview"]').count()
if (pine) {
  await page.locator('[title="Indicator preview"], [aria-label="Indicator preview"]').first().click().catch(() => {})
  await page.waitForTimeout(1500)
}
const pineText = await page.getByText('Indicator preview', { exact: false }).count()
const oldLabel = await page.locator('[title="Backtest"], [aria-label="Backtest"]').count()
note(`Pine panel: "Indicator preview" handles=${pine} text-hits=${pineText} · old "Backtest" handles=${oldLabel}`)
await page.screenshot({ path: path.join(out, '6-data-indicator-preview.png') })

note(`api calls: ${calls.join(' | ')}`)
note(`page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ base, name, draftId, gate0, receipt, gate1, gate2, bump, staleStatus: sr.status(), pine: { handles: pine, textHits: pineText, oldLabel }, calls, errors, log }, null, 2))
await browser.close()
process.exit(errors.length === 0 && (pine > 0 || pineText > 0) ? 0 : 1)
