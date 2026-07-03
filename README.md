# lolipop-skill

ロリポップ！レンタルサーバーのユーザー専用ページをブラウザ自動化(Playwright)で操作するエージェントスキル。
Claude Code / OpenClaw など、Agent Skills形式(SKILL.md)とBashをサポートするエージェントで動作する。

ロリポップには公開APIが無いため、管理画面のブラウザ自動化が唯一のプログラマブルな手段。

## インストール

```bash
npx skills add studio-benjamin/lolipop-skill
```

または手動で clone して各エージェントのskillsディレクトリに配置。

## セットアップ

```bash
npm install
cp .env.example .env  # LOLIPOP_ACCOUNT / LOLIPOP_PASSWORD を記入
node scripts/lolipop.mjs login
```

使い方の詳細は [SKILL.md](SKILL.md) を参照。

## セキュリティ

- 認証情報は `.env`(gitignore済み)または環境変数でのみ扱う
- セッションCookieは `~/.config/lolipop-skill/state.json` にローカル保存
- 自分が契約するサーバーの管理自動化を想定。他者アカウントへの使用は不可
