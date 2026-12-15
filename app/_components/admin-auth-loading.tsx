import { Spinner } from "@/app/_shadcn/components/ui/spinner";

// Fill the current content area; before the shell mounts, fill the page.
export default function AdminAuthLoading() {
  return (
    <div
      data-slot="admin-auth-loading"
      className="w-full min-w-0 min-h-dvh flex-1 flex items-center justify-center px-4"
    >
      <div role="status" className="flex items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <Spinner role="presentation" aria-hidden="true" />
        <span>로그인 상태 확인 중...</span>
      </div>
    </div>
  );
}
