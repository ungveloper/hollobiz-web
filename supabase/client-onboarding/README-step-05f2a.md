# STEP 05F-2A — 답변 전달 전 현재 권한 및 승인 지식 재검증

기준 커밋: `d97a0124c443eee61778c0e30593ae1a0e0e0a9a`. 중앙 관리자 전용 기존 JSON/SSE 응답 경로에만 적용. 실제 고객사 사용자별 인증·권한 API, 근거 인용/문장별 의미 검증은 이 패치에 포함하지 않는다.

- 최초 admission에 이미 검증한 reader와 파싱된 메시지, 승인 지식+검색 힌트 전체 envelope를 서버 Context에 보존한다. 모델 출력이나 브라우저 minimumRole을 권한 증거로 사용하지 않는다.
- 응답의 terminal billing settlement 이후, 학습 분류/저장 시작 전에 중앙 runtime lock 아래서 root, runtime 상태, writer 및 reader 연결 설정, 신규 고객사 binding을 재확인하고 같은 read-only reader 함수로 전체 envelope를 다시 구성한다. 완전 일치가 아니면 반환 거부. 읽기/형식/한도 오류와 권한 취소도 fail closed.
- 기존 분류 및 저장 함수는 그대로 호출하고, 결과가 돌아온 후 같은 검사를 한 번 더 통과해야 응답 텍스트를 전달한다. SSE upstream 프로토콜과 AI SDK 메시지 포맷은 유지하되, text-start/text-delta는 검증 전에는 전송하지 않는다. 정상 응답은 단일 text-delta로 전달된다. 응답은 65536 UTF-8 bytes 상한, NUL/잘못된 Unicode 금지. SSE incomplete/overflow는 부분 응답을 노출하지 않는다.
- 기존 두 호출(답변/분류) 및 비용 예약/정산 유지. 재검증은 읽기 전용이며 예약/AI 요청이 없다. 이미 발생한 비용은 취소되지 않는다. 첫 재검증에서 실패하면 학습 분류/저장을 하지 않는다. 저장 후 최종 검사 실패 시에는 기존에 저장된 대화/초안이 남을 수 있으며, 자동 삭제·롤백·재시도하지 않는다.
- 기존 owner-visible read, 49개/64KiB 승인 스냅샷 한도, 128KiB answer envelope 상한 유지. 전체 envelope 동일성 비교라 검색 힌트만 달라져도 보수적으로 차단될 수 있다. 재조회 2회 및 중앙 lock 추가로 응답 대기 시간이 증가할 수 있다.
- 중앙 lock은 고객사 런타임 작업을 직렬화하지만 DB/인증/HTTP 전달 전체를 하나의 원자적 트랜잭션으로 만들지 않는다. 최종 검사 이후 전달 사이에 변경되는 경합이나, 읽기 사이에 바뀌었다 원복된 상태는 완전히 방지하지 못한다. 응답 내용 자체가 원문에 의해 의미상 지지되는지 확인하는 기능도 아직 없다. 일반 사용자 역할별 조회와 실제 승인 데이터가 있는 상태의 E2E/대량 성능/실제 모델 정확성 및 prompt injection 평가는 후속 검증이다.

검증: 기존 42개 onboarding, 56개 회귀(29 answer, 14 context, 8 search, 5 writer), 별도 소스 검사 7개, Typecheck/Lint/Build. 기존 05F-1 실제 reader 진단을 재사용하여 양쪽 tenant에서 같은 envelope를 두 독립 read-only 스냅샷에서 비교. 실제 중앙 권한 변경/답변 릴리스 흐름은 모의 테스트 대상이며 live 진단에서는 AI 호출, 중앙 쓰기, 사용자 계정 변경, tenant 데이터 쓰기를 하지 않는다. 신규 SQL/환경변수/패키지 없음.
