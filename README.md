# obsidian-opener

HTTPSのリンクから `obsidian://open` に302リダイレクトする Cloudflare Worker。
[swfz/kusa-image](https://github.com/swfz/kusa-image) と同じ `cf` CLI、Vite、D1の構成で、Deno Deploy版を置き換えます。

## 使い方

`redirect` にURLエンコードしたObsidian URIを指定します。移行先の公開ドメインは `cloudflare.config.ts` の `obsidian-opener.swfz.dev` です。

```text
https://obsidian-opener.swfz.dev/?redirect=obsidian%3A%2F%2Fopen%3Fvault%3Dnotes%26file%3Dhello
```

- `obsidian://open` で、`vault` と `file` の両パラメータがある場合は `302` と `Location` を返します。
- `redirect` がない、不正なURL、別スキーム・ホスト、必要パラメータの欠落は `400` です。
- パスやHTTPメソッドによる制限はありません。空の `vault` / `file` は既存仕様どおり許可します。
- 外側の `redirect` のみをデコードし、Obsidian URI内の日本語・空白・パスのエンコードを維持します。

## 開発と検証

Node.js（`.node-version`）とpnpmを使用します。依存バージョンと7日間の公開待機期間は `kusa-image` に合わせています。

```sh
pnpm install --frozen-lockfile
pnpm db:migrate:local
pnpm dev                  # http://localhost:8002
```

開発モードのD1にはローカル専用IDを使うため、Cloudflareへのログインや本番DBの作成は不要です。データは `.cloudflare/state` に保存されます。

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test                 # Workers実行環境での単体・結合テスト、D1、Cron
pnpm test:e2e             # 開発サーバーを自動起動し、実HTTPで302/400を検証
pnpm build
```

GitHub Actionsでも同じチェックを実行します。E2EはローカルDBにテスト用アクセスログを追加します。

## 初回デプロイと切り替え

1. `cf auth login`、または `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` で対象アカウントを指定します。
2. `pnpm exec cf d1 list` で同名のDBがないか確認し、なければ `pnpm exec cf d1 create --name obsidian-opener` で作成します。
3. 作成済み本番DBのIDは `cloudflare.config.ts` に設定済みです。開発用IDは開発時だけ使います。

4. `pnpm exec cf d1 migrations apply 31517888-f5ea-497f-8f41-f7182f0d9f9f` でテーブルを作成します。
5. `cloudflare.config.ts` のカスタムドメインを確認し、`pnpm cf:deploy` で公開します。
6. 新URLに対して以下を実行し、302と `Location: obsidian://open?vault=notes&file=hello` を確認します。`curl` に `-L` は付けません。

   ```sh
   curl -i --get 'https://obsidian-opener.swfz.dev/' \
     --data-urlencode 'redirect=obsidian://open?vault=notes&file=hello'
   curl -i 'https://obsidian-opener.swfz.dev/' # 400
   ```

7. 呼び出し元のリンクのホストを新ドメインに切り替えます。Deno DeployのURLは自動では切り替わりません。移行確認が終わるまで旧サービスを保持します。

以後のデプロイは `pnpm cf:deploy`。スキーマを変更する場合は先にD1マイグレーションを適用します。
ロールバック時は呼び出し元を旧URLに戻します。

## アクセスログ

専用D1の `logs(id TEXT, ts INTEGER, value TEXT)` に保存します。`value` はJSON、`ts` はUNIX秒、`id` はUUIDです。
既存の `method`、`url`、`redirect`、`bodyUsed`、`ts`、`headers` に応答の `status` を追加しています。
URLには `redirect` の値（vault名・ファイル名を含む）が記録されます。

- `kusa-image` と同じく、認証・Cookie・クライアントIP関連のヘッダーを除外します。本文は読み取り・保存しません。
- `waitUntil` で保存し、D1障害時もリダイレクトを返します。保存失敗はWorkersのコンソールに記録します。
- 毎日03:00 UTC（12:00 JST）のCronで90日より古いログを削除します。Deno KVのTTLと異なり、通常の削除タイミングは最大約1日遅れます。Cron失敗時は次の成功まで残ります。
- 旧Deno KVのログを移動・削除する処理は含みません。

1ヶ月分のログをBigQuery用のJSON Lines(`id:STRING, ts:TIMESTAMP, value:JSON`)で書き出せます。[cloudflare-import-dataform](https://github.com/swfz/cloudflare-import-dataform) が定期的に実行してBigQueryに取り込みます。

```sh
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... D1_DATABASE_ID=... pnpm export:logs 2027 1 > 2027-01.jsonl
```

Cloudflare公式の [D1ローカル開発](https://developers.cloudflare.com/d1/best-practices/local-development/) と [WorkersのVitest連携](https://developers.cloudflare.com/workers/testing/vitest-integration/) を参照。
