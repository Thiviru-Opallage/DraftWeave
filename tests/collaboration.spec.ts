import { test, expect, type BrowserContext, type WebSocketRoute } from '@playwright/test'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { readFile } from 'node:fs/promises'

const base = 'http://127.0.0.1:3100'
const password = 'a-long-unique-passphrase-2026'
async function account(context: BrowserContext, name: string) {
  const email = `${name.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.test`
  const register = await context.request.post(`${base}/api/auth/register`, { data: { name, email, password } })
  expect(register.status()).toBe(201)
  const { verificationUrl } = await register.json()
  const token = new URL(verificationUrl).searchParams.get('token')
  expect((await context.request.post(`${base}/api/auth/verify`, { data: { token } })).ok()).toBeTruthy()
  expect((await context.request.post(`${base}/api/auth/login`, { data: { email, password } })).ok()).toBeTruthy()
  return { email }
}
async function createDocument(context: BrowserContext, title = 'Shared design brief') {
  const response = await context.request.post(`${base}/api/documents`, { data: { title } })
  expect(response.status()).toBe(201)
  return (await response.json()).document.id as string
}

test('two accounts merge edits and reconnect without a blank document', async ({ browser }) => {
  const alexContext = await browser.newContext()
  const samContext = await browser.newContext()
  try {
    await account(alexContext, 'Alex Morgan')
    const samAccount = await account(samContext, 'Sam Rivera')
    const id = await createDocument(alexContext)
    expect((await alexContext.request.post(`${base}/api/documents/${id}/members`, { data: { email: samAccount.email } })).ok()).toBeTruthy()
    const alex = await alexContext.newPage(), sam = await samContext.newPage()
    let outage = false, activeSocket: WebSocketRoute | undefined, outageSocket: WebSocketRoute | undefined
    await alex.routeWebSocket('ws://127.0.0.1:1235/**', socket => {
      if (outage) { outageSocket = socket; return }
      activeSocket = socket; socket.connectToServer()
    })
    await Promise.all([alex.goto(`/doc/${id}`), sam.goto(`/doc/${id}`)])
    await expect(alex.getByRole('status')).toHaveText(/Live/)
    await expect(sam.getByRole('status')).toHaveText(/Live/)
    const alexText = `AlexIdea${Date.now()}`, samText = `SamNotes${Date.now()}`
    await alex.locator('.prose-editor').click()
    await alex.keyboard.insertText(alexText)
    await alex.keyboard.press('Enter')
    await sam.locator('.prose-editor').click()
    await sam.keyboard.press('ControlOrMeta+End')
    await sam.keyboard.press('Enter')
    await sam.keyboard.insertText(samText)
    for (const page of [alex, sam]) {
      await expect(page.locator('.prose-editor')).toContainText(alexText)
      await expect(page.locator('.prose-editor')).toContainText(samText)
    }
    outage = true
    await activeSocket?.close()
    await expect(alex.getByRole('status')).toHaveText(/Reconnecting/)
    await expect(alex.locator('.prose-editor')).toContainText(alexText)
    const duringDrop = `SamWhileAway${Date.now()}`
    await sam.locator('.prose-editor').click()
    await sam.keyboard.press('ControlOrMeta+End')
    await sam.keyboard.press('Enter')
    await sam.keyboard.insertText(duringDrop)
    outage = false
    await outageSocket?.close()
    await expect(alex.getByRole('status')).toHaveText(/Live/, { timeout: 30_000 })
    await expect(alex.locator('.prose-editor')).toContainText(duringDrop)
    const freshContext = await browser.newContext()
    await freshContext.request.post(`${base}/api/auth/login`, { data: { email: samAccount.email, password } })
    const fresh = await freshContext.newPage()
    await fresh.goto(`/doc/${id}`)
    await expect(fresh.getByRole('status')).toHaveText(/Live/)
    await expect(fresh.locator('.prose-editor')).toContainText(alexText)
    await expect(fresh.locator('.prose-editor')).toContainText(samText)
    await freshContext.close()
  } finally { await alexContext.close(); await samContext.close() }
})

test('sign-up, document list, empty state, and keyboard toolbar work', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/')
  await expect(page).toHaveURL(/\/auth/)
  await account(context, 'Jordan Lee')
  await page.goto('/')
  await expect(page.getByText('A place for the first draft')).toBeVisible()
  await page.getByRole('button', { name: 'New document' }).click()
  await expect(page.getByRole('textbox', { name: 'Document title' })).toHaveValue('Untitled document')
  await expect(page.getByRole('status')).toHaveText(/Live/)
  const bold = page.getByRole('button', { name: 'Bold' })
  await bold.focus(); await expect(bold).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(bold).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: 'Documents' }).last().click()
  await page.getByRole('textbox', { name: 'Search documents' }).fill('no such draft')
  await expect(page.getByText('No matching documents')).toBeVisible()
  await context.close()
})

test('access is checked for metadata, exports, and WebSocket connections', async ({ browser }) => {
  const owner = await browser.newContext(), outsider = await browser.newContext()
  await account(owner, 'Taylor Owner')
  await account(outsider, 'Riley Outside')
  const privateId = await createDocument(owner, 'Private brief')
  const outsiderId = await createDocument(outsider, 'Other draft')
  expect((await outsider.request.get(`${base}/api/documents/${privateId}`)).status()).toBe(403)
  expect((await outsider.request.get(`${base}/api/documents/${privateId}/socket-token`)).status()).toBe(403)
  expect((await outsider.request.post(`${base}/api/documents/${privateId}/export?format=pdf`, { data: { content: { type: 'doc' } } })).status()).toBe(403)
  const { token } = await outsider.request.get(`${base}/api/documents/${outsiderId}/socket-token`).then(r => r.json())
  await new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const provider = new HocuspocusProvider({ url: 'ws://127.0.0.1:1235', name: privateId, token,
      onAuthenticationFailed: () => { clearTimeout(timer); provider.destroy(); resolve() },
      onSynced: () => { clearTimeout(timer); provider.destroy(); reject(new Error('Outsider joined the private document')) },
    })
    timer = setTimeout(() => { provider.destroy(); reject(new Error('WebSocket authorization timed out')) }, 10_000)
  })
  await owner.close(); await outsider.close()
})

test('Word and PDF exports download valid files for an authorized editor', async ({ browser }) => {
  const context = await browser.newContext()
  await account(context, 'Mina Writer')
  const id = await createDocument(context, 'Export sample')
  const page = await context.newPage()
  await page.goto(`/doc/${id}`)
  await expect(page.getByRole('status')).toHaveText(/Live/)
  await page.locator('.prose-editor').click()
  await page.keyboard.insertText('A draft for export')
  for (const [label, signature] of [['Word document', 'PK'], ['PDF document', '%PDF']] as const) {
    const downloadPromise = page.waitForEvent('download')
    await page.getByText('Export', { exact: true }).click()
    await page.getByRole('button', { name: new RegExp(label) }).click()
    const download = await downloadPromise
    const bytes = await readFile(await download.path())
    expect(bytes.subarray(0, signature.length).toString()).toBe(signature)
    expect(bytes.length).toBeGreaterThan(1000)
    expect(download.suggestedFilename()).toContain('Export-sample')
  }
  await context.close()
})

test('logout revokes the session and an expired reset link cannot be reused', async ({ browser }) => {
  const context = await browser.newContext()
  const { email } = await account(context, 'Casey Reset')
  const reset = await context.request.post(`${base}/api/auth/forgot`, { data: { email } })
  const { resetUrl } = await reset.json()
  const token = new URL(resetUrl).searchParams.get('token')
  expect((await context.request.post(`${base}/api/auth/reset`, { data: { token, password: 'another-long-passphrase-2026' } })).ok()).toBeTruthy()
  expect((await context.request.post(`${base}/api/auth/reset`, { data: { token, password: 'third-long-passphrase-2026' } })).status()).toBe(400)
  expect((await context.request.get(`${base}/api/session`)).status()).toBe(401)
  const newLogin = await context.request.post(`${base}/api/auth/login`, { data: { email, password: 'another-long-passphrase-2026' } })
  expect(newLogin.ok()).toBeTruthy()
  expect((await context.request.post(`${base}/api/auth/logout`, { data: {} })).ok()).toBeTruthy()
  expect((await context.request.get(`${base}/api/session`)).status()).toBe(401)
  await context.close()
})
