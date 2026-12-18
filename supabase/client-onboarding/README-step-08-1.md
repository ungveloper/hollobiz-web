# STEP 08-1 이미지 자르기·크기 조절 (브라우저 전용)

## 범위
- `/tools/image-crop`: 이미지 선택(선택·끌어놓기) → 비율(자유·1:1·4:3·3:4·16:9·9:16) → 영역 끌어서 이동, 모서리로 크기 조절, 방향키 이동(Shift 10px) → 형식(PNG·JPG·WebP)·화질 → 저장.
- `/tools/image-resize`: 비율 버튼(25~200%), 가로·세로 직접 입력, 원본 비율 유지 → 형식·화질 → 저장.
- 이미지는 서버로 보내지 않는다. 업로드·API·DB·AI 호출·비용 없음.

## 제한
- 입력 PNG·JPG·WebP·GIF(첫 장면만), 30MB 이하. 가로·세로 8192px, 전체 16,777,216화소 이하(모바일 Safari 캔버스 한도). 출력도 같은 한도.
- EXIF 회전은 `createImageBitmap(..., {imageOrientation:"from-image"})`로 반영.
- JPG 저장 시 투명 영역은 흰색. 브라우저가 선택 형식을 못 만들면(예: 일부 Safari의 WebP) 다른 형식으로 바꾸지 않고 안내.
- 미리보기는 긴 변 2048px로 줄여 그리고, 결과 파일은 항상 원본 비트맵에서 만든다.

## 파일
- 신규 `app/_lib/image-tools.ts`(계산), `app/_lib/image-canvas.ts`(브라우저 읽기·그리기·저장), `app/_hooks/use-image-file.ts`, `app/_components/tools-image-crop.tsx`, `tools-image-picker.tsx`, `tools-image-output.tsx`, 테스트 `image-tools.test.mjs`(10개).
- 수정 `app/_components/tools-image-resize.tsx`(쓰이지 않던 자리표시 → 실제 도구), 두 도구 page.tsx(도구 + 사용 안내).
- 검색 노출(noindex), 메뉴, 홈페이지, /tools AI 도우미는 변경 없음(08-2 이후 결정).

## 검증
- 모의: 전체 376/376, typecheck·lint·build 통과.
- 실제 브라우저(Playwright Chromium, 데스크톱 1280px·iPhone 13): 첫 영역 960×640, 1:1 800×800, 모서리 드래그 후 1:1 유지, 저장 파일 크기 일치(test-crop.png), 텍스트 파일 거절, 가로 600 → 세로 400 자동, 99999 입력 시 저장 차단, JPG 600×400·WebP 저장, 도구 사용 중 외부 요청 0건. 스크린샷 /mnt/project-files/step-08-1/.
- 미검증: 실제 iPhone Safari·Android 기기, EXIF 회전 사진, 16MP 근처 큰 이미지 속도.
- 기존 문제(범위 밖): /tools 사이드바 사용자 칸이 예시 아바타(ui.shadcn.com)와 m@example.com을 표시.
