# 개발 아키텍처 연동

정식 원본: https://github.com/ungveloper/development-architecture

- `npm run architecture:check`: main의 두 문서 blob SHA를 검토 기준과 비교. 변경 시 종료 코드 2.
- `npm run architecture:sync`: 최신 두 원문을 `docs/architecture/current/`에 내려받고 차이를 표시. 변경 시 종료 코드 2이므로 검토가 필요하다. 네트워크 오류 역시 실패로 보고한다.
- `npm run architecture:accept`: 최신 원문을 읽고 영향 범위를 검토한 뒤, 표시된 커밋 SHA를 입력해 기준을 갱신한다. 코드 자동 수정은 하지 않는다.

기준: v1.1, upstream commit `de6ae3dd8397aa2feae83091f10f203a07996c70`. `approved.sha`는 문서 blob 기준이다. 원본을 매 작업마다 읽고 정식 문서를 AI 요약보다 우선한다.

`docs/private/`에는 사업 전략 기준서 및 이후 확정 사항을 로컬에서만 관리한다. 프로젝트 첨부 문서가 더 최신이면 해당 원문을 우선 확인한다. 공개 GitHub에 비공개 자료를 커밋하거나 배포하지 않는다.

## GitHub Actions 정기 점검

- `.github/workflows/architecture-check.yml`: 매주 월요일 06:15 KST 및 Actions 탭의 수동 실행으로 최신 두 문서의 SHA를 승인 기준과 비교한다.
- 변경 시 공개 GitHub Issue를 생성한다. 같은 승인/최신 SHA 조합은 중복 생성하지 않는다. 소스 조회나 Issue 생성 실패는 Actions 실패로 표시한다.
- GitHub 기본 `GITHUB_TOKEN`의 `contents: read`, `issues: write`만 사용하며 별도 PAT는 요구하지 않는다. Issues 및 Actions 활성화가 필요하다.
- 자동 승인, 코드 변경, 커밋, 푸시, 배포는 하지 않는다. 검토자는 원문과 로컬 사업 전략 기준서를 확인하고 필요한 코드를 수정한 후 `npm run architecture:accept`를 실행한다.
- CI는 `docs/private/`를 읽거나 공개하지 않는다. 사업 전략 판단은 개발 작업자가 별도로 수행한다. ChatGPT 계정의 개인 자동화에 의존하지 않는다.
