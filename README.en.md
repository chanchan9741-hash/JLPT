<p align="right">
  <a href="./README.md">🇰🇷 한국어</a> | <b>🇺🇸 English</b> | <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

# JLPT MASTER — JLPT N1–N5 Practice & Anki SM-2 Mistake Notebook

> **A zero-build PWA web application for practicing 7,661 JLPT N1–N5 vocabulary/kanji items, 5,016 grammar items, reading comprehension, and timed OMR mock exams — backed by Anki SM-2 spaced repetition, automatic mistake collection, and 820KB-chunked Cloud Firestore sync.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-2ea44f?logo=githubpages&logoColor=white)](https://chanchan9741-hash.github.io/JLPT/)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla_ES6%2B-F7DF1E?logo=javascript&logoColor=111)
![Firebase](https://img.shields.io/badge/Sync-Firebase_Firestore-FFCA28?logo=firebase&logoColor=111)
![Node.js](https://img.shields.io/badge/Local_Sync-Node.js_Zero--Dep-339933?logo=nodedotjs&logoColor=white)

**Live Demo:** https://chanchan9741-hash.github.io/JLPT/

---

## 1. Overview & Architecture

```mermaid
flowchart LR
    UI["Browser PWA UI (quiz · grammar · reading · mock)"] --> Engine["Study Engine (app.js · SM-2 SRS · Mistake Notebook)"]
    Engine --> Data["Built-in Question Banks (data/n1~n5 · grammar · reading)"]
    Engine --> Local["LocalStorage (Offline Persistence)"]
    Engine -->|"Auto-chunking above 820KB"| Firebase["Firebase Auth + Cloud Firestore (js/firebase-sync.js)"]
    Engine -->|"Local Sync Mode"| NodeSync["Zero-Dep Node.js Server (server.js -> Markdown/JSON)"]
```

- **Zero-Install & Zero-Build:** Open `index.html` locally or launch via GitHub Pages with PWA (`manifest.json`) support.
- **12,600+ Built-in Items:** Vocabulary/Kanji `7,661` (`N1: 2,020`, `N2: 1,742`, `N3: 1,621`, `N4: 1,661`, `N5: 617`) + Grammar `5,016` (`data/grammar.js`) + Reading (`reading.js`) + Timed OMR Mock Exams (`mock.js`).
- **Smart Mistake & Anki SM-2 Workflow:** Automatically enrolls missed questions into an SM-2 4-step review deck (`Again/Hard/Good/Easy`), tracks mastery status, supports one-click external import (Nihonez bookmarklet / clipboard / drag-and-drop), and exports A4 PDF or UTF-8 BOM `.csv`.

---

## 2. Problem Solving Highlights (STAR)

### Case 1. Bypassing the Cloud Firestore 1 MiB Document Limit via 820KB Auto-Chunking
- **S (Situation):** As users accumulate study logs, mistake notebooks, and SM-2 schedules across 12,600+ questions, serialized JSON payloads risk exceeding Cloud Firestore's `1,048,576 bytes (1 MiB)` single-document limit in a serverless GitHub Pages app.
- **T (Task):** Guarantee lossless multi-device cloud sync on static GitHub Pages hosting without introducing a paid backend database.
- **A (Action):** Implemented automatic overflow splitting and reassembly in [js/firebase-sync.js](js/firebase-sync.js) using a `MAX_SINGLE_DOC_BYTES = 820000` threshold and `240,000`-character overflow chunks, paired with offline `localStorage` persistence and a zero-dependency Node.js local sync server ([server.js](server.js)).
- **R (Result):** Enabled reliable cross-device synchronization on static GitHub Pages (`https://chanchan9741-hash.github.io/JLPT/`) even with large accumulated study histories.

### Case 2. Closing the Mistake-to-Mastery Loop with Anki SM-2 & 1-Click External Import
- **S (Situation):** Conventional quiz apps stop at one-off grading, and manually copying wrong answers from external JLPT practice sites creates friction that breaks review habits.
- **T (Task):** Connect wrong answers—both internal and external—into an automated spaced repetition and reporting pipeline inside one zero-install web app.
- **A (Action):** Built immediate mistake capture and SM-2 scheduling in [js/app.js](js/app.js) with automatic mastery promotion upon correct re-attempts, Nihonez one-click bookmarklet / clipboard / file drop import, and PDF / UTF-8 BOM CSV export.
- **R (Result):** Delivered a unified, zero-install study workflow spanning practice, external mistake consolidation, SM-2 review, and printable/spreadsheet export.

---

## 3. Running Locally & Keyboard Shortcuts

- **Web:** https://chanchan9741-hash.github.io/JLPT/
- **Offline:** Open `index.html` in Chrome/Edge.
- **Local Sync Server (Zero npm install):**
  ```bash
  node server.js
  ```
- **Shortcuts:** `1–4` answer / SM-2 rating · `Space`/`Enter` next / flip card · `F` furigana toggle · `T` Korean translation toggle · `B` bookmark.
- **Detailed Guide (Korean):** [README_사용방법.md](README_사용방법.md)

---

## 4. Directory Structure

```text
JLPT/
├── index.html / manifest.json / server.js
├── README.md / README.en.md / README.ja.md / README_사용방법.md
├── css/ (style.css, grammar.css, reading.css, mock.css)
├── js/ (app.js, firebase-sync.js, grammar.js, reading.js, mock.js)
└── data/ (n1.js ~ n5.js, grammar.js, reading.js, sync_init.js)
```
