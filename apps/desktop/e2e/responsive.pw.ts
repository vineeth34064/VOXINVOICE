import { expect, test, type Page } from '@playwright/test';

const sections = [
  'Dashboard', 'Voice Workspace', 'Bill Scanner', 'All Invoices',
  'Customers', 'Products & Inventory', 'TallyPrime Integration', 'Users & Roles',
  'Audit Logs', 'Security & Privacy', 'System Settings',
];

async function openSection(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.vox-topbar h1')).toHaveText(name);
}

async function checkReflow(page: Page) {
  const { widths, clipped } = await page.evaluate(() => {
    const workspace = document.querySelector('.vox-workspace');
    const widths = [document.documentElement, workspace].flatMap(element => element ? [element.scrollWidth - element.clientWidth] : []);
    const rightEdge = workspace?.getBoundingClientRect().right ?? innerWidth;
    const clipped = widths.some(width => width > 2)
      ? [...document.querySelectorAll('main :is(button,input,select,textarea,h2,table)')].flatMap(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.width && bounds.right > rightEdge + 2 ? [element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 60)] : [];
      }).slice(0, 8)
      : [];
    return { widths, clipped };
  });
  expect(widths.every(difference => difference <= 2), `Horizontal overflow: ${widths.join(', ')}px. Controls: ${clipped.join(', ')}`).toBe(true);
}

test.beforeEach(async ({ page }, info) => {
  await page.route('http://127.0.0.1:4000/api/v1/**', async route => {
    const url = new URL(route.request().url());
    url.port = '4400';
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await page.addInitScript(({ dark, largeText }) => {
    localStorage.setItem('voxinvoice.theme', dark ? 'dark' : 'light');
    localStorage.setItem('voxinvoice.voice.visual', 'static');
    if (largeText) document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '125%'; });
  }, { dark: info.project.use.colorScheme === 'dark', largeText: info.project.name.startsWith('compact') });
});

test('sign-in and signup forms fit without scrolling', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Exercises fixed desktop and phone viewport dimensions.');
  await page.route('**/api/v1/auth/signup-options', route => route.fulfill({
    json: { states: [{ code: '29', name: 'Karnataka' }] },
  }));
  for (const viewport of [{ width: 1280, height: 720 }, { width: 375, height: 667 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Configure server endpoint' })).toBeInViewport();
    await expect.poll(() => page.locator('.vox-login-main').evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Create a business account', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Create account' })).toBeInViewport();
    await expect.poll(() => page.locator('.vox-login-main').evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
    await checkReflow(page);
  }
});

test('sign-in photo stays fixed at zoom equivalent viewports', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Checks desktop layout at effective zoomed viewport sizes.');
  for (const viewport of [{ width: 800, height: 450 }, { width: 400, height: 225 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const login = page.locator('.vox-login');
    await expect(login).toHaveCSS('background-size', 'cover');
    await expect(login).toHaveCSS('background-image', /business-invoicing/);
    expect(await login.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
    expect(await page.evaluate(() => document.scrollingElement!.scrollHeight)).toBe(viewport.height);
    await page.getByLabel('Work email').fill('owner@example.com');
    await page.getByLabel('Password', { exact: true }).fill('test-password');
    const submit = page.getByRole('button', { name: 'Sign in', exact: true });
    await submit.focus();
    await expect(submit).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test('glass hover covers buttons, navigation and panels in both themes', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Requires a fine pointer with hover support.');
  await page.goto('/');
  const shadow = (selector: string) => page.locator(selector).first().evaluate(node => getComputedStyle(node).boxShadow);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.mouse.move(0, 0);
    const before = await shadow('.vox-login-card');
    await page.getByRole('button', { name: 'Sign in', exact: true }).hover();
    await expect.poll(() => shadow('.vox-login-card')).not.toEqual(before);
    await expect.poll(() => shadow('.vox-login-submit')).toContain('inset');
  }
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  const nav = page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Products & Inventory' });
  await nav.hover();
  await expect.poll(() => nav.evaluate(node => getComputedStyle(node).boxShadow)).toContain('inset');
  await page.locator('.vox-dashboard-hero').hover();
  await expect.poll(() => shadow('.vox-dashboard-hero')).toContain('inset');


  await page.route('**/api/v1/invoices/drafts?*', route => route.fulfill({ json: { drafts: [{
    id: 'hover-draft', status: 'DRAFT', supplyType: 'INTRA_STATE', customer: { name: 'Example Traders' },
    items: [], grandTotal: '200', createdAt: new Date().toISOString(), contentHash: 'demo',
  }] } }));
  await openSection(page, 'All Invoices');
  const invoice = page.locator('[data-draft-id="hover-draft"]');
  await invoice.hover();
  await expect(invoice).toHaveCSS('background-image', /165deg/);

  for (const section of ['Customers', 'Products & Inventory', 'Audit Logs', 'Users & Roles']) {
    await openSection(page, section);
    const row = page.locator('.vox-glass-row').first();
    await row.hover();
    await expect(row.locator('td').first()).toHaveCSS('background-image', /165deg/);
    await expect(row.locator('td').first()).toHaveCSS('border-top-left-radius', '16px');
  }

  await openSection(page, 'Security & Privacy');
  const security = page.locator('.vox-glass-bubble').filter({ hasText: 'Audio processing and storage' });
  await security.hover();
  await expect(security).toHaveCSS('background-image', /165deg/);
});

test('dashboard reveals sections and tracks scroll progress', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Verifies desktop scrolling and reduced motion.');
  await page.setViewportSize({ width: 1280, height: 520 });
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/?preview=1');
    const records = page.getByRole('region', { name: 'Billing records' });
    await expect(records).toBeAttached();
    await expect(records).not.toBeInViewport();
    await records.scrollIntoViewIfNeeded();
    await expect(records).toBeInViewport();
    if (reducedMotion === 'reduce') await expect(records).not.toHaveClass(/vox-revealed/);
    else await expect(records).toHaveClass(/vox-revealed/);
    await expect.poll(() => page.locator('.vox-scroll-progress').evaluate(element =>
      new DOMMatrix(getComputedStyle(element).transform).a,
    )).toBeGreaterThan(.5);
  }
});

test('sign-in and owner pages fit the viewport', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Work email' })).toBeVisible();
  await page.getByRole('button', { name: 'Configure server endpoint' }).click();
  await expect(page.locator('#server-endpoint-panel input')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeInViewport();
  await checkReflow(page);

  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard', { timeout: 15_000 });
  for (const section of sections) {
    await openSection(page, section);
    const heading = section === 'Bill Scanner' ? 'Handwritten Bill Scanner' : section;
    await expect(page.locator('main').getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
    await checkReflow(page);
  }

  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) {
    await menu.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(menu).toBeFocused();
    await menu.click();
  }
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Work email' })).toBeVisible();
});

test('owner can switch sales periods and find products with zero sales', async ({ page }) => {
  await page.route('**/api/v1/sales/summary?*', route => {
    const period = new URL(route.request().url()).searchParams.get('period');
    return route.fulfill({ json: {
      periods: [
        { key: 'month', start: '2026-12-01', end: '2027-01-01', total: '294.00', invoices: 1 },
        { key: 'quarter', start: '2026-10-01', end: '2027-01-01', total: '588.00', invoices: 2 },
        { key: 'year', start: '2026-01-01', end: '2027-01-01', total: '882.00', invoices: 3 },
      ],
      ranking: [
        { id: 'urea', rank: 1, name: 'Urea', sku: 'UREA', subtotal: '280.00', quantities: [{ unit: 'Bag', value: period === 'quarter' ? '4' : '2' }] },
        { id: 'dap', rank: 2, name: 'DAP', sku: 'DAP', subtotal: '0.00', quantities: [] },
      ],
    } });
  });
  await page.goto('/?preview=1');
  const sales = page.getByRole('region', { name: 'Sales overview' });
  await expect(sales.getByRole('button', { name: /Yearly sales.*882/ })).toBeVisible();
  await sales.getByRole('button', { name: /Quarterly sales/ }).click();
  await expect(sales.getByText('UREA · 4 Bag')).toBeVisible();
  await sales.getByLabel('Sort by sales').selectOption('lowest');
  await expect(sales.getByRole('listitem').first()).toContainText('No sales');
  await checkReflow(page);
});

test('voice invoice fills spoken buyer details and preserves quantity units', async ({ page }) => {
  const stock = { id: 'urea-bag', sku: 'UREA', name: 'Urea', unit: 'Bag', sellingPrice: '280', hsnCode: '31021000', gstRatePercent: '5' };
  await page.route('**/api/v1/voice/interpret', route => {
    const { transcript, format } = route.request().postDataJSON();
    expect(format).toBe('spoken-invoice');
    const mismatch = transcript.includes('kg');
    const unit = mismatch ? 'kg' : 'bag';
    const state = transcript.includes('Maharashtra') ? 'Maharashtra' : undefined;
    return route.fulfill({ json: {
      pricing: 'owner', stockSource: 'Apex Sample', clarificationsNeeded: [],
      extracted: { intent: 'create_invoice', customer_name: 'Example Traders',
        ...(!mismatch ? { buyer_details: { billingAddress: '24 Market Road', state } } : {}),
        items: [{ product_name: 'Urea', quantity: '2', unit }] },
      customerResolution: { status: 'NEW_BUYER', candidates: [] },
      itemResolutions: [{ spokenName: 'Urea', quantity: '2', unit, candidates: [stock],
        ...(mismatch ? { status: 'UNIT_MISMATCH' } : { status: 'RESOLVED', selected: stock }) }],
    } });
  });
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard', { timeout: 15_000 });
  await openSection(page, 'Voice Workspace');
  const transcript = page.getByLabel(/Command transcript/);
  const interpret = page.getByRole('button', { name: 'Interpret', exact: true });
  await transcript.fill('Example Traders, two bags Urea, billing address 24 Market Road');
  await interpret.click();
  await expect(page.getByLabel('Billing address')).toHaveValue('24 Market Road');
  await expect(page.getByLabel('Billing state')).toHaveValue('Maharashtra');
  await expect(page.getByRole('button', { name: 'Dictate buyer details' })).toBeVisible();
  await expect(page.getByLabel(/Quantity \(bag\)/i)).toHaveValue('2');
  const sellingPrice = page.getByLabel(/selling price/i);
  await expect(sellingPrice).toHaveValue('');
  await sellingPrice.fill('300');
  await expect(sellingPrice).toHaveValue('300');
  await transcript.fill('Example Traders, two bags Urea, billing address 24 Market Road, state Maharashtra');
  await interpret.click();
  await expect(page.getByLabel('Billing state')).toHaveValue('Maharashtra');
  await page.getByLabel('Billing state').selectOption('Goa');
  await transcript.fill('Example Traders, two kg Urea');
  await interpret.click();
  await page.getByLabel('Choose stock item for “Urea”').selectOption(stock.id);
  await expect(page.getByLabel(/Quantity \(bag\)/i)).toHaveValue('');
  await expect(sellingPrice).toHaveValue('');
  await expect(page.getByLabel('Billing address')).toHaveValue('24 Market Road');
  await expect(page.getByLabel('Billing state')).toHaveValue('Goa');
});

test('connected stock form requires a verified save and can reopen the saved item', async ({ page }) => {
  const product = { id: 'sample-urea', tallyStockItemId: 'Urea 50 kg', name: 'Urea 50 kg', category: 'Fertilisers',
    unit: 'Bag', sellingPrice: '280.00', hsnCode: '31021000', gstRatePercent: '5', stockQuantity: '8' };
  let threshold: string | null = null;
  let saved = false;
  let attempts = 0;
  await page.route('http://127.0.0.1:4000/api/v1/**', async route => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case '/api/v1/auth/login':
        return route.fulfill({ json: { requiresMfa: false, accessToken: 'test-session',
          user: { id: 'owner', businessId: 'test-company', fullName: 'Sample Owner', role: 'OWNER' } } });
      case '/api/v1/products/tally-options':
        return route.fulfill({ json: { companyName: 'Apex Sample Traders', groups: ['Fertilisers'], units: ['Bag'] } });
      case '/api/v1/products/stock-alerts':
        return route.fulfill({ json: { available: true, items: threshold ? [{ ...product, reorderThreshold: threshold }] : [] } });
      case '/api/v1/products/sample-urea/reorder-threshold':
        expect(route.request().method()).toBe('PATCH');
        threshold = route.request().postDataJSON().reorderThreshold;
        return route.fulfill({ json: { reorderThreshold: threshold } });
      case '/api/v1/products':
        if (route.request().method() === 'GET') return route.fulfill({ json: { products: saved ? [product] : [] } });
        expect(route.request().postDataJSON()).toMatchObject({ name: product.name, category: product.category,
          unit: product.unit, openingQuantity: '8', hsnCode: product.hsnCode, gstRatePercent: product.gstRatePercent });
        saved = ++attempts > 1;
        return route.fulfill({ json: { product, tallyVerified: saved } });
      case '/api/v1/products/sample-urea':
        expect(route.request().method()).toBe('PATCH');
        expect(route.request().postDataJSON()).toMatchObject({ name: product.name, description: 'Retail stock' });
        expect(route.request().postDataJSON()).not.toHaveProperty('openingQuantity');
        return route.fulfill({ json: { product: { ...product, description: 'Retail stock', reorderThreshold: threshold }, tallyVerified: true } });
      default:
        return route.fallback();
    }
  });
  await page.goto('/');
  await page.getByLabel('Work email').fill('owner@example.com');
  await page.getByLabel('Password', { exact: true }).fill('sample-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.vox-topbar h1')).toBeVisible();
  await openSection(page, 'Products & Inventory');
  await page.getByText('Manage TallyPrime stock items', { exact: true }).click();
  await page.getByLabel('Stock item name').fill(product.name);
  await page.getByLabel('Base unit').selectOption(product.unit);
  await page.getByLabel('Stock group', { exact: true }).selectOption(product.category);
  await page.getByLabel(/Opening quantity/).fill('8');
  await page.getByLabel('HSN code', { exact: true }).fill(product.hsnCode);
  await page.getByLabel('GST rate (%)').fill(product.gstRatePercent);
  await checkReflow(page);
  const save = page.getByRole('button', { name: 'Save to TallyPrime' });
  await save.click();
  await expect(page.getByText('TallyPrime did not confirm the save.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Urea 50 kg was verified in TallyPrime.')).toBeVisible();
  await expect(page.getByLabel('Stock record')).toHaveValue(product.id);
  await expect(page.getByLabel('Stock item name')).toHaveJSProperty('readOnly', true);
  await expect(page.getByText('TallyPrime stock on hand 8 Bag')).toBeVisible();
  await page.getByLabel(/Reorder threshold/).fill('10');
  await page.getByRole('button', { name: 'Save reorder threshold' }).click();
  await expect(page.getByText(/8 Bag left · Reorder below 10 Bag/)).toBeVisible();
  await page.getByLabel('Description', { exact: true }).fill('Retail stock');
  const updated = page.waitForResponse(response => response.url().endsWith(`/api/v1/products/${product.id}`));
  await save.click();
  expect((await updated).ok()).toBe(true);
  await expect(page.getByText('Urea 50 kg was verified in TallyPrime.')).toBeVisible();
});

test('dictated mobile number resolves a customer before building an invoice', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Uses synthetic microphone audio.');
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const output = context.createMediaStreamDestination();
      oscillator.connect(output);
      oscillator.start();
      await context.resume();
      return output.stream;
    };
  });
  await page.route('**/api/v1/privacy/notice', route => route.fulfill({ json: {
    version: 'mobile-test', defaultSpeechLanguage: 'kn-IN', cloudEnabled: true, geminiPaidProjectConfirmed: false,
    providers: { transcription: 'Sarvam AI', interpretation: null, scan: null },
  } }));
  await page.route('**/api/v1/voice/transcribe', route => route.fulfill({
    json: { transcript: 'ಮೊಬೈಲ್ ನಂಬರ್ ಒಂಬತ್ತು ೮ ಎರಡು ಎರಡು एक एक zero zero one one', provider: 'sarvam', issue: 'review-transcript' },
  }));
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Voice Workspace');
  await page.getByRole('checkbox', { name: /allow cloud processing/i }).check();
  await page.getByRole('button', { name: 'Dictate mobile number', exact: true }).click();
  await page.getByRole('button', { name: 'Stop dictating mobile number', exact: true }).click();
  await expect(page.getByLabel('Customer mobile number')).toHaveValue('9822110011');
  await page.getByRole('button', { name: /Use Ramesh Traders/ }).click();
  await page.getByLabel(/Command transcript/).fill('2 kg Urea');
  const interpreted = page.waitForResponse(response => response.url().endsWith('/api/v1/voice/interpret'));
  await page.getByRole('button', { name: 'Interpret', exact: true }).click();
  expect(await (await interpreted).json()).toMatchObject({
    customerResolution: { status: 'RESOLVED', selected: { name: 'Ramesh Traders', stateCode: '27' } },
    itemResolutions: [{ quantity: '2', selected: { name: 'Urea' } }],
  });
  await page.getByLabel(/Urea selling price/i).fill('300');
  await expect(page.getByText('CGST', { exact: true })).toBeVisible();
  const created = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/v1/invoices/drafts'));
  await page.getByRole('button', { name: 'Save invoice draft', exact: true }).click();
  expect(await (await created).json()).toMatchObject({
    draft: { customer: { name: 'Ramesh Traders' }, items: [{ quantity: '2', unitPrice: '300.00' }] },
  });
});

test('microphone recording is sent to Sarvam and fills a mixed-language transcript', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'The synthetic microphone fixture uses a Chromium AudioContext.');
  const final = 'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್ के लिए ಒಂದು ಗೋಣಿ Urea ಮತ್ತು ಎರಡು ಗೋಣಿ DAP';
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const output = context.createMediaStreamDestination();
      oscillator.connect(output);
      oscillator.start();
      await context.resume();
      return output.stream;
    };
  });
  await page.route('http://127.0.0.1:4000/api/v1/privacy/notice', route => route.fulfill({ json: {
    version: 'test', defaultSpeechLanguage: 'kn-IN',
    providers: { transcription: 'Sarvam AI', interpretation: null, scan: null },
    cloudEnabled: true, geminiPaidProjectConfirmed: false,
  } }));
  await page.route('http://127.0.0.1:4000/api/v1/voice/interpret', route => route.fulfill({ json: {
    extracted: { intent: 'create_invoice', customer_name: 'ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್', items: [] },
    customerResolution: { status: 'NEW_BUYER', candidates: [] }, itemResolutions: [], clarificationsNeeded: [],
  } }));
  let transcriptionAttempts = 0;
  await page.route('http://127.0.0.1:4000/api/v1/voice/transcribe', route => {
    expect(route.request().headers()['x-cloud-notice']).toBe('test');
    expect(route.request().headers()['x-gemini-public-media']).toBeUndefined();
    expect(route.request().postData()).not.toContain('name="processing"');
    expect(route.request().postData()).toContain('\r\n\r\nkn-IN\r\n');
    if (++transcriptionAttempts === 1) return route.fulfill({ status: 503, json: {
      errorCode: 'STT_UNAVAILABLE', userMessage: 'Sarvam reached its request limit. Try again shortly.',
    } });
    return route.fulfill({ json: { transcript: final, provider: 'sarvam', issue: 'review-transcript' } });
  });
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Voice Workspace');
  await expect(page.getByLabel('Speech language')).toHaveValue('kn-IN');
  const recorder = page.getByRole('button', { name: 'Start voice recording' });
  await expect(page.getByText('Sarvam transcribes your speech after you stop recording.')).toBeVisible();
  await page.getByRole('checkbox', { name: /allow cloud processing/i }).check();
  await recorder.click();
  const transcript = page.getByLabel('Command transcript');
  const stop = page.getByRole('button', { name: 'Stop recording' });
  await expect(stop).toBeVisible();
  await expect(page.getByRole('button', { name: 'Interpret', exact: true })).toBeDisabled();
  await stop.click();
  await expect(page.getByText('Sarvam reached its request limit.', { exact: false })).toBeVisible();
  await expect(recorder).toBeEnabled();
  await recorder.click();
  await expect(stop).toBeVisible();
  const interpretation = page.waitForRequest(request => request.url().endsWith('/api/v1/voice/interpret'));
  await stop.click();
  expect((await interpretation).postDataJSON()).toEqual({ transcript: final, format: 'spoken-invoice' });
  await expect(transcript).toHaveValue(final);
  await expect(page.getByRole('button', { name: 'Confirm transcript' })).toBeVisible();

});

test('billing text, bill item editing and record controls work', async ({ page }) => {
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard', { timeout: 15_000 });
  await page.getByRole('button', { name: 'New Invoice', exact: true }).click();
  await expect(page.locator('.vox-topbar h1')).toHaveText('Voice Workspace');
  await page.getByRole('tab', { name: 'Text & dictation' }).click();
  await expect(page.getByText('Sample commands:')).toHaveCount(0);
  const command = 'Generate an invoice for Ramesh Traders for 10 kg Urea.';
  await page.getByLabel('Command transcript').fill(command);
  await expect(page.getByLabel('Command transcript')).toHaveValue(command);
  const response = page.waitForResponse(response => response.url().endsWith('/api/v1/voice/interpret'));
  await page.getByRole('button', { name: 'Interpret', exact: true }).click();
  const interpretation = await response;
  expect(interpretation.ok()).toBe(true);
  expect(await interpretation.json()).toMatchObject({
    extracted: { intent: 'create_invoice', customer_name: 'Ramesh Traders' },
  });
  await checkReflow(page);
  await expect(page.getByRole('button', { name: 'Invoice & Generate PDF' })).toHaveCount(0);
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/v1/invoices/drafts'));
  await page.getByRole('button', { name: 'Save invoice draft', exact: true }).click();
  const savedInvoice = await (await saved).json();
  expect(savedInvoice).toMatchObject({ draft: { id: expect.any(String), status: 'PENDING_APPROVAL', hasPdf: false } });
  await expect(page.locator('.vox-topbar h1')).toHaveText('All Invoices');
  const draft = page.locator(`[data-draft-id="${savedInvoice.draft.id}"]`);
  await draft.getByRole('button', { name: 'Edit selling prices', exact: true }).click();
  await draft.getByLabel(/Urea · ₹ per kg/).fill('8');
  const priced = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().endsWith(`/api/v1/invoices/drafts/${savedInvoice.draft.id}`));
  await draft.getByRole('button', { name: 'Save prices & recalculate', exact: true }).click();
  expect(await (await priced).json()).toMatchObject({ draft: { usesOwnerPricing: true, grandTotal: '84.00' } });
  await expect(page.getByRole('button', { name: 'Approve draft', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download PDF', exact: true })).toHaveCount(0);

  await openSection(page, 'Bill Scanner');
  await page.getByRole('button', { name: 'Add item', exact: true }).click();
  await page.getByLabel('Product name', { exact: true }).last().fill('Neem Coated Urea');
  const quantity = page.getByLabel('Quantity', { exact: true }).last();
  await quantity.fill('10.5');
  await expect(quantity).toHaveValue('10.5');
  await expect(quantity).toHaveAttribute('inputmode', 'decimal');
  await quantity.scrollIntoViewIfNeeded();
  await expect(quantity).toBeInViewport();
  await checkReflow(page);
  await page.getByRole('button', { name: 'Remove item', exact: true }).last().click();

  await openSection(page, 'Customers');
  await expect(page.getByRole('table').getByText('Ramesh Traders', { exact: true })).toBeVisible();
  const sort = page.getByRole('combobox', { name: 'Sort records by' });
  if (await sort.isVisible()) {
    await sort.selectOption({ label: 'Name' });
    await page.getByRole('button', { name: 'Switch to descending order' }).click();
    await expect(page.getByRole('button', { name: 'Switch to ascending order' })).toBeVisible();
  }
  await checkReflow(page);
});

test('complete a new buyer directly on the saved invoice', async ({ page }, testInfo) => {
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Voice Workspace');
  const buyer = `Maple River ${testInfo.project.name.replace(/[^a-z]+/gi, '')} Trading`;
  await page.getByLabel('Command transcript').fill(`Generate an invoice for ${buyer} for 1 bag DAP at 1300.`);
  await page.getByRole('button', { name: 'Interpret', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Master data resolution' })).toBeVisible();
  const newBuyer = page.getByRole('button', { name: 'Use the spoken name for a new buyer' });
  if (await newBuyer.isVisible()) await newBuyer.click();
  await page.getByRole('button', { name: 'Save buyer invoice draft', exact: true }).click();
  await expect(page.locator('.vox-topbar h1')).toHaveText('All Invoices');
  await page.getByRole('button', { name: 'Complete buyer details', exact: true }).first().click();
  await page.getByLabel('Billing address', { exact: true }).fill('12 Market Road, Belagavi');
  await page.getByLabel('Billing state', { exact: true }).fill('Karnataka');
  const saved = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes('/api/v1/invoices/drafts/'));
  await page.getByRole('button', { name: 'Save buyer details', exact: true }).click();
  expect(await (await saved).json()).toMatchObject({ draft: { status: 'PENDING_APPROVAL', supplyType: 'INTER_STATE',
    customer: { name: buyer, stateCode: '29', tallyLedgerId: null } } });
  await expect(page.locator('.vox-topbar h1')).toHaveText('All Invoices');
  await expect(page.getByText(buyer, { exact: true })).toBeVisible();
  await checkReflow(page);
});

test('uses the name from chat and calculates GST for a new buyer in Voice Workspace', async ({ page }, testInfo) => {
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Voice Workspace');
  await page.getByRole('tab', { name: 'Text & dictation' }).click();
  const buyer = `Ramesh Trade ${testInfo.project.name.replace(/[^a-z]+/gi, '')}`;
  await page.getByLabel('Command transcript').fill(`Generate an invoice for ${buyer} for 1 bag DAP at 1300.`);
  await page.getByRole('button', { name: 'Interpret', exact: true }).click();
  const useName = page.getByRole('button', { name: 'Use the spoken name for a new buyer' });
  await expect(page.getByRole('heading', { name: 'Master data resolution' })).toBeVisible();
  if (await useName.isVisible()) await useName.click();
  await expect(page.getByLabel('Buyer or dealer name')).toHaveValue(buyer);
  await page.getByLabel('Billing address', { exact: true }).fill('12 Market Road, Belagavi');
  await page.getByRole('combobox', { name: 'Billing state', exact: true }).selectOption('Karnataka');
  await expect(page.getByText('IGST', { exact: true })).toBeVisible();
  await expect(page.getByText('₹65.00', { exact: true })).toBeVisible();
  const created = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/v1/invoices/drafts'));
  await page.getByRole('button', { name: 'Save invoice draft', exact: true }).click();
  expect(await (await created).json()).toMatchObject({ draft: { status: 'PENDING_APPROVAL', supplyType: 'INTER_STATE',
    customer: { name: buyer, status: 'ACTIVE', stateCode: '29', tallyLedgerId: null } } });
  await expect(page.locator('.vox-topbar h1')).toHaveText('All Invoices');
  await expect(page.getByText(buyer, { exact: true })).toBeVisible();
});

test('bill camera captures a frame and automatically prefills the scan review', async ({ page }, { project }) => {
  test.skip(project.name !== 'desktop', 'Uses a synthetic browser camera stream.');
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 1000;
      const context = canvas.getContext('2d')!;
      const draw = () => {
        context.fillStyle = 'white';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = 'black';
        context.font = '34px sans-serif';
        context.fillText('Dealer: Ramesh Traders', 40, 100);
      };
      draw();
      const stream = canvas.captureStream(15);
      const timer = window.setInterval(() => {
        if (stream.getVideoTracks()[0]?.readyState === 'ended') window.clearInterval(timer);
        else draw();
      }, 100);
      return stream;
    } });
  });
  await page.route('**/api/v1/bills/scan', route => {
    expect(route.request().postDataBuffer()?.includes(Buffer.from('scanned-bill.jpg'))).toBe(true);
    return route.fulfill({ json: {
      provider: 'test-ocr', rawText: 'Dealer: Ramesh Traders', customerName: 'Ramesh Traders', place: 'Sinnar', sourceTotal: '1350',
      stockSource: 'Apex Traders',
      items: [{ productName: 'DAP', quantity: '1', unit: 'bag', unitPrice: '1350', gstRatePercent: '5' }],
    } });
  });
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Bill Scanner');
  await page.getByRole('button', { name: 'Open bill camera' }).click();
  await page.getByRole('button', { name: 'Capture and scan' }).click();
  await expect(page.getByText('Total written on bill')).toContainText('1350');
  await expect(page.getByLabel('Quantity', { exact: true })).toHaveValue('1');
  await expect(page.getByLabel('Unit price', { exact: true })).toHaveValue('1350');
  await expect(page.getByRole('region', { name: 'Bill camera' })).toHaveCount(0);
});

test('the scan review is required again when bill details change', async ({ page }) => {
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Bill Scanner');
  await page.getByPlaceholder('Paste the bill text').fill('Name: Ramesh Traders\nPlace: Sinnar\n1 bag DAP @ 1350\nTotal: 1350');
  await page.getByRole('button', { name: 'Re-parse text' }).click();
  const save = page.getByRole('button', { name: 'Save invoice draft', exact: true });
  const verified = page.getByRole('checkbox', { name: /I checked the buyer/ });
  await expect(page.getByText(/The scanned total is ₹1350/)).toBeVisible();
  await expect(save).toBeDisabled();
  await verified.check();
  await expect(save).toBeEnabled();
  await page.getByLabel('Quantity', { exact: true }).fill('2');
  await expect(verified).not.toBeChecked();
  await expect(save).toBeDisabled();
  await page.getByLabel('Unit price', { exact: true }).fill('1325');
  await verified.check();
  const saved = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/v1/bills/create-invoice'));
  await save.click();
  expect(await (await saved).json()).toMatchObject({ draft: { items: [{ unitPrice: '1325.00' }] } });
});

test('recover the reported Kannada transcript and resolve unclear stock in place', async ({ page }) => {
  const transcript = 'ಒಂಚೀಲ ಡಿಎಪಿ ವಂಚೀಲ ಎಂಪಿಗೆ ಒಂದು ಹತ್ತು ಇಪ್ಪತ್ತಾರು ಇಪ್ಪತ್ತಾರು ಆಮೇಲೆ ಒಂದು ಕೀಡ್ ನಾಶಕ\nಇದೆಲ್ಲದಕ್ಕೂ ರಮೇಶ್ ಟ್ರೇಡರ್ಸ್';
  await page.route(url => url.pathname === '/api/v1/products' && url.searchParams.get('forInvoice') === 'true', route => {
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('Fipronil');
    return route.fulfill({ json: { products: [{ id: 'fipronil', name: 'Fipronil Insecticide', sku: 'FIP-01', unit: 'bottle',
      hsnCode: '380891', gstRatePercent: '18', sellingPrice: '200', stockQuantity: '5' }] } });
  });
  await page.goto('/?preview=1');
  await expect(page.locator('.vox-topbar h1')).toHaveText('Dashboard');
  await openSection(page, 'Voice Workspace');
  await page.getByRole('tab', { name: 'Text & dictation' }).click();
  await page.getByLabel('Command transcript').fill(transcript);
  await page.getByRole('button', { name: 'Interpret', exact: true }).click();
  await expect(page.getByText('Ramesh Traders', { exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Quantity (bag)', exact: true })).toHaveValue('1');
  await page.getByLabel(/Choose stock item for.*ಎಂಪಿಗೆ/).selectOption({ label: 'NPK (kg)' });
  const npkQuantity = page.getByRole('spinbutton', { name: 'Quantity (kg)', exact: true });
  await expect(npkQuantity).toHaveValue('');
  await npkQuantity.fill('1');
  const pesticideSearch = page.getByLabel('Search stock for pesticide', { exact: true });
  await pesticideSearch.fill('Fipronil');
  await page.locator('form').filter({ has: pesticideSearch }).getByRole('button', { name: 'Search stock', exact: true }).click();
  await page.getByLabel(/Choose stock item for.*pesticide/).selectOption({ label: 'Fipronil Insecticide (bottle)' });
  await expect(page.getByRole('spinbutton', { name: 'Quantity (bottle)', exact: true })).toHaveValue('1');
  for (const [product, price] of [['DAP', '1300'], ['NPK', '95'], ['Fipronil Insecticide', '200']] as const) {
    await page.getByLabel(`${product} selling price`, { exact: true }).fill(price);
  }
  await expect(page.getByText('Payable total', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save invoice draft', exact: true })).toBeEnabled();
  await checkReflow(page);
});
