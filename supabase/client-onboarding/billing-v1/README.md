# Hollobiz 고객사 DB 등록 메모 — Billing v1 / STEP 03E-2B-2

기준: 2026-12-11. 현재 중앙 인증은 기존 `hollobiz-web`, 홀로기업 비용 DB도 해당 프로젝트, 청맥병원은 독립 `cheongmac-ai` 프로젝트. 기존 두 DB에는 이미 ai_billing.requests 및 각 writer 역할/RLS가 생성됨. 기존 역할은 NOLOGIN 상태로 확인됨. STEP 03E-1 비용 계산 패치는 적용·빌드·실제 JSON 테스트 통과. DB 영구 저장은 미구현.

## 현재 두 DB
1. `01-bootstrap.sql`은 재실행 금지. 두 DB 각각 `02-preflight.sql` 실행 및 결과 검토. RLS true, 3 policies, API role grants 0, elevated flags false, membership 0, can_create_schema false, writable_schemas/other_relation_grants/sequence_grants 빈 배열 기대. security_definer_review는 노출된 함수를 검토하는 목록이며 비어 있지 않으면 검토 전 LOGIN 보류. 권한을 자동 회수하지 않음.
2. 각 프로젝트 Connect → Session pooler → host, project ref 확인. Database Settings에서 SSL root certificate 다운로드. `psql` 사용. `\password <client>_billing_writer`로 암호 설정 후 `ALTER ROLE <client>_billing_writer LOGIN;` 실행. 실제 비밀번호를 SQL Editor에 저장하거나 공유하지 않음. 두 프로젝트 서로 다른 64자리 hex 비밀번호 사용 (`openssl rand -hex 32`).
3. `.env.local` 기존 12개 유지. `SUPABASE_DB_URL_HOLLOBIZ`, `SUPABASE_DB_URL_CHEONGMAEK` 추가. 형식 `postgresql://<role>.<project-ref>:<password>@<copied-pooler-host>:5432/postgres?sslmode=verify-full&sslrootcert=<absolute-certificate-path>` (공백 등 URI 인코딩). 중앙 `NEXT_PUBLIC_` 인증 설정 변경 금지. 관리자 postgres URI를 앱에 저장하지 않음.
4. `node --env-file=.env.local /path/to/verify-connection.mjs` 실행. psql PATH 필요. 실제 로그인·TLS·제한 권한·삽입·종료·완료 불변·삭제 거절 검증. 테스트 트랜잭션은 롤백. 다른 클라이언트 행이 없다면 조회 필터 검증은 제한적이므로 후속 격리 테스트 필요.

## 신규 고객사
1. 신규 Supabase 프로젝트 및 독립 결제 계정 준비. OpenAI 조직/프로젝트/키 설정. 키 공유 금지(개발 단계에서만 의도적인 공유 허용).
2. 새 프로젝트에서 `01-bootstrap.sql`의 `REPLACE_CLIENT_ID`만 실제 고유 ID로 변경해 전체 복사/붙여넣기 실행. 초기 스키마/인덱스/RLS/전용 NOLOGIN 역할 포함. 기존 객체 발견 시 실패 및 롤백. 운영 중인 DB에 재실행 금지.
3. `02-preflight.sql` 검토 후 비밀번호/LOGIN 및 TLS 연결 설정. `03-verify-writer.sql`을 실제 전용 계정으로 psql에서 실행.
4. 클라이언트 설정 등록, 서버 연결 검증, 활성화. 현재 앱은 hollobiz/cheongmaek 두 ID만 허용하며 verify-connection.mjs도 현재 두 고객사 전용임. 신규 ID 자동 등록 UI·비밀정보 저장소·동적 검증은 STEP 04-02 구현 대상.

## 버전 관리
이 자료는 현재 Billing v1만 포함한다. 학습 데이터·대화·승인·예산 스키마는 아직 없음. 향후 DB 변경은 마이그레이션 SQL을 추가하고 신규 초기화 SQL을 최신 버전으로 통합할 것. 실제 적용 검증 이후 프로젝트 저장소에 SQL 원본/운영 가이드를 함께 보관할 것을 권장. 비밀값, 실제 URI, 비밀번호, 인증서는 커밋하지 않음.

공식 문서: https://supabase.com/docs/guides/database/connecting-to-postgres ; https://supabase.com/docs/guides/database/psql ; https://www.postgresql.org/docs/current/app-psql.html

## 현재 진행 결정
외부 psql 연결 테스트는 보류한다. 홈페이지 로그인 기반의 서버 DB 연결 단계에서 통합 검증한다. 기존 전용 역할은 연결 준비 전에는 NOLOGIN 상태를 유지한다. 아래 최신 단계에서 제한 계정 LOGIN을 활성화한다.

## STEP 03E-2C-2A — 서버 연결 정보 준비 (2026-12-15, 최신 절차)
두 프로젝트의 수정된 preflight 검사 PASS 및 Git 반영 완료. 외부 psql 설치/접속 테스트는 하지 않는다. 기존 위 psql 절차 대신 `04-prepare-server-connection.mjs`를 현재 두 고객사에 사용한다. 향후 동적 고객사 등록 단계에서는 이 절차를 일반화한다.
- 각 Supabase Dashboard에서 Connect → Session pooler의 실제 호스트를 확인하고 해당 프로젝트의 SSL root CA(PEM)를 다운로드해 저장소 외부에 보관한다. 프로젝트 ref는 기존 `SUPABASE_URL_<CLIENT>`에서 읽으며 Dashboard와 반드시 일치시킨다.
- 프로젝트 루트에서 `node supabase/client-onboarding/billing-v1/04-prepare-server-connection.mjs hollobiz POOLER_HOST "$HOME/.config/hollobiz/certs/hollobiz.cer"` 실행. 청맥병원은 `cheongmaek` 및 해당 호스트/인증서를 사용한다. 각 실행은 무작위 64자리 hex 비밀번호를 로컬에서 생성하고 `.env.local`에 해당 DB URI만 추가(기존 동일 URI이면 재사용), 개인 백업을 저장소 외부에 생성한다. 평문 비밀번호를 화면에 출력하지 않는다. 기존 다른 URI는 덮어쓰지 않는다.
- 클립보드의 SQL을 반드시 해당 프로젝트 SQL Editor에 붙여넣고 전체 실행한다. NOLOGIN/제한 역할/정책 3개를 확인한 후 SCRAM verifier로 암호를 설정하며 LOGIN을 허용한다. verifier도 민감정보이므로 쿼리를 저장/공유하지 말고 실행 후 지우고 클립보드를 비운다. 이미 LOGIN이면 재실행하지 않는다. 실패 시 무조건 재설정하지 말고 오류만 확인한다.
- `can_login=true`, `bypass_rls=false` 확인 후 다음 고객사 진행. 두 프로젝트 모두 완료 후 홈페이지 기반 서버 연결 검증 단계로 이동. 별도 DB 로그인은 최종 사용자에게 요구하지 않는다. 실제 TLS 연결/RLS 실행 검증, Next.js 드라이버 및 자동 비용 저장은 다음 단계에 구현한다. 앱에는 관리자 postgres URI를 저장하지 않으며 certificate/환경변수/검증값을 커밋하지 않는다.
- 패치 롤백은 코드 파일만 원복하며 실행 이후의 환경변수/DB LOGIN 변경을 자동 복원하지 않는다. 권한 활성화 후 중지 필요 시 해당 프로젝트 SQL Editor에서 `ALTER ROLE <client>_billing_writer NOLOGIN;` 실행(새 연결 차단, 이미 연결된 세션은 별도 종료 필요). 비밀번호 폐기/재설정은 별도 검증 후 진행한다.

## STEP 03E-2C-2B — Next.js 서버 연결 및 홈페이지 기반 검증
- 기존 두 고객사 계정 및 환경변수 준비 후 PostgreSQL 드라이버 `postgres@4.3.0`을 정확한 버전으로 설치한다. Node.js 20 이상 필요. 실제 설치 결과의 package.json/package-lock.json 변경을 검토한다.
- `app/_lib/client-billing-db.ts`는 server-only, 고객사별 Supabase URL과 DB URI project ref/role/포트/호스트/비밀번호 형식/CA 유효성/중앙 프로젝트 매핑을 검사한다. URI를 드라이버에 그대로 전달하지 않고 명시적인 TLS CA/호스트 검증 옵션을 전달한다. 다른 고객사/관리자 연결로 fallback하지 않는다. 현재 Mac 절대경로 인증서를 사용하며 배포 환경에서는 안전한 경로/비밀 설정을 별도 준비해야 한다. SSL 검증 실패 시 우회하지 않는다.
- `app/api/admin/billing-connection/route.ts` POST는 중앙 인증과 same-origin을 검증한 뒤 두 고정 고객사에 대한 DB 테스트만 실행한다. 홈페이지 관리자 로그인 상태의 개발자 콘솔에서 `fetch('/api/admin/billing-connection',{method:'POST'}).then(async r=>({status:r.status,...await r.json()})).then(console.log)` 실행. 비로그인 상태에서 동일 요청은 401이어야 한다. 다른 origin은 403. GET은 허용하지 않으며 요청 body는 받지 않는다.
- 각 DB에서 전용 실제 role 확인, RLS 활성, own insert/read, cross-client insert 거절, 완료 처리/완료 후 변경 거절/삭제 거절/client_id 변경 권한 없음 확인 후 ROLLBACK. 다른 고객사 행이 실제로 존재하지 않으면 교차 조회 격리 검증은 제한적이다. 별도 OpenAI 호출 없음. 검증용 라우트는 APP_URL=http://localhost:3000일 때만 동작하며 운영 배포 전에 제거하거나 별도 제한을 검토한다. 이 단계에서는 실제 API 비용 저장 미연결.
- 실제 응답 200/두 PASS를 확인하기 전 서버 접속 및 RLS 동작을 완료 처리하지 않는다. DB 접속 오류가 발생하면 응답의 안전한 코드만 공유하고 URI/비밀번호/검증값/인증서 경로는 공유하지 않는다. 기존 로그인/채팅 UI 및 `/tools`는 변경하지 않는다.

## STEP 03E-2C-3 — 요청별 사용량 영구 저장
- 기존 Billing v1 스키마/역할/RLS 및 기존 14개 환경변수 유지. 마이그레이션 없음. `admin-billing-ledger.ts`는 서버 전용 DB 연결로 요청 전 started 행을 커밋하고, 완료/실패/취소/unknown 상태를 별도 트랜잭션에서 종료한다. JSON 및 SSE 모두 중앙 관리자 인증 후 서버에서 clientId/actor UUID/model을 선택한다. 시작 기록 실패 시 OpenAI 호출 금지. 성공 응답에는 billingRequestId를 추가한다(SSE finish metadata 포함). 프롬프트/응답 본문/키는 DB에 저장하지 않는다.
- provider terminal 상태 completed/failed/incomplete/cancelled의 사용량만 비용 추정에 사용한다. incomplete는 현재 스키마상 failed, 네트워크/타임아웃/terminal 미수신은 unknown, 사용자 중단은 cancelled(실제 과금 중단을 보장하지 않음). provider completed라도 텍스트가 없으면 UI는 오류이나 DB는 provider completed 상태로 기록한다. 비용 확인 불가 시 null 및 사유 기록; 0으로 대체 금지. DB 종료 실패 시 JSON 503/SSE 오류와 안전한 서버 로그, 자동 OpenAI 재호출 금지. 프로세스 종료/연결 단절 시 started 행 또는 commit 결과 미확인이 남을 수 있어 후속 대사/예산 단계에서 처리해야 한다. 아직 예산 집행/청구 대사/운영 동시성 제한은 구현 전.
- `05-review-usage.sql`은 관리자 SQL Editor에서 최근 비용 행을 조회하는 읽기 전용 검증이다. 실제 UI SSE와 JSON API 각각 두 고객사에서 요청하여 request_mode/client_id/status/tokens/cost 및 request ID를 비교한다. 성공 및 취소 테스트는 실제 OpenAI 과금이 발생할 수 있다. 소스 롤백은 이미 기록된 DB 데이터를 삭제하지 않는다.

## STEP 03E-2C-3-1 비용 저장 검증 보완
- 기존 `cost_snapshot` JSON.stringify 문자열은 PostgreSQL 드라이버가 jsonb 타입으로 재직렬화할 수 있으므로 `::text::jsonb`로 명시한다. DB 객체 CHECK는 그대로 유지.
- 관리자 로컬 `/api/admin/billing-connection` POST가 실제 ledger의 동일한 INSERT/UPDATE helper로 estimated 및 unavailable 두 경로를 각각 검증한다. 합성 토큰/응답 ID만 사용하며 provider 호출 없음. JSONB 객체와 정확한 샘플 비용, SQL NULL, 종료 상태 검증 후 전체 ROLLBACK. 기존 11개 검사 외 `estimatedCostWrite`, `unavailableCostWrite` 확인. 가격표 갱신 시 샘플 기대값도 함께 갱신한다.
- 저장 실패 로그에는 요청 UUID 및 표준 SQLSTATE(없으면 NO_SQLSTATE)만 추가한다. 진단 API는 기존 인증/localhost 제한 유지. 이전 실패 요청은 삭제·재시도·0원 처리하지 않고 별도 대사 대상으로 남긴다.

## STEP 03E-3A — 고객사별 월간 예산 설정 (2026-12-15)
- 최신 적용 순서: 신규 고객사는 `01-bootstrap.sql` → `02-preflight.sql` (기존 기대값) → `06-monthly-budgets.sql` → `08-verify-monthly-budget.sql` → 연결 정보 준비/서버 검증. 기존 두 고객사는 `01-bootstrap.sql` 재실행 금지, `06` 및 `08`만 적용. 각 SQL에서 `REPLACE_CLIENT_ID`를 정확한 고객사 ID로 치환. 기존 요청 테이블, API 키, DB 로그인과 요청 RLS를 변경하지 않는다. `06`은 이미 테이블이 있으면 실패하도록 설계; 검증만 다시 실행할 것. `02`는 초기 설치 전용 audit이며 예산 마이그레이션 이후에는 의도된 `other_relation_grants=["ai_billing.monthly_budgets"]`가 추가된다. `08`에서 해당 테이블의 SELECT 전용 권한 및 정책을 별도 검증한다. 이미 LOGIN 역할의 can_login=true는 정상이다.
- 각 고객사 DB에 `ai_billing.monthly_budgets` 테이블 추가, 고객사/월초 PK 및 고객사 고정 CHECK, USD nano 단위 bigint(0 이상), 생성/갱신 시각. RLS SELECT 정책 1개와 해당 writer SELECT만 부여. anon/authenticated/service_role에는 권한 없음. writer로는 예산을 변경할 수 없다. 현재 설정은 각 프로젝트 SQL Editor 관리자만 수행; 관리자 홈페이지 예산 편집 UI 및 동적 고객사 권한은 후속 구현. 비밀 관리자 DB URI를 앱에 추가하지 않는다.
- `07-set-monthly-budget.sql`은 실제 금액이 결정된 이후에만 사용. `REPLACE_CLIENT_ID`, `REPLACE_MONTH`(YYYY-MM), `REPLACE_BUDGET_USD`(USD, 소수 최대 9자리) 치환 후 해당 프로젝트에서 실행. 해당 월의 설정을 삽입/갱신한다. 미설정은 unconfigured, 명시적 0은 0원 한도, 자동 이월/자동 한도 설정 없음. 실제 예산 금액은 이 단계에서 임의 설정하지 않는다. `08`은 먼 미래 테스트 월에 임시 삽입/갱신/제약 위반 검사 후 ROLLBACK, 오류 없이 종료되고 test_row_absent=true인지 확인한다. 실제 계정의 SELECT는 아래 로컬 API로 검증한다.
- `app/_lib/admin-monthly-budget.ts`, `/api/admin/billing-budget` POST(기존 관리자 로그인, same-origin, localhost 한정, body 없음)는 고객사별 실제 제한 연결로 읽기 전용 트랜잭션을 수행한다. 한국시간(Asia/Seoul) 달력월, 요청 시작 시각 기준, DB 서버 시각 사용. knownEstimatedUsd는 모든 estimated 상태의 비용 합, pending/unavailable 별도 집계, 금액은 정확한 decimal 문자열. 남은 금액은 확정 청구나 사용 가능액이 아님. 미확인 행이 있으면 remainingEstimatedUsd=null, remainingAfterKnownCostsUsd는 알려진 예상 비용만 뺀 값으로 별도 표시. 미설정은 한도와 잔여액 모두 null. 예산 설정 실패/누락을 다른 고객사로 대체하지 않음. API는 AI 호출하지 않으며 현재 enforcementEnabled=false. 월간 예산 차단·동시성 예약·미확인 비용 대사 및 월별 집계 고도화는 후속 단계에 구현; 지금은 0 한도라도 AI 호출을 차단하지 않는다.
- 개발 기간 동일 OpenAI API Key 허용. 실제 AI 작업(최고 관리자 대리 학습 포함)은 대상 고객사 API Key/모델/DB/예산만 사용. 공통 데이터는 권한 검사 후 서버 직접 조회; 중앙 홀로기업 AI 경유/추가 호출/fallback 금지. 운영 비용 청구는 독립 조직 설정 후 검증. 소스 패치 롤백은 DB 마이그레이션/예산 기록을 삭제하지 않는다. SQL Editor에서 임의 DROP 또는 기존 요청 삭제 금지.

## STEP 03E-3B-1 — 예산 예약 DB 기반 (앱 집행 연결 전)
- 기존 고객사마다 앱 서버/다른 writer 요청을 중지하고 `09-budget-reservations.sql`의 REPLACE_CLIENT_ID를 해당 ID로 치환해 SQL Editor 관리자에서 한 번 실행. 기존 행은 수정하지 않으며 reserved_nano_usd NULL은 과거 기록이다. `reserve_request`는 SECURITY INVOKER이며 기존 writer에게 실행 및 신규 컬럼 INSERT 권한만 부여, UPDATE 금지. API 역할 및 PUBLIC 접근 금지. 신규 고객사도 01 → 06 → 09를 순서대로 적용한다. 기존 01/06 재실행 금지.
- 당월 KST 기준 비용 합계 + pending/unavailable의 예약액 + 신규 예약액을 한 트랜잭션에서 검사한다. 트랜잭션 READ COMMITTED, 고객사별 advisory xact lock 사용. 성공 후 커밋 전까지 공급자 호출 금지. 예산 미설정은 BUDGET_UNCONFIGURED, 0/초과는 BUDGET_EXCEEDED, 예약액 없는 과거 미확인 비용은 BUDGET_UNRESOLVED, 승인 시 RESERVED. 금액은 nano USD bigint, 합계 numeric. 이전 미확인 요청 삭제/0원 처리 금지.
- 07의 예산 설정도 동일 잠금을 사용한다. 실제 집행 연결 이후에는 모든 시작/종료 및 예산 변경이 같은 잠금을 사용해야 한다. 관리자 임의 DML은 금지(검증된 운영 절차 사용). 예약액은 종료 후 estimated인 경우 실제 추정액으로 대체 집계, unavailable이면 예약액 유지. 공급자 실제 청구액이나 모델 가격 변경으로 인한 초과를 절대 보장하지 않는다.
- `10-verify-budget-reservations.sql`은 현재 월 예산 미설정 및 예약 기록 없음 상태에서 관리자 SQL Editor로만 테스트하며 모든 가상 요청/예산은 롤백. 기존 미확인 행이 있으면 차단 분기만 확인하며, 없는 고객사는 순차 예약, 한도, 취소 보류, 확정 후 잔여 금액을 검증한다. 실제 writer 권한 실행 및 두 세션 경쟁은 다음 하위 단계에서 홈페이지 기반 검증한다. 이 SQL 테스트는 실제 병렬 테스트가 아니다.
- 이번 단계는 예약 DB 기반만 추가한다. 기존 앱의 직접 INSERT 경로는 아직 그대로이며 `enforcementEnabled=false`. 실제 예산 금액 설정 및 AI 요청 집행 연결은 03E-3B-2 이후. 앱 롤백으로 SQL migration이 자동 원복되지 않는다. 기존 사용량 검증 API 및 UI/인증/라이브러리/환경변수 변경 없음. 기존 02-preflight의 other_relation_grants에는 의도한 monthly_budgets SELECT가 나타날 수 있으므로 무조건 빈 배열을 요구하지 않는다.

## STEP 03E-3B-2A — 실제 AI 호출 전 예산 예약 연결 (2026-12-15)
- 09/10 SQL 마이그레이션 및 관리자 검증 완료 후 앱 패치 적용. 추가 DDL/환경변수/라이브러리 없음. 이전 앱을 계속 실행하거나 롤백하면 집행을 우회할 수 있으므로 모든 실제 호출은 새 빌드에서만 허용. 두 고객사의 월간 예산이 미설정이면 새 AI 요청(JSON/SSE)은 HTTP 402 BUDGET_UNCONFIGURED로 차단한다. 0/잔액 부족은 402 BUDGET_EXCEEDED, 예약액 없는 당월 미확인 비용은 409 BUDGET_UNRESOLVED, 미지원 가격 모델은 503 BUDGET_MODEL_UNSUPPORTED, 저장/연결/잠금 실패는 503 BILLING_START_FAILED. 예약 트랜잭션 COMMIT 확인 후에만 해당 고객사의 기존 API key/model로 OpenAI를 호출한다. 다른 고객사 키/예산/DB로 대체하지 않는다.
- `estimateAdminRequestReservation`은 현재 text-only/no-tools/default-tier API의 최대 입력 토큰 및 기존 max_output_tokens=1024를 기준으로 가장 비싼 cache write 또는 input rate의 2배 + output rate의 2배를 합산한다. 공식 모델 문서(2026-12-15 확인): https://developers.openai.com/api/docs/models/gpt-6.2-sol ; https://developers.openai.com/api/docs/models/gpt-6.2-astra ; https://developers.openai.com/api/docs/models/gpt-6.1-terra ; https://developers.openai.com/api/docs/models/gpt-6-luna . Sol/Astra input ceiling 922000, Terra/Luna conservative context ceiling 1050000. Sol 9240480000 nano USD ($9.240480000), Astra 36961920000, Terra 5260240000, Luna 526024000. 실제 대화 길이와 관계없이 해당 금액을 임시 예약; 짧은 메시지도 충분한 잔액 없으면 차단. 별도의 AI/토큰 계산 API는 호출하지 않는다. 추정 상한이지 가격 변동/외부 사용/실제 청구의 절대 한도는 아니다. 기존 2026-12-11 단가 계산 및 long-context unavailable 정책 유지. 추후 검증 가능한 토큰 상한으로 예약량 최적화 가능.
- 정상 종료 기록도 예약/예산 변경과 동일 advisory xact lock을 취득 후 갱신. estimated이면 실제 예상 비용으로 집계, pending/unavailable이면 예약액 보류. 직접 INSERT helper는 기존 localhost rollback-only 비용 검증에만 남겨 둔다. SECURITY INVOKER 및 직접 INSERT 권한은 신뢰된 서버 계정 모델이며 DB 자격증명을 보유한 다른 프로그램에 대한 강제 DB 방어선이 아님. 해당 계정의 비밀 보호 및 후속 보안 검증 필요. 기존 홀로기업 무예약 pending 2건은 수정/삭제/0원 처리하지 않는다. 당월 양수 예산을 설정해도 해당 기록 검토 전에는 호출 차단된다.
- `/api/admin/billing-budget`은 heldReservationNanoUsd/USD, unreservedUnresolvedCount, remainingAfterReservationsUsd, enforcementEnabled=true를 추가한다. 기존 remainingEstimatedUsd 의미 유지. 미설정 또는 무예약 미확인 비용이면 예약 차감 잔액 null. 예약은 실제 청구액이 아니다.
- 신규 `/api/admin/billing-reservation` POST는 기존 중앙 로그인, same-origin, APP_URL localhost:3000, 빈 body 전용. 두 고객사 각각 실제 제한 writer 연결 A/B의 backend PID가 다른지 확인하고, A에서 reserve_request가 BUDGET_UNCONFIGURED를 반환한 상태로 트랜잭션 잠금을 유지한 채 B에서 lock_timeout 500ms → SQLSTATE 55P03 확인. A/B rollback 후 새 트랜잭션에서 동일 호출이 즉시 거절되는지 및 synthetic UUID 행 부재 확인, rollback. 실제 OpenAI 호출/영구 테스트 행 없음. 반드시 두 고객사 예산 미설정 상태에서만 실행. 양수 예산이 설정되면 진단 중단/rollback. 이 진단은 독립 세션 잠금 경합/해제 검증이며, 실제 양수 예산의 동시 승인/거절 및 COMMIT 가시성은 후속 03E-3B-2B에서 임시 예산/안전한 테스트 절차를 통해 별도 확인해야 한다.
- 사용자 테스트 순서: patch+offline tests+typecheck/lint/build, 새 서버 시작, 로그인 예산 조회 200(양쪽 unconfigured, enforcementEnabled=true, held 0, unreserved 2/0), lock probe 200 두 PASS, actual JSON/SSE HTTP 402 BUDGET_UNCONFIGURED 각각 확인(예산이 미설정임을 확인 후; 설정 변경/다른 요청 금지). 로그아웃 lock probe 401. 기존 09/10 재실행 및 운영 예산 임의 등록 금지. 실제 양수 예산 검증/기존 미확인 비용 대사 정책은 다음 하위 단계. 해당 단계 전까지 AI 차단 상태 정상.
