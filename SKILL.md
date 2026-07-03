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
node scripts/lolipop.mjs login        # ログインしてセッションをローカル保存
node scripts/lolipop.mjs status      # 契約情報(プラン・アカウント・期限)を取得
node scripts/lolipop.mjs dump <path> # 任意の管理ページのテキスト/リンク/フォームを出力
node scripts/lolipop.mjs logout      # 保存セッションを破棄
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

## 注意

- 契約変更・解約・支払いなど不可逆な操作は、実行前に必ずユーザーに確認する
- 2段階認証が有効な場合、初回ログインは `LOLIPOP_HEADED=1 node scripts/lolipop.mjs login` で
  ブラウザを表示して手動介入する
