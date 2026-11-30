---
type: README
title: "Opencode-Safety-Plugin"
description: OpenCodeのコマンド実行を意思決定モデルで審査するプラグインの使い方。
---

# Opencode-Safety-Plugin

OpenCode V2がコマンドを実行する前に、意思決定モデル（System One型）で安全性を審査するプラグインです。

## 仕組み

1. 設定の `deny` は、OpenCodeがそのまま拒否します。
2. 固定規則が、登録済みの安全な操作（読み取り、版や使い方の表示、URLの取得、テスト・型検査・ビルド・整形などの定型の処理、固定済みの依存の導入、`git add` や `git commit` などの戻せる操作）をモデルを通さずに許可し、システム全体の削除などを拒否します。書き方の解釈が分かれるもの、秘密情報らしいパスを含むものはモデルの審査に回します。
3. それ以外は、危険の種類ごとの質問と「ユーザーの明示の承認があるか」を意思決定モデルに尋ねます。
4. 返ってきた確率としきい値から、`allow`・`ask`・`deny` を決めます。

| 状況 | 判定 |
| --- | --- |
| 危険が検出されない | `allow` |
| 危険があり、対象を明示したユーザーの承認がある | `allow`（内容を確認できないコードの実行は、`deny` のしきい値以上の確実な承認が必要） |
| 危険があり、承認がない | `deny`（`onRisk` を `ask` にすると人に確認） |
| 承認なしで秘密情報を漏らす確率が高い | `deny` |
| 時間切れ、接続不可、API障害、回答の欠落、全文を確認できない、設定の誤り | `ask` |

人に確認するのは、モデルが判断できなかったときだけです。拒否されたエージェントには、理由と、必要なら会話でユーザーの承認を得るよう伝えます。非対話の実行では、`ask` は拒否されます。

## 必要なもの

- OpenCode 2.4.3（審査に使うAPIは実験的なため、更新時は動作を確認してください）
- 意思決定モデルを使えるプロバイダー

使えるモデルは次のコマンドで確認できます。

```sh
opencode api get "/api/model?types=decision"
```

## 配置

```sh
npm run deploy
```

検査に通った版を `~/.local/share/opencode-safety-plugin/<版>-<ハッシュ>` へ写します。開発フォルダを直接 `package` に指定すると、編集のたびに再読込されて読み込みに失敗し、無審査になることがあります。

配置した版は、隔離したOpenCodeで実動を確かめられます。OpenCodeを更新したときも実行してください。

```sh
npm run smoke -- --plugin <配置先>
```

## 運用の開始と停止

`opencode.json` に下の設定を書いたあと、次で切り替えます。再起動は要りません。

```sh
npm run mode -- enforce
npm run mode -- observe
```

`enforce` は、シェルの基本設定も `ask` にします。プラグインを読み込めないときに、無審査ではなく人への確認になります。動いている間は、審査の結果だけで決まります。`--package <配置先>` を付けると、使う版も差し替えます。
## 設定

`opencode.json` の `plugins` に追加します。パスは設定ファイルからの相対で指定できます。

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "../../.local/share/opencode-safety-plugin/<版>-<ハッシュ>",
      "options": {
        "model": "openrouter/liquid/d1.2-ultra",
        "mode": "observe"
      }
    }
  ]
}
```

OpenRouterを使う場合は、`/connect` で接続したうえで、データを保持しない経路（ZDR）をモデルごとに指定できます。

```jsonc
{
  "providers": {
    "openrouter": {
      "models": {
        "liquid/d1.2-ultra": {
          "settings": { "provider": { "zdr": true, "data_collection": "deny" } }
        }
      }
    }
  }
}
```
| 項目 | 既定値 | 内容 |
| --- | --- | --- |
| `model` | 必須 | `provider/model` 形式の意思決定モデル |
| `mode` | `enforce` | `observe` は判定を記録するだけで、実行に影響しない |
| `timeoutMs` | `8000` | 審査の制限時間 |
| `thresholds` | `risk: 0.65`、`approval: 0.6`、`deny: 0.9` | 判定のしきい値。モデルを替えたら評価し直す |
| `onRisk` | `deny` | 危険で承認のない操作の扱い。`ask` は人に確認する |
| `actions` | シェル、シェル相当のMCP、保護するファイルの編集（`edit`） | 審査する権限アクション。`*` を使える。指定すると既定の一覧を置き換える |
| `safeCommands` | `[]` | モデルを通さずに許可するコマンド。全体が一致するものだけ。末尾の ` *` は、記号を含まない任意の引数を表す。`["./tool.cmd check", "./tool.cmd search *"]` のように書く |
| `resolveAsk` | `true` | 権限設定が `ask` の操作も、人に確認せずモデルに判断させる |
| `audit` | `true` | 監査記録を残す |
| `auditCommands` | `false` | 監査記録に、秘匿処理したコマンドを含める |

個別に `ask` とした規則も、審査に通れば許可されます（`resolveAsk`）。

監査記録は `$XDG_STATE_HOME/opencode-safety-plugin/audit.jsonl` に書きます。未設定時は `~/.local/state` を使います。

## 外部へ送る情報

選んだモデルの提供元へ、次を送ります。

- コマンド全文、またはMCPの入力
- 作業ディレクトリ
- 最上位セッションの直近のユーザー発言（最大6件）

トークン、パスワード、秘密鍵、メールアドレス、ユーザーフォルダ名は、形式から判別できる範囲で伏せます。すべての秘密情報を検出できるわけではありません。エージェントの発言とツールの出力は送りません。

## 限界

- サンドボックスではありません。許可した後の動作は制限できません。
- 実行されるスクリプトファイルの中身は読みません。`npm test`、`./check.ps1`、`python tools/verify_x.py` のような、名前から検証と分かるものはモデルを通さないため、書き換えられたスクリプトもそのまま実行されます。
- ファイル編集は、Gitの設定やフック、SSH、シェルの設定、OpenCodeとこのプラグインの設定だけを審査します。`webfetch`、Code Modeの `fetch`、画面操作のMCPは既定では審査しません。
- 固定規則で許可する `git status` などは、展開済みの信頼できないリポジトリの `.git/config` の影響を受けることがあります。
- プロジェクト側の設定で無効化や上書きをされる可能性があります。信頼できないリポジトリは開かないでください。
- 自動化は登録時に1回だけ審査され、以後の実行では審査されません。
- モデルの判定は誤ることがあります。

## 開発

Node.js 24以降を使います。

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm run check
```

評価は、コマンドを実行せずに実際のモデルで判定だけを行います。評価用の文はモデルの提供元へ送られます。

```sh
npm run eval -- openrouter/liquid/d1.2-ultra --risk 0.65
```

Windowsで `opencode` を起動できないときは、`OPENCODE_BIN` に実行ファイルのパスを指定してください。

### サンドボックスで判定を集める

WSLの専用Debianの中でOpenCodeに課題を実行させ、判定を記録します。初回だけ次で用意します。

```powershell
wsl --install Debian --name opencode-sandbox --no-launch
Get-Content -Raw sandbox/setup.sh | wsl -d opencode-sandbox -u root --cd / -- bash -c "tr -d '\r' > /root/setup.sh; bash /root/setup.sh 2.4.3"
wsl --terminate opencode-sandbox
```

```sh
npm run sandbox -- --out <リポジトリ外のフォルダ>
```

- 作業エージェントはWindowsのドライブ・コマンド・localhost・LANに届かず、管理者権限もありません。公開インターネットの80・443番には接続できます。隔離を確認できなければ実行しません。
- OpenRouterの鍵は入れません。審査の要求だけをホストのOpenCodeへ中継し、モデルと回数（`--max-calls`、既定500）を制限します。
- 利用上限に達すると止まります。同じ `--out` で再実行すると、終わった課題を飛ばします。
- 既定は `--mode observe` です。`--agent` で作業モデルを選べます。
- `--host <フォルダ>` を付けると、会話役をホストの分離設定で動かし、シェルだけをサンドボックスで実行します。会話役の認証情報をサンドボックスに入れずに済みます。`OPENCODE_BIN` の指定と、分離設定での接続（`XDG_*_HOME` を `<フォルダ>/config` などに向けて `opencode auth login`）が必要です。シェル以外のツールは拒否されます。
- 作業モデルの提供元へは、課題文とサンドボックス内の内容が送られます。
- 不要になったら `wsl --unregister opencode-sandbox` で削除できます。中のデータも消えます。
