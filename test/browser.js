// A Chromium shared by a test file, and the login fixture page.
import { readFileSync } from 'node:fs';
import { after, before } from 'node:test';
import { chromium } from '@playwright/test';

export const LOGIN_HTML = readFileSync(new URL('fixtures/pages/login.html', import.meta.url), 'utf8');
export const LOGIN_URL = new URL('fixtures/pages/login.html', import.meta.url).href;

/** @returns {{ page: (css?: string, options?: { width?: number, html?: string, script?: string }) => Promise<import('@playwright/test').Page> }} */
export function useBrowser() {
  /** @type {import('@playwright/test').Browser} */
  let browser;
  before(async () => { browser = await chromium.launch(); });
  after(async () => { await browser?.close(); });
  return {
    /** The login page at 1440×900, with `css` added and `script` run on it. */
    async page(css = '', { width = 1440, html = LOGIN_HTML, script } = {}) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      // Opened from its file, so the page's relative font URLs resolve; other html replaces it at the same URL.
      await page.goto(LOGIN_URL);
      if (html !== LOGIN_HTML) await page.setContent(html);
      if (css) await page.addStyleTag({ content: css });
      if (script) await page.evaluate(script);
      return page;
    },
  };
}
