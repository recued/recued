import { defineConfig } from '@playwright/test';
import config from './playwright.config.js';

// An opt-in check with installed Chrome and the local harness. Both projects
// use the same flow tests and disposable records. No physical device needed.
export default defineConfig({
  ...config,
  testMatch: '**/automation-chat-flow.spec.ts',
  use: { ...config.use, browserName: 'chromium', channel: 'chrome' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: {
      viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
    } },
  ],
});
