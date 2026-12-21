# STEP 09-1 — 업무 요청 접수·처리 기록 (고객사용)

고객사 대표 관리자·일반 관리자·직원이 로그인 후 `/client/work`에서 문의, 예약 요청, 할 일을 남기고 처리 상태를 함께 관리합니다. AI 호출, 비용, 외부 발송(문자·카카오)은 없습니다. 사람이 직접 등록하고, 관리자가 직접 처리 상태를 바꿉니다.

## 권한

| 역할 | 목록·상세 보기 | 등록 | 상태 변경 |
|---|---|---|---|
| 대표 관리자·일반 관리자 | 전체 | 가능 | 접수→처리 중/완료/취소, 처리 중→완료/취소/접수, 완료·취소→접수 |
| 직원 | 전체 | 가능 | 본인이 등록한 **접수** 요청의 취소만 |
| 일반 사용자(public) | 불가(403) | 불가 | 불가 |

역할·사용자·이메일은 브라우저가 보내지 않습니다. 서버가 고객사 로그인 세션과 중앙 멤버십에서 매번 다시 확인하고(런타임 잠금 전·안에서 두 번), 고객사 DB 함수가 같은 규칙을 다시 적용합니다.

## SQL `knowledge-v1/28-work-requests.sql` (고객사 DB, 양쪽)

- 새 스키마 `ai_work`(기존 `ai_knowledge` 15개 테이블 불변식과 설치 검사기는 그대로): `work_requests`(제목 120자, 내용 2000자, 희망 날짜, 상태, 버전), `work_request_events`(등록·상태 변경 기록, 메모 500자, 요청 ID 유일). RLS 기본 거부, Supabase API 역할 접근 없음.
- NOLOGIN 실행 역할 `<id>_work_exec`가 함수 4개(목록·상세 STABLE, 등록·상태 변경 VOLATILE, 모두 SECURITY DEFINER + row_security on)와 순수 도우미 1개를 소유. 기존 `<id>_conv_write` 로그인은 스키마 USAGE와 함수 4개 EXECUTE만 받습니다. 새 로그인·비밀번호·환경변수 없음.
- 정책 5개, 컬럼 단위 권한 50개. 처리 기록은 추가만 가능(수정·삭제 권한 없음), 요청 삭제 권한 없음.
- 쓰기: READ COMMITTED, 고객사별 잠금, 버전 CAS(`stale`), 요청 ID 재시도 시 `already_done`, 미완료 요청 2000건 한도(`limit`).
- 중복 실행 방지, 합성 데이터 검증 후 롤백(`P0901`), 신규 고객사 설치 SQL 포함, 등록 템플릿 재생성.
- 롤백(인계 폴더, 고객사별 렌더링): 함수·정책·권한·역할 제거. 요청이 1건이라도 있으면 데이터는 남기고 접근만 끊습니다(삭제 없음).

## 서버·화면

- `POST /api/client/work-requests` (`list`/`detail`/`create`/`status`): 같은 출처, JSON, 16KiB, 쿼리스트링 금지, no-store. 오류 코드: `UNAUTHORIZED` 401, `ACCESS_DENIED` 403, `CLIENT_NOT_READY` 409, `WORK_NOT_FOUND` 404, `WORK_NOT_ALLOWED` 403, `WORK_STALE` 409, `WORK_LIMIT` 409, `WORK_TOO_LARGE` 413, `WORK_UNAVAILABLE` 503.
- 설정 게이트는 고객사 답변과 같은 `authorize_client_knowledge_config_v1`(활성 고객사·설치 검사 완료·신규 고객사 연결 바인딩).
- 호출마다 경계 검사: 함수 본문 정확 일치, 소유자·플래그·EXECUTE ACL, 실행 역할 컬럼 권한 집합, 정책 수, 스키마 노출 여부, 유일 인덱스.
- `/client/work`: 상태별 보기(개수), 20건씩 더 보기, 새 요청(오른쪽 Sheet, 민감정보 입력 금지 안내), 상세(오른쪽 Sheet, 처리 메모, 처리 기록, 취소는 확인 창). 입력한 글은 글자로만 표시합니다. `/client`에 "업무 요청" 버튼 추가.

## 검증

- 모의: 394/394 테스트(신규 11), typecheck, lint, build.
- 실제 로컬 PostgreSQL 16: 기존 설치(01–27 + writer 로그인) 위 28 PASS, 재실행 STOP, 빈 상태 롤백 후 재설치 PASS, 데이터가 있는 롤백은 데이터 보존. 신규 고객사 전체 설치(28 포함) PASS. `local-work-check.mjs`(실제 서버 모듈) ALL PASS: 동시 상태 변경 1건 성공·1건 stale, 같은 요청 ID 동시 등록 1건만 저장, 직원 권한 제한, writer 직접 접근 거부, 권한 추가·스키마 노출 시 경계 실패. 기존 `local-race-check.mjs` 회귀 ALL PASS.
- 화면: 모의 API 응답으로 데스크톱·모바일 확인.
- 남은 실제 확인: 두 고객사가 아직 `provisioning`이라 고객사 로그인 자체가 막혀 있어, 실제 로그인 화면 확인은 고객사 활성화 후 가능합니다.
