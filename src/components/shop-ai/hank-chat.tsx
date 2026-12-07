import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Bot,
  ImageIcon,
  Loader2,
  RotateCcw,
  Send,
  Square,
  TriangleAlert,
  UserRound,
  Volume2,
  Mic,
} from "lucide-react";
import { useHankSpeech } from "@/components/shop-ai/use-hank-speech";
import { VoiceMode } from "@/components/shop-ai/voice-mode";
import { ComposerMenu, CREATE_IMAGE_PREFIX } from "@/components/shop-ai/composer-menu";
import { usePermissions } from "@/components/use-permissions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import {
  ThinkingIndicator,
  ToolActivity,
  type ToolActivityItem,
} from "@/components/shop-ai/tool-activity";
import {
  ACCEPTED_ATTACHMENT_TYPES,
  AttachmentStrip,
  readAttachment,
  validateAttachment,
  type DraftAttachment,
} from "@/components/shop-ai/attachments";
import { DetectedCard } from "@/components/shop-ai/detected-card";
import {
  clearShopAiConversation,
  confirmShopAiMetrics,
  listShopAiMessages,
  sendShopAiMessage,
  type DetectedProposalView,
} from "@/lib/shop-ai.functions";
import { getAiSettings } from "@/lib/ai-settings.functions";
import { reconcileChatMessages, unsavedChatMessages } from "@/lib/ai/hank-chat-reconciliation";
import {
  SHOP_AI_COUNTER_THRESHOLD,
  SHOP_AI_MAX_MESSAGE_CHARS,
  ASSISTANT_DEFAULTS,
  shopAiConfigLabel,
} from "@/lib/ai/model-config";

interface ChatMessage {
  id: string;
  requestId?: string | null;
  role: "user" | "assistant";
  content: string;
  tools?: ToolActivityItem[];
  failed?: boolean;
  attachments?: { name: string; mimeType: string; url?: string | null }[];
  proposals?: DetectedProposalView[];
  authorName?: string;
  isMine?: boolean;
  model?: string | null;
  requestedModel?: string | null;
  reasoningEffort?: string | null;
  requestedFastMode?: boolean | null;
  serviceTiers?: string[];
}

const SUGGESTIONS = [
  "Explain a P0171 lean code to a customer in plain language",
  "Enter today's numbers: gross profit 4,106.22 and 14 cars",
  "Draft a polite text telling a customer their parts are delayed",
];

export function HankChat({ compact = false }: { compact?: boolean }) {
  const fetchMessages = useServerFn(listShopAiMessages);
  const send = useServerFn(sendShopAiMessage);
  const clear = useServerFn(clearShopAiConversation);
  const confirmMetrics = useServerFn(confirmShopAiMetrics);
  const queryClient = useQueryClient();
  const perms = usePermissions();
  const canUseAssistant =
    !perms.isLoading &&
    !perms.error &&
    perms.can("use_assistant") &&
    perms.can("view_customer_details");

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [readingFiles, setReadingFiles] = useState(false);
  const readingFilesRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<ChatMessage[]>([]);
  const sendInFlight = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const initialScrollDone = useRef(false);

  const {
    data: saved,
    isLoading,
    error: historyError,
    refetch,
  } = useQuery({
    queryKey: ["shop-ai-messages"],
    queryFn: () => fetchMessages(),
    enabled: canUseAssistant,
    // The conversation is shared, so pick up what other staff ask Hank.
    refetchInterval: 15000,
    refetchOnWindowFocus: true,
  });

  const loadSettings = useServerFn(getAiSettings);
  const { data: config, error: configError } = useQuery({
    queryKey: ["ai-settings"],
    queryFn: () => loadSettings(),
    enabled: canUseAssistant,
  });
  const assistantName = config?.settings.assistantName || ASSISTANT_DEFAULTS.name;
  const overLimit = draft.length > SHOP_AI_MAX_MESSAGE_CHARS;
  const conversationVisible = canUseAssistant && !historyError;

  const messages: ChatMessage[] = conversationVisible
    ? reconcileChatMessages<ChatMessage>(
        (saved ?? []).map((row) => ({
          id: row.id,
          requestId: row.requestId,
          failed: row.failed,
          role: row.role,
          content: row.content,
          tools: row.tools as ToolActivityItem[],
          attachments: row.attachments,
          proposals: row.proposals as DetectedProposalView[],
          authorName: row.authorName,
          isMine: row.isMine,
          model: row.model,
          requestedModel: row.requestedModel,
          reasoningEffort: row.reasoningEffort,
          requestedFastMode: row.requestedFastMode,
          serviceTiers: row.serviceTiers,
        })),
        pending,
      )
    : [];

  const mutation = useMutation({
    mutationFn: (payload: { requestId: string; message: string; attachments: DraftAttachment[] }) =>
      send({
        data: {
          requestId: payload.requestId,
          message: payload.message,
          attachments: payload.attachments.map((file) => ({
            name: file.name,
            mimeType: file.mimeType as never,
            dataUrl: file.dataUrl,
          })),
        },
      }),
    onSuccess: async (result, payload) => {
      if (!result.ok) {
        setPending((prev) => [
          ...prev,
          {
            id: result.assistantMessageId ?? `err-${payload.requestId}`,
            requestId: payload.requestId,
            role: "assistant",
            content: result.reply,
            failed: true,
          },
        ]);
      }
      // A tool changed shop data, so refresh every screen that reads it.
      if (result.dataChanged) await queryClient.invalidateQueries();
    },
    onError: (err, payload) => {
      setPending((prev) => [
        ...prev,
        {
          id: `err-${payload.requestId}`,
          requestId: payload.requestId,
          role: "assistant",
          content:
            err instanceof Error ? err.message : `${assistantName} could not answer just now.`,
          failed: true,
        },
      ]);
    },
    onSettled: async () => {
      // A failed or lost response may still have saved the user and answer.
      // Keep optimistic rows until history arrives; polls reconcile by identity too.
      try {
        const history = await refetch();
        if (!history.error && history.data)
          setPending((prev) => unsavedChatMessages(history.data, prev));
      } catch {
        // The history query reports its own error. Preserve pending rows for recovery.
      } finally {
        sendInFlight.current = false;
      }
    },
  });

  const [confirmationError, setConfirmationError] = useState<{
    id: string;
    message: string;
    conflict?: boolean;
  } | null>(null);
  const confirmMutation = useMutation({
    mutationFn: (proposalId: string) => confirmMetrics({ data: { proposalId } }),
    onMutate: () => setConfirmationError(null),
    onSuccess: async (result, proposalId) => {
      const conflict = "conflict" in result && result.conflict === true;
      // A retry may find an already-saved card after the original response was lost.
      // Refresh shop screens for every successful confirmation as well as partial saves.
      if (result.dataChanged || result.ok || conflict) await queryClient.invalidateQueries();
      if (!result.ok)
        setConfirmationError({
          id: proposalId,
          message: result.reply,
          conflict,
        });
      else {
        await queryClient.invalidateQueries({ queryKey: ["shop-ai-messages"] });
        setPending([]);
        toast.success(result.reply);
      }
    },
    onError: (error, proposalId) =>
      setConfirmationError({
        id: proposalId,
        message: error instanceof Error ? error.message : "The numbers could not be saved.",
      }),
  });

  // Only the newest answer still offers Confirm / Edit / Cancel.
  const lastId = messages[messages.length - 1]?.id;
  const isLast = (message: ChatMessage) => message.id === lastId;
  const lastMessage = messages[messages.length - 1];
  const lastAssistantText =
    lastMessage?.role === "assistant" && !lastMessage.failed ? lastMessage.content : "";

  // Voice is a layer on top of the written answer: if it fails, the text stands.
  const speech = useHankSpeech();
  const stopSpeech = speech.stop;
  const voiceOn = Boolean(config?.voice?.enabled) && Boolean(config?.voiceConfigured);
  const [voiceMode, setVoiceMode] = useState(false);
  // In Voice Mode every answer is spoken, whatever the auto-speak setting says.
  const autoSpeak = voiceOn && (Boolean(config?.voice?.autoSpeak) || voiceMode);
  const spokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!conversationVisible) stopSpeech();
  }, [conversationVisible, stopSpeech]);

  useEffect(() => {
    if (!autoSpeak) return;
    const last = messages[messages.length - 1];
    // New answers only — never read an old conversation back on open.
    if (!last || last.role !== "assistant" || last.failed) return;
    if (spokenRef.current === null) {
      spokenRef.current = last.id;
      return;
    }
    if (spokenRef.current === last.id) return;
    spokenRef.current = last.id;
    void speech.play(last.id, last.content);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSpeak, lastId]);

  // Start at the bottom of the conversation and keep the latest message in view.
  const lastMessageId = messages[messages.length - 1]?.id;
  const scrollToBottom = (behavior: ScrollBehavior) => {
    const el = messagesRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  };

  useEffect(() => {
    if (!messagesRef.current) return undefined;
    if (messages.length > 0 && !isLoading && !initialScrollDone.current) {
      const id = window.setTimeout(() => {
        scrollToBottom("auto");
        initialScrollDone.current = true;
      }, 80);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [messages.length, isLoading]);

  useEffect(() => {
    if (!messagesRef.current || !initialScrollDone.current) return;
    scrollToBottom(
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    );
  }, [lastMessageId, mutation.isPending]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function addFiles(files: File[]) {
    if (!conversationVisible || readingFilesRef.current || sendInFlight.current) return;
    readingFilesRef.current = true;
    setReadingFiles(true);
    setAttachError(null);
    let accepted = [...attachments];
    for (const file of files) {
      const problem = validateAttachment(file, accepted.length);
      if (problem) {
        setAttachError(problem);
        continue;
      }
      try {
        accepted = [...accepted, await readAttachment(file)];
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : "That file could not be read.");
      }
    }
    setAttachments(accepted);
    readingFilesRef.current = false;
    setReadingFiles(false);
  }

  function submit(text?: string) {
    const message = (text ?? draft).trim();
    if (
      !conversationVisible ||
      (!message && attachments.length === 0) ||
      mutation.isPending ||
      sendInFlight.current ||
      confirmMutation.isPending ||
      readingFilesRef.current
    )
      return;
    if (message.length > SHOP_AI_MAX_MESSAGE_CHARS) {
      setAttachError(
        `That message is ${message.length.toLocaleString()} characters. The limit is ${SHOP_AI_MAX_MESSAGE_CHARS.toLocaleString()} — nothing was sent. Shorten it or send it in two parts.`,
      );
      return;
    }
    const requestId = crypto.randomUUID();
    // React has not rendered isPending yet when Enter and click fire together.
    sendInFlight.current = true;
    spokenRef.current = lastId ?? "awaiting-reply";
    const outgoing = attachments;
    setDraft("");
    setAttachments([]);
    setAttachError(null);
    setPending((prev) => [
      ...prev,
      {
        id: requestId,
        requestId,
        role: "user",
        content: message,
        attachments: outgoing.map((file) => ({ name: file.name, mimeType: file.mimeType })),
      },
    ]);
    mutation.mutate({ requestId, message, attachments: outgoing });
    inputRef.current?.focus();
  }

  async function reset() {
    if (!conversationVisible || mutation.isPending || sendInFlight.current) return;
    setPending([]);
    setAttachments([]);
    setAttachError(null);
    await clear();
    await queryClient.invalidateQueries({ queryKey: ["shop-ai-messages"] });
    inputRef.current?.focus();
  }

  // TanStack keeps the last successful result after a failed refetch. A denied
  // history read must hide that cached conversation and pending private replies.
  if (!canUseAssistant) {
    return perms.isLoading ? (
      <p role="status">Checking assistant access…</p>
    ) : (
      <p role="alert">Hank requires assistant and private customer-detail access.</p>
    );
  }
  if (historyError) {
    return (
      <div role="alert" className="p-4 text-sm text-destructive">
        Conversation could not be loaded.{" "}
        <Button variant="link" size="sm" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div
      className={
        compact ? "relative flex min-h-0 flex-1 flex-col" : "relative mx-auto w-full max-w-3xl"
      }
    >
      <p
        className="shrink-0 break-words px-4 py-2 text-[11px] text-muted-foreground"
        aria-live="polite"
      >
        {configError
          ? "Hank's configuration could not be loaded."
          : config?.settings
            ? shopAiConfigLabel(config.settings)
            : "Loading Hank's configuration…"}
      </p>
      <div
        inert={voiceMode}
        className={
          compact ? "flex min-h-0 flex-1 flex-col" : "flex h-[calc(100dvh-180px)] min-h-96 flex-col"
        }
      >
        {!compact && (
          <div className="mb-3 flex shrink-0 items-center justify-end">
            {perms.can("change_settings") ? (
              <Button
                variant="outline"
                size="sm"
                onClick={reset}
                disabled={mutation.isPending}
                className="rounded-xl"
              >
                <RotateCcw className="mr-2 h-3.5 w-3.5" /> New conversation
              </Button>
            ) : (
              <div className="flex flex-col items-end gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  disabled
                  className="rounded-xl"
                  aria-describedby="new-conversation-denied-reason"
                >
                  <RotateCcw className="mr-2 h-3.5 w-3.5" /> New conversation
                </Button>
                <p id="new-conversation-denied-reason" className="text-xs text-muted-foreground">
                  Only people who can change settings can start a new conversation.
                </p>
              </div>
            )}
          </div>
        )}

        <Card
          className={
            compact
              ? "relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0 shadow-none"
              : "noise-overlay relative flex min-h-0 flex-1 flex-col overflow-hidden"
          }
        >
          <CardContent
            ref={messagesRef}
            role="log"
            aria-label="Hank conversation"
            aria-live="polite"
            className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain break-words p-4"
          >
            {isLoading && (
              <p className="text-sm text-muted-foreground">Loading your conversation…</p>
            )}

            {!isLoading && !historyError && messages.length === 0 && (
              <div className="py-6 text-center">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Bot className="h-6 w-6" />
                </span>
                <p className="mt-3 eyebrow">Shop assistant</p>
                <h2 className="mt-1 font-display text-xl font-bold">
                  How can {assistantName} help?
                </h2>
                <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                  Ask about diagnostics, tires, maintenance intervals, customer wording or shop
                  process. It will not guess at customer, inventory or sales records.
                </p>
                <div
                  className={
                    compact
                      ? "mt-4 grid gap-2 text-left"
                      : "mt-4 grid gap-2 text-left sm:grid-cols-3"
                  }
                >
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => submit(suggestion)}
                      className="rounded-xl border border-border bg-muted/50 p-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-end gap-2">
                  <div className="max-w-[85%] space-y-1.5">
                    {message.authorName && (
                      <p className="text-right text-[11px] font-semibold text-muted-foreground">
                        {message.isMine ? "You" : message.authorName}
                      </p>
                    )}
                    <div className="whitespace-pre-wrap rounded-2xl bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-sm">
                      {message.content}
                    </div>
                    {(message.attachments ?? []).length > 0 && (
                      <p className="flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                        <ImageIcon className="h-3 w-3" />
                        {(message.attachments ?? []).map((file) => file.name).join(", ")}
                      </p>
                    )}
                  </div>
                  <span className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground sm:flex">
                    <UserRound className="h-3.5 w-3.5" />
                  </span>
                </div>
              ) : (
                <div key={message.id} className="flex gap-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Bot className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {message.requestedModel && (
                      <p className="mb-1 break-words text-[10px] text-muted-foreground">
                        {message.model
                          ? `Model: ${message.model}`
                          : `Requested model: ${message.requestedModel}; actual model unreported`}{" "}
                        · {message.reasoningEffort} thinking ·{" "}
                        {message.requestedFastMode ? "Fast requested" : "Standard requested"} ·
                        Processed:{" "}
                        {(message.serviceTiers?.length ? message.serviceTiers : ["unreported"])
                          .map((tier) =>
                            tier === "default"
                              ? "Standard"
                              : tier === "fast" || tier === "priority"
                                ? "Fast"
                                : "unreported",
                          )
                          .join(" / ")}
                      </p>
                    )}
                    <ToolActivity items={message.tools} />
                    <div
                      className={
                        message.failed
                          ? "whitespace-pre-wrap rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                          : "whitespace-pre-wrap text-sm leading-relaxed text-foreground"
                      }
                    >
                      {message.content}
                    </div>
                    {(message.attachments ?? [])
                      .filter((file) => file.mimeType.startsWith("image/") && file.url)
                      .map((file) => (
                        <a
                          key={file.url}
                          href={file.url ?? "#"}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 block w-fit overflow-hidden rounded-xl border border-border"
                        >
                          <img src={file.url ?? ""} alt={file.name} className="max-h-80 w-auto" />
                          <span className="block px-2 py-1 text-[11px] text-muted-foreground">
                            {file.name} — open or save
                          </span>
                        </a>
                      ))}
                    {voiceOn && !message.failed && message.content.trim().length > 0 && (
                      <div className="mt-1.5 flex items-center gap-2">
                        {speech.playingId === message.id ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-full px-2 text-xs"
                            onClick={speech.stop}
                          >
                            <Square className="mr-1.5 h-3 w-3" /> Stop
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-full px-2 text-xs text-muted-foreground"
                            aria-label={`Read this answer out loud`}
                            disabled={speech.loadingId === message.id}
                            onClick={() => void speech.play(message.id, message.content)}
                          >
                            {speech.loadingId === message.id ? (
                              <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                            ) : (
                              <Volume2 className="mr-1.5 h-3 w-3" />
                            )}
                            {speech.loadingId === message.id ? "Preparing…" : "Listen"}
                          </Button>
                        )}
                        {speech.error &&
                          speech.playingId === null &&
                          speech.loadingId === null &&
                          isLast(message) && (
                            <span className="text-[11px] text-muted-foreground">
                              {speech.error}
                            </span>
                          )}
                      </div>
                    )}
                    {isLast(message) &&
                      (message.proposals ?? []).map((proposal) => (
                        <DetectedCard
                          key={proposal.id}
                          proposal={proposal}
                          disabled={mutation.isPending || confirmMutation.isPending}
                          onRespond={(text) => submit(text)}
                          onConfirm={(id) => {
                            if (
                              conversationVisible &&
                              !sendInFlight.current &&
                              !confirmMutation.isPending
                            )
                              confirmMutation.mutate(id);
                          }}
                          stale={
                            confirmationError?.id === proposal.id &&
                            confirmationError.conflict === true
                          }
                          saveError={
                            confirmationError?.id === proposal.id ? confirmationError.message : null
                          }
                        />
                      ))}
                  </div>
                </div>
              ),
            )}

            {mutation.isPending && (
              <div className="flex gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Bot className="h-4 w-4" />
                </span>
                <ThinkingIndicator />
              </div>
            )}
            <div ref={endRef} />
          </CardContent>
        </Card>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void addFiles(Array.from(e.dataTransfer.files));
          }}
          className={`${compact ? "shrink-0 rounded-none border-x-0 border-b-0" : "mt-4 rounded-2xl shadow-card"} border bg-card p-3 transition-colors ${
            dragging ? "border-primary bg-primary/5" : "border-border/80"
          }`}
        >
          <AttachmentStrip
            items={attachments}
            disabled={mutation.isPending || readingFiles}
            onRemove={(id) => setAttachments((prev) => prev.filter((file) => file.id !== id))}
          />

          {attachError && (
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-destructive">
              <TriangleAlert className="h-3.5 w-3.5" /> {attachError}
            </p>
          )}

          <div className="flex items-end gap-2">
            <ComposerMenu
              disabled={mutation.isPending || readingFiles}
              onAttach={() => fileRef.current?.click()}
              onTakePhoto={() => cameraRef.current?.click()}
              onCreateImage={() => {
                setDraft(CREATE_IMAGE_PREFIX);
                inputRef.current?.focus();
              }}
            />
            <Textarea
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files);
                if (files.length > 0) {
                  e.preventDefault();
                  void addFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={`Message ${assistantName}…`}
              rows={compact ? 1 : 3}
              aria-label={`Message ${assistantName}`}
              className="min-h-10 min-w-0 flex-1 resize-none border-transparent bg-muted/60 focus-visible:border-primary/40"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={mutation.isPending || readingFiles}
              aria-label={`Voice Mode — talk with ${assistantName}`}
              title="Voice Mode"
              onClick={() => setVoiceMode(true)}
              className="h-9 w-9 shrink-0 rounded-full"
            >
              <Mic className="h-4 w-4" />
            </Button>
            <Button
              type="submit"
              size="icon"
              disabled={
                mutation.isPending ||
                readingFiles ||
                overLimit ||
                (draft.trim().length === 0 && attachments.length === 0)
              }
              aria-label="Send message"
              className="h-9 w-9 shrink-0 rounded-full"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {readingFiles
              ? "Preparing attachments…"
              : "Attach photos or PDFs · Enter to send · Shift + Enter for a new line"}
          </p>

          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPTED_ATTACHMENT_TYPES.join(",")}
            className="hidden"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />

          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />

          {draft.length >= SHOP_AI_COUNTER_THRESHOLD && (
            <p
              className={`mt-1 text-right text-[11px] ${overLimit ? "font-medium text-destructive" : "text-muted-foreground"}`}
            >
              {draft.length.toLocaleString()} / {SHOP_AI_MAX_MESSAGE_CHARS.toLocaleString()}{" "}
              characters
            </p>
          )}
        </form>
      </div>

      {voiceMode && (
        <VoiceMode
          embedded={compact}
          assistantName={assistantName}
          busy={mutation.isPending}
          speaking={speech.playingId !== null || speech.loadingId !== null}
          inputMode={
            config?.voice?.wakeEnabled
              ? "wake"
              : config?.voice?.inputMode === "wake"
                ? "auto"
                : (config?.voice?.inputMode ?? "auto")
          }
          autoListen={config?.voice?.autoListen !== false}
          wakePhrase={config?.voice?.wakePhrase?.trim() || "Hey Hank"}
          wakeSound={config?.voice?.wakeSound !== false}
          wakeResponse={Boolean(config?.voice?.wakeResponse)}
          wakeTimeoutSeconds={config?.voice?.wakeTimeoutSeconds ?? 30}
          caption={lastAssistantText}
          onSubmit={(text) => submit(text)}
          onAcknowledge={(text) => void speech.play("hank-wake-ack", text)}
          getOutputLevel={speech.getOutputLevel}
          onStopSpeaking={speech.stop}
          onExit={() => {
            speech.stop();
            setVoiceMode(false);
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        />
      )}
    </div>
  );
}
