import type { ChatEvent, ChatStarted, ConversationWithMessages } from '../../shared/chat';
import { MAX_CHAT_TEXT_LENGTH } from '../../shared/chat';
import type { Conversation, Message, StopReason } from '../../shared/conversations';
import { AppFailure, type ErrorCode } from '../../shared/errors';
import type { Mode } from '../../shared/modes';
import type { ProviderId } from '../../shared/providers';
import type { Settings } from '../../shared/settings';
import type { AIImage, AIMessage, AIProvider } from '../ai/types';
import { IMAGE_MARKER } from '../../shared/screen';
import type { ConversationRepository } from '../storage/conversation-repository';
import { buildContext } from './context-builder';
import type { KnowledgeSnippet } from '../knowledge/retriever';
import { renderChatSystem, withKnowledge } from '../prompts/templates';

/** Events to the page are batched to at most one per this many milliseconds. */
export const EMIT_INTERVAL_MS = 33;
/** A reply is saved while it grows, at most this often. */
export const SAVE_INTERVAL_MS = 1000;
/** A reply this long ends as complete with stop reason `length`. */
export const MAX_REPLY_LENGTH = 900_000;
export const MAX_TITLE_CHARS = 60;

export interface ModelLimits {
  contextWindow: number | null;
  maxOutputTokens: number | null;
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ChatServiceOptions {
  repository: ConversationRepository;
  providers: Record<ProviderId, Pick<AIProvider, 'stream'>>;
  /** From the saved model list only. Null when the model is not known. */
  limitsOf: (provider: ProviderId, model: string) => ModelLimits | null;
  settings: {
    get(): Pick<Settings, 'chatTarget'>;
    update(patch: { chatTarget: Settings['chatTarget'] }): unknown;
  };
  /** The mode of now (issue 17), which shapes the system text of every request. Without it the base text is used. */
  mode?: () => Mode | null;
  /** Issue 20: the best excerpts of the user's documents for a query. Asked only when the mode uses knowledge. */
  knowledge?: (query: string) => KnowledgeSnippet[];
  /**
   * Issue 18: turns an image id into the image for one request, and forgets it. Throws `image_not_available` or
   * `screen_context_off`. Without it a message cannot carry an image.
   */
  takeImage?: (imageId: string, provider: ProviderId) => AIImage;
  /** A failing or missing window must never stop a reply: errors from this are swallowed. */
  emit: (name: 'chat:event', payload: ChatEvent) => void;
  now: () => number;
  timers?: Timers;
  /** A reply ended as failed. Codes only: never text. */
  onFailure?: (provider: ProviderId, code: ErrorCode) => void;
}

export interface SendRequest {
  conversationId: string | null;
  provider: ProviderId;
  model: string;
  text: string;
  imageId?: string;
}
export interface RetryRequest {
  conversationId: string;
  provider: ProviderId;
  model: string;
}

export interface ChatService {
  send(request: SendRequest): ChatStarted;
  retry(request: RetryRequest): ChatStarted;
  /** Resolves with the stored message, or null when no reply was running. */
  stop(conversationId: string): Promise<Message | null>;
  get(id: string): ConversationWithMessages;
  latest(): ConversationWithMessages | null;
  /** Synchronous: saves partial texts as `stopped` and refuses new work. Writes nothing afterwards. */
  shutdown(): void;
  /** Aborts every reply and forgets it without writing or emitting. Call before the history is cleared. */
  abandonAll(): void;
  /** The same for one conversation, for deleting it. */
  abandon(conversationId: string): void;
}

interface Outcome {
  status: 'complete' | 'stopped' | 'failed';
  errorCode: ErrorCode | null;
  stopReason: StopReason | null;
}

interface Active {
  /** Issue 22: when the reply began, when its first text came (ms since `startedAt`), and what the provider counted. */
  startedAt: number;
  firstTokenMs: number | null;
  usage: { inputTokens: number; outputTokens: number } | null;
  conversationId: string;
  messageId: string;
  provider: ProviderId;
  model: string;
  request: { model: string; system: string; messages: AIMessage[] };
  /** Everything received so far. */
  text: string;
  /** How much of `text` the page has been sent. */
  emitted: number;
  /** The text last written to the database, so an unchanged reply is not written again. */
  saved: string;
  lastSaveAt: number;
  controller: AbortController;
  flushTimer: unknown;
  /** Waits until the next save is allowed, when the text changed too recently to save it now. */
  saveTimer: unknown;
  startTimer: unknown;
  /** Set once, by whoever ends the reply first. Everything that arrives later is dropped. */
  settled: boolean;
}

const INVALID = (text: string) => new AppFailure('invalid_request', text);

/** The text without a trailing half of a surrogate pair, which cannot be sent or stored as it is. */
export function safeEnd(text: string, end: number): number {
  if (end <= 0 || end > text.length) return Math.max(0, Math.min(end, text.length));
  const code = text.charCodeAt(end - 1);
  return code >= 0xd800 && code <= 0xdbff ? end - 1 : end;
}

/** The first non-empty line, at most 60 characters, cut at a word with "…" where possible. */
export function titleFrom(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\s+/g, ' '))
      .find((l) => l !== '') ?? '';
  const chars = Array.from(line);
  if (chars.length <= MAX_TITLE_CHARS) return line;
  const head = chars.slice(0, MAX_TITLE_CHARS - 1);
  const space = head.lastIndexOf(' ');
  const cut = space > 0 ? head.slice(0, space) : head;
  return `${cut.join('').trimEnd()}…`;
}

export function createChatService(options: ChatServiceOptions): ChatService {
  const { repository: repo, providers, limitsOf, settings, now } = options;
  const timers: Timers = options.timers ?? {
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const active = new Map<string, Active>();
  let closed = false;

  function emit(event: ChatEvent): void {
    try {
      options.emit('chat:event', event);
    } catch {
      // A failing window or listener must never stop the reply or its saving.
    }
  }

  /** Stops everything the reply still has scheduled. After this nothing of it runs. */
  function retire(a: Active): void {
    a.settled = true;
    if (a.flushTimer !== null) timers.clearTimeout(a.flushTimer);
    if (a.saveTimer !== null) timers.clearTimeout(a.saveTimer);
    if (a.startTimer !== null) timers.clearTimeout(a.startTimer);
    a.saveTimer = null;
    a.flushTimer = null;
    a.startTimer = null;
    if (active.get(a.conversationId) === a) active.delete(a.conversationId);
    a.controller.abort();
    // The image is not kept a moment longer than the request needs it.
    for (const m of a.request.messages) delete m.image;
  }

  function flush(a: Active): void {
    const end = safeEnd(a.text, a.text.length);
    if (end > a.emitted) {
      emit({
        type: 'delta',
        conversationId: a.conversationId,
        messageId: a.messageId,
        offset: a.emitted,
        text: a.text.slice(a.emitted, end),
      });
      a.emitted = end;
    }
  }

  /** The reply cannot be written because its conversation is gone (deleted, or the history was cleared). */
  const isGone = (error: unknown) => error instanceof AppFailure && error.error.code === 'not_found';

  function saveIfDue(a: Active): void {
    const text = a.text.slice(0, safeEnd(a.text, a.text.length));
    if (text === a.saved || now() - a.lastSaveAt < SAVE_INTERVAL_MS) return;
    try {
      repo.messages.update(a.messageId, { text });
      a.saved = text;
      a.lastSaveAt = now();
    } catch (error) {
      if (isGone(error)) return retire(a);
      settle(a, { status: 'failed', errorCode: 'storage_failed', stopReason: null });
    }
  }

  function onFlushTimer(a: Active): void {
    a.flushTimer = null;
    if (a.settled) return;
    flush(a);
    saveIfDue(a);
    scheduleSave(a);
  }

  /** Text that could not be saved yet is saved as soon as the interval allows, even if no more text arrives. */
  function scheduleSave(a: Active): void {
    if (a.settled || a.saveTimer !== null) return;
    if (a.text.slice(0, safeEnd(a.text, a.text.length)) === a.saved) return;
    const wait = Math.max(0, SAVE_INTERVAL_MS - (now() - a.lastSaveAt));
    a.saveTimer = timers.setTimeout(() => {
      a.saveTimer = null;
      if (a.settled) return;
      flush(a);
      saveIfDue(a);
      scheduleSave(a);
    }, wait);
  }

  function onText(a: Active, delta: string): void {
    if (a.settled || delta === '') return;
    if (a.firstTokenMs === null) a.firstTokenMs = Math.max(0, now() - a.startedAt);
    a.text += delta;
    let full = false;
    if (a.text.length >= MAX_REPLY_LENGTH) {
      a.text = a.text.slice(0, safeEnd(a.text, MAX_REPLY_LENGTH));
      full = true;
    }
    if (full) return void settle(a, { status: 'complete', errorCode: null, stopReason: 'length' });
    if (a.flushTimer === null) a.flushTimer = timers.setTimeout(() => onFlushTimer(a), EMIT_INTERVAL_MS);
  }

  /** The one place a reply ends. Synchronous, so a stop and a `done` at the same moment cannot both win. */
  function settle(a: Active, outcome: Outcome): Message | null {
    if (a.settled) return null;
    retire(a);
    flush(a);
    let message: Message;
    try {
      message = repo.messages.update(a.messageId, {
        text: a.text,
        status: outcome.status,
        errorCode: outcome.errorCode,
        stopReason: outcome.stopReason,
        firstTokenMs: a.firstTokenMs,
        totalMs: Math.max(0, now() - a.startedAt),
        inputTokens: a.usage?.inputTokens ?? null,
        outputTokens: a.usage?.outputTokens ?? null,
      });
    } catch (error) {
      if (isGone(error)) return null;
      message = failedFallback(a);
    }
    if (outcome.status === 'failed') options.onFailure?.(a.provider, outcome.errorCode ?? 'unknown');
    emit({ type: 'finished', message });
    return message;
  }

  /** The final write failed: try to at least end the row, then report what the page already knows. */
  function failedFallback(a: Active): Message {
    const patch = { status: 'failed', errorCode: 'storage_failed', stopReason: null } as const;
    try {
      return repo.messages.update(a.messageId, { ...patch, text: a.saved });
    } catch {
      // Still not possible: the row is repaired at the next start.
    }
    return {
      id: a.messageId,
      conversationId: a.conversationId,
      seq: 0,
      role: 'assistant',
      text: a.text,
      unreadable: false,
      status: 'failed',
      provider: a.provider,
      model: a.model,
      errorCode: 'storage_failed',
      stopReason: null,
      knowledgeRefs: [],
      createdAt: now(),
    };
  }

  async function run(a: Active): Promise<void> {
    try {
      let stopReason: StopReason | null = null;
      for await (const event of providers[a.provider].stream(a.request, a.controller.signal)) {
        if (a.settled) return;
        if (event.type === 'text') onText(a, event.delta);
        else {
          stopReason = event.stopReason;
          a.usage = event.usage ?? null;
        }
      }
      if (a.settled) return;
      // A stream that ends without `done` is a broken one.
      settle(
        a,
        stopReason === null
          ? { status: 'failed', errorCode: 'network', stopReason: null }
          : { status: 'complete', errorCode: null, stopReason },
      );
    } catch (error) {
      if (a.settled) return;
      const code: ErrorCode = error instanceof AppFailure ? error.error.code : 'unknown';
      settle(a, { status: 'failed', errorCode: code, stopReason: null });
    }
  }

  /** Registers the reply and starts its request after the caller has its answer. */
  function begin(
    conversationId: string,
    assistant: Message,
    provider: ProviderId,
    model: string,
    context: Active['request'],
  ) {
    const a: Active = {
      conversationId,
      messageId: assistant.id,
      provider,
      model,
      request: context,
      startedAt: now(),
      firstTokenMs: null,
      usage: null,
      text: '',
      emitted: 0,
      saved: '',
      lastSaveAt: now(),
      controller: new AbortController(),
      flushTimer: null,
      saveTimer: null,
      startTimer: null,
      settled: false,
    };
    active.set(conversationId, a);
    a.startTimer = timers.setTimeout(() => {
      a.startTimer = null;
      if (!a.settled) void run(a);
    }, 0);
  }

  /**
   * The excerpts for the newest user message, when the mode uses knowledge. The query is that message and the one
   * before it, so a short follow-up still finds its topic.
   */
  function knowledgeFor(messages: readonly Message[]): KnowledgeSnippet[] {
    if (!options.knowledge || !options.mode?.()?.useKnowledge) return [];
    const asked = messages.filter((m) => m.role === 'user' && m.text !== null && !m.unreadable);
    const current = asked.at(-1)?.text;
    if (!current) return [];
    const before = asked.at(-2)?.text;
    try {
      return options.knowledge(before ? `${current}\n${before.slice(0, 1_000)}` : current);
    } catch {
      return []; // Knowledge is a help: a failing search never stops a message.
    }
  }

  function requestFor(
    messages: Message[],
    provider: ProviderId,
    model: string,
    image?: AIImage,
    snippets: readonly KnowledgeSnippet[] = [],
  ) {
    const limits = limitsOf(provider, model);
    const context = buildContext({
      messages,
      contextWindow: limits?.contextWindow ?? null,
      maxOutputTokens: limits?.maxOutputTokens ?? null,
    });
    const request: Active['request'] = {
      model,
      system: renderChatSystem(options.mode?.() ?? null, image !== undefined, snippets.length > 0),
      messages: context.messages.map((m): AIMessage => ({ ...m })),
    };
    // The image goes with the newest user message, the one being asked now.
    const last = request.messages.at(-1);
    if (image && last?.role === 'user') last.image = image;
    if (snippets.length > 0 && last?.role === 'user') last.text = withKnowledge(last.text, snippets);
    return { context, request };
  }

  function rememberTarget(provider: ProviderId, model: string): void {
    try {
      const current = settings.get().chatTarget;
      if (current?.provider !== provider || current.model !== model)
        settings.update({ chatTarget: { provider, model } });
    } catch {
      // Remembering the choice is a convenience; it must not fail a message.
    }
  }

  function checkOpen(): void {
    if (closed) throw new AppFailure('cancelled', 'Sideglass is closing.');
  }

  function start(
    conversation: Conversation,
    user: Message | null,
    assistant: Message,
    built: ReturnType<typeof requestFor>,
    target: SendTarget,
  ): ChatStarted {
    const { context, request } = built;
    begin(conversation.id, assistant, target.provider, target.model, request);
    rememberTarget(target.provider, target.model);
    return { conversation, userMessage: user, assistantMessage: assistant, trimmed: context.trimmed };
  }

  interface SendTarget {
    provider: ProviderId;
    model: string;
  }

  const service: ChatService = {
    send({ conversationId, provider, model, text, imageId }) {
      checkOpen();
      const trimmed = text.trim();
      if (trimmed === '' || trimmed.length > MAX_CHAT_TEXT_LENGTH)
        throw INVALID('The message must be 1 to 200,000 characters.');
      if (conversationId !== null && active.has(conversationId)) {
        throw new AppFailure('busy', 'This conversation is already waiting for a reply.');
      }
      // After every other check: taking the image uses it up.
      let image: AIImage | undefined;
      if (imageId !== undefined) {
        if (!options.takeImage) throw new AppFailure('screen_context_off', 'Screen context is turned off.');
        image = options.takeImage(imageId, provider);
      }
      const clean = image ? `${trimmed}\n${IMAGE_MARKER}` : trimmed;
      const stored = repo.atomic(() => {
        let conversation =
          conversationId === null
            ? repo.conversations.create({ title: titleFrom(clean), provider, model })
            : repo.conversations.get(conversationId);
        if (conversation.provider !== provider || conversation.model !== model) {
          conversation = repo.conversations.setModel(conversation.id, { provider, model });
        }
        const user = repo.messages.append(conversation.id, {
          role: 'user',
          text: clean,
          status: 'complete',
          provider: null,
          model: null,
        });
        const snippets = knowledgeFor(repo.messages.list(conversation.id));
        const assistant = repo.messages.append(conversation.id, {
          role: 'assistant',
          text: '',
          status: 'streaming',
          provider,
          model,
          knowledgeRefs: [...new Set(snippets.map((s) => s.itemId))],
        });
        return {
          conversation,
          user,
          assistant,
          built: requestFor(repo.messages.list(conversation.id), provider, model, image, snippets),
        };
      });
      return start(stored.conversation, stored.user, stored.assistant, stored.built, { provider, model });
    },

    retry({ conversationId, provider, model }) {
      checkOpen();
      if (active.has(conversationId)) throw new AppFailure('busy', 'This conversation is already waiting for a reply.');
      const stored = repo.atomic(() => {
        let conversation = repo.conversations.get(conversationId);
        const last = repo.messages.list(conversationId).at(-1);
        const replaceable = last?.role === 'assistant' && (last.status === 'failed' || last.status === 'stopped');
        if (!last || !(replaceable || last.role === 'user')) {
          throw INVALID('There is no reply to try again.');
        }
        // The image was used up by the first try and is never stored: asking again would send the text alone.
        const asked = replaceable ? repo.messages.list(conversationId).at(-2) : last;
        if (asked?.role === 'user' && asked.text?.endsWith(IMAGE_MARKER)) {
          throw new AppFailure('image_not_available', 'The image is no longer available. Attach it again.');
        }
        if (replaceable) repo.messages.remove(last.id);
        if (conversation.provider !== provider || conversation.model !== model) {
          conversation = repo.conversations.setModel(conversation.id, { provider, model });
        }
        const snippets = knowledgeFor(repo.messages.list(conversationId));
        const assistant = repo.messages.append(conversationId, {
          role: 'assistant',
          text: '',
          status: 'streaming',
          provider,
          model,
          knowledgeRefs: [...new Set(snippets.map((s) => s.itemId))],
        });
        return {
          conversation,
          assistant,
          built: requestFor(repo.messages.list(conversationId), provider, model, undefined, snippets),
        };
      });
      return start(stored.conversation, null, stored.assistant, stored.built, { provider, model });
    },

    stop(conversationId) {
      const a = active.get(conversationId);
      if (!a) return Promise.resolve(null);
      return Promise.resolve(settle(a, { status: 'stopped', errorCode: null, stopReason: null }));
    },

    get(id) {
      const conversation = repo.conversations.get(id);
      return { conversation, messages: overlay(repo.messages.list(id)) };
    },

    latest() {
      const conversation = repo.conversations.list()[0];
      if (!conversation) return null;
      return { conversation, messages: overlay(repo.messages.list(conversation.id)) };
    },

    shutdown() {
      closed = true;
      for (const a of [...active.values()]) {
        if (a.settled) continue;
        retire(a);
        try {
          repo.messages.update(a.messageId, { text: a.text, status: 'stopped', errorCode: null, stopReason: null });
        } catch {
          // The row stays `streaming` and becomes `failed` / `interrupted` at the next start.
        }
      }
      active.clear();
    },

    abandonAll() {
      for (const a of [...active.values()]) retire(a);
      active.clear();
    },

    abandon(conversationId) {
      const a = active.get(conversationId);
      if (a) retire(a);
    },
  };

  /** A reply that is still running shows the text received so far, not the older saved text. */
  function overlay(messages: Message[]): Message[] {
    const running = new Map([...active.values()].map((a) => [a.messageId, a]));
    if (running.size === 0) return messages;
    return messages.map((m) => {
      const a = running.get(m.id);
      return a && m.status === 'streaming' ? { ...m, text: a.text, unreadable: false } : m;
    });
  }

  return service;
}
