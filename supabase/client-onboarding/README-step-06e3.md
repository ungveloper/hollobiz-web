# STEP 06E-3 — 학습 검토 동시성·최종 통합 검증

SQL 변경 없음. 06D(반려·한도 초과 원문 처리·승인·수정 승인)와 06E-1·06E-2(이력·복원)가 같은 지식과 같은 검토 항목에 동시에 들어올 때의 동작을 실제 서버 모듈과 로컬 PostgreSQL로 확인합니다.

## 검증 스크립트

`local-race-check.mjs`는 `app/_lib/client-conversation-writer.ts`를 그대로 불러와 실행합니다. 연결 대상만 로컬 unix socket으로 바꾸며, 모든 SQL, 경계 검사, 결과 파서는 운영 코드와 같습니다. 합성 데이터를 기록하므로 로컬 슈퍼유저가 있는 로컬 클러스터에서만 실행합니다. unix socket이 없으면 실행을 거부합니다.

```
PG_SOCKET_DIR=/tmp PG_PORT=54329 PG_DATABASE=base CLIENT_ID=sample_client \
WRITER_PASSWORD=<로컬 writer 비밀번호> N=8 node supabase/client-onboarding/local-race-check.mjs
```

준비 조건: SQL 01–27 설치, 06-conversation-writer-login.sql로 만든 `<id>_conv_write` 로그인. 실패가 있으면 종료 코드 1입니다.

## 확인 항목 (반복 N회, 동시 요청 2건)

| 경합 | 기대 결과 |
|---|---|
| A 승인(수정) ↔ 복원, 같은 지식 | 정확히 1건 성공. 진 쪽은 승인 stale/target 또는 복원 stale/revision. 리비전 1..3 연속, 포인터 = 3 |
| B 승인 ↔ 반려, 같은 검토 | 정확히 1건 성공. 진 쪽은 closed 또는 not_found(화면 문구: 이미 처리되었을 수 있으니 새로고침) |
| C 승인 ↔ 승인 (다른 요청 ID) | 1건 승인, 1건 closed. 새 리비전 1개 |
| F 반려 ↔ 반려 | 1건 반려, 1건 closed |
| G 같은 복원 요청 ID 2회 동시 | 1건 restored, 1건 already_done. 새 리비전 1개 |
| H 한도 초과 원문 처리 ↔ 처리 | 1건 resolved, 1건 closed. 감사 1건 |
| D 복원 후 옛 기준 승인 | stale/target, 반려는 가능, 이력 상세 조회 정상 |
| E 승인 → 승인 전 버전 복원 | 이력 상세에 승인 리비전 3, 현재 4로 표시. 버전 목록에 복원 출처 표시 |
| I 카테고리 보관 후 복원 | stale/category, 기록 없음 |
| 전체 | 모든 지식 포인터 = 최대 리비전, 누락 없음. 복원 감사 중복 없음. 설치 검사 true |

## 결과 (2026-12-18, 로컬 PostgreSQL 16, 실제 서버 모듈)

N=8과 N=4 실행 모두 ALL PASS. A에서는 승인 먼저(복원 stale/revision)와 복원 먼저(승인 stale/target) 두 순서가 모두 관찰되었습니다. Supabase 두 DB에는 실제 데이터가 없어 이 경합은 로컬에서만 검증했습니다.
