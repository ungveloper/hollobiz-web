"use client";

import { Button } from "@/app/_shadcn/components/ui/button";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, LockKeyhole, SquarePen } from "lucide-react";

import {
  ADMIN_MINIMUM_ROLES as ROLES,
  type AdminClientOption,
  type AdminMinimumRole,
} from "@/app/_lib/admin-assistant-preferences";

// shadcn Model Selector의 Base UI Dropdown Menu 패턴을 기존 Composer에 적용한다.
function ModelSelector<T extends string>({
  label,
  value,
  options,
  onChange,
  locked,
  isRole = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  locked: boolean;
  isRole?: boolean;
}) {
  const selected = options.find((option) => option.value === value);

  return (
    <Menu.Root>
      <Menu.Trigger
        disabled={locked}
        aria-label={`${label}: ${selected?.label ?? (value || "선택 필요")}`}
        render={<Button type="button" variant="outline" size="sm" />}
        className={`min-w-0 shrink! h-8! gap-2! rounded-2xl! px-3! text-sm shadow-none! disabled:opacity-100 max-[400px]:px-2! max-[400px]:gap-1! max-[400px]:text-xs text-foreground`}
      >
        <span className={`truncate`}>{selected?.label ?? (value || "선택 필요")}</span>
        {locked ? (
          <LockKeyhole className={`size-4 text-muted-foreground max-[400px]:size-3`} />
        ) : (
          <ChevronDown className={`size-4 text-muted-foreground max-[400px]:size-3`} />
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="bottom" align="start" sideOffset={4} className={`z-50`}>
          <Menu.Popup className={`${isRole ? "w-36" : "w-48"} max-w-[calc(100vw-16px)] rounded-2xl bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none`}>
            <Menu.RadioGroup
              value={value}
              onValueChange={(next) => {
                const option = options.find((item) => item.value === next);
                if (!locked && option) onChange(option.value);
              }}
            >
              <Menu.Group>
                <Menu.GroupLabel className={`px-2 py-1.5 text-xs text-muted-foreground`}>
                  {isRole ? "접근 권한" : label}
                </Menu.GroupLabel>
                {options.map((option) => (
                  <Menu.RadioItem
                    key={option.value}
                    value={option.value}
                    closeOnClick
                    className={`flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground`}
                  >
                    <span className={`flex-1`}>{option.label}</span>
                    <span className={`size-4 shrink-0`}>
                      <Menu.RadioItemIndicator>
                        <Check className={`size-4`} />
                      </Menu.RadioItemIndicator>
                    </span>
                  </Menu.RadioItem>
                ))}
              </Menu.Group>
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export default function AdminAssistantSelectors({
  clientId,
  clientOptions,
  minimumRole,
  onClientChange,
  onRoleChange,
  locked,
  busy,
  onNewChat,
}: {
  clientId: string;
  clientOptions: AdminClientOption[];
  minimumRole: AdminMinimumRole;
  onClientChange: (value: string) => void;
  onRoleChange: (value: AdminMinimumRole) => void;
  locked: boolean;
  busy: boolean;
  onNewChat: () => void;
}) {
  return (
    <div className={`flex w-full min-w-0 items-center justify-end gap-2 max-[400px]:gap-1`}>
      {locked && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className={`mr-auto rounded-full! shadow-none! max-[400px]:size-7!`}
          disabled={busy}
          aria-label="현재 임시 대화를 지우고 새 채팅 시작"
          title="현재 임시 대화를 지우고 새 채팅 시작"
          onClick={onNewChat}
        >
          <SquarePen className={`size-4`} />
        </Button>
      )}
      <ModelSelector
        label="클라이언트"
        value={clientId}
        options={clientOptions}
        onChange={onClientChange}
        locked={locked}
      />
      <ModelSelector
        label="최소 데이터 접근 권한"
        isRole
        value={minimumRole}
        options={ROLES}
        onChange={onRoleChange}
        locked={locked}
      />
    </div>
  );
}
