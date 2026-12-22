import { create } from 'zustand';
import { DEFAULT_MODELS } from '../../shared/ai';
import type { ChatEvent, ChatStarted } from '../../shared/chat';
import type { Conversation, Message } from '../../shared/conversations';
import type { AppError, Result } from '../../shared/errors';
import type { ProviderId } from '../../shared/providers';

export interface ChatTarget {
  provider: ProviderId;
  model: string;
}

/** Used until the user picks a model and the main process has saved one as `chatTarget`. */
export const DEFAULT_TARGET: ChatTarget = { provider: 'anthropic', model: DEFAULT_MODELS.anthropic };

interface ChatState {
  loaded: boolean;
  conversation: Conversation | null;
  messages: Message[];
  /** True when older messages were left out of what the model sees. */
  trimmed: boolean;
  /** The id of the assistant message that is being written, or null. */
  runningId: string | null;
  target: ChatTarget;
  /** A failure of a send, retry or load that left no message to show it on. */
  error: AppError | null;
  /** Bumped by `focusModel`; the model picker focuses itself when it changes. */
  modelFocusTick: number;
  /** Loads the latest conversation and the last used model, and listens for events. Returns the stop function. */
  init(): () => void;
  /** `imageId` is an image held by the main process (issue 18); it is used up by this send. */
  send(text: string, imageId?: string): Promise<boolean>;
  stop(): Promise<void>;
  retry(): Promise<void>;
  newChat(): void;
  /** Opens a saved conversation. Resolves with an error message, or null. */
  open(id: string): Promise<string | null>;
  /** Replaces the open conversation's own record (after a rename). */
  setConversation(conversation: Conversation): void;
  /** The first-run state: no conversation and the default model. */
  reset(): void;
  setTarget(target: ChatTarget): void;
  focusModel(): void;
  /** Exposed for tests and for `init`. */
  handleEvent(event: ChatEvent): void;
}

const runningOf = (messages: Message[]): string | null => messages.find((m) => m.status === 'streaming')?.id ?? null;

/** Replaces the message with the same id, or adds it in `seq` order. */
export function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((m) => m.id === message.id);
  if (index >= 0) return messages.map((m, i) => (i === index ? message : m));
  return [...messages, message].sort((a, b) => a.seq - b.seq);
}

export type DeltaOutcome = { kind: 'applied'; messages: Message[] } | { kind: 'mismatch' };

/** Adds the delta when the text so far has exactly the length the main process says; otherwise asks for a reload. */
export function applyDelta(messages: Message[], delta: Extract<ChatEvent, { type: 'delta' }>): DeltaOutcome {
  const target = messages.find((m) => m.id === delta.messageId);
  if (!target || target.role !== 'assistant') return { kind: 'mismatch' };
  const current = target.text ?? '';
  if (current.length !== delta.offset) return { kind: 'mismatch' };
  return {
    kind: 'applied',
    messages: messages.map((m) => (m === target ? { ...m, text: current + delta.text } : m)),
  };
}

export const useChatStore = create<ChatState>((set, get) => {
  /** Events that arrive while `send` or `retry` is still waiting for its answer are applied after it. */
  let inFlight = 0;
  let held: ChatEvent[] = [];
  let reloadToken = 0;

  const fail = (error: AppError) => set({ error });

  const reload = async (id: string) => {
    const token = ++reloadToken;
    const result = await window.sideglass.conversations.get(id);
    if (token !== reloadToken || get().conversation?.id !== id) return;
    if (!result.ok) return fail(result.error);
    set({
      conversation: result.value.conversation,
      messages: result.value.messages,
      runningId: runningOf(result.value.messages),
    });
  };

  const handleEvent = (event: ChatEvent) => {
    if (inFlight > 0) {
      held.push(event);
      return;
    }
    const { conversation, messages } = get();
    if (!conversation) return;
    if (event.type === 'delta') {
      if (event.conversationId !== conversation.id) return;
      const outcome = applyDelta(messages, event);
      if (outcome.kind === 'applied') set({ messages: outcome.messages });
      else void reload(conversation.id);
      return;
    }
    const message = event.message;
    if (message.conversationId !== conversation.id) return;
    const next = upsertMessage(messages, message);
    set({ messages: next, runningId: runningOf(next) });
  };

  /** Runs a start request (send or retry) while holding events, then applies the answer and the held events. */
  const start = async (
    request: () => Promise<Result<ChatStarted>>,
    prepare: (messages: Message[]) => Message[],
  ): Promise<boolean> => {
    inFlight++;
    set({ error: null });
    let result: Result<ChatStarted>;
    try {
      result = await request();
    } finally {
      inFlight--;
    }
    const events = held;
    if (inFlight === 0) held = [];
    if (!result.ok) {
      fail(result.error);
      if (inFlight === 0) events.forEach(handleEvent);
      return false;
    }
    const { conversation, userMessage, assistantMessage, trimmed } = result.value;
    const base = get().conversation?.id === conversation.id ? prepare(get().messages) : [];
    let messages = base;
    if (userMessage) messages = upsertMessage(messages, userMessage);
    messages = upsertMessage(messages, assistantMessage);
    ++reloadToken;
    set({ conversation, messages, trimmed, runningId: runningOf(messages) });
    if (inFlight === 0) events.forEach(handleEvent);
    return true;
  };

  return {
    loaded: false,
    conversation: null,
    messages: [],
    trimmed: false,
    runningId: null,
    target: DEFAULT_TARGET,
    error: null,
    modelFocusTick: 0,
    handleEvent,

    init() {
      const api = window.sideglass;
      const stop = api.chat.onEvent(handleEvent);
      let active = true;
      void (async () => {
        const [settings, latest] = await Promise.all([api.settings.get(), api.conversations.latest()]);
        if (!active) return;
        if (settings.ok && settings.value.chatTarget) set({ target: settings.value.chatTarget });
        // A send that started before the load finished wins over the older conversation.
        if (latest.ok && latest.value && !get().conversation) {
          const { conversation, messages } = latest.value;
          set({ conversation, messages, runningId: runningOf(messages), trimmed: false });
        } else if (!latest.ok && latest.error.code !== 'history_locked') {
          fail(latest.error);
        }
        set({ loaded: true });
      })();
      return () => {
        active = false;
        stop();
      };
    },

    send(text, imageId) {
      const trimmed = text.trim();
      const { runningId, conversation, target } = get();
      if (!trimmed || runningId) return Promise.resolve(false);
      return start(
        () =>
          window.sideglass.chat.send({
            conversationId: conversation?.id ?? null,
            provider: target.provider,
            model: target.model,
            text,
            ...(imageId ? { imageId } : {}),
          }),
        (messages) => messages,
      );
    },

    async stop() {
      const { conversation, runningId } = get();
      if (!conversation || !runningId) return;
      const result = await window.sideglass.chat.stop(conversation.id);
      if (!result.ok) return fail(result.error);
      if (result.value && get().conversation?.id === conversation.id) {
        const next = upsertMessage(get().messages, result.value);
        set({ messages: next, runningId: runningOf(next) });
      }
    },

    async retry() {
      const { conversation, runningId, target } = get();
      if (!conversation || runningId) return;
      await start(
        () =>
          window.sideglass.chat.retry({
            conversationId: conversation.id,
            provider: target.provider,
            model: target.model,
          }),
        // The main process deletes a failed or stopped last reply when it makes the new one.
        (messages) => {
          const last = messages.at(-1);
          return last && last.role === 'assistant' && (last.status === 'failed' || last.status === 'stopped')
            ? messages.slice(0, -1)
            : messages;
        },
      );
    },

    newChat() {
      // A reply that is still running keeps going in its conversation; its events are ignored from now on.
      ++reloadToken;
      held = [];
      set({ conversation: null, messages: [], trimmed: false, runningId: null, error: null });
    },

    async open(id) {
      const token = ++reloadToken;
      held = [];
      const result = await window.sideglass.conversations.get(id);
      if (token !== reloadToken) return null;
      if (!result.ok) return result.error.message;
      const { conversation, messages } = result.value;
      const last = [...messages].reverse().find((m) => m.provider && m.model);
      set({
        conversation,
        messages,
        trimmed: false,
        runningId: runningOf(messages),
        error: null,
        ...(last?.provider && last.model ? { target: { provider: last.provider, model: last.model } } : {}),
      });
      return null;
    },

    setConversation(conversation) {
      if (get().conversation?.id === conversation.id) set({ conversation });
    },

    reset() {
      get().newChat();
      set({ target: DEFAULT_TARGET });
    },

    setTarget(target) {
      set({ target });
    },

    focusModel() {
      set((s) => ({ modelFocusTick: s.modelFocusTick + 1 }));
    },
  };
});
