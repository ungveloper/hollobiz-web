# STEP 05D — 정보별 접근 권한 제안 및 학습 초안 분리

- 기존 root-only 분류 호출(답변 이후 별도 예약·정산)에서 `facts`를 함께 출력. 한 카테고리에도 서로 다른 권한의 사실이 들어갈 수 있다. 최대 8개 사실/턴. 기존 모델/키, 1024 output token 상한, 무재시도 유지. 출력 부족/오류 시 기존 unclassified 경로 유지.
- `public`: 명시적인 공개 안내, `staff`: 내부 업무, `admin`: 제한된 운영/관리, `owner`: 경영 기밀/민감/불명확 정보. AI 제안은 권한 부여가 아니며 불확실한 경우 owner만 허용. 기계적 검사는 의미적 분류 정확성 또는 모든 사실의 추출을 보장하지 않는다. 모든 항목은 별도 사람 검토 필수.
- 사실마다 최신 사용자 원문의 고유하고 겹치지 않는 literal evidence를 요구. 반복되거나 중첩되어 위치가 모호한 근거, 외부/가짜 ID, 불확실한데 owner가 아닌 권한, 근거 없는 속성, 알 수 없는 필드는 전체 분류 결과 거절. 각 속성의 근거는 정확히 하나의 사실 안에 포함. 분류 및 속성명은 사실과 별도로 제안된 메타데이터이므로 향후 승인 시 다시 검토한다.
- `record_learning_draft_v2`는 동일 고객사/actor/source turn/서로 다른 정산된 두 billing ID를 확인한다. 원본 대화 저장과 동일 트랜잭션에서 change_request 한 건 및 `learning_fact_v2` change_item 여러 건 생성. item UUID는 source UUID 및 순번에서 결정적으로 파생하며 exact replay만 허용. 실패하면 기존 writer transaction rollback. 원본, 승인된 지식/역할, 비용 원장 변경 없음.
- 각 snapshot은 `format`, `intent`, `category`(ID/제안명/서버 revision), `fact`(evidence/suggested_minimum_role/uncertain), 해당 사실에 속하는 `attributes`만 포함. 전체 입력이나 다른 사실은 복제하지 않는다. 모든 row는 `status=draft`, `proposed_minimum_role=owner`, `required_approval_role=owner`로 고정. `suggested_minimum_role`은 snapshot 안의 검토용 제안. 기존 v1 초안은 유지하되 writer v1 실행 권한은 회수. v1/v2 staging snapshot을 일반 entry create/approve payload로 직접 실행 금지. STEP 05E/06에서 카테고리/속성/기존 지식 권한 상속 및 충돌, 사실 정확성, 승인자의 권한을 다시 검증해야 함.
- 신규 고객 설치 생성기에도 09 SQL 본문을 동일 트랜잭션으로 포함. 기존 base checksum 변경 없음, NOLOGIN writer 유지. 새 DB 역할/비밀/외부 API 없음.

## 실제 적용

모든 app instance 종료. 정확한 기준 commit `48d0cab555496a18ccfef2accd9c1d8bd7f4deb0` 및 clean worktree 또는 완전 적용 상태에서 ZIP의 run.sh 실행. 기존 테스트 및 typecheck/lint/build 통과 후 각 고객 SQL Editor에서 해당 SQL만 한번 실행. `STEP 05D SQL PASS`, 기존 change_requests/change_items 수 유지(현재 0/0). SQL probe는 미사용 settled same-actor billing pair를 활용해 2개 권한 분리/거부/재실행/충돌을 검증하고 rollback. pair 없으면 기존 고객은 STOP(유료 요청 추가 금지); fresh는 양성 probe 유보. SQL 성공 재실행 금지. 이후 verify-access.cjs로 양쪽 제한 writer/reader의 read-only 연결 검증. 이번 단계에서 AI 호출, 실제 데이터 등록, 예산 변경, UI 변경, OAuth 검증하지 않는다. 승인 UI와 권한 상속 검증은 후속 단계. 기존 예산/미확정 비용 행 보존.
