---
name: lolipop
description: >
  ロリポップ！レンタルサーバー(Lolipop! by GMOペパボ)のユーザー専用ページをブラウザ自動化で操作するスキル。
  ロリポップには公開APIが無いため、管理画面の確認・操作はすべてこのスキル経由で行うこと。
  「ロリポップ」「lolipop」「レンタルサーバーの設定」「契約情報」「egoism.jp」などが話題に出たら、
  契約状況の確認・独自ドメイン設定・サーバー情報の取得など、閲覧だけのタスクでも必ずこのスキルを使う。
---

# Lolipop! レンタルサーバー操作スキル

ロリポップ！ユーザー専用ページ (https://user.lolipop.jp/) をPlaywright(Chromium)で操作する。
公開APIが存在しないため、ブラウザ自動化が唯一のプログラマブルな手段。

## セットアップ(初回のみ)

```bash
npm install          # playwright本体とChromiumが入る(postinstall)
cp .env.example .env # ログイン情報を記入
```

`.env` に `LOLIPOP_ACCOUNT`(ロリポップ!ドメイン or 独自ドメイン)と `LOLIPOP_PASSWORD` を設定する。
認証情報をスクリプトやコミットに含めないこと。

## コマンド

すべてリポジトリルートで実行する。出力はJSON(stdout)。

```bash
node scripts/lolipop.mjs login          # ログインしてセッションをローカル保存
node scripts/lolipop.mjs status        # 契約情報(プラン・アカウント・期限)を取得
node scripts/lolipop.mjs domains      # 独自ドメイン設定の一覧(ドメイン+公開フォルダ)
node scripts/lolipop.mjs subdomains  # サブドメイン設定の一覧

# サブドメイン追加(公開フォルダ紐付け込み。フォルダが無ければサーバー上に自動作成される)
node scripts/lolipop.mjs subdomain-add <サブドメイン名> <公開フォルダ> [親ドメイン]
# 例: subdomain-add newclient newclient   → newclient.studio-benjamin.jp が /newclient に紐付く

# サブドメイン解除(削除)。破壊的操作なので実行前に必ずユーザーの明示的な了承を得ること
node scripts/lolipop.mjs subdomain-remove <サブドメイン名>
node scripts/lolipop.mjs ssl          # 独自SSLの設定状況(保護済み/未保護)
node scripts/lolipop.mjs verify <url> # 本人確認メールの認証URLを開く(下記参照)
node scripts/lolipop.mjs dump <path>  # 任意の管理ページのテキスト/リンク/フォームを出力
node scripts/lolipop.mjs logout       # 保存セッションを破棄
```

- セッション(Cookie)は `~/.config/lolipop-skill/state.json` に保存され再利用される。
  ログインは毎回不要。`status` 等はセッション切れ時に自動で再ログインする。
- 失敗時は `debug/` にスクリーンショットとHTMLが保存される。原因調査はまずそこを見る。

## 未知のページを操作するとき

管理画面の全ページがコマンド化されているわけではない。未対応の操作は:

1. `dump /` でトップページのリンク一覧から目的ページのパスを探す
2. `dump <path>` で対象ページの構造(テキスト・フォームのname属性)を確認する
3. 必要なら `scripts/lolipop.mjs` に新コマンドを追加する(既存コマンドの実装パターンに従う)

DOM構造はロリポップ側の改修で変わりうる。セレクタが壊れたら `dump` と `debug/` の
スクリーンショットで現状を確認してから修正する。

## 新しい環境からの初回ログイン(本人確認)

新しいIP/環境からログインすると、登録メールアドレス宛に本人確認メールが送られ、
認証URL(**発行から5分で失効**)へのアクセスが求められる。手順:

1. `login` を実行(本人確認メールが送信される)
2. ユーザーに認証URLを共有してもらい、**すぐに** `verify <URL>` を実行する
3. `dump` や再 `login` を挟まないこと — 再ログインすると新トークンが発行され、手元のURLが無効化される

## 注意

- 契約変更・解約・支払いなど不可逆な操作は、実行前に必ずユーザーに確認する
- 2段階認証が有効な場合、初回ログインは `LOLIPOP_HEADED=1 node scripts/lolipop.mjs login` で
  ブラウザを表示して手動介入する
