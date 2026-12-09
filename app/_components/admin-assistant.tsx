"use client";

import AdminAssistantSelectors from "@/app/_components/admin-assistant-selectors";
import type {
  AdminAssistantPreferences,
  AdminClientId,
  AdminMinimumRole,
} from "@/app/_lib/admin-assistant-preferences";
import { toast } from "@/app/_shadcn/components/ui/toast";
import ToolsAssistantIntro from "@/app/_components/tools-assistant-intro";
import ToolsAssistantThread from "@/app/_components/tools-assistant-thread";
import ToolsInner from "@/app/_components/tools-inner";
import { useAdminAssistantChat } from "@/app/_hooks/use-admin-assistant-chat";
import type { ReactNode } from "react";
import { useRef, useState } from "react";

export default function AdminAssistant({ initialPreferences }: {
  initialPreferences: AdminAssistantPreferences;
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
      clientId={preferences.clientId}
      minimumRole={preferences.minimumRole}
      onClientChange={(clientId) => updatePreferences({ clientId })}
      onRoleChange={(minimumRole) => updatePreferences({ minimumRole })}
      onNewChat={() => setConversation((value) => value + 1)}
    />
  );
}

function AdminConversation({
  clientId,
  minimumRole,
  onClientChange,
  onRoleChange,
  onNewChat,
}: {
  clientId: AdminClientId;
  minimumRole: AdminMinimumRole;
  onClientChange: (value: AdminClientId) => void;
  onRoleChange: (value: AdminMinimumRole) => void;
  onNewChat: () => void;
}): ReactNode {
  const [initialMessage, setInitialMessage] = useState<string | null>(null);
  const chat = useAdminAssistantChat();
  const locked = initialMessage !== null;
  const busy = chat.status === "submitted" || chat.status === "streaming";
  // 현재는 UI 검증용 요청 정보이며 실제 권한을 부여하지 않는다.
  const requestBody = { clientId, minimumRole };

  const handleStart = (message: string) => {
    if (!message.trim() || locked || busy) return;

    setInitialMessage(message);
    void chat.sendMessage({ text: message }, { body: requestBody });
  };

  const controls = (
    <AdminAssistantSelectors
      clientId={clientId}
      minimumRole={minimumRole}
      onClientChange={onClientChange}
      onRoleChange={onRoleChange}
      locked={locked}
      busy={busy}
      onNewChat={onNewChat}
    />
  );

  return initialMessage === null ? (
    <ToolsInner>
      <ToolsAssistantIntro
        title="무엇을 학습할까요?"
        onSubmit={handleStart}
        controls={controls}
      />
    </ToolsInner>
  ) : (
    <ToolsAssistantThread
      chat={chat}
      controls={controls}
      requestBody={requestBody}
    />
  );
}
