// openGym links to openNutrition with a code (Settings, Connected apps, "Link openGym"), and the
// openGym web app reads the summary from its own origin through CORS, in a real browser.
import { expect, test } from '@playwright/test'

const OG = 'http://localhost:3298' // the stand-in openGym; OPENGYM_URL, so on the CORS allow-list

test('Link openGym: a code, redeemed from openGym\'s origin, then the summary through CORS', async ({ page, browser, baseURL }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `pair-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Pia' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings/data')
  await page.getByRole('button', { name: /Link openGym/ }).click()
  const codeEl = page.locator('.pair-code')
  await expect(codeEl).toHaveText(/^[A-Z2-9]{4}\s?[A-Z2-9]{4}$/)
  const code = (await codeEl.innerText()).replace(/\s/g, '')
  await expect(page.getByText(/Valid for 9:5\d|Valid for 10:00/)).toBeVisible()

  // openGym's web app, on its own origin, does what lib/sister-nutrition.js does
  const gym = await browser.newPage()
  await gym.goto(OG + '/health')
  const out = await gym.evaluate(async ({ base, code }) => {
    const red = await fetch(`${base}/api/v1/integration/pair/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ code, app: 'opengym', scopes: ['summary:read'] }) })
    const { token } = await red.json()
    const today = new Date().toISOString().slice(0, 10)
    const sum = await fetch(`${base}/api/v1/integration/summary?from=${today}&to=${today}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
    const again = await fetch(`${base}/api/v1/integration/pair/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, app: 'opengym' }) })
    return { redeem: red.status, token, summary: sum.status, schema: (await sum.json()).schema, again: again.status }
  }, { base: baseURL!, code })
  await gym.close()
  expect(out.redeem).toBe(200)
  expect(out.token).toMatch(/^on_[A-Za-z0-9_-]{16,}$/)
  expect(out.summary).toBe(200)
  expect(out.schema).toBe('opennutrition.summary.v1')
  expect(out.again).toBe(401) // single use, and the 401 is readable cross-origin

  // the sheet notices by itself
  await expect(page.getByText(/Linked\. openGym can read/)).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Escape')
  await page.goto('/settings/data')
  const row = page.locator('.lrow', { hasText: 'StuFit' }).filter({ has: page.getByRole('button', { name: 'Revoke' }) })
  await expect(row).toBeVisible()
  page.once('dialog', (d) => d.accept())
  await row.getByRole('button', { name: 'Revoke' }).click()
  await expect(row).toHaveCount(0)
})

test('a page on any other origin cannot read the summary', async ({ page, baseURL }) => {
  await page.goto('http://localhost:3299/health') // the Open Food Facts stand-in: not on the list
  const res = await page.evaluate(async (base) => {
    try {
      await fetch(`${base}/api/v1/integration/summary?from=2026-01-01&to=2026-01-02`, { headers: { Authorization: 'Bearer on_x' } })
      return 'read'
    } catch {
      return 'blocked'
    }
  }, baseURL!)
  expect(res).toBe('blocked')
})
