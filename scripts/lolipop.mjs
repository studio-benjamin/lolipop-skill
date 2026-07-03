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

// ドメイン/サブドメイン設定ページのテーブルから {domain, folder} を抽出。
// テーブルが入れ子構造のため行が二重に取れる。ドメイン名でユニーク化する
async function extractDomainRows(page, key) {
  const rows = await page.$$eval('table tr', (rows) =>
    rows
      .map((r) => [...r.querySelectorAll('td, th')].map((c) => c.innerText.trim()))
      .filter((r) => r.some((c) => /^https?:\/\//.test(c)))
  );
  const seen = new Set();
  return rows
    .map((r) => {
      const i = r.findIndex((c) => /^https?:\/\//.test(c));
      return { [key]: r[i].replace(/^https?:\/\/|\/$/g, ''), folder: r[i + 1] ?? null };
    })
    .filter((d) => !seen.has(d[key]) && seen.add(d[key]));
}

// ページの可視テキストを整形して返す(ナビゲーション直後の競合はリトライ)
async function pageText(page) {
  for (let i = 0; ; i++) {
    try {
      return (await page.evaluate(() => document.body.innerText)).replace(/\n{3,}/g, '\n\n').trim();
    } catch (e) {
      if (i >= 3) throw e;
      await page.waitForTimeout(1000);
    }
  }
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

  // 独自ドメイン設定 (?mode=domain) の一覧
  async domains({ page }) {
    await ensureLoggedIn(page);
    await page.goto(BASE + '/?mode=domain', { waitUntil: 'domcontentloaded' });
    const domains = await extractDomainRows(page, 'domain');
    console.log(JSON.stringify({ ok: true, count: domains.length, domains }, null, 2));
  },

  // サブドメイン設定 (?mode=subdomain) の一覧
  async subdomains({ page }) {
    await ensureLoggedIn(page);
    await page.goto(BASE + '/?mode=subdomain', { waitUntil: 'domcontentloaded' });
    const subdomains = await extractDomainRows(page, 'subdomain');
    console.log(JSON.stringify({ ok: true, count: subdomains.length, subdomains }, null, 2));
  },

  // サブドメイン追加 + 公開フォルダ紐付け
  // 使い方: subdomain-add <サブドメイン名> <公開フォルダ> [親ドメイン]
  // フォルダがサーバー上に無い場合は自動作成される(ロリポップの仕様)
  async 'subdomain-add'({ page }, name, folder, parent) {
    if (!name || !folder) fail('使い方: lolipop.mjs subdomain-add <サブドメイン名> <公開フォルダ> [親ドメイン]');
    page.on('dialog', (d) => d.accept());
    await ensureLoggedIn(page);
    await page.goto(BASE + '/?mode=subdomain', { waitUntil: 'domcontentloaded' });
    await page.click('#set-domain'); // 新規作成
    await page.waitForLoadState('domcontentloaded');

    await page.fill('input[name="subdomain"]', name);
    if (parent) {
      await page.selectOption('select[name="domain"]', parent);
    } else {
      // 親ドメイン未指定なら選択肢が1つだけの場合それを選ぶ
      const opts = (
        await page.$$eval('select[name="domain"] option', (os) => os.map((o) => o.value))
      ).filter(Boolean);
      if (opts.length !== 1) fail(`親ドメインを指定してください。候補: ${opts.join(', ')}`);
      await page.selectOption('select[name="domain"]', opts[0]);
      parent = opts[0];
    }
    await page.fill('input[name="path"]', folder);
    await page.click('a[href="javascript:checkDomain();"]'); // 作成 → インライン確認表示

    const confirmBtn = page.locator('a[href*="registerDomain"]');
    await confirmBtn.waitFor({ timeout: 10000 });
    await confirmBtn.click(); // 設定 (JSダイアログは自動accept)
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(2000);

    const text = await pageText(page);
    const fqdn = `${name}.${parent}`;
    const ok = text.includes('完了しました');
    const message =
      text.match(/[^\n]*完了しました[^\n]*/)?.[0] ??
      text.match(/[^\n]*(できません|失敗|不正)[^\n]*/)?.[0] ??
      null;
    console.log(JSON.stringify({ ok, subdomain: fqdn, folder, message }, null, 2));
    if (!ok) {
      await saveDebug(page, 'subdomain-add');
      process.exit(1);
    }
  },

  // サブドメイン解除(削除)。対象はサブドメイン名で完全一致指定
  async 'subdomain-remove'({ page }, name) {
    if (!name) fail('使い方: lolipop.mjs subdomain-remove <サブドメイン名またはFQDN>');
    page.on('dialog', (d) => d.accept());
    await ensureLoggedIn(page);
    await page.goto(BASE + '/?mode=subdomain', { waitUntil: 'domcontentloaded' });

    // 対象行のチェックボックスを特定(行内にFQDNを含み、subdomains[...]のcheckboxを持つ行)
    const target = await page.evaluate((name) => {
      const rows = [...document.querySelectorAll('table tr')];
      const hits = rows.filter((r) => {
        const link = r.querySelector('td a[href^="http"]');
        if (!link) return false;
        const host = link.textContent.trim().replace(/^https?:\/\/|\/$/g, '');
        return host === name || host.split('.')[0] === name;
      });
      const boxes = [...new Set(hits.map((r) => r.querySelector('input[name^="subdomains["]')?.name).filter(Boolean))];
      return boxes;
    }, name);

    if (target.length === 0) fail(`サブドメイン "${name}" が見つかりません`);
    if (target.length > 1) fail(`"${name}" に複数マッチしました。FQDNで指定してください`);

    await page.check(`input[name="${target[0].replace(/([\[\]])/g, '\\$1')}"]`);
    await page.click('#remove-domain'); // サブドメイン解除
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(1500);

    const text = await pageText(page);
    // 成功時は「以下のサブドメインの削除が完了しました。」画面になる
    const ok = text.includes('完了しました');
    const message =
      text.match(/[^\n]*完了しました[^\n]*/)?.[0] ??
      text.match(/[^\n]*(できません|失敗|不正)[^\n]*/)?.[0] ??
      null;
    console.log(JSON.stringify({ ok, removed: name, message }, null, 2));
    if (!ok) {
      await saveDebug(page, 'subdomain-remove');
      process.exit(1);
    }
  },

  // 独自SSL (?mode=ssl) の設定状況
  // リストは .ssl-block__domain スパンに非同期でステータスが載る
  async ssl({ page }) {
    await ensureLoggedIn(page);
    await page.goto(BASE + '/?mode=ssl', { waitUntil: 'domcontentloaded' });
    // 「さらに読み込む」を全展開
    for (let i = 0; i < 30; i++) {
      const more = page.locator('text=さらに読み込む').first();
      if (!(await more.isVisible().catch(() => false))) break;
      await more.click().catch(() => {});
      await page.waitForTimeout(600);
    }
    // 非同期のステータス読み込み完了を待つ
    await page
      .waitForFunction(() => document.querySelectorAll('.ssl-block__domain--loading').length === 0, {
        timeout: 20000,
      })
      .catch(() => {});
    const items = await page.$$eval('.ssl-block__domain', (spans) =>
      spans.map((s) => {
        const domain = (s.querySelector('a')?.textContent ?? s.innerText.split('\n')[0]).trim();
        const status = s.innerText.replaceAll(domain, '').replace(/\s+/g, ' ').trim();
        return { domain, protected: !/設定できません|SSL化されていません/.test(status), status };
      })
    );
    const seen = new Set();
    const ssl = items.filter((i) => !seen.has(i.domain) && seen.add(i.domain));
    console.log(JSON.stringify({ ok: true, count: ssl.length, ssl }, null, 2));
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
