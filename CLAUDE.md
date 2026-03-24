# crev — 코드 검토/개선 CLI

Anvil 오케스트레이터의 프로세스를 활용한 코드 리뷰 시스템.
코드베이스를 분해하고 fresh context에서 전문 에이전트가 리뷰한다.

## 프로젝트 구조

```
src/
├── cli.ts              # CLI 진입점 (commander.js)
├── reviewer.ts         # 메인 오케스트레이터
├── core/               # 핵심 엔진 (상태머신, 스캐너, 분해기, 리뷰 실행기, 수정기, 검증기, 리포터, 루프)
├── forge-bridge/       # forge 연동 (에이전트 라우터, 규칙 로더)
├── prompt/             # 프롬프트 빌더 + 템플릿
├── safety/             # 안전장치 (stuck 감지, 예산 관리)
├── config/             # 설정 시스템 (Zod 스키마)
└── utils/              # 유틸리티 (logger, claude-runner, file-collector 등)
```

## 빌드 & 테스트

```bash
npm install
npm run build          # TypeScript 컴파일
npm run test           # Vitest 테스트
npm run lint           # 타입 체크
```

## 기본 사용법

```bash
# 특정 프로젝트 초기화 및 리뷰
crev init -p ~/Projects/my-project
crev review -p ~/Projects/my-project

# 변경된 파일만 리뷰 (PR 리뷰)
crev review -p ~/Projects/my-project --mode diff --diff-base main

# 보안 카테고리만 집중 리뷰
crev review -p ~/Projects/my-project --mode category --categories security

# 이슈 자동 수정 포함
crev review -p ~/Projects/my-project --fix

# 중단된 리뷰 재개
crev resume -p ~/Projects/my-project

# 리포트만 재생성
crev report -p ~/Projects/my-project
```

## 핵심 원칙

- **불변성**: 객체 직접 변경 금지, spread로 새 객체 생성
- **함수 50줄 이하**: 넘으면 분리
- **파일 800줄 이하**: 넘으면 모듈 분리
- **에러 처리 필수**: try-catch + 사용자 친화적 메시지
- **시스템 경계에서 검증**: Zod 스키마로 외부 입력 검증

## 의존성

- 외부 의존: commander, yaml, zod (최소)
- claude-forge: ~/.claude/ 에서 읽기 전용 참조 (설치 필요)
- Claude Code CLI: 시스템에 설치되어 있어야 함
