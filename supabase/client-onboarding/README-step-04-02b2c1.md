# STEP 04-02B-2C-1: 신규 고객사 중앙 연결 검사

중앙 DB의 기존 설치 검사 권한/함수를 등록된 신규 draft 고객사까지 확장한다. 기존 고객사는 동일한 경로를 사용한다. 새 고객사는 독립 env 6개 슬롯 및 엄격 TLS, writer/manager 역할, 학습 identity 검사 성공 이후 모델 GET만 수행한다. 비밀정보는 서버 전용이다. 실제 답변 생성, 예산 설정, 활성화, dynamic assistant selector는 이 단계에서 구현하지 않는다. 신규 고객사 설치 및 credential SQL은 기존 onboarding README 참고. 실제 고객사가 없는 경우 생성하지 않는다. 중앙 `04-new-client-installation-sync.sql`만 한 번 적용하며 실제 DB에서의 synthetic rollback 검사 통과 후 commit한다. 다른 고객사 DB SQL은 없음. 기존 기록/상태 보존. 중앙 검사 결과는 자격증명 변경과 연결되지 않으므로 추후 활성화 시 반드시 새 검증과 config binding을 요구해야 한다.
