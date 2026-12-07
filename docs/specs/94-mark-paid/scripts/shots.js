const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const out = process.argv[2];
  for (const theme of ['dark', 'light']) {
    for (const [dev, opts] of [['desktop', { viewport: { width: 1280, height: 900 } }], ['phone', devices['iPhone 13']]]) {
      const ctx = await b.newContext({ ...opts, ...(dev === 'desktop' ? { deviceScaleFactor: 1 } : {}) });
      await ctx.addCookies([{ name: 'mixdown-theme', value: theme, url: 'http://localhost:3094' }]);
      const p = await ctx.newPage();
      for (const s of ['unpaid', 'paid', 'unmark', 'header-unpaid', 'header-paid']) {
        await p.goto(`http://localhost:3094/mock94?s=${s}`); await p.waitForTimeout(800); await p.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
        await p.screenshot({ path: `${out}/94-${s}-${dev}-${theme}.png`, fullPage: s !== 'unmark' });
      }
      await ctx.close();
    }
  }
  await b.close();
})();
