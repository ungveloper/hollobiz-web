# STEP 08-1b 이미지 용량 줄이기·형식 바꾸기 (브라우저 전용, 차근차근 단계형)

대표님 선택(2026-12-21 선택 카드): "이미지 도구 더 추가". 08-1과 같은 틀(tools-step-frame, tools-done-panel, tools-guide, image-handoff)을 그대로 사용. 서버 전송·DB·AI·비용 없음.

## /tools/image-compress (4단계)
1. 사진 고르기 → 2. 얼마나 줄일까요?(조금 90% / 보통 80%(기본) / 많이 65%), 긴 쪽이 1920px보다 크면 "긴 쪽을 1920px로 맞추기"(기본 켬) → 3. 원래·줄인 용량과 크기 비교("N% 줄었어요", 안 줄면 "이미 충분히 작은 사진이에요") → 4. 완료.
- 형식: JPG는 JPG, PNG·WebP·GIF는 투명 배경을 지키는 WebP. 파일 이름 `원래이름-small.확장자`.

## /tools/image-convert (3단계)
1. 사진 고르기 → 2. 어떤 형식으로?(PNG/JPG/WebP 큰 선택지, 기본은 JPG 사진이면 PNG, 그 외 JPG; GIF는 첫 장면만 안내) → 3. 완료.
- 파일 이름은 확장자만 바꿈(`logo.png` → `logo.jpg`), 같은 형식이면 `-copy`. `outputFileName`은 suffix가 비면 생략.

## 연결
- tools-navs에 두 도구 추가(모든 도구 보기에 표시). 이어서 하기 추천: 자르기→크기·용량, 크기→용량·자르기, 용량→형식·크기, 형식→용량·자르기.

## 검증
- 모의: 전체 379/379(신규 2 + 기존 수정), typecheck·lint·build 통과.
- 실제 브라우저(Playwright Chromium, 데스크톱·iPhone 13 각 16항목 PASS): 목록에 4개 도구, 2600×1700 PNG 11.7MB → WebP 1920×1255 약 280KB(98% 감소), 이어서 하기로 형식 바꾸기에 바로 열림·기본 JPG·big-small.jpg 저장, PNG→WebP, 작은 JPG는 1920 옵션 없음·JPG 유지·용량 감소, 사용 방법 패널, 작업 중 외부 요청 0건, 콘솔 오류 없음. 08-1 회귀(자르기·크기 조절) 각 16항목도 PASS. 스크린샷 /mnt/project-files/step-08-1b/.
- 미검증: 실제 휴대폰 기기, Safari의 WebP 저장(미지원 시 안내 문구로 차단), 30MB 근처 큰 파일 속도.
