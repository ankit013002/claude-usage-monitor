# claude-usage-monitor

Fetches your Claude.ai subscription usage stats from the terminal — current session %, weekly limits %, and add-on feature usage (Claude Code, Claude Design).

There is no official API for subscription usage data. This tool uses Playwright to automate a real Chrome browser that navigates to `claude.ai/settings/usage` and scrapes the page.

---

## Requirements

- Node.js 18 or later
- Google Chrome installed (not Chromium — the actual Chrome browser)
- A Claude.ai account (Free, Pro, Max, Team, or Enterprise)

---

## Installation

```bash
git clone https://github.com/YOUR_USERNAME/claude-usage-monitor.git
cd claude-usage-monitor
npm install
npx playwright install chrome
```

---

## First Run — Sign In

The first time you run the tool, it will open a visible Chrome window and wait for you to sign in to claude.ai (up to 3 minutes). After you sign in, the session is saved to a `.chrome-profile/` folder in the project directory. Every subsequent run reuses that saved session and runs completely in the background — no window will appear.

**You only need to sign in once.** If your session ever expires, it will open the window again automatically.

```bash
npm run check-subscription
```

When prompted, sign in to claude.ai in the Chrome window that opens. Once signed in, the window closes on its own and your usage data prints to the terminal.

---

## Normal Usage

After the first sign-in, just run:

```bash
npm run check-subscription
```

Chrome will launch off-screen (invisible), scrape your usage page, print the results, and exit. A typical run takes 3–8 seconds.

Example output:

```
Claude.ai Subscription Usage
---------------------------------------
Plan: Pro

Current Session
   21% used
   Resets in: 3 hr 53 min

Weekly Limits
   65% used
   Resets in: 8 hr 13 min

Additional Features
   Claude Design: 100% used
   Claude Code: 21% used

Last updated: 4/23/2026, 9:46:03 AM
---------------------------------------
```

---

## Using as a Module

You can import `getUsage` and `formatClaudeUsage` into your own TypeScript or JavaScript code:

```ts
import { getUsage, formatClaudeUsage } from './fetch-claude-usage.ts';

const usage = await getUsage();

console.log(usage.plan);                   // "Pro"
console.log(usage.session.percentUsed);    // 21
console.log(usage.session.resetsIn);       // "3 hr 53 min"
console.log(usage.weekly.percentUsed);     // 65
console.log(usage.weekly.resetsIn);        // "8 hr 13 min"

for (const feature of usage.features) {
  console.log(feature.name, feature.used); // "Claude Code" 21
}

console.log(formatClaudeUsage(usage));     // formatted string
```

The `ClaudeAiUsage` type is also exported if you need it for TypeScript.

---

## How It Works

1. Launches a real Chrome browser (not headless — Cloudflare blocks headless browsers) with `--window-position=-32000,-32000` so it appears off-screen.
2. Navigates to `https://claude.ai/settings/usage`.
3. Waits for either the usage content or a login redirect to appear.
4. If not logged in, relaunches Chrome in a visible window so you can sign in. The session is then saved to `.chrome-profile/` for future runs.
5. Once the usage page is loaded, reads `document.body.innerText` and parses it with regex to extract the plan name, percentages, and reset times.
6. Closes the browser and returns the data.

The `.chrome-profile/` directory stores your Chrome session (cookies, localStorage, etc.). It is listed in `.gitignore` and will never be committed to the repository.

---

## Limitations

- **Scraping is fragile.** This tool reads text directly from the claude.ai UI. If Anthropic changes the layout or wording of the usage page, the parser will break and return zeroes or empty strings. There is no versioning or stability guarantee on a scraped page.
- **Requires Chrome.** Playwright's `channel: 'chrome'` option uses your system Chrome installation. Chromium does not work because Cloudflare's bot detection blocks it.
- **One machine at a time.** The `.chrome-profile/` session is tied to the machine it was created on. If you clone this repo to a second machine, you will need to sign in again on that machine.
- **Session expiry.** Claude.ai sessions eventually expire. When that happens the tool will open a visible Chrome window and ask you to sign in again, then resume normal background operation.

---

## Troubleshooting

**Chrome window opens every run and asks me to sign in**
Your session has expired or the `.chrome-profile/` folder was deleted. Sign in once and it will save again.

**Output shows 0% or empty reset times**
The claude.ai usage page layout has likely changed. Open `fetch-claude-usage.ts` and check the regex patterns in the `page.evaluate` block against what the page actually shows.

**`Error: browserType.launchPersistentContext: Failed to launch browser`**
Chrome is not installed or Playwright can't find it. Make sure Google Chrome (not Chromium) is installed, then run `npx playwright install chrome`.
