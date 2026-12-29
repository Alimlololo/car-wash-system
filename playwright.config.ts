import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e", workers: 1, timeout: 90000,
  use: { actionTimeout: 8000, baseURL: "http://localhost:3100", locale: "ru-RU", viewport: { width: 1280, height: 850 }, launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {} },
  webServer: { command: "npx next start -p 3100", url: "http://localhost:3100/login", reuseExistingServer: false, env: { INSECURE_COOKIE: "1", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" } },
});
