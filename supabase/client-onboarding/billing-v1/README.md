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
외부 psql 연결 테스트는 보류한다. 홈페이지 로그인 기반의 서버 DB 연결 단계에서 통합 검증한다. 기존 전용 역할은 NOLOGIN 상태를 유지한다.

## STEP 03E-2C-2A — 서버 연결 정보 준비 (2026-12-15, 최신 절차)
두 프로젝트의 수정된 preflight 검사 PASS 및 Git 반영 완료. 외부 psql 설치/접속 테스트는 하지 않는다. 기존 위 psql 절차 대신 `04-prepare-server-connection.mjs`를 현재 두 고객사에 사용한다. 향후 동적 고객사 등록 단계에서는 이 절차를 일반화한다.
- 각 Supabase Dashboard에서 Connect → Session pooler의 실제 호스트를 확인하고 해당 프로젝트의 SSL root CA(PEM)를 다운로드해 저장소 외부에 보관한다. 프로젝트 ref는 기존 `SUPABASE_URL_<CLIENT>`에서 읽으며 Dashboard와 반드시 일치시킨다.
- 프로젝트 루트에서 `node supabase/client-onboarding/billing-v1/04-prepare-server-connection.mjs hollobiz POOLER_HOST "$HOME/.config/hollobiz/certs/hollobiz.cer"` 실행. 청맥병원은 `cheongmaek` 및 해당 호스트/인증서를 사용한다. 각 실행은 무작위 64자리 hex 비밀번호를 로컬에서 생성하고 `.env.local`에 해당 DB URI만 추가(기존 동일 URI이면 재사용), 개인 백업을 저장소 외부에 생성한다. 평문 비밀번호를 화면에 출력하지 않는다. 기존 다른 URI는 덮어쓰지 않는다.
- 클립보드의 SQL을 반드시 해당 프로젝트 SQL Editor에 붙여넣고 전체 실행한다. NOLOGIN/제한 역할/정책 3개를 확인한 후 SCRAM verifier로 암호를 설정하며 LOGIN을 허용한다. verifier도 민감정보이므로 쿼리를 저장/공유하지 말고 실행 후 지우고 클립보드를 비운다. 이미 LOGIN이면 재실행하지 않는다. 실패 시 무조건 재설정하지 말고 오류만 확인한다.
- `can_login=true`, `bypass_rls=false` 확인 후 다음 고객사 진행. 두 프로젝트 모두 완료 후 홈페이지 기반 서버 연결 검증 단계로 이동. 별도 DB 로그인은 최종 사용자에게 요구하지 않는다. 실제 TLS 연결/RLS 실행 검증, Next.js 드라이버 및 자동 비용 저장은 다음 단계에 구현한다. 앱에는 관리자 postgres URI를 저장하지 않으며 certificate/환경변수/검증값을 커밋하지 않는다.
- 패치 롤백은 코드 파일만 원복하며 실행 이후의 환경변수/DB LOGIN 변경을 자동 복원하지 않는다. 권한 활성화 후 중지 필요 시 해당 프로젝트 SQL Editor에서 `ALTER ROLE <client>_billing_writer NOLOGIN;` 실행(새 연결 차단, 이미 연결된 세션은 별도 종료 필요). 비밀번호 폐기/재설정은 별도 검증 후 진행한다.
