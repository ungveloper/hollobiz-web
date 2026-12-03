"use client";

import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/app/_shadcn/components/ui/code-block";
import { useHighlightedCode } from "@/app/_shadcn/hooks/use-highlighted-code";
import type { ComponentProps, ReactNode } from "react";
import { Streamdown } from "streamdown";

const markdownComponents: ComponentProps<typeof Streamdown>["components"] = {
  code: ({ children, className }) => {
    const language =
      typeof className === "string"
        ? className.match(/language-([^\s]+)/)?.[1]
        : undefined;

    return (
      <MarkdownCodeBlock
        language={language || "text"}
        value={String(children ?? "").replace(/\n$/, "")}
      />
    );
  },
  inlineCode: ({ children }) => (
    <code className={`rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.9em]`}>
      {children as ReactNode}
    </code>
  ),
};

// Markdown 컴포넌트
export default function ToolsAssistantThreadMarkdown({
  children,
  isStreaming,
}: {
  children: string;
  isStreaming: boolean;
}): ReactNode {
  return (
    <Streamdown
      mode="streaming"
      isAnimating={isStreaming}
      className={`space-y-4 whitespace-normal [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 cn-markdown w-full min-w-0 overflow-hidden`}
      components={markdownComponents}
    >
      {children}
    </Streamdown>
  );
}

// Markdown 코드 블록 렌더링
function MarkdownCodeBlock({
  language,
  value,
}: {
  language: string;
  value: string;
}): ReactNode {
  const lines = useHighlightedCode(value, language);

  return (
    <CodeBlock
      className={`rounded-2xl border-0 bg-muted ring-1 ring-foreground/5
        has-[>[data-slot=code-block-content]:focus-visible]:ring-ring/30
        data-[size=sm]:rounded-xl
        dark:bg-muted dark:ring-foreground/10`}
    >
      <CodeBlockHeader>
        <CodeBlockTitle>{language}</CodeBlockTitle>

        <CodeBlockActions
          className={`*:data-[slot=button]:hover:bg-foreground/5
            dark:*:data-[slot=button]:hover:bg-foreground/10`}
        >
          <CodeBlockCopyButton
            value={value}
            className={`size-6 rounded-2xl focus-visible:ring-ring/30
              hover:bg-foreground/5 dark:hover:bg-foreground/10`}
          />
        </CodeBlockActions>
      </CodeBlockHeader>

      <CodeBlockContent lineNumbers>
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  );
}
