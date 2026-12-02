<p align="right">
  <b>🇰🇷 한국어</b> | <a href="./README.en.md">🇺🇸 English</a> | <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

# JLPT MASTER — JLPT N1~N5 실전 문제 풀이 & 스마트 오답노트

> **JLPT N1~N5 어휘·한자(7,661문항), 전 급수 문법(5,016문항), 독해, 실전 모의고사를 브라우저에서 즉시 학습하고, Anki SM-2 망각곡선 복습 · 자동 오답노트 · 멀티 디바이스 클라우드 동기화까지 제공하는 Zero-Build PWA 웹 애플리케이션**

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-2ea44f?logo=githubpages&logoColor=white)](https://chanchan9741-hash.github.io/JLPT/)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?logo=css3&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla_ES6%2B-F7DF1E?logo=javascript&logoColor=111)
![Firebase](https://img.shields.io/badge/Sync-Firebase_Firestore-FFCA28?logo=firebase&logoColor=111)
![Node.js](https://img.shields.io/badge/Local_Sync-Node.js_Zero--Dep-339933?logo=nodedotjs&logoColor=white)

**라이브 데모 바로가기:** https://chanchan9741-hash.github.io/JLPT/

---

## 1. 프로젝트 개요 및 설계 포인트

- **Zero-Install · Zero-Build 실행:** 번들러나 별도 런타임 설치 없이 `index.html`을 열거나 GitHub Pages에 접속해 바로 학습할 수 있으며, PWA(`manifest.json`)를 지원합니다.
- **오답 중심 장기 기억 설계:** 틀린 문제를 자동 수집해 Anki SM-2 분산 반복 스케줄에 즉시 편입시키고, 학습 기록을 로컬(`localStorage`)과 클라우드(`Firestore` / 로컬 Node 동기화 서버)에 안전하게 백업합니다.
- **Firestore 1MiB 문서 한도 자동 청킹 처리:** `js/firebase-sync.js`에서 단일 문서 상한(`820KB`) 초과 시 `240,000자` 단위로 오버플로우 문서를 자동 분할 저장·병합하여 대량 학습 이력 유실 없이 동기화합니다.

---

## 2. 아키텍처

```mermaid
flowchart LR
    UI["브라우저 PWA UI (quiz · grammar · reading · mock)"] --> Engine["학습 엔진 (app.js · SM-2 SRS · 오답노트)"]
    Engine --> Data["내장 문제 데이터 (data/n1~n5 · grammar · reading)"]
    Engine --> Local["LocalStorage (오프라인 즉시 보존)"]
    Engine -->|"820KB 초과 시 자동 청킹"| Firebase["Firebase Auth + Cloud Firestore (js/firebase-sync.js)"]
    Engine -->|"로컬 실행 모드"| NodeSync["Node.js Zero-Dep 서버 (server.js -> Markdown/JSON)"]
```

---

## 3. 핵심 기능

1. **실전 퀴즈 & 영역별 학습 (총 12,600+ 문항 데이터)**
   - **어휘·한자(7,661문항):** N1 `2,020` · N2 `1,742` · N3 `1,621` · N4 `1,661` · N5 `617`
   - **문법(`data/grammar.js`):** 전 급수 `5,016`문항 전용 풀이 엔진(`js/grammar.js`)
   - **독해(`js/reading.js`) & 모의시험(`js/mock.js`):** 지문/문제 2단 레이아웃, 실전 타이머·OMR 채점
   - 후리가나(루비) ON/OFF(`F` 키), 오디오 피드백, 3가지 풀이 모드(즉시 풀기 / 안키 빈도 반복 / 모의시험)
2. **Anki SM-2 망각곡선 복습**
   - `Again(1)` / `Hard(2)` / `Good(3)` / `Easy(4)` 4단계 난이도 평가 기반 분산 반복 스케줄링
   - 플래시카드(`Space` 뒤집기) 모드 및 실전 4지선다 복습 모드 동시 지원
3. **자동 오답노트 & 외부 오답 연동**
   - 오답 발생 시 자동 등록 및 재정답 시 **정복 완료** 승급
   - A4 PDF 인쇄 보고서, UTF-8 BOM CSV 엑셀 내보내기, **Nihonez 북마클릿** 1초 오답 가져오기 지원
4. **멀티 디바이스 동기화**
   - Google 로그인 기반 **Firebase Firestore** 실시간 클라우드 동기화
   - Node.js 내장 모듈만으로 구동되는 **`server.js` 로컬 동기화 서버** 및 Google Apps Script(`구글드라이브_오답노트_자동동기화_GAS.js`) 연동 지원

---

## 4. 핵심 문제 해결 경험 (STAR)

### 사례 1. Cloud Firestore 1MiB 문서 한도 대응을 위한 `820KB` 자동 청킹 동기화
- **S (Situation · 상황):** N1~N5 기출 `7,661`문항 및 문법 `5,016`문항의 풀이 이력·오답노트·Anki SM-2 스케줄 데이터가 누적되면서, 별도 유료 백엔드 서버 없이 사용하던 Cloud Firestore의 단일 문서 용량 상한(`1,048,576 bytes / 1 MiB`)을 초과해 클라우드 동기화가 실패할 위험이 있었습니다.
- **T (Task · 과제):** GitHub Pages 정적 웹앱(Zero-Backend) 구조를 유지하면서도, 학습 데이터가 커져도 유실 없이 여러 기기(PC·모바일) 간 실시간 동기화를 보장해야 했습니다.
- **A (Action · 행동):**
  - [js/firebase-sync.js](js/firebase-sync.js)에 안전 마진 `MAX_SINGLE_DOC_BYTES = 820000`을 두고, 직렬화 데이터가 이를 초과하면 `CHUNK_STRING_SIZE = 240000` 단위로 오버플로우 청크 문서로 자동 분할 저장하고 로드 시 병합·복원하는 청킹 동기화 로직을 구현했습니다.
  - 클라우드 계정을 쓰지 않는 오프라인/로컬 환경도 지원하기 위해 `localStorage` 즉시 저장 및 외부 npm 의존성 없는 Node.js 로컬 동기화 서버([server.js](server.js))·Google Apps Script 연동을 함께 구축했습니다.
- **R (Result · 결과):** GitHub Pages([라이브 데모](https://chanchan9741-hash.github.io/JLPT/)) 정적 호스팅 환경만으로 Google Auth 기반 멀티 디바이스 동기화와 대용량 학습 이력 안전 저장 구조를 확립했습니다.

### 사례 2. 오답 기반 Anki SM-2 장기 기억 파이프라인 & 외부 오답 1초 연동
- **S (Situation · 상황):** 일반적인 문제 풀이 앱은 1회성 채점으로 끝나 망각이 빠르고, 외부 JLPT 복습 사이트에서 틀린 문제를 따로 엑셀·노트에 옮겨 적는 수작업이 번거로워 지속적인 복습이 어려웠습니다.
- **T (Task · 과제):** 문제 풀이 중 발생한 오답과 외부 사이트 오답을 **자동 수집 → Anki SM-2 망각곡선 복습 → 정복(마스터) 상태 관리 → 리포트 내보내기**까지 단일 브라우저 워크플로우로 통합해야 했습니다.
- **A (Action · 행동):**
  - [js/app.js](js/app.js)에서 오답 선택 순간 오답노트와 Anki SM-2 4단계 평가 덱(`Again/Hard/Good/Easy`)에 즉시 등록하고, 재정답 시 정복 완료 상태로 자동 승급하도록 구현했습니다.
  - Nihonez 오답 페이지에서 원클릭으로 가져오는 북마클릿·클립보드 자동 파싱·파일 드래그&드롭 모달을 구현하고, A4 PDF 인쇄 및 한글/일본어 깨짐 방지 UTF-8 BOM `.csv` 내보내기를 지원했습니다.
- **R (Result · 결과):** 별도 설치 없이 `index.html`만으로 12,600+문항 풀이, 오답 자동 적재·분산 반복 복습, 외부 오답 통합 및 CSV/PDF 출력까지 한 화면에서 끊김 없이 완결되는 학습 시스템을 완성했습니다.

---

## 5. 실행 방법

### 방법 1) 웹에서 바로 사용하기 (GitHub Pages)
- https://chanchan9741-hash.github.io/JLPT/ 접속

### 방법 2) 오프라인 로컬 실행
```bash
git clone https://github.com/chanchan9741-hash/JLPT.git
cd JLPT
# 브라우저에서 index.html 직접 열기
```

### 방법 3) 로컬 실시간 동기화 서버 실행 (Node.js · 외부 패키지 설치 불필요)
```bash
node server.js
# 또는 Windows: 동기화_학습기_실행.bat 실행
```
- 같은 Wi-Fi의 모바일 기기에서도 PC IP(`http://<PC_IP>:3000`)로 접속해 `jlpt_sync_data.json` / `오답노트_자동동기화.md` 동기화가 가능합니다.

---

## 6. 주요 키보드 단축키

| 키 | 실전 퀴즈 | Anki 복습 |
| :---: | :--- | :--- |
| `1` ~ `4` | 보기 1~4 선택 | 난이도 평가 (`Again` / `Hard` / `Good` / `Easy`) |
| `Space` / `Enter` | 다음 문제 이동 | 카드 뒤집기 (정답·해설 확인) |
| `P` / `N` | 이전 / 다음 문제 | - |
| `F` / `T` / `B` | 후리가나 / 한글 해석 / 북마크 토글 | 후리가나 / 한글 해석 / 북마크 토글 |

---

## 7. 디렉터리 구조

```text
JLPT/
├── index.html                               # 메인 PWA 엔트리 페이지
├── manifest.json                            # PWA 웹 앱 매니페스트
├── server.js                                # Zero-Dep Node.js 로컬·파일 동기화 서버
├── 구글드라이브_오답노트_자동동기화_GAS.js      # Google Apps Script 연동 스크립트
├── 동기화_학습기_실행.bat                      # Windows 원클릭 실행 스크립트
├── README_사용방법.md                        # 상세 사용자 매뉴얼
├── css/
│   ├── style.css                            # 메인 UI & 다크모드 스타일
│   ├── grammar.css                          # 문법 학습 전용 스타일
│   ├── reading.css                          # 독해 2단 레이아웃 스타일
│   └── mock.css                             # 모의시험 & OMR 스타일
├── js/
│   ├── app.js                               # 퀴즈 엔진, SM-2, 오답노트 코어
│   ├── firebase-sync.js                     # Google Auth + Firestore 청킹 동기화
│   ├── grammar.js                           # 문법 풀이 엔진
│   ├── reading.js                           # 독해 풀이 엔진
│   └── mock.js                              # 모의시험 & OMR 채점 엔진
└── data/
    ├── n1.js ~ n5.js                        # N1~N5 어휘/한자 7,661문항 데이터
    ├── grammar.js                           # 문법 5,016문항 데이터
    ├── reading.js                           # 독해 지문 데이터
    └── sync_init.js                         # 초기 동기화 데이터
```

- 자세한 기능 사용법은 [README_사용방법.md](README_사용방법.md)에서 확인할 수 있습니다.
