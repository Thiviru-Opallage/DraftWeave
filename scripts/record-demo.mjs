import { chromium } from '@playwright/test'
import { copyFile, mkdir, unlink } from 'node:fs/promises'

const base = process.env.APP_ORIGIN || 'http://127.0.0.1:3000'
const wsUrl = process.env.PUBLIC_WS_URL || 'ws://127.0.0.1:1234'
const browser = await chromium.launch()
const alexContext = await browser.newContext({ viewport: { width: 900, height: 820 } })
const samContext = await browser.newContext({ viewport: { width: 900, height: 820 } })
const password = 'sample-recording-passphrase-2026'
async function signUp(context, name) {
  const email = `${name.toLowerCase()}-${Date.now()}@example.test`
  const response = await context.request.post(`${base}/api/auth/register`, { data: { name, email, password } })
  if (!response.ok()) throw new Error(`Registration failed: ${response.status()}`)
  const { verificationUrl } = await response.json()
  if (!verificationUrl) throw new Error('This recording script requires local development mode without SMTP')
  const token = new URL(verificationUrl).searchParams.get('token')
  await context.request.post(`${base}/api/auth/verify`, { data: { token } })
  await context.request.post(`${base}/api/auth/login`, { data: { email, password } })
  return email
}
try {
  await signUp(alexContext, 'Alex')
  const samEmail = await signUp(samContext, 'Sam')
  const created = await alexContext.request.post(`${base}/api/documents`, { data: { title: 'Northstar identity brief' } })
  const id = (await created.json()).document.id
  await alexContext.request.post(`${base}/api/documents/${id}/members`, { data: { email: samEmail } })
  const alex = await alexContext.newPage(), sam = await samContext.newPage()
  let outage = false, activeSocket, outageSocket
  await alex.routeWebSocket(`${wsUrl}/**`, socket => {
    if (outage) { outageSocket = socket; return }
    activeSocket = socket; socket.connectToServer()
  })
  await Promise.all([alex.goto(`${base}/doc/${id}`), sam.goto(`${base}/doc/${id}`)])
  await Promise.all([alex.getByRole('status').getByText('Live').waitFor(), sam.getByRole('status').getByText('Live').waitFor()])
  await Promise.all([alex.addStyleTag({ content: 'nextjs-portal { display: none !important }' }), sam.addStyleTag({ content: 'nextjs-portal { display: none !important }' })])
  await mkdir('docs/demo', { recursive: true })
  const stageContext = await browser.newContext({ viewport: { width: 1800, height: 900 }, recordVideo: { dir: 'docs/demo', size: { width: 1800, height: 900 } } })
  const stage = await stageContext.newPage()
  await stage.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#e8e6e0;font:14px Arial,sans-serif;color:#242523}.header{height:52px;display:flex;align-items:center;justify-content:space-between;padding:0 22px;border-bottom:1px solid #d3d1ca}.header b{font-size:18px}.caption{color:#626862}.windows{display:flex;gap:16px;padding:16px}.window{width:876px;background:white;box-shadow:0 8px 24px #00000018;overflow:hidden}.label{height:32px;display:flex;align-items:center;padding:0 14px;background:#f7f6f2;border-bottom:1px solid #deded8;font-weight:600}.label i{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:8px}.window img{width:100%;display:block}</style><div class="header"><b>DraftWeave</b><span id="caption" class="caption"></span></div><div class="windows"><div class="window"><div class="label"><i style="background:#b84735"></i>Alex</div><img id="alex"/></div><div class="window"><div class="label"><i style="background:#356f91"></i>Sam</div><img id="sam"/></div></div>`)
  async function frame(caption, pause = 1400) {
    await Promise.all([alex.evaluate(() => window.scrollTo(0, 0)), sam.evaluate(() => window.scrollTo(0, 0))])
    const [a, s] = await Promise.all([alex.screenshot(), sam.screenshot()])
    await stage.evaluate(({ caption, a, s }) => {
      document.getElementById('caption').textContent = caption
      document.getElementById('alex').src = `data:image/png;base64,${a}`
      document.getElementById('sam').src = `data:image/png;base64,${s}`
    }, { caption, a: a.toString('base64'), s: s.toString('base64') })
    await stage.waitForTimeout(pause)
  }
  await frame('Alex and Sam open a shared draft', 1700)
  await alex.locator('.prose-editor').click()
  await alex.keyboard.insertText('A clearer path starts with a familiar landmark.')
  await sam.locator('.prose-editor').click()
  await sam.keyboard.press('ControlOrMeta+End')
  await sam.keyboard.press('Enter')
  await sam.keyboard.insertText('Sam: test the identity on wayfinding signs.')
  await alex.locator('.prose-editor').getByText('wayfinding signs', { exact: false }).waitFor()
  await frame('Both edits appear in both windows', 2200)
  outage = true
  await activeSocket.close()
  await alex.getByRole('status').getByText('Reconnecting').waitFor()
  await frame('Alex reconnects; the draft stays visible', 1800)
  await sam.locator('.prose-editor').click()
  await sam.keyboard.press('ControlOrMeta+End')
  await sam.keyboard.press('Enter')
  await sam.keyboard.insertText('Keep the type legible from a distance.')
  await frame('Sam keeps writing', 1800)
  outage = false
  await outageSocket?.close()
  await alex.getByRole('status').getByText('Live').waitFor({ timeout: 30000 })
  await alex.locator('.prose-editor').getByText('legible from a distance', { exact: false }).waitFor()
  await frame('Alex catches up after sync', 2500)
  await alex.evaluate(() => window.scrollTo(0, 0))
  await alex.screenshot({ path: 'docs/editor-preview.png' })
  const video = stage.video()
  await stageContext.close()
  await copyFile(await video.path(), 'docs/demo/two-window-demo.webm')
  await unlink(await video.path())
  console.log('Recorded docs/demo/two-window-demo.webm')
} finally {
  await alexContext.close()
  await samContext.close()
  await browser.close()
}
