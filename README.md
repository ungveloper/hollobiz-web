# 홀로기업 웹 애플리케이션

혼자서도 기업처럼.

## 개발

```bash
npm ci
npm run architecture:sync
npm run dev
```

최신 아키텍처 원문 두 파일과 로컬 비공개 사업 전략 기준서를 작업 전 확인한다. 자세한 규칙은 `AGENTS.md` 및 `docs/architecture/README.md`를 참조한다. 비공개 문서는 Git에 올리지 않는다.

## 구조

- `app/(page)/`: 화면 라우트와 현재 Root Layout
- `app/_ui/`: 페이지별 섹션. 페이지에서 직접 조립
- `app/_components/`: 공통 Header/Footer 등
- `app/_shadcn/`: 생성 UI 및 유틸리티
- `app/_fonts/`, `app/_lib/fonts.ts`: 로컬 폰트 설정
- `app/_styles/globals.css`: 전역 CSS와 디자인 토큰
- `app/_lib/seo/`: SEO 공통 설정

필요해지면 아키텍처 원칙에 따라 API, 관리자, 데이터 및 서비스 계층을 추가한다.

## 검증

```bash
npm run typecheck
npm run lint
npm run build
```
