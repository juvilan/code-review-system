{{SYSTEM_PROMPT}}

{{AGENT_PERSONA}}

---

## 품질 규칙

{{RULES}}

---

## 리뷰 태스크

{{UNIT_PLAN}}

## 리뷰 카테고리

{{CATEGORY}}

## 프로젝트 경로

{{PROJECT_PATH}}

## 리뷰 대상 파일

{{FILE_CONTENTS}}

---

위 파일들을 **{{CATEGORY}}** 관점에서 철저히 검토하라.

발견한 이슈는 반드시 아래 형식으로 출력하라:

```
[FINDING]
file: 파일 경로
line: 라인 번호 (알 수 있는 경우)
severity: critical|high|medium|low|info
category: {{CATEGORY}}
message: 이슈 설명
suggestion: 수정 제안
fixable: true|false
```

이슈가 없으면 "이슈 없음"이라고 명시하라. 한국어로 답하라.
