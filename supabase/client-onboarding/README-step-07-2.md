# STEP 07-2 외부 공개 지식 조회 API

고객사 외부 시스템(서버)이 07-1에서 발급한 API 키로 그 고객사의 **공개 등급 승인 지식**만 읽는 API. AI 호출·비용·대화/학습 저장 없음.

## 사용법 (서버 간 호출 전용)
```
GET /api/v1/knowledge?limit=20&cursor=<마지막 entryId>
Authorization: Bearer hbk_<32hex>_<43자>
```
- 응답 200: `{"ok":true,"entries":[{"entryId","revisionNo","title","content"}],"nextCursor":<uuid|null>}` (entryId 순, limit 1~50 기본 20, 64KiB 초과 본문은 null)
- 401 `INVALID_API_KEY`(형식 오류·없는 키·폐기 키·비활성 고객사), 400 `INVALID_REQUEST`(허용 외 파라미터 포함), 429 `RATE_LIMITED` + `Retry-After`(키당 분당 60회), 503 `KNOWLEDGE_UNAVAILABLE`.
- CORS 헤더 없음: 키를 브라우저·앱에 넣으면 안 됨. 고객사·역할은 요청으로 지정할 수 없고 키에서만 결정(역할은 항상 public).

## 변경
- `supabase/platform-v1/12-client-api-key-admission.sql` (중앙 hollobiz-web 전용, 1회, cheongmac-ai 대상 아님): `platform.client_api_key_usage`(키·분 단위 카운터, 요청 내용 미저장, 하루 지난 행은 해당 키 요청 시 정리), `admit_client_api_key_v1`(키·해시·활성 고객사 재확인 + 카운트, 실행은 `hollobiz_install_sync_writer`만).
- `app/_lib/external-knowledge-api.ts`: 키 파싱 → 읽기 전용 사전 확인(어느 고객사 잠금을 잡을지) → 고객사 런타임 잠금 안에서 admit 재확인·카운트 → 기존 지식 설정 게이트(`authorize_client_knowledge_config_v1`) → 기존 `readApprovedKnowledge(reader,"public")`. 중앙 커밋 실패 시 결과 미반환.
- `app/api/v1/knowledge/route.ts`: GET, no-store, 오류 코드만 반환.

## 검증
- 모의: `external-knowledge-api.test.mjs` 7개 포함 전체 366/366, typecheck, lint, build 통과.
- 실제 DB(hollobiz-web): 롤백 리허설 후 적용 `STEP 07-2 SQL PASS | usage_rows 0 | policies 4 | api_keys 0`, admit 본문 md5 1655abc3f10b136ec2f17bbf35661d96 파일과 일치. 내장 프로브(합성 활성 고객사·키 2개, 롤백): 입력 거절, 다른 키 해시 교차 거절, 60회 통과 후 61번째 RATE_LIMITED(1~60초), 다른 키에 한도 전파 없음, 폐기 키·중지 고객사 거절, 하루 지난 카운터 정리, 권한 범위.
- 미검증: 실제 서버(환경변수·중앙 연결)에서의 HTTP 호출 E2E와 실제 공개 지식 응답. 두 고객사가 provisioning이고 승인 지식이 0건이라 현재는 401(비활성 고객사)이 정상.
