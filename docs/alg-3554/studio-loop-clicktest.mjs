// ALG-3554 live click-test: template -> create -> compile -> Nautilus backtest ->
// results with dataset-hash receipt -> deploy gate, on the deployed :8213 SPA.
// Usage: node studio-loop-clicktest.mjs <baseURL> <outDir> [cadence=5m] [template="SMA trend cross"]
// Stops at the deploy gate (asserts the button is enabled); does NOT deploy.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const require = createRequire(process.env.PW_REQUIRE || '/root/repos/huible-opus5/package.json')
const { chromium } = require('playwright')

const [base = 'http://100.82.57.72:8213', out = '/tmp/alg3554-shots', cadence = '5m', template = 'SMA trend cross'] =
  process.argv.slice(2)
fs.mkdirSync(out, { recursive: true })
const log = []
const note = (m) => { const l = `${new Date().toISOString()} ${m}`; console.log(l); log.push(l) }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 1800 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
const apiCalls = []
page.on('response', (r) => { if (r.url().includes('/api/studio') || r.url().includes('/api/accounts')) apiCalls.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`) })

// Tailnet login lane: same stub the SPA login form calls.
const login = await (await fetch(`${base}/api/login`, { method: 'POST' })).json()
await page.goto(`${base}/login`)
await page.evaluate((l) => {
  localStorage.setItem('auth_token', l.token)
  localStorage.setItem('api_token', l.api_token)
  localStorage.setItem('user_id', l.user_id)
  localStorage.setItem('auth_user', JSON.stringify({ id: l.user_id, email: l.email }))
}, login)
await page.goto(`${base}/strategy`)
const panel = page.getByTestId('studio-loop')
await panel.waitFor({ timeout: 30000 })
note('panel rendered on /strategy')
const shot = (n) => panel.screenshot({ path: path.join(out, n) })

const name = `ALG-3554 ${template} ${cadence} ${Date.now().toString(36)}`
await panel.getByLabel(template).check()
await panel.getByLabel('Name').fill(name)
await panel.getByLabel('Cadence (snapshot lane)').selectOption(cadence)
await shot('1-template.png')
await panel.getByRole('button', { name: 'Create draft' }).click()
await panel.getByText(/Created “/).waitFor({ timeout: 30000 })
note(`created: ${await page.getByTestId('studio-banner').innerText()}`)

await panel.getByRole('button', { name: /^Compile$/ }).click()
await page.getByTestId('compile-status').filter({ hasText: /Compiled ·/ }).waitFor({ timeout: 60000 })
note(`compile: ${await page.getByTestId('compile-status').innerText()}`)
note(`deploy gate before backtest: enabled=${await page.getByTestId('deploy-btn').isEnabled()} · ${await page.getByTestId('deploy-gate').innerText()}`)
await shot('2-compiled.png')

const t0 = Date.now()
await panel.getByRole('button', { name: 'Run backtest' }).click()
await page.waitForTimeout(8000)
await shot('3-backtesting.png')
note(`backtest running: ${await page.getByTestId('studio-banner').innerText()}`)
await Promise.race([
  page.getByTestId('dataset-receipt').waitFor({ timeout: 480000 }),
  page.getByText(/Backtest failed/).waitFor({ timeout: 480000 }).then(async () => {
    throw new Error(await page.getByTestId('studio-banner').innerText())
  }),
])
note(`backtest done in ${Math.round((Date.now() - t0) / 1000)}s: ${await page.getByTestId('studio-banner').innerText()}`)
const receipt = {
  snapshot: await page.getByTestId('receipt-snapshot').innerText(),
  sha256: await page.getByTestId('receipt-sha').innerText(),
  starting: await page.getByTestId('metric-starting-equity').innerText(),
  ending: await page.getByTestId('metric-ending-equity').innerText(),
  pnl: await page.getByTestId('metric-pnl').innerText(),
  fills: await page.getByTestId('metric-fills').innerText(),
  fillRows: await page.getByTestId('fills-body').locator('tr').count(),
  chart: await page.getByTestId('equity-chart').isVisible(),
}
note(`receipt: ${JSON.stringify(receipt)}`)
const gateOn = await page.getByTestId('deploy-btn').isEnabled()
note(`deploy gate after backtest: enabled=${gateOn} · ${await page.getByTestId('deploy-gate').innerText()}`)
await page.getByTestId('bt-results').scrollIntoViewIfNeeded()
await shot('4-results-gate.png')
await page.screenshot({ path: path.join(out, '5-fullpage.png'), fullPage: true })
note(`api calls: ${apiCalls.join(' | ')}`)
note(`page errors: ${errors.length ? errors.join(' | ') : 'none'}`)
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ name, cadence, template, receipt, gateOn, apiCalls, errors, log }, null, 2))
await browser.close()
const ok = gateOn && receipt.chart && receipt.snapshot && receipt.sha256 && errors.length === 0
process.exit(ok ? 0 : 1)
