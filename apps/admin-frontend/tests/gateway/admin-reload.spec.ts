import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

const testToken = 'isolated-reload-fixture'

function awaitGateway(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!child.stdout) {
      reject(new Error('gateway fixture stdout unavailable'))
      return
    }
    const lines = createInterface({ input: child.stdout })
    const timeout = setTimeout(() => {
      reject(new Error('gateway fixture readiness timed out'))
      lines.close()
    }, 15_000)
    const fail = () => {
      clearTimeout(timeout)
      lines.close()
      reject(new Error('gateway fixture exited before readiness'))
    }
    child.once('exit', fail)
    child.once('error', fail)
    lines.on('line', (line) => {
      if (!line.startsWith('GATEWAY_READY=')) return
      clearTimeout(timeout)
      child.removeListener('exit', fail)
      child.removeListener('error', fail)
      lines.close()
      resolve(line.slice('GATEWAY_READY='.length))
    })
  })
}

for (const mode of ['render-only', 'proxy'] as const) {
  test(`admin dashboard reload with compressed assets (${mode})`, async ({ page }) => {
    const upstream = createServer((_req, res) => res.end('isolated upstream'))
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') throw new Error('upstream address unavailable')
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./gateway-fixture.mjs', import.meta.url))],
      {
        env: {
          ...process.env,
          GATEWAY_MODE: mode,
          ORIGIN_URL: `http://127.0.0.1:${address.port}`,
          ADMIN_TOKEN: testToken,
          REDIS_CACHE_ENABLED: 'false',
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      }
    )
    try {
      const origin = await awaitGateway(child)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      // Validate genuine negotiated HTML, not an identity-only test that avoids compression.
      const path = `${origin}/admin/ui/dashboard`
      const identity = await fetch(path, { headers: { 'accept-encoding': 'identity' } })
      expect(identity.status).toBe(200)
      const expected = await identity.text()
      expect(expected).toContain('<div id="root"></div>')
      for (const encoding of ['gzip', 'br']) {
        const encoded = await fetch(path, { headers: { 'accept-encoding': encoding } })
        expect(encoded.status).toBe(200)
        expect(encoded.headers.get('content-encoding')).toBe(encoding)
        expect(await encoded.text()).toBe(expected)
      }
      const login = await page.request.post(`${origin}/admin/api/login`, {
        data: { token: testToken },
      })
      expect(login.ok()).toBe(true)
      await page.goto(`${origin}/admin/ui`, { waitUntil: 'domcontentloaded' })
      // The first visit displays the ordinary guided-tour dialog. Dismiss it via its UI.
      const tour = page.getByTestId('tour')
      await tour.getByRole('button', { name: /건너뛰기|Skip/ }).click()
      await page.locator('a[href="/admin/ui/dashboard"]').first().click()
      const dashboard = page.getByTestId('page-dashboard')
      await expect(dashboard).toBeVisible()
      // With the registered worker active, F5 must still fetch the correct SPA shell and its assets.
      await expect
        .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker?.controller)))
        .toBe(true)
      for (let reload = 0; reload < 3; reload++) {
        const navigation = await page.reload({ waitUntil: 'domcontentloaded' })
        expect(navigation?.status()).toBe(200)
        expect(await navigation?.text()).toBe(expected)
        await expect(dashboard).toBeVisible()
        await expect(page).toHaveURL(path)
      }
      expect(errors).toEqual([])
    } finally {
      await page.close()
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit')
        child.kill('SIGTERM')
        await exited
      }
      await new Promise<void>((resolve, reject) =>
        upstream.close((error) => (error ? reject(error) : resolve()))
      )
    }
  })
}
