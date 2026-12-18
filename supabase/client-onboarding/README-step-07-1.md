# STEP 07-1 고객사별 외부 API 키 (발급·폐기·감사)

STEP 07 범위(사용자 선택 2026-12-18): 공개 지식 조회 API부터. 07-1 키 관리 → 07-2 공개 지식 조회 API. AI 답변 API, staff 이상 등급 외부 공개, 외부 메신저 연동은 별도 결정.

## 변경
- `supabase/platform-v1/11-client-api-keys.sql` (중앙 hollobiz-web 전용, 1회). cheongmac-ai 실행 대상 아님.
  - `platform.client_api_keys`: id, client_id, label(1~60자), secret_sha256(평문 미저장), scope=`knowledge.read.public` 고정, active/revoked, 발급·폐기자/시각, version. RLS, public/anon/authenticated/service_role 권한 없음.
  - NOLOGIN `hollobiz_api_key_executor` 소유 SECURITY DEFINER 함수 2개(search_path 고정):
    `manage_client_api_key_v1`(list/issue/revoke, 최고 관리자만, 고객사 런타임 advisory lock, 사용 중 키 5개 제한, revoke는 version CAS, 감사 `client.api_key_issued`/`client.api_key_revoked` — 키·해시 미기록),
    `resolve_client_api_key_v1`(활성 고객사의 활성 키만 client_id 반환, 실행 권한은 `hollobiz_install_sync_writer`만 — 07-2 외부 API용).
  - `public.hollobiz_client_api_keys_v1`: 기존 등록 RPC와 같은 경계(auth.uid() + 활성 Google 최고 관리자), `authenticated`만 실행.
- `app/_lib/client-api-key.ts`: 입력·결과 엄격 검증, 키 생성 `hbk_<32hex id>_<43자 base64url 비밀값>`(256비트), SHA-256, 외부 키 파서(07-2용).
- `app/api/admin/client-api-keys/route.ts`: 최고 관리자 POST(list/issue/revoke). 평문 키는 발급 응답에서 1회만 반환, DB에는 id+해시만 전달. 커밋 후 새 키가 결과에 없으면 키를 내보내지 않고 503.
- `app/_components/admin-client-api-keys.tsx` + 고객사 상세 Sheet에 "외부 API 키" 섹션(발급·1회 표시·복사, 폐기 확인).

## 검증
- 모의: `client-api-key.test.mjs` 6개 포함 전체 359/359, typecheck, lint, build 통과.
- 실제 DB(hollobiz-web, Supabase 커넥터): 롤백 전용 리허설 후 적용 `STEP 07-1 SQL PASS | api_keys 0 | policies 6 | clients 2`. 내장 프로브(합성 고객사, 전부 롤백): 비인증 RPC 거절, 비관리자 거절, 입력 검증, 발급·중복(id/해시) 거절, draft·suspended 고객사 키 거절, 활성 고객사 키만 통과, 잘못된 해시 거절, 5개 제한, stale/중복 폐기 거절, 폐기 즉시 거절, 감사 7건·해시 미기록, 권한 범위. 사후: 함수 본문 md5 파일과 일치(manage 9870356d…, resolve 87ad8139…, wrapper 9a800202…), 실행 권한 의도대로, 감사 2건·고객사 2개 그대로.
- 보안 권고: wrapper가 `authenticated` SECURITY DEFINER로 표시됨(기존 등록 RPC들과 같은 의도된 패턴, 함수 안에서 최고 관리자 확인).
- 미검증: 실제 로그인 브라우저에서 발급·폐기(최고 관리자 세션 필요). 현재 두 고객사가 provisioning 상태라 키를 발급해도 외부 조회는 활성화 전까지 거절됨(의도된 동작).
