# STEP 07 외부 API — 범위 (2026-12-18 사용자 선택: 공개 지식 조회 API부터)

인계 문서 기준(로드맵 표): "07 외부 API — 별도 서비스 인증 / tenant 고정 / 권한 / 작업 감사". 그 외 세부 결정 기록 없음.

## 권장안: 공개 지식 조회 API부터 (AI 비용 없음)

### 07-1 고객사별 외부 API 키 (중앙 DB, hollobiz-web 프로젝트만)
- `supabase/platform-v1/11-client-api-keys.sql`: `platform.client_api_keys`
  (id, client_id, label, key_prefix, key_hash = sha256, scope = `knowledge.read.public` 고정,
  status active/revoked, created_by/at, revoked_by/at, version). 평문 키는 저장·로그 금지, 발급 응답에서 1회만 표시.
- NOLOGIN executor 소유 SECURITY DEFINER 함수: 발급/폐기/목록(플랫폼 최고 관리자만, 고객사 런타임 advisory lock, CAS),
  검증 함수(해시 일치 + 키 active + 고객사 active → client_id 반환, 역할은 항상 `public`).
- 감사: `platform.audit_events`에 `client.api_key_issued` / `client.api_key_revoked` (키 값·해시 미기록).
- 관리자 화면: 고객사 상세 Sheet에 "외부 API 키" 섹션(발급, 1회 표시 + 복사, 폐기 확인 Dialog).
- cheongmac-ai SQL 불필요(중앙 DB 전용).

### 07-2 공개 지식 조회 API
- `GET /api/v1/knowledge` (Authorization: Bearer 키). 고객사는 키에서만 결정, 요청의 clientId·role 무시/거절.
- 기존 `readApprovedKnowledge(reader, 'public', cursor, limit)` 재사용 → `minimum_role='public'` 승인 지식만.
- 설정 게이트 `authorize_client_knowledge_config_v1` 재사용, 키 검증과 동일 런타임 잠금 안에서 재확인.
- 키별 요청 제한(분당 N회, 중앙 DB 카운터), no-store, CORS 기본 거부, 오류 코드만 반환.

## 완료 조건 (공통)
- 모의 테스트 + 로컬 PostgreSQL 16 실제 SQL 검증(타 고객사 키로 조회 거절, 폐기 키 즉시 거절, 해시만 저장, 감사 기록).
- typecheck / lint / build, 회귀 전체 통과. hollobiz-web 적용 후 커넥터로 사후 검사.

## 보류 (별도 결정)
- AI 답변 API(유료 호출), staff 이상 등급 데이터의 외부 공개, 카카오 등 외부 서비스 연동.
