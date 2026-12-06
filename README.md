# SLOT QUEST

目押しで戦い、集め、育てる、モンスター収集RPG（ブラウザゲーム）。

| フォルダ・ファイル | 内容 |
|---|---|
| `public/` | ゲーム本体（Netlify がこのフォルダをそのまま公開します） |
| `public/index.html` | ゲーム（1ファイル） |
| `public/config.js` | 設定。GAS の URL をここに貼ります |
| `public/sw.js`, `manifest.webmanifest`, `icons/` | ホーム画面追加・オフライン起動（PWA） |
| `gas/Code.gs` | クラウド保存用の API（Google Apps Script） |
| `docs/DEPLOY.md` | 公開の手順書（まずこれを読む） |
| `docs/SLOT_QUEST_統合企画書_v2.0.docx` | 企画書 |
| `netlify.toml` | Netlify 設定 |

## 現在のバージョン
0.3.1（MVP 試作：目押しエンジン・戦闘・編成・捕獲・卵・ダンジョン・チュートリアル・クラウド保存）

## 開発メモ
- ゲームは現在 1 ファイル（HTML+JavaScript）です。機能が安定したら、企画書 第27〜28章の構成（TypeScript・コアの共有・テスト）に分割します。
- 手触りの数値は、ゲーム内の「設定・手触りの数値調整」から変更できます（端末に保存）。
