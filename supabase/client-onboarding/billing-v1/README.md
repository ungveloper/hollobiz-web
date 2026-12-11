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
