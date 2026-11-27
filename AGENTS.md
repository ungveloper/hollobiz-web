<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 홀로기업 개발 작업 규약

### 작업 시작 전 (매 작업 필수)
1. 최신 원문을 실제로 읽는다. 두 파일의 동일 main 커밋을 기준으로 한다.
   - https://github.com/ungveloper/development-architecture/blob/main/MY_DEVELOPMENT_ARCHITECTURE.md
   - https://github.com/ungveloper/development-architecture/blob/main/AI_DEVELOPMENT_INSTRUCTIONS.md
   - 로컬 작업은 `npm run architecture:sync`로 최신 문서를 확보한다. GitHub 연결 환경은 위 원문을 직접 읽어도 된다. SHA 확인만으로 원문 검토를 대체하지 않는다.
   - `docs/architecture/approved.sha`는 마지막 검토 기준이다. 차이가 있으면 두 원문을 비교하여 확정/기본/선택/보류를 구별하고 영향 범위와 필요한 수정 사항을 보고한다. 신규 기준은 검토 후 `npm run architecture:accept`로 명시적 승인한다. 승인 명령은 코드를 자동 수정하지 않는다.
   - 원문 접근이 실패하면 최신 규칙 확인 불가를 명시하고 원문을 요청한다. 과거 내용을 최신으로 주장하지 않는다.
2. 사업 전략 기준서 `docs/private/02_Brand_Business_Bible.md`, 요약 `docs/private/01_One_Page_Strategy.md`, 프로젝트 지침 `docs/private/04_Holobusiness_Project_Instructions.txt`, 이후 확정 사항 `docs/private/05_Platform_Decisions.md`를 읽는다. 연결 환경에서 로컬 비공개 파일이 보이지 않으면 프로젝트 첨부 원문을 참조하거나 제공을 요청한다. 최신 사용자의 확정 결정과 기존 가안은 구분한다.
3. 보안·데이터 무결성·접근성·실제 프레임워크 동작을 먼저 지키고, 명시 요청 범위 및 정식 아키텍처를 따른다. 정식 아키텍처와 AI 요약이 충돌하면 정식 문서 우선. 기존 기능·디자인·사용자 승인 사항을 보존한다. 사업 방향과 기술 규칙의 충돌은 근거와 대안을 보고하고 임의로 사업 결정을 바꾸지 않는다.
4. 기존 코드, 인접 기능, 공통 자산을 먼저 분석한다. 관련 코드의 규칙 내 개선만 시행하고 새로운 기술, 불필요한 의존성, 큰 구조 변경은 제안으로 분리한다.

### 현재 저장소 적용 메모
- 기존 루트 `app/` 유지. 공개 라우트는 `(page)`; 필요해지면 `(api)/api`, `(admin)`을 추가한다. 빈 역할 폴더를 만들지 않는다.
- `page.tsx`가 `_ui/<page>/<section>.tsx`를 직접 조립한다. Header/Footer는 `_components/<name>/index.tsx`. 모든 내부 TS/TSX import는 `@/` 절대 별칭을 사용한다. 대표 UI Default Export, 기타 Named Export, 타입은 `import type`.
- 실제 최상위 DOM의 의미 있는 고유 ID, 시맨틱 HTML, 서버 우선, 개인 Tailwind 순서/개행, `_lib/seo` 중앙 관리. 정확한 규칙은 항상 최신 정식 원문에서 확인한다.
- 기존 `_shadcn` 생성 코드의 Named Export, Variant, 생성 스타일 및 CLI 호환성은 v1.1의 확정 예외에 따라 보존한다. `components.json`의 CSS 경로는 `app/_styles/globals.css`와 일치시킨다.
- 현재 Paperlogy 로컬 폰트와 기존 스타일을 보존한다. 실제 폰트 변경은 요청이 있을 때만 한다.
- 공개 저장소에 내부 사업 자료, 개인·가계 정보, 고객 기밀, API 키를 커밋하지 않는다. `docs/private/`와 `docs/architecture/current/`는 Git 제외 대상이다.

### 전달 및 검증
- 아키텍처 점검 → 타입 검사(`npm run typecheck`) → 린트(`npm run lint`) → 관련 기존 테스트 → 필요 시 빌드(`npm run build`). 실행하지 못한 검사는 명시한다.
- 추가/수정된 파일만 ZIP으로 제공한다. 삭제/이동 경로는 별도 명시하고 macOS 로컬 적용 스크립트에서 확인 후 처리한다. 적용 전에 기준 파일 SHA/경로/충돌 확인 및 백업, 적용 후 검증 결과를 제공한다.
- 대상 로컬 프로젝트는 사용자가 지정한 hollobiz-web 경로다. 원격 저장소 직접 변경, 자동 커밋·푸시는 하지 않는다. 커밋 메시지는 실제 오류 수정은 `고침:`, 일반 리팩토링/변경은 `변경:`을 권장한다.
- 작업 요약, 신규/수정/삭제, 아키텍처 판단, 검사 결과, 잔여 위험, 추가 제안을 구분한다.
