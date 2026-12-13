'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses } from 'ai';
import { ArrowUpIcon, SquareIcon } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { AssistantMessage } from '@/server/ai/assistant/agent';
import { CHAT_STORAGE_PREFIX } from './requests';
import { RichText } from './rich-text';
import { ToolPart } from './tool-part';

const EXAMPLES = [
  'Senior backend jobs in Tel Aviv, Node.js or Go',
  'Remote DevOps roles with Kubernetes',
  'משרות QA אוטומציה במרכז',
  'Junior frontend React jobs',
];

/** The server answers errors as JSON { error }: show that sentence, never a raw stack or status. */
function friendlyError(error: Error): string {
  try {
    const parsed = JSON.parse(error.message) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    // Not JSON: fall through.
  }
  return error.message && error.message.length < 200 ? error.message : 'Something went wrong. Please try again.';
}

export interface ChatContext {
  jobId: string;
  cvId?: string;
}

interface Props {
  /** Where this chat's history is kept in the tab: "search", or "job:<id>" for a job page. */
  chatKey?: string;
  /** Sent with every request: the job a job page's chat is about, and the CV picked there. */
  context?: ChatContext;
  /** Sent once when the chat opens empty (e.g. "Tailor my CV" from a job card). */
  autoStart?: string;
  /** Shown instead of the search examples when the chat is empty; `onAsk` sends a message as the user. */
  EmptyState?: ComponentType<{ onAsk: (text: string) => void }>;
  placeholder?: string;
}

const noSubscribe = () => () => {};
/** False in the server HTML, true once React has hydrated: the saved history is only readable in the browser. */
const useHydrated = () =>
  useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );

/** The page context of each chat, read when a request is sent (so a CV picked later is used from then on). */
const chatContexts = new Map<string, ChatContext | undefined>();

/** Sets a chat's context right away, for a message sent in the same click (the effect below runs after render). */
export function setChatContext(chatKey: string, context: ChatContext) {
  chatContexts.set(chatKey, context);
}

/** "Posted within" choices on the search page, in days; null = any time. */
const AGE_CHOICES: { days: number | null; label: string }[] = [
  { days: 7, label: 'Last 7 days' },
  { days: 14, label: 'Last 14 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 60, label: 'Last 60 days' },
  { days: null, label: 'Any time' },
];
const DEFAULT_MAX_AGE = 30;
/** The current choice, read when a search message is sent (like chatContexts above). */
const searchMaxAge: { current: number | null } = { current: DEFAULT_MAX_AGE };
const MAX_AGE_KEY = 'work-seeker:max-age-days';

function readMaxAge(): number | null {
  try {
    const saved = localStorage.getItem(MAX_AGE_KEY);
    if (saved === 'any') return null;
    const days = Number(saved);
    return AGE_CHOICES.some(c => c.days === days) ? days : DEFAULT_MAX_AGE;
  } catch {
    return DEFAULT_MAX_AGE;
  }
}

function readSaved(storageKey: string): AssistantMessage[] {
  try {
    const saved = sessionStorage.getItem(storageKey);
    return saved ? (JSON.parse(saved) as AssistantMessage[]) : [];
  } catch {
    return []; // unreadable or blocked storage: start empty
  }
}

export function AssistantChat(props: Props) {
  const hydrated = useHydrated();
  if (!hydrated) return <div className="mx-auto w-full max-w-3xl flex-1" aria-busy="true" />;
  return <Chat {...props} />;
}

function Chat({
  chatKey = 'search',
  context,
  autoStart,
  EmptyState,
  placeholder = 'e.g. Senior backend jobs in Tel Aviv, Node.js or Go',
}: Props) {
  useEffect(() => {
    chatContexts.set(chatKey, context);
  }, [chatKey, context]);
  // The search page's "Posted within" choice, remembered in this browser and sent with every search message.
  const isSearch = chatKey === 'search';
  const [maxAge, setMaxAge] = useState<number | null>(readMaxAge);
  useEffect(() => {
    searchMaxAge.current = maxAge;
    try {
      localStorage.setItem(MAX_AGE_KEY, maxAge === null ? 'any' : String(maxAge));
    } catch {
      // Blocked storage: the choice still applies in this tab.
    }
  }, [maxAge]);
  // The history of this chat survives leaving the page (e.g. to a job and back) within this tab.
  const storageKey = `${CHAT_STORAGE_PREFIX}${chatKey}`;
  const [initialMessages] = useState(() => readSaved(storageKey));
  const [transport] = useState(
    () =>
      new DefaultChatTransport<AssistantMessage>({
        api: '/api/chat',
        body: () => {
          const current = chatContexts.get(chatKey);
          return {
            ...(current ? { context: current } : {}),
            ...(chatKey === 'search' ? { search: { maxAgeDays: searchMaxAge.current } } : {}),
          };
        },
      }),
  );
  const { messages, sendMessage, status, stop, error, addToolApprovalResponse } = useChat<AssistantMessage>({
    id: chatKey,
    messages: initialMessages,
    transport,
    // After you approve or decline (e.g. confirming experience), the agent continues on its own.
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const busy = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    if (busy) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(messages));
    } catch {
      // Full or blocked storage: the chat still works, it just won't be restored.
    }
  }, [messages, busy, storageKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, status]);

  // A message asked for while the agent is still answering (e.g. a CV uploaded mid-reply) waits here
  // and is sent as soon as the reply finishes, instead of being dropped.
  const queued = useRef<string | null>(null);
  const busyNow = useRef(busy);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (busyNow.current) {
      queued.current = trimmed;
      return;
    }
    sendMessage({ text: trimmed });
    setInput('');
  };

  useEffect(() => {
    busyNow.current = busy;
    if (busy || !queued.current) return;
    const text = queued.current;
    queued.current = null;
    sendMessage({ text });
  }, [busy, sendMessage]);

  // Opened from "Tailor my CV": start right away, once, if this chat has no history yet.
  // Scheduled rather than sent inline: in development React mounts twice and the chat aborts the first
  // mount's request on cleanup, so only the mount that stays sends it.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !autoStart || initialMessages.length > 0) return;
    const timer = setTimeout(() => {
      started.current = true;
      sendMessage({ text: autoStart });
    }, 0);
    return () => clearTimeout(timer);
  }, [autoStart, initialMessages.length, sendMessage]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4">
      {messages.length === 0 && EmptyState ? (
        <EmptyState onAsk={send} />
      ) : messages.length === 0 ? (
        <section className="flex flex-col gap-4 py-6">
          <div className="flex flex-col gap-1">
            <h1 className="font-heading text-2xl font-semibold">Find your next high-tech job</h1>
            <p className="text-sm text-muted-foreground">
              Describe the role you want. I search Israeli company careers pages and remote job boards.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map(example => (
              <Button key={example} variant="outline" size="sm" dir="auto" onClick={() => send(example)}>
                {example}
              </Button>
            ))}
          </div>
        </section>
      ) : (
        <ol className="flex flex-col gap-5" aria-label="Conversation">
          {messages.map(message => (
            <li key={message.id} className={message.role === 'user' ? 'flex justify-end' : 'flex flex-col gap-3'}>
              {message.role === 'user' ? (
                <div className="max-w-[85%] rounded-2xl bg-primary px-4 py-2 text-primary-foreground" data-testid="user-message">
                  {message.parts.map((part, i) =>
                    // The "(jobId …)" suffix is for the model; people don't need to see it.
                    part.type === 'text' ? <RichText key={i} text={part.text.replace(/\s*\(jobId [\w-]+\)/, '')} /> : null,
                  )}
                </div>
              ) : (
                message.parts.map((part, i) =>
                  part.type === 'text' ? (
                    <div key={i} data-testid="assistant-message">
                      <RichText text={part.text} />
                    </div>
                  ) : (
                    <ToolPart
                      key={i}
                      part={part}
                      onAsk={send}
                      onApproval={(id, approved) => addToolApprovalResponse({ id, approved })}
                    />
                  ),
                )
              )}
            </li>
          ))}
          {status === 'submitted' && (
            <li role="status" className="text-sm text-muted-foreground">
              Thinking…
            </li>
          )}
        </ol>
      )}

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {friendlyError(error)}
        </p>
      )}
      <div ref={bottomRef} />

      <form
        className="sticky bottom-0 mt-auto flex flex-col gap-2 border-t bg-background/95 py-3 backdrop-blur"
        onSubmit={event => {
          event.preventDefault();
          send(input);
        }}
      >
        {isSearch && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">
              Posted within
              <select
                className="h-7 rounded-full border bg-card px-2 text-xs text-foreground"
                value={maxAge === null ? 'any' : String(maxAge)}
                onChange={event => setMaxAge(event.target.value === 'any' ? null : Number(event.target.value))}
              >
                {AGE_CHOICES.map(choice => (
                  <option key={choice.label} value={choice.days === null ? 'any' : String(choice.days)}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <span>Jobs abroad: remote only</span>
          </div>
        )}
        <div className="flex items-end gap-2">
          <Textarea
            ref={inputRef}
            aria-label="Message"
            dir="auto"
            value={input}
            onChange={event => setInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send(input);
              }
            }}
            placeholder={placeholder}
            rows={1}
            className="max-h-40 min-h-10 resize-none"
          />
          {busy ? (
            <Button type="button" size="icon" variant="outline" onClick={() => stop()} aria-label="Stop">
              <SquareIcon />
            </Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim()}>
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
