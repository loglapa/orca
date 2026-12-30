/** Adds the demo project, starts a Claude chat and sends the message the simulated agent answers with a usage limit. */
export async function openChat({ p, demo, wait, until, clear, log, shot }) {
  const added = await p.evaluate((path) => window.api.repos.add({ path }), demo)
  if (added.error) throw Error(added.error)
  await p.reload(); await p.waitForSelector('[data-usage-trigger]', { timeout: 40000 }); await wait(2000); await clear()
  const names = () => p.evaluate(() => [...document.querySelectorAll('#root button,[role=tab],[role=menuitem],[role=dialog] button,.ProseMirror')].filter((e) => e.getBoundingClientRect().width).map((e) => (e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 24)).slice(20).join(' ; '))
  const title = p.getByText('main', { exact: true }).first()
  for (let i = 0; i < 3 && (await p.getByText('Select a workspace from the sidebar').count()); i++) { const b = await title.boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await wait(1500); await clear() }
  if (!(await p.locator('.ProseMirror').count())) { await p.locator('button[aria-label^="New tab"]').first().click(); await p.locator('[role=menuitem]').filter({ hasText: /^Claude/ }).first().click() }
  const box = p.locator('.ProseMirror').last(); await box.waitFor({ state: 'visible', timeout: 20000 }); await wait(1200); await clear()
  await box.click(); await p.keyboard.type('Keep going.'); await wait(200); await p.keyboard.press('Enter'); await wait(4000); await shot('chat-1'); log('  after sending:', (await names()).slice(0, 700))
}
