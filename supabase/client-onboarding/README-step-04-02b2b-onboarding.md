# STEP 04-02B-2B — 신규 고객사 초기화 및 로컬 연결 준비

기준: `eefe1e047ca195378e67b84cf0846526170d89e0`. 기존 hollobiz/cheongmaek 및 중앙 DB 변경 없음. 현재 단계는 신규 고객사 설치와 독립 자격증명 준비, 운영자용 로컬 읽기 전용 검사까지다. 아직 신규 고객사의 중앙 상태 저장/동적 실행/활성화/UI 자격증명 입력은 지원하지 않는다.

## 신규 프로젝트 작업 (실제 신규 고객사가 있을 때만)

1. 관리자 고객사 관리에서 실제 고객사를 등록 준비(draft)로 추가한다. 새 Supabase 프로젝트를 준비하고 해당 프로젝트의 SQL Editor에서만 고객사 관리 화면에서 발급한 신규 설치 SQL을 전체 실행한다. 기존 설치 SQL을 이미 사용한 고객사는 재실행하지 말고 별도 업그레이드 필요. CLI 대안: `node supabase/client-onboarding/generate-install.mjs new CLIENT_ID | pbcopy`. 같은 설치 SQL을 두 번 실행하지 않는다.
2. 결과: `STEP 04-02B-2B NEW INSTALL SQL PASS`, billing_tables=3, knowledge_tables=15, request_count=0, writer_state=NOLOGIN, manager_state=NOLOGIN. 역할 5개(모두 NOLOGIN). 예산 미설정, 합성 데이터 롤백, 등록/활성화/호출 없음. 기존 billing v2 및 knowledge v1 원본 체크섬은 그대로 유지한다. 이번 추가 함수의 검증 기록은 별도이며 기존 중앙 설치 이력의 checksum을 완성된 전체 번들 checksum이라고 해석하지 않는다.
3. 서버 중지 후 **로컬 저장소 루트**에서 `node supabase/client-onboarding/prepare-new-client.mjs CLIENT_ID`. 실제 신규 프로젝트의 20자리 project ref, 세션 pooler 호스트(5432), 해당 프로젝트의 절대 CA 인증서 경로, publishable key, 지원 모델, 해당 고객사의 별도 OpenAI API key를 로컬에서 입력한다. 키는 숨김 입력. 해당 신규 고객사 ID 확인 입력 필요. 현재 지원 모델은 기존 billing reservation 목록 4개. `sk-` 및 `sb_publishable_` 형식만 지원한다. 기존 project ref, DB 암호, OpenAI key, publishable key 재사용 차단. 기존 두 고객사 설정은 그대로 둔다. 신규 6개 `.env.local` 서버 전용 슬롯을 추가하고 private backup 저장(권한 0600). 중앙 등록 상태나 DB는 바꾸지 않는다. Node 20.12+ 필요. 실제 고객사가 없으면 명령 실행 금지.
4. 생성되어 클립보드에 복사된 **민감한 SCRAM SQL**을 해당 신규 프로젝트에 한 번만 실행한다. 예상 `NEW CLIENT LOGIN SQL PASS`. writer와 manager만 LOGIN, executor/inspector는 계속 NOLOGIN. 중앙/기존 고객사에서 실행 금지. 결과 행만 공유하고 SQL Editor 내용을 지운다. 성공 후 SQL 재실행 금지. 로컬 설정이 완료됐지만 클립보드가 사라졌고 아직 SQL 미실행임이 확실한 경우에만 `node supabase/client-onboarding/prepare-new-client.mjs CLIENT_ID --copy-existing`. 기존 설정을 재사용하고 암호 회전하지 않는다. SQL 오류 또는 불명확한 상태는 자동 재시도 금지.
5. `node supabase/client-onboarding/verify-new-client.mjs CLIENT_ID` 1회 실행. 고객사별 writer와 manager TLS, 제한 역할/권한, 학습 DB 식별·격리, 빈 신규 원장, 해당 모델 metadata GET 검사. 성공 `NEW CLIENT LOCAL CONNECTION PASS (no activation or central write)`. Supabase publishable key는 형식·독립 설정 검사만 수행하며 해당 키 자체의 실제 API 동작은 아직 검증하지 않는다. 모델 metadata 성공은 실제 생성/결제 보증 아님. 유료 AI 생성 요청 없음. 실패 시 출력/상태 확인, 자동 반복 금지. 새 고객사 실제 DB/키가 없는 상태에서는 실행할 필요 없음.

## 새 환경 슬롯

`SUPABASE_URL_<ID>`, `SUPABASE_PUBLISHABLE_KEY_<ID>`, `SUPABASE_DB_URL_<ID>`, `SUPABASE_BUDGET_PASSWORD_<ID>`, `OPENAI_API_KEY_<ID>`, `OPENAI_MODEL_<ID>` (ID 대문자). 서버 전용. 값/렌더링 SQL/백업 Git·채팅 공유 금지. 현재 앱의 런타임 허용 고객사는 계속 두 기존 ID로 한정되므로 이 단계에서 환경 설정만으로 신규 고객사 데이터가 앱에 연결되지 않는다.

새 설치에서 inspector 역할 suffix는 `_install_inspect` (기존 고객사의 `_install_inspector`는 그대로). 기존 46자 ID 허용을 유지하면서 PostgreSQL 63바이트 제한 안에 들어가도록 선택했다. 다음 런타임 검사에서 신규 역할명을 구분할 것.

## 검증

`node --test supabase/client-onboarding/generate-install.test.mjs supabase/client-onboarding/new-client-onboarding.test.mjs`
`node supabase/client-onboarding/generate-registry-template.mjs --check`
테스트는 SQL 문자열, mock DB/모델 및 설정 검증. 실제 PostgreSQL 실행, Supabase 키 인증, 외부 API 및 브라우저 동작을 대체하지 않는다. 현재 단계에 실제 신규 고객사 프로젝트가 없으면 기존 프로젝트에 SQL을 실행하거나 테스트 고객사를 생성하지 않는다.
