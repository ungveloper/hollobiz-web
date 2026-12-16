"use client";

import AdminAssistantSelectors from "@/app/_components/admin-assistant-selectors";
import type {
  AdminAssistantPreferences,
  AdminClientOption,
  AdminMinimumRole,
} from "@/app/_lib/admin-assistant-preferences";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/_shadcn/components/ui/alert-dialog";
import { toast } from "@/app/_shadcn/components/ui/toast";
import ToolsAssistantIntro from "@/app/_components/tools-assistant-intro";
import ToolsAssistantThread from "@/app/_components/tools-assistant-thread";
import ToolsInner from "@/app/_components/tools-inner";
import { useAdminAssistantChat } from "@/app/_hooks/use-admin-assistant-chat";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

export type AdminAssistantHandle = { requestNewChat: () => void };

export default function AdminAssistant({ initialPreferences, clientOptions, ref }: {
  initialPreferences: AdminAssistantPreferences;
  clientOptions: AdminClientOption[];
  ref?: Ref<AdminAssistantHandle>;
}): ReactNode {
  const [conversation, setConversation] = useState(0);
  const [preferences, setPreferences] = useState(initialPreferences);
  const current = useRef(initialPreferences);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());

  function updatePreferences(change: Partial<AdminAssistantPreferences>) {
    const next = { ...current.current, ...change };
    current.current = next;
    setPreferences(next);

    // Serialize updates in this tab; no Server Action or router refresh.
    saveQueue.current = saveQueue.current.then(async () => {
      try {
        const response = await fetch("/api/admin/assistant-preferences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
          credentials: "same-origin",
          keepalive: true,
        });
        if (!response.ok) throw new Error("Preference save failed");
      } catch {
        toast.add({
          type: "error",
          title: "채팅 설정을 저장하지 못했습니다.",
          description: "다시 선택해 저장해 주세요. 현재 대화의 선택값은 유지됩니다.",
        });
      }
    });
  }

  return (
    <AdminConversation
      key={conversation}
      ref={ref}
      clientId={preferences.clientId}
      clientOptions={clientOptions}
      minimumRole={preferences.minimumRole}
      onClientChange={(clientId) => updatePreferences({ clientId })}
      onRoleChange={(minimumRole) => updatePreferences({ minimumRole })}
      onNewChat={() => setConversation((value) => value + 1)}
    />
  );
}

function AdminConversation({
  ref,
  clientId,
  clientOptions,
  minimumRole,
  onClientChange,
  onRoleChange,
  onNewChat,
}: {
  ref?: Ref<AdminAssistantHandle>;
  clientId: string;
  clientOptions: AdminClientOption[];
  minimumRole: AdminMinimumRole;
  onClientChange: (value: string) => void;
  onRoleChange: (value: AdminMinimumRole) => void;
  onNewChat: () => void;
}): ReactNode {
  const [initialMessage, setInitialMessage] = useState<string | null>(null);
  const chat = useAdminAssistantChat();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const introSectionRef = useRef<HTMLElement>(null);
  const locked = initialMessage !== null;
  const selectable=clientOptions.some(x=>x.value===clientId);
  const busy = chat.status === "submitted" || chat.status === "streaming";
  // 현재는 UI 검증용 요청 정보이며 실제 권한을 부여하지 않는다.
  const requestBody = { clientId, minimumRole };

  const handleStart = (message: string) => {
    if (!selectable) {toast.add({type:"error",title:"사용 가능한 고객사를 선택해 주세요."});return;}
    if (!message.trim() || locked || busy) return;

    setInitialMessage(message);
    void chat.sendMessage({ text: message }, { body: requestBody });
  };

  const hasIntroDraft = useCallback(() => {
    // Read only the real input, not the hidden measurement textareas.
    // The native admin textarea is uncontrolled; read its latest DOM value.
    return (introSectionRef.current?.querySelector<HTMLTextAreaElement>(
      "[data-composer-input] textarea",
    )?.value.length ?? 0) > 0;
  }, []);

  const requestNewChat = useCallback(() => {
    if (locked || hasIntroDraft()) setConfirmOpen(true);
    else onNewChat();
  }, [locked, hasIntroDraft, onNewChat]);

  useEffect(() => {
    const section = introSectionRef.current;
    let listening = false;
    const shouldProtect = () => locked || hasIntroDraft();

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!shouldProtect()) return;
      event.preventDefault();
      // Native browser confirmation; custom dialog text is not supported.
      event.returnValue = true;
    };

    const syncProtection = () => {
      const protect = shouldProtect();
      if (protect === listening) return;
      if (protect) window.addEventListener("beforeunload", handleBeforeUnload);
      else window.removeEventListener("beforeunload", handleBeforeUnload);
      listening = protect;
    };

    // Native input events cover typing, paste, deletion and IME composition.
    // No input state update, focus change or layout measurement is performed.
    section?.addEventListener("input", syncProtection, true);
    syncProtection();

    return () => {
      section?.removeEventListener("input", syncProtection, true);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [locked, hasIntroDraft]);

  useImperativeHandle(ref, () => ({ requestNewChat }), [requestNewChat]);

  const confirmNewChat = () => {
    if (busy) void chat.stop();
    setConfirmOpen(false);
    onNewChat();
  };

  const controls = (
    <AdminAssistantSelectors
      clientId={clientId}
      clientOptions={clientOptions}
      minimumRole={minimumRole}
      onClientChange={onClientChange}
      onRoleChange={onRoleChange}
      locked={locked}
      busy={busy}
      onNewChat={requestNewChat}
    />
  );

  return (
    <>
      {!selectable&&!locked&&<p role="status" className="absolute top-(--admin-header-height) left-4 z-20 text-sm text-muted-foreground">고객사가 중지되었거나 목록을 확인할 수 없습니다. 사용 가능한 고객사를 선택하거나 새로고침해 주세요.</p>}
      {initialMessage === null ? (
        <ToolsInner>
          <ToolsAssistantIntro
            title="무엇을 학습할까요?"
            onSubmit={handleStart}
            controls={controls}
            inputSectionRef={introSectionRef}
          />
        </ToolsInner>
      ) : (
        <ToolsAssistantThread
          chat={chat}
          controls={controls}
          requestBody={requestBody}
        />
      )}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent initialFocus={cancelRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>새 대화를 시작할까요?</AlertDialogTitle>
            <AlertDialogDescription>
              {locked
                ? "현재 화면의 대화와 작성 중인 메시지가 사라집니다. 저장이 완료된 대화는 고객사 DB에 남지만 아직 다시 불러올 수 없습니다."
                : "작성 중인 메시지는 저장되지 않으며, 새 대화를 시작하면 사라집니다."}
              {busy && " 진행 중인 답변도 중단됩니다."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={cancelRef}>취소</AlertDialogCancel>
            <AlertDialogAction onClick={confirmNewChat}>새 대화</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
