/**
 * Claude.ai Subscription Usage Fetcher
 * Uses a persistent real Chrome profile to avoid bot detection.
 * First run: opens Chrome so you can sign in with Google once.
 * Subsequent runs: reuses saved session automatically.
 *
 * Usage:
 *   npx tsx fetch-claude-usage.ts
 */

import { chromium } from 'playwright';
import * as path from 'path';
import { fileURLToPath } from 'url';

interface FeatureUsage {
  name: string;
  used: number;
  limit: number;
}

interface ClaudeAiUsage {
  plan: string;
  session: { percentUsed: number; resetsIn: string };
  weekly: { percentUsed: number; resetsIn: string };
  features: FeatureUsage[];
  lastUpdated: string;
}

// Persistent Chrome profile — stores login session between runs
const PROFILE_DIR = path.join(process.cwd(), '.chrome-profile');
const USAGE_URL = 'https://claude.ai/settings/usage';

const BACKGROUND_ARGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-blink-features=AutomationControlled',
  '--window-position=-32000,-32000', // off-screen when session already exists
];

async function launchContext(visible: boolean) {
  return chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chrome',
    headless: false, // headless gets blocked by Cloudflare
    args: visible ? BACKGROUND_ARGS.slice(0, 3) : BACKGROUND_ARGS,
    ignoreDefaultArgs: ['--enable-automation'],
  });
}

async function getUsage(): Promise<ClaudeAiUsage> {
  // Start off-screen; move to visible only if login is needed.
  let context = await launchContext(false);

  try {
    let page = await context.newPage();

    await page.goto(USAGE_URL, { waitUntil: 'load', timeout: 60000 });

    // Wait for EITHER the usage content OR a login indicator to appear.
    // This handles client-side auth redirects that happen after page load.
    const state = await Promise.race([
      page
        .waitForSelector('text=/Current session|Weekly limits/', { timeout: 30000 })
        .then(() => 'usage' as const),
      page
        .waitForURL(/claude\.ai\/login/, { timeout: 30000 })
        .then(() => 'login' as const),
    ]).catch(() => 'unknown' as const);

    if (state === 'login' || state === 'unknown') {
      // Relaunch visibly so the user can sign in; session is saved to PROFILE_DIR.
      await context.close();
      context = await launchContext(true);
      page = await context.newPage();

      console.log('Please sign in with your Google account in the Chrome window.');
      console.log('Waiting for sign-in (up to 3 minutes)...\n');
      await page.goto(USAGE_URL, { waitUntil: 'load', timeout: 60000 });
      await page.waitForURL(/claude\.ai\/(chat|settings|new)/, { timeout: 180000 });
      console.log('Signed in. Navigating to usage page...');
      await page.goto(USAGE_URL, { waitUntil: 'load', timeout: 60000 });
      // Wait for the usage content now that we're authenticated
      await page.waitForSelector('text=/Current session|Weekly limits/', { timeout: 15000 });
    }

    console.log('Fetching usage data...');

    const usage: ClaudeAiUsage = await page.evaluate(`
      (() => {
        const text = document.body.innerText;
        const lines = text.split('\\n').map(l => l.trim()).filter(l => l.length > 0);

        const data = {
          plan: 'Pro',
          session: { percentUsed: 0, resetsIn: '' },
          weekly: { percentUsed: 0, resetsIn: '' },
          features: [],
          lastUpdated: new Date().toISOString(),
        };

        const planLine = lines.find(l => /^(free|pro|max|team|enterprise)$/i.test(l));
        if (planLine) data.plan = planLine.charAt(0).toUpperCase() + planLine.slice(1).toLowerCase();

        const findResetTime = (block) => {
          for (let i = 0; i < block.length; i++) {
            const l = block[i];
            if (/\\d+\\s*(hr|min|day)/i.test(l)) return l.replace(/^resets in\\s*/i, '');
            if (/^(sat|sun|mon|tue|wed|thu|fri)\\b/i.test(l)) return l;
            if (/^resets in$/i.test(l) && i + 1 < block.length) return block[i + 1];
          }
          return '';
        };

        const sessionIdx = lines.findIndex(l => /^current session$/i.test(l));
        const weeklyIdx = lines.findIndex(l => /^weekly limits$/i.test(l));
        if (sessionIdx >= 0) {
          const end = weeklyIdx > sessionIdx ? weeklyIdx : sessionIdx + 10;
          const block = lines.slice(sessionIdx + 1, end);
          const pct = (block.find(l => /^\\d+%/.test(l)) || '').match(/(\\d+)/)?.[1];
          if (pct) data.session.percentUsed = parseInt(pct);
          data.session.resetsIn = findResetTime(block);
        }

        const allModelsIdx = lines.findIndex(l => /^all models$/i.test(l));
        if (allModelsIdx >= 0) {
          const block = lines.slice(allModelsIdx + 1, allModelsIdx + 10);
          const pct = (block.find(l => /^\\d+%/.test(l)) || '').match(/(\\d+)/)?.[1];
          if (pct) data.weekly.percentUsed = parseInt(pct);
          data.weekly.resetsIn = findResetTime(block);
        }

        const featureNames = ['Claude Design', 'Claude Code'];
        for (const name of featureNames) {
          const idx = lines.findIndex(l => l.toLowerCase() === name.toLowerCase());
          if (idx >= 0) {
            const block = lines.slice(idx + 1, idx + 8);
            const pct = (block.find(l => /^\\d+%/.test(l)) || '').match(/(\\d+)/)?.[1];
            if (pct !== undefined) {
              data.features.push({ name, used: parseInt(pct), limit: 100 });
            }
          }
        }

        return data;
      })()
    `);

    return usage;
  } finally {
    await context.close();
  }
}

export function formatClaudeUsage(usage: ClaudeAiUsage): string {
  let out = `
Claude.ai Subscription Usage
---------------------------------------
Plan: ${usage.plan}

Current Session
   ${usage.session.percentUsed}% used
   Resets in: ${usage.session.resetsIn || '(not found)'}

Weekly Limits
   ${usage.weekly.percentUsed}% used
   Resets in: ${usage.weekly.resetsIn || '(not found)'}
`;

  if (usage.features.length > 0) {
    out += '\nAdditional Features\n';
    usage.features.forEach((f) => {
      out += `   ${f.name}: ${f.used}% used\n`;
    });
  }

  out += `\nLast updated: ${new Date(usage.lastUpdated).toLocaleString()}
---------------------------------------`;

  return out.trim();
}

async function main() {
  try {
    const usage = await getUsage();
    console.log('\n' + formatClaudeUsage(usage));
    console.log('\nRaw JSON:\n' + JSON.stringify(usage, null, 2));
    return usage;
  } catch (err) {
    console.error('Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

export { getUsage, ClaudeAiUsage };
export default main;

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) main();

