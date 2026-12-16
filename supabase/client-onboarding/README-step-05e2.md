# STEP 05E-2 — AI 비교 분류 및 비공개 변경 제안 저장

기존 관리자 답변 후 별도 예약·정산되는 분류 요청에 approved_entries를 함께 전달한다. 신규, 중복, 변경, 충돌, 불확실을 각 사실별로 제안한다. 동일 고객사 모델/키, 1024 output tokens, 최대 2회 호출/턴 및 무재시도 유지. 분류 요청의 원문과 승인 데이터는 지시가 아닌 데이터. 응답은 엄격한 schema, 기존 구조 파서, 비교 파서 모두 통과해야 한다. 서버가 최신 대상 revision 및 snapshot fingerprint를 부여한다. malformed/overflow/권한 거절/미정산 시 자동 등록이나 fallback 없음.

새 v3 writer는 동일 actor/source/정산된 두 요청, 실제 tenant 및 기존 제한 권한 검사를 유지한다. 저장 시 읽기 함수로 승인된 최신 정보와 카탈로그 전체를 다시 비교해 stale이면 대화/초안 transaction을 rollback한다. 기존 v1/v2 writer execute 차단, 기존 초안 보존. v3는 owner-only draft에 사실별 comparison metadata를 저장하되 승인 원본/역할/비용 기록을 변경하지 않는다. target_type/operation은 기존 staging envelope이며 승인 실행 명령으로 사용 금지. comparison fingerprint는 서버 검토용 표시이며 권한/DB 동시성의 증명이 아니다. DB는 전달된 전체 snapshot과 실제 데이터의 일치 및 대상 revision/정확 일치 힌트를 검증한다. 정규화 힌트의 생성은 서버 파서 담당. 전체 snapshot은 저장하지 않는다. 승인 단계에서 동일 tenant의 현재 revision/권한/카탈로그/대기 초안과 고유 키를 다시 검증하고 atomic CAS/unique constraints 적용해야 한다.

49개/64KiB 비교 한도 유지; 대규모 검색 및 미승인 초안 중복, 의미 분류 품질/실측 latency는 05E-3 이후 검증. 동시 승인에 대한 원자성 보장은 아직 없음. 신규 설치 SQL에도 동일 migration body 포함. 기존 base checksum 불변. 신규 비밀/테이블/의존성 없음. SQL은 현 empty approved catalog 기준의 rollback probe이며 nonempty이면 STOP 후 별도 review. 실제 OpenAI, 운영 데이터 쓰기, 사용자 생성 금지. 두 DB 각각 matching SQL 한 번 실행 후 read-only connection 검사.

SQL correction (2026-12-16): explicitly parenthesize JSONB extraction operands around containment @>; regression probes cover empty, matching and nonmatching arrays before DDL, including fresh installation. Original failed transaction must not be assumed installed; existing migration guards remain. Never rerun a successful installation.
