# STEP 08-1 이미지 자르기·크기 조절 (브라우저 전용)

## 범위
- `/tools/image-crop`: 이미지 선택(선택·끌어놓기) → 비율(자유·1:1·4:3·3:4·16:9·9:16) → 영역 끌어서 이동, 모서리로 크기 조절, 방향키 이동(Shift 10px) → 형식(PNG·JPG·WebP)·화질 → 저장.
- `/tools/image-resize`: 비율 버튼(25~200%), 가로·세로 직접 입력, 원본 비율 유지 → 형식·화질 → 저장.
- 이미지는 서버로 보내지 않는다. 업로드·API·DB·AI 호출·비용 없음.

## 화면 방식 (2026-12-18 대표님 인터뷰 반영, 2026-12-21 최종)
- 2026-12-21 대표님 결정: 차근차근 단계형만 사용. "한 화면에서 모두 보기", 첫 방문 선택 창(AlertDialog), 방식 전환 버튼, localStorage 저장(`use-tools-mode`)은 모두 제거. 화질 슬라이더도 없음(JPG·WebP 92% 고정). 사용 방법은 제목 오른쪽 "사용 방법" 버튼 → 오른쪽 Sheet.
- 아래는 개편 당시 기록(일부는 위 결정으로 제거됨).
- 대상: 컴퓨터가 서툰 소상공인 사장님부터 직원·디자이너까지. 즐겨찾기해 두고 다시 찾게 만드는 "정말 쉽다" 경험. 친근한 존댓말.
- 차근차근(기본): 한 화면에 한 가지만 묻는 4단계(사진 고르기 → 자를 부분/크기 정하기 → 저장 형식 → 완료). 큰 버튼, 진행 막대, 단계마다 한 문장 안내. 사진을 고르면 자동으로 2단계.
- 한 화면에서 모두 보기: 기존 펼친 화면.
- 방식은 localStorage `hollobiz.tools.mode`(guided/all)에 기억. 값이 없으면 업무 도구(/tools 전체 레이아웃)에 처음 들어올 때 AlertDialog로 선택. (2026-12-21 대표님 요청으로 제목 옆 전환 버튼은 제거, 차근차근 기본 유지.) 저장이 막힌 브라우저는 이번 방문 동안만.
- 완료 후: 저장 파일 이름 안내, 한 번 더 저장, 처음부터, "이어서 이런 것도 해 보세요"(자르기↔크기 조절 우선, 같은 분류 최대 3개), "이 사진으로 이어서 하기"는 결과 이미지를 다시 올리지 않고 다음 도구로 넘김(같은 탭 메모리, 한 번 꺼내면 비움), 즐겨찾기 안내(Ctrl/⌘+D, 휴대폰은 메뉴). 유료 서비스 홍보 없음.
- 재사용: `tools-step-frame.tsx`(단계 틀), `tools-mode-dialog.tsx`·`use-tools-mode.ts`(방식), `tools-guide.tsx`(제목 오른쪽 "사용 방법" 버튼 → 오른쪽 Sheet, ToolsContent `headerActionInline`으로 모바일도 한 줄), `tools-done-panel.tsx`(완료·추천, NEXT_TOOLS에 관계 추가), `image-handoff.ts`(이어서 하기).

## 제한
- 입력 PNG·JPG·WebP·GIF(첫 장면만), 30MB 이하. 가로·세로 8192px, 전체 16,777,216화소 이하(모바일 Safari 캔버스 한도). 출력도 같은 한도.
- EXIF 회전은 `createImageBitmap(..., {imageOrientation:"from-image"})`로 반영.
- JPG 저장 시 투명 영역은 흰색. 브라우저가 선택 형식을 못 만들면(예: 일부 Safari의 WebP) 다른 형식으로 바꾸지 않고 안내.
- 미리보기는 긴 변 2048px로 줄여 그리고, 결과 파일은 항상 원본 비트맵에서 만든다.

## 파일
- 신규 `app/_lib/image-tools.ts`(계산), `app/_lib/image-canvas.ts`(브라우저 읽기·그리기·저장), `app/_hooks/use-image-file.ts`, `app/_components/tools-image-crop.tsx`, `tools-image-picker.tsx`, `tools-image-output.tsx`, 테스트 `image-tools.test.mjs`(10개).
- 수정 `app/_components/tools-image-resize.tsx`(쓰이지 않던 자리표시 → 실제 도구), 두 도구 page.tsx(도구 + 사용 안내).
- 검색 노출(noindex), 메뉴, 홈페이지, /tools AI 도우미는 변경 없음(08-2 이후 결정).

## 검증 (화면 개편 후)
- 모의: 전체 377/377(신규 11), typecheck·lint·build 통과.
- 실제 브라우저(Playwright Chromium, 데스크톱 1280px·iPhone 13, 각 19항목 전부 PASS): 첫 방문 선택 창 → 차근차근 저장, 1~4단계 제목, 1:1 → JPG 800×800 저장, 완료 화면 추천, 이어서 하기로 크기 조절 2단계에 800×800이 바로 열림, 50% → 400×400 저장(test-crop-400x400.jpg), 새로고침 시 선택 창 없음, 한 화면에 전환 저장·다른 도구에도 유지, 잘못된 파일 거절, 콘솔 오류 없음, 페이지 이동 외 요청 0건. 스크린샷 /mnt/project-files/step-08-1/01~07.

## 검증 (최초)
- 모의: 전체 376/376, typecheck·lint·build 통과.
- 실제 브라우저(Playwright Chromium, 데스크톱 1280px·iPhone 13): 첫 영역 960×640, 1:1 800×800, 모서리 드래그 후 1:1 유지, 저장 파일 크기 일치(test-crop.png), 텍스트 파일 거절, 가로 600 → 세로 400 자동, 99999 입력 시 저장 차단, JPG 600×400·WebP 저장, 도구 사용 중 외부 요청 0건. 스크린샷 /mnt/project-files/step-08-1/.
- 미검증: 실제 iPhone Safari·Android 기기, EXIF 회전 사진, 16MP 근처 큰 이미지 속도.
- 기존 문제(범위 밖): /tools 사이드바 사용자 칸이 예시 아바타(ui.shadcn.com)와 m@example.com을 표시.
