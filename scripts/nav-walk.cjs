// Phone navigation walk: checks the 10 mobile navigation patterns in a real browser.
// Run against a LOCAL server only (it creates a test operator account):
//   npm run build && NODE_ENV=production PORT=3912 SEED_DEMO_CATALOG=true PG_DATA_DIR=/tmp/navdb node dist/server.cjs &
//   BASE=http://localhost:3912 W=390 node scripts/nav-walk.cjs   (needs Playwright + Chromium)
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:3912';
const W = +(process.env.W || 390);
const SP = process.env.SHOTS || require('os').tmpdir();
const results = [];
const ok = (name, pass, info = '') => { results.push({ name, pass, info }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${info}`); };

async function swipe(page, x1, y1, x2, y2, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const pt = (x, y) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(x1, y1) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
async function longPress(page, loc, ms = 700) {
  const b = await loc.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const p = [{ x: b.x + b.width / 2, y: b.y + b.height / 2, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: p });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
const activeTab = (page) => page.evaluate(() => {
  const nav = document.querySelector('nav.ftb');
  const b = nav && nav.querySelector('.ftb-item[aria-current="page"], .ftb-item[aria-selected="true"]');
  return b ? b.getAttribute('aria-label') : null;
});

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (const who of ['tourist', 'operator']) {
    const ctx = await browser.newContext({ viewport: { width: W, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|Failed to load resource/.test(m.text())) errors.push(`${who} console: ${m.text()}`); });
    if (who === 'operator') {
      await fetch(BASE + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Nav Test Safaris', phone: '+255712000111', password: 'Nav-test-pass-99', role: 'provider' }) }).catch(() => {});
      const r = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ emailOrPhone: '+255712000111', password: 'Nav-test-pass-99' }) })).json();
      if (!r.token) throw new Error('login failed ' + JSON.stringify(r));
      await page.addInitScript(([t, u]) => {
        if (!sessionStorage.getItem('seeded')) {
          localStorage.setItem('tanexpo_auth_token', t);
          localStorage.setItem('tanexpo_user_session_v3', JSON.stringify(u));
          sessionStorage.setItem('seeded', '1');
        }
      }, [r.token, r.user]);
    }
    await page.goto(BASE + '/');
    await page.waitForTimeout(1500);
    if (who === 'tourist') {
      const guest = page.getByRole('button', { name: /look around first/i });
      if (await guest.count()) { await guest.first().click(); await page.waitForTimeout(600); }
    }
    // close any welcome sheet
    for (let i = 0; i < 3; i++) {
      const later = page.getByRole('button', { name: /^(later|skip|not now|close)$/i });
      if (await later.count() && await later.first().isVisible()) { await later.first().click().catch(() => {}); await page.waitForTimeout(400); }
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
    const nav = page.locator('nav.ftb');
    ok(`${who} 2 floating pill`, (await nav.count()) > 0 && (await page.locator('.ftb-pill.glass').count()) > 0);
    await page.screenshot({ path: `${SP}/nav-${who}-start.png` });
    const start = await activeTab(page);
    ok(`${who} active tab known`, !!start, String(start));

    // 1 shrink on scroll
    for (const d of [150, 150, 150]) { await page.evaluate((d) => window.scrollBy(0, d), d); await page.waitForTimeout(120); }
    
    await page.waitForTimeout(600);
    const compact = await page.locator('.ftb-pill.is-compact').count();
    ok(`${who} 1 shrinks on scroll-down`, compact > 0);
    await page.evaluate(() => window.scrollBy(0, -120)); await page.waitForTimeout(600);
    ok(`${who} 1 grows back on scroll-up`, (await page.locator('.ftb-pill.is-compact').count()) === 0);

    if (who === 'operator') {
      await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollBy(0, 400)); await page.waitForTimeout(900);
      const h = await page.evaluate(() => document.querySelector('header')?.innerText || '');
      ok('operator 9 first-tab title collapses (no tab change)', /Overview/.test(h), h.replace(/\n/g, ' | ').slice(0, 60));
      await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
    }
    // 9 collapsing title (go to a tab with a title)
    const items = nav.locator('.ftb-item');
    const n = await items.count();
    await items.nth(1).click(); await page.waitForTimeout(900);
    const tab2 = await activeTab(page);
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollBy(0, 500)); await page.waitForTimeout(900);
    const ttl = await page.evaluate(() => { const e = document.querySelector('header .is-in-from-below, header [class*="is-in"]'); return document.querySelector('header')?.innerText.slice(0, 80); });
    ok(`${who} 9 title collapses into top bar`, /Places|Leads|Explore|Maeneo/i.test(ttl || ''), `tab=${tab2} header="${(ttl||'').replace(/\n/g,' | ')}"`);
    await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(400);

    // 5 animated icon on active tab
    const anim = await page.evaluate(() => !!document.querySelector('nav.ftb .ftb-item [class*="icon-anim-"]'));
    ok(`${who} 5 animated tab icon`, anim);

    // 4 swipe between tabs
    const before = await activeTab(page);
    const sy = await page.evaluate(() => { for (let y = 140; y < 700; y += 20) { const e = document.elementFromPoint(200, y); if (e && e.closest('main, #root') && !e.closest('[data-no-swipe], .overflow-x-auto, .snap-x, input, textarea, .leaflet-container, header, nav')) return y; } return 300; });
        await swipe(page, 40, sy, W - 40, sy + 10);
    await page.waitForTimeout(900);
    const after = await activeTab(page);
    ok(`${who} 4 swipe right moves to previous tab`, before !== after, `${before} -> ${after}`);
    const sy2 = await page.evaluate(() => { for (let y = 140; y < 700; y += 20) { const e = document.elementFromPoint(200, y); if (e && !e.closest('[data-no-swipe], .overflow-x-auto, .snap-x, input, textarea, .leaflet-container, header, nav, button, a')) return y; } return 300; });
    await swipe(page, W - 40, sy2, 40, sy2 + 10); await page.waitForTimeout(900);
    ok(`${who} 4 swipe left moves forward again`, (await activeTab(page)) === before, `${after} -> ${await activeTab(page)} (y=${sy2})`);

    // 8 hold for shortcuts
    let held = false;
    for (let i = 0; i < n && !held; i++) {
      await longPress(page, items.nth(i));
      await page.waitForTimeout(400);
      if (await page.locator('[role="menu"][aria-label$="shortcuts"]').count()) {
        held = true;
        await page.screenshot({ path: `${SP}/nav-${who}-hold.png` });
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        if (await page.locator('[role="menu"][aria-label$="shortcuts"]').count()) await page.mouse.click(10, 100);
        await page.waitForTimeout(300);
      }
    }
    ok(`${who} 8 hold opens shortcuts`, held);

    if (who === 'tourist') {
      // 6 search at bottom
      await items.first().click(); await page.waitForTimeout(500);
      const sbtn = page.locator('nav.ftb button.ftb-round').first();
      await sbtn.click(); await page.waitForTimeout(700);
      const input = page.locator('[role="dialog"][aria-label="Search"] input[type="search"], [role="dialog"][aria-label="Search"] input').first();
      const box = await input.boundingBox().catch(() => null);
      ok('tourist 6 search field at the bottom', !!box && box.y > 844 * 0.6, box ? `y=${Math.round(box.y)}` : 'no input');
      await page.screenshot({ path: `${SP}/nav-tourist-search.png` });
      // 10 back closes the sheet, edge swipe
      await page.goBack(); await page.waitForTimeout(600);
      ok('tourist 10 back closes search sheet', (await page.locator('[role="dialog"][aria-label="Search"]').count()) === 0);
      // go to tab 2 then edge-swipe back from middle
      await items.nth(2).click(); await page.waitForTimeout(800);
      await page.goBack(); await page.waitForTimeout(800);
      ok('tourist 10 back from a tab returns Home', (await activeTab(page)) === start, String(await activeTab(page)));
      ok('tourist still in app after back', page.url().startsWith(BASE));
      // 3 / 7 tourist: n/a
    } else {
      // 3 + grows into menu
      const plus = page.getByRole('button', { name: /quick actions|new|add/i }).first();
      const plusCount = await page.locator('nav.ftb button.ftb-round').count();
      await page.locator('nav.ftb button.ftb-round').last().click(); await page.waitForTimeout(600);
      const qa = await page.locator('[aria-label="Quick actions"]').count();
      ok('operator 3 + grows into a menu', qa > 0, `round buttons=${plusCount}`);
      await page.screenshot({ path: `${SP}/nav-operator-plus.png` });
      await page.keyboard.press('Escape'); await page.waitForTimeout(400);
      if (await page.locator('[aria-label="Quick actions"]').count()) { await page.goBack(); await page.waitForTimeout(400); }
      // 7 push-over drawer via More
      const more = nav.getByRole('button', { name: /^more/i });
      if (await more.count()) { await more.first().click(); } else { await page.getByRole('button', { name: /menu/i }).first().click(); }
      await page.waitForTimeout(700);
      const drawer = page.locator('[aria-label="Operator menu"]');
      ok('operator 7 More opens push-over drawer', (await drawer.count()) > 0 && await drawer.first().isVisible());
      await page.screenshot({ path: `${SP}/nav-operator-drawer.png` });
      await swipe(page, 250, 420, 20, 420); await page.waitForTimeout(800);
      const stillOpen = (await drawer.count()) > 0 && await drawer.first().isVisible().catch(() => false);
      ok('operator 7 swipe left closes drawer', !stillOpen);
      // 10 back
      await items.nth(1).click(); await page.waitForTimeout(800);
      await page.goBack(); await page.waitForTimeout(800);
      ok('operator 10 back from a tab returns Overview', (await activeTab(page)) === start, String(await activeTab(page)));
      ok('operator still in app after back', page.url().startsWith(BASE));
    }
    // horizontal overflow
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(`${who} no horizontal overflow`, ov <= 0, `+${ov}px`);
    await ctx.close();
  }
  await browser.close();
  console.log('errors:', errors.length ? errors.join('\n') : 'none');
  const passed = results.filter((r) => r.pass).length;
  console.log(`${passed}/${results.length} navigation checks passed`);
  if (passed !== results.length || errors.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
