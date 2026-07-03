#!/usr/bin/env node
/**
 * lolipop.mjs — ロリポップ！ユーザー専用ページをブラウザ自動化で操作するCLI
 *
 * Usage:
 *   node scripts/lolipop.mjs login            ログインしてセッションを保存
 *   node scripts/lolipop.mjs status           契約情報を取得(JSON出力)
 *   node scripts/lolipop.mjs dump <path>      任意ページのテキスト/フォーム/リンクを出力(開発用)
 *   node scripts/lolipop.mjs logout           保存済みセッションを破棄
 *
 * 認証情報は環境変数 LOLIPOP_ACCOUNT / LOLIPOP_PASSWORD、
 * またはリポジトリ直下の .env から読む。
 * セッション(Cookie)は ~/.config/lolipop-skill/state.json に保存して再利用する。
 */

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = path.join(os.homedir(), '.config', 'lolipop-skill');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const DEBUG_DIR = path.join(ROOT, 'debug');
const BASE = 'https://user.lolipop.jp';

function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function fail(msg, extra = {}) {
  console.error(JSON.stringify({ ok: false, error: msg, ...extra }));
  process.exit(1);
}

async function saveDebug(page, label) {
  fs.mkdirSync(DEBUG_DIR, { recursive: true });
  const png = path.join(DEBUG_DIR, `${label}.png`);
  const html = path.join(DEBUG_DIR, `${label}.html`);
  await page.screenshot({ path: png, fullPage: true }).catch(() => {});
  fs.writeFileSync(html, await page.content().catch(() => ''));
  return { screenshot: png, html };
}

async function newBrowser() {
  const browser = await chromium.launch({ headless: process.env.LOLIPOP_HEADED !== '1' });
  const context = await browser.newContext({
    storageState: fs.existsSync(STATE_FILE) ? STATE_FILE : undefined,
    locale: 'ja-JP',
  });
  return { browser, context, page: await context.newPage() };
}

async function isLoginPage(page) {
  return (await page.locator('input[type="password"]').count()) > 0;
}

async function doLogin(page) {
  const account = process.env.LOLIPOP_ACCOUNT;
  const password = process.env.LOLIPOP_PASSWORD;
  if (!account || !password) {
    fail('LOLIPOP_ACCOUNT / LOLIPOP_PASSWORD が未設定です (.env.example 参照)');
  }
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  if (!(await isLoginPage(page))) return true; // 既にログイン済みセッション

  // フォーム構造: account(アカウント部) + domain_id(セレクト) + passwd。
  // ログインボタンは <a href="javascript:jf_Login();">ログイン</a>
  const options = await page
    .locator('select[name="domain_id"] option')
    .evaluateAll((els) => els.map((o) => ({ value: o.value, label: o.textContent.trim() })));
  const matched = options.find((o) => account.endsWith('.' + o.label));

  if (matched) {
    // ロリポップ!ドメイン (例: studio-benjamin.egoism.jp)
    await page.locator('#domain_plan0').check().catch(() => {});
    await page.fill('input[name="account"]', account.slice(0, -(matched.label.length + 1)));
    await page.selectOption('select[name="domain_id"]', matched.value);
  } else {
    // 独自ドメインでのログイン
    await page.locator('#domain_plan1').check().catch(() => {});
    await page.fill('input[name="account"]', account);
  }
  await page.fill('input[name="passwd"]', password);

  await Promise.all([
    page.waitForLoadState('networkidle').catch(() => {}),
    page.locator('a.c-button:has-text("ログイン")').first().click(),
  ]);
  await page.waitForTimeout(2000);

  if (await isLoginPage(page)) {
    const dbg = await saveDebug(page, 'login-failed');
    fail('ログインに失敗しました(認証情報またはフォーム構造を確認)', { debug: dbg, url: page.url() });
  }
  fs.mkdirSync(STATE_DIR, { recursive: true });
  await page.context().storageState({ path: STATE_FILE });
  return true;
}

async function ensureLoggedIn(page) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  if (await isLoginPage(page)) await doLogin(page);
}

// ページの可視テキストを整形して返す
async function pageText(page) {
  return (
    await page.evaluate(() => document.body.innerText)
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const commands = {
  async login({ page }) {
    await doLogin(page);
    console.log(JSON.stringify({ ok: true, message: 'ログイン成功。セッションを保存しました', state: STATE_FILE }));
  },

  async status({ page }) {
    await ensureLoggedIn(page);
    const text = await pageText(page);
    // トップページの契約情報テーブル(タブ区切り)から抽出
    const pick = (re) => (text.match(re) || [])[1]?.trim() ?? null;
    const result = {
      ok: true,
      url: page.url(),
      plan: pick(/^プラン\t(.+)$/m),
      accountId: pick(/^アカウントID\t(.+)$/m),
      lolipopDomain: pick(/^ロリポップ！のドメイン\t(.+)$/m),
      customDomain: pick(/^独自ドメイン\t?\s*\n(\S+)/m),
      contractPeriod: pick(/契約期間\t?\s*\n*\s*([\d/]+\s*〜\s*[\d/]+)/),
      registeredEmail: pick(/^登録メールアドレス\t(.+)$/m),
      serverNumber: pick(/^サーバー番号\t(.+)$/m),
      mailServerNumber: pick(/^メールサーバー番号\t(.+)$/m),
    };
    console.log(JSON.stringify(result, null, 2));
  },

  async dump({ page }, urlPath = '/') {
    await ensureLoggedIn(page);
    const target = urlPath.startsWith('http') ? urlPath : BASE + urlPath;
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const info = await page.evaluate(() => ({
      title: document.title,
      links: [...document.querySelectorAll('a[href]')]
        .map((a) => ({ text: a.innerText.trim().slice(0, 40), href: a.getAttribute('href') }))
        .filter((l) => l.text),
      forms: [...document.querySelectorAll('form')].map((f) => ({
        action: f.getAttribute('action'),
        method: f.getAttribute('method'),
        fields: [...f.querySelectorAll('input, select, textarea')].map((i) => ({
          tag: i.tagName.toLowerCase(),
          type: i.getAttribute('type'),
          name: i.getAttribute('name'),
        })),
      })),
    }));
    console.log(JSON.stringify({ ok: true, url: page.url(), ...info, text: await pageText(page) }, null, 2));
  },

  // 本人確認メールの認証URLを開く。ログイン試行はしない
  // (再ログインすると新トークンが発行され、手元のトークンが無効化されるため)
  async verify({ page }, url) {
    if (!url) fail('使い方: lolipop.mjs verify <認証URL>');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const text = await pageText(page);
    const ok = !text.includes('失敗') && !text.includes('誤り');
    if (ok) {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      await page.context().storageState({ path: STATE_FILE });
    }
    console.log(JSON.stringify({ ok, url: page.url(), text: text.slice(0, 500) }, null, 2));
    if (!ok) process.exit(1);
  },

  async logout() {
    fs.rmSync(STATE_FILE, { force: true });
    console.log(JSON.stringify({ ok: true, message: 'セッションを破棄しました' }));
  },
};

loadEnv();
const [cmd, ...args] = process.argv.slice(2);
if (!cmd || !(cmd in commands)) {
  fail(`使い方: lolipop.mjs <${Object.keys(commands).join('|')}> [args]`);
}

if (cmd === 'logout') {
  await commands.logout();
} else {
  const { browser, page } = await newBrowser();
  try {
    await commands[cmd]({ page }, ...args);
  } catch (e) {
    const dbg = await saveDebug(page, `error-${cmd}`).catch(() => null);
    fail(e.message, { debug: dbg });
  } finally {
    await browser.close();
  }
}
