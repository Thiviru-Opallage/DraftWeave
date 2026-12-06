import { test, expect, type BrowserContext, type WebSocketRoute } from '@playwright/test'
import { HocuspocusProvider } from '@hocuspocus/provider'

async function signIn(context: BrowserContext, userId: 'alex' | 'sam') {
  const response = await context.request.post('/api/session', { data: { userId } })
  expect(response.ok()).toBeTruthy()
}

test('Alex and Sam merge concurrent edits, reconnect, and reload persisted content', async ({ browser }) => {
  const alexContext = await browser.newContext()
  const samContext = await browser.newContext()
  try {
    await signIn(alexContext, 'alex')
    await signIn(samContext, 'sam')
    const alex = await alexContext.newPage()
    const sam = await samContext.newPage()
    let outage = false
    let activeSocket: WebSocketRoute | undefined
    let outageSocket: WebSocketRoute | undefined
    await alex.routeWebSocket('ws://127.0.0.1:1234/**', socket => {
      if (outage) { outageSocket = socket; return }
      activeSocket = socket
      socket.connectToServer()
    })
    await Promise.all([alex.goto('/doc/northstar-brief'), sam.goto('/doc/northstar-brief')])
    await expect(alex.getByRole('status')).toHaveText(/Live/)
    await expect(sam.getByRole('status')).toHaveText(/Live/)
    await expect(alex.locator('.prose-editor')).toContainText('The idea')
    const alexText = `AlexEdit${Date.now()}`
    const samText = `SamEdit${Date.now()}`
    await alex.locator('.prose-editor p').first().click()
    await alex.keyboard.press('End')
    await alex.keyboard.insertText(alexText)
    await sam.locator('.prose-editor p').nth(2).click()
    await sam.keyboard.press('End')
    await sam.keyboard.insertText(samText)
    for (const page of [alex, sam]) {
      await expect(page.locator('.prose-editor')).toContainText(alexText)
      await expect(page.locator('.prose-editor')).toContainText(samText)
    }
    outage = true
    await activeSocket?.close()
    await expect(alex.getByRole('status')).toHaveText(/Reconnecting/)
    const duringDrop = `SamWhileAway${Date.now()}`
    await sam.locator('.prose-editor p').nth(2).click()
    await sam.keyboard.press('End')
    await sam.keyboard.insertText(duringDrop)
    outage = false
    await outageSocket?.close()
    await expect(alex.getByRole('status')).toHaveText(/Live/, { timeout: 30_000 })
    await expect(alex.locator('.prose-editor')).toContainText(duringDrop)
    const freshContext = await browser.newContext()
    await signIn(freshContext, 'alex')
    const fresh = await freshContext.newPage()
    await fresh.goto('/doc/northstar-brief')
    await expect(fresh.getByRole('status')).toHaveText(/Live/)
    await expect(fresh.locator('.prose-editor')).toContainText(alexText)
    await expect(fresh.locator('.prose-editor')).toContainText(samText)
    await freshContext.close()
  } finally { await alexContext.close(); await samContext.close() }
})

test('toolbar is keyboard reachable and applies formatting', async ({ browser }) => {
  const context = await browser.newContext()
  await signIn(context, 'alex')
  const page = await context.newPage()
  await page.goto('/doc/northstar-brief')
  await expect(page.getByRole('status')).toHaveText(/Live/)
  const bold = page.getByRole('button', { name: 'Bold' })
  await bold.focus()
  await expect(bold).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(bold).toHaveAttribute('aria-pressed', 'true')
  await context.close()
})

test('document list opens a brief, creates a draft, and shows an empty search state', async ({ browser }) => {
  const context = await browser.newContext()
  await signIn(context, 'alex')
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.getByText('Northstar identity brief')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search documents' }).fill('nothing matches this title')
  await expect(page.getByText('No matching documents')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await page.getByRole('button', { name: 'New document' }).click()
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue('Untitled document')
  await page.getByRole('link', { name: 'Documents' }).last().click()
  await expect(page.getByText('Northstar identity brief')).toBeVisible()
  await context.close()
})

test('membership is checked by the API and WebSocket server', async ({ browser }) => {
  const alex = await browser.newContext()
  const sam = await browser.newContext()
  await signIn(alex, 'alex')
  await signIn(sam, 'sam')
  const created = await alex.request.post('/api/documents', { data: { title: 'Alex only' } })
  const { document } = await created.json()
  expect((await sam.request.get(`/api/documents/${document.id}`)).status()).toBe(403)
  const samSession = await sam.request.get('/api/session').then(r => r.json())
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${samSession.wsPort}`, name: document.id, token: samSession.token,
      onAuthenticationFailed: () => { clearTimeout(timer); provider.destroy(); resolve() },
      onSynced: () => { clearTimeout(timer); provider.destroy(); reject(new Error('Unauthorized user synced')) },
    })
    timer = setTimeout(() => { provider.destroy(); reject(new Error('Authorization result timed out')) }, 10_000)
  })
  await alex.close(); await sam.close()
})
