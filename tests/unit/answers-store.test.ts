import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import type { AnswerDeltaEvent, AnswerResponse } from '../../src/shared/answers';
import {
  actionsFor,
  copyableText,
  threadOfEvent,
  threadOfRoot,
  typedRoots,
  upsertResponse,
  useAnswersStore,
} from '../../src/renderer/stores/answers-store';

const response = (over: Partial<AnswerResponse> = {}): AnswerResponse => ({
  id: 'r1',
  sessionId: 's1',
  eventId: 'e1',
  parentId: null,
  kind: 'answer',
  question: 'Why?',
  content: '',
  unreadable: false,
  status: 'streaming',
  provider: 'openai',
  model: 'gpt-5.4-mini',
  promptVersion: 'answer@2',
  modeId: null,
  knowledgeRefs: [],
  errorCode: null,
  firstTokenMs: null,
  totalMs: null,
  inputTokens: null,
  outputTokens: null,
  createdAt: 10,
  ...over,
});

const handlers: {
  started?: (r: AnswerResponse) => void;
  delta?: (e: AnswerDeltaEvent) => void;
  finished?: (r: AnswerResponse) => void;
} = {};
const api = {
  start: vi.fn(),
  refine: vi.fn(),
  stop: vi.fn(),
  list: vi.fn(),
  onStarted: vi.fn((l: (r: AnswerResponse) => void) => ((handlers.started = l), () => undefined)),
  onDelta: vi.fn((l: (e: AnswerDeltaEvent) => void) => ((handlers.delta = l), () => undefined)),
  onFinished: vi.fn((l: (r: AnswerResponse) => void) => ((handlers.finished = l), () => undefined)),
};

beforeEach(() => {
  for (const k of ['start', 'refine', 'stop', 'list'] as const) api[k].mockReset();
  useAnswersStore.setState({ responses: {}, error: null });
  (globalThis as unknown as { window: unknown }).window = { sideglass: { answers: api } };
});

describe('answers store', () => {
  it('streams: started, deltas in order, then finished', () => {
    useAnswersStore.getState().init();
    handlers.started!(response());
    handlers.delta!({ sessionId: 's1', responseId: 'r1', offset: 0, text: 'Hel' });
    handlers.delta!({ sessionId: 's1', responseId: 'r1', offset: 3, text: 'lo' });
    expect(useAnswersStore.getState().responses.s1![0]!.content).toBe('Hello');
    handlers.finished!(response({ content: 'Hello', status: 'complete' }));
    expect(useAnswersStore.getState().responses.s1![0]).toMatchObject({ content: 'Hello', status: 'complete' });
  });

  it('reloads the list when a delta does not continue the text', () => {
    api.list.mockResolvedValue(ok([response({ content: 'Hello there' })]));
    useAnswersStore.getState().init();
    handlers.started!(response({ content: 'Hel' }));
    handlers.delta!({ sessionId: 's1', responseId: 'r1', offset: 1, text: 'x' });
    expect(api.list).toHaveBeenCalledWith('s1');
  });

  it('reloads for a delta of a response it does not have', () => {
    api.list.mockResolvedValue(ok([]));
    useAnswersStore.getState().init();
    handlers.delta!({ sessionId: 's1', responseId: 'zz', offset: 0, text: 'x' });
    expect(api.list).toHaveBeenCalledWith('s1');
  });

  it('loads, starts, refines and stops', async () => {
    api.list.mockResolvedValue(ok([response({ status: 'complete', content: 'A' })]));
    await useAnswersStore.getState().load('s1');
    expect(useAnswersStore.getState().responses.s1).toHaveLength(1);

    api.start.mockResolvedValue(ok(response({ id: 'r2', eventId: null, createdAt: 20 })));
    expect(await useAnswersStore.getState().start({ sessionId: 's1', question: 'Q' })).toBe(true);
    expect(api.start).toHaveBeenCalledWith({ sessionId: 's1', question: 'Q' });

    api.refine.mockResolvedValue(ok(response({ id: 'r3', kind: 'shorter', parentId: 'r1', createdAt: 30 })));
    await useAnswersStore.getState().refine('r1', 'shorter');
    expect(api.refine).toHaveBeenCalledWith({ responseId: 'r1', kind: 'shorter' });
    await useAnswersStore.getState().refine('r1', 'followup', 'And?');
    expect(api.refine).toHaveBeenLastCalledWith({ responseId: 'r1', kind: 'followup', text: 'And?' });
    expect(useAnswersStore.getState().responses.s1!.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);

    api.stop.mockResolvedValue(ok(response({ id: 'r2', eventId: null, status: 'stopped', createdAt: 20 })));
    await useAnswersStore.getState().stop('s1');
    expect(useAnswersStore.getState().responses.s1!.find((r) => r.id === 'r2')!.status).toBe('stopped');
  });

  it('keeps a failed start as an error, and ignores a locked history on load', async () => {
    api.start.mockResolvedValue(fail('busy', 'Wait.'));
    expect(await useAnswersStore.getState().start({ sessionId: 's1', question: 'Q' })).toBe(false);
    expect(useAnswersStore.getState().error).toBe('Wait.');
    api.list.mockResolvedValue(fail('history_locked', 'Locked.'));
    await useAnswersStore.getState().load('s1');
    expect(useAnswersStore.getState().error).toBeNull();
  });
});

describe('answer helpers', () => {
  it('upserts in creation order', () => {
    const list = upsertResponse([response({ id: 'b', createdAt: 5 })], response({ id: 'a', createdAt: 1 }));
    expect(list.map((r) => r.id)).toEqual(['a', 'b']);
    expect(upsertResponse(list, response({ id: 'a', createdAt: 1, content: 'x' }))).toHaveLength(2);
  });

  it('groups threads by event and by typed root', () => {
    const list = [
      response({ id: 'a', eventId: 'e1', createdAt: 1 }),
      response({ id: 'b', eventId: 'e1', parentId: 'a', kind: 'shorter', createdAt: 2 }),
      response({ id: 't', eventId: null, createdAt: 3 }),
      response({ id: 't2', eventId: null, parentId: 't', kind: 'followup', createdAt: 4 }),
      response({ id: 't3', eventId: null, parentId: 't2', kind: 'longer', createdAt: 5 }),
    ];
    expect(threadOfEvent(list, 'e1').map((r) => r.id)).toEqual(['a', 'b']);
    expect(typedRoots(list).map((r) => r.id)).toEqual(['t']);
    expect(threadOfRoot(list, list[2]!).map((r) => r.id)).toEqual(['t', 't2', 't3']);
  });

  it('offers the right actions', () => {
    const done = response({ status: 'complete', content: 'A' });
    expect(actionsFor(response(), false)).toMatchObject({ stop: true, regenerate: false, copy: false });
    expect(actionsFor(done, false)).toEqual({
      stop: false,
      copy: true,
      regenerate: true,
      rewrite: true,
      followUp: true,
    });
    expect(actionsFor(done, true)).toEqual({
      stop: false,
      copy: true,
      regenerate: false,
      rewrite: false,
      followUp: false,
    });
    expect(actionsFor(response({ status: 'failed', content: '', errorCode: 'network' }), false)).toMatchObject({
      regenerate: true,
      rewrite: false,
      followUp: false,
    });
    expect(actionsFor(response({ status: 'complete', content: null, unreadable: true }), false).regenerate).toBe(false);
    expect(copyableText(response({ content: '  ' }))).toBeNull();
  });
});
