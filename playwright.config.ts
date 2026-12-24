import { defineConfig, devices } from "@playwright/test";

// Its own port and always a fresh server, so the in-memory mock database starts empty each run.
const port = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "on-first-retry",
  },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 380, height: 800 } } },
  ],
  webServer: {
    command: "npm run dev",
    url: `http://localhost:${port}/signin`,
    reuseExistingServer: false,
    // Mock mode with no DATABASE_URL uses an in-memory PGlite database seeded with the demo
    // user. MOCK_NOW starts the server clock at 08:30 on a Tuesday in the demo user's timezone
    // (America/Chicago) so the morning gate and replans behave the same on every run.
    env: { MOCK_MODE: "1", MOCK_NOW: "2026-10-06T13:30:00Z", PORT: String(port) },
    timeout: 120_000,
  },
});
