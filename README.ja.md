<p align="right">
  <a href="./README.md">🇰🇷 한국어</a> | <a href="./README.en.md">🇺🇸 English</a> | <b>🇯🇵 日本語</b>
</p>

# JLPT MASTER — JLPT N1〜N5 実践演習＆スマート誤答ノート

> **JLPT N1〜N5の語彙・漢字（7,661問）、全級文法（5,016問）、読解、実践タイマー＆OMR模擬試験をビルド不要のPWAで提供し、Anki SM-2忘却曲線復習・自動誤答ノート・820KB自動チャンク分割によるFirestoreクラウド同期まで備えた学習Webアプリ**

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-2ea44f?logo=githubpages&logoColor=white)](https://chanchan9741-hash.github.io/JLPT/)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla_ES6%2B-F7DF1E?logo=javascript&logoColor=111)
![Firebase](https://img.shields.io/badge/Sync-Firebase_Firestore-FFCA28?logo=firebase&logoColor=111)
![Node.js](https://img.shields.io/badge/Local_Sync-Node.js_Zero--Dep-339933?logo=nodedotjs&logoColor=white)

**ライブデモ:** https://chanchan9741-hash.github.io/JLPT/

---

## 1. 概要＆アーキテクチャ

```mermaid
flowchart LR
    UI["ブラウザPWA UI (クイズ · 文法 · 読解 · 模擬試験)"] --> Engine["学習エンジン (app.js · SM-2 SRS · 誤答ノート)"]
    Engine --> Data["内蔵問題データ (data/n1~n5 · grammar · reading)"]
    Engine --> Local["LocalStorage (オフライン保存)"]
    Engine -->|"820KB超過時に自動分割"| Firebase["Firebase Auth + Cloud Firestore (js/firebase-sync.js)"]
    Engine -->|"ローカル同期モード"| NodeSync["Zero-Dep Node.jsサーバー (server.js -> Markdown/JSON)"]
```

- **Zero-Install · Zero-Build:** `index.html` を直接開くか GitHub Pages にアクセスするだけで即利用可能（PWA `manifest.json` 対応）。
- **12,600+問の内蔵問題:** 語彙・漢字 `7,661`問（N1 `2,020` / N2 `1,742` / N3 `1,621` / N4 `1,661` / N5 `617`）＋ 文法 `5,016`問（`data/grammar.js`）＋ 読解（`reading.js`）＋ 模擬試験（`mock.js`）。
- **誤答ノート＆Anki SM-2:** 誤答を自動でSM-2 4段階復習デッキへ登録し、再正答で「習得済み」へ昇格。Nihonezブックマークレット取込、A4 PDF印刷、UTF-8 BOM CSV出力に対応。

---

## 2. 問題解決事例（STAR）

### 事例 1. Cloud Firestore 1MiB制限に対する `820KB` 自動チャンキング同期
- **S (Situation · 状況):** 12,600問以上の解答履歴・誤答ノート・SM-2スケジュールが蓄積されると、サーバーレス構成で利用していた Cloud Firestore の1ドキュメント上限（`1,048,576 bytes / 1 MiB`）を超過し同期失敗する恐れがありました。
- **T (Task · 課題):** 有料バックエンドを置かずに、GitHub Pages の静的PWA環境のまま大容量学習履歴のマルチデバイス同期を保証する必要がありました。
- **A (Action · 行動):** [js/firebase-sync.js](js/firebase-sync.js) に `MAX_SINGLE_DOC_BYTES = 820000` の安全しきい値と `240,000文字` 単位のオーバーフロー自動分割・再結合処理を実装し、オフライン `localStorage` と外部依存ゼロのローカルNode同期サーバー（[server.js](server.js)）も併用構成としました。
- **R (Result · 結果):** GitHub Pages（`https://chanchan9741-hash.github.io/JLPT/`）上の静的PWA構成のみで、大容量化した学習履歴も欠損なく端末間同期できる基盤を確立しました。

### 事例 2. 誤答ベースの Anki SM-2 記憶定着＆外部誤答1秒連携パイプライン
- **S (Situation · 状況):** 単発の正誤判定だけで終わる演習や、外部サイトで間違えた問題を手動整理する手間が復習継続の障壁になっていました。
- **T (Task · 課題):** アプリ内外の誤答を自動収集し、忘却曲線スケジュール復習から習得管理・レポート出力までを単一画面で完結させる必要がありました。
- **A (Action · 行動):** [js/app.js](js/app.js) に誤答即時登録とSM-2復習スケジューリング、再正答時の習得昇格、Nihonezワンクリックブックマークレット／クリップボード／D&D取込、PDF・UTF-8 BOM CSVエクスポートを実装しました。
- **R (Result · 結果):** 演習から外部誤答統合、SM-2反復復習、出力までインストール不要の単一ブラウザ上で完結する学習ワークフローを実現しました。

---

## 3. 実行方法＆ショートカット

- **Web:** https://chanchan9741-hash.github.io/JLPT/
- **ローカル同期サーバー起動（npm install 不要）:** `node server.js`
- **ショートカット:** `1〜4` 選択肢/SM-2評価 · `Space`/`Enter` 次へ/カード反転 · `F` ふりがな切替 · `T` 韓国語訳切替 · `B` ブックマーク
- **詳細マニュアル（韓国語）:** [README_사용방법.md](README_사용방법.md)

---

## 4. ディレクトリ構成

```text
JLPT/
├── index.html / manifest.json / server.js
├── README.md / README.en.md / README.ja.md / README_사용방법.md
├── css/ (style.css, grammar.css, reading.css, mock.css)
├── js/ (app.js, firebase-sync.js, grammar.js, reading.js, mock.js)
└── data/ (n1.js ~ n5.js, grammar.js, reading.js, sync_init.js)
```
