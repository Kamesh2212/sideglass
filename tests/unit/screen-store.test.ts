import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, ok } from '../../src/shared/errors';
import type { ScreenImage, ScreenPhase } from '../../src/shared/screen';
import { useAnswersStore } from '../../src/renderer/stores/answers-store';
import { useChatStore } from '../../src/renderer/stores/chat-store';
import { DEFAULT_IMAGE_QUESTION, useScreenStore } from '../../src/renderer/stores/screen-store';

const image: ScreenImage = {
  imageId: 'img1',
  preview: 'data:image/jpeg;base64,QQ==',
  width: 800,
  height: 600,
  origin: 'screen',
};

const handlers: { state?: (p: ScreenPhase) => void; captured?: (i: ScreenImage) => void } = {};
const screen = {
  listSources: vi.fn(),
  capture: vi.fn(),
  upload: vi.fn(),
  discard: vi.fn(),
  onState: vi.fn((l: (p: ScreenPhase) => void) => ((handlers.state = l), () => undefined)),
  onCaptured: vi.fn((l: (i: ScreenImage) => void) => ((handlers.captured = l), () => undefined)),
};
const chatSend = vi.fn();
const answersStart = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as unknown as { window: unknown }).window = {
    sideglass: { screen, window: { setExpanded: vi.fn() } },
  };
  useScreenStore.setState({ capturing: false, picker: null, preview: null, sending: false, error: null });
  useChatStore.setState({ send: chatSend, runningId: null });
  useAnswersStore.setState({ start: answersStart, responses: {} });
  screen.discard.mockResolvedValue(ok(null));
});

describe('screen store', () => {
  it('lists sources, captures the chosen one and shows the preview', async () => {
    screen.listSources.mockResolvedValue(
      ok([{ id: 's1', name: 'Screen 1', kind: 'screen', thumbnail: 'data:image/jpeg;base64,QQ==' }]),
    );
    screen.capture.mockResolvedValue(ok(image));
    const store = useScreenStore.getState();
    await store.openPicker({ kind: 'chat' });
    expect(useScreenStore.getState().picker?.sources).toHaveLength(1);
    await useScreenStore.getState().capture('s1');
    expect(screen.capture).toHaveBeenCalledWith('s1');
    expect(useScreenStore.getState().picker).toBeNull();
    expect(useScreenStore.getState().preview?.image.imageId).toBe('img1');
    expect(useScreenStore.getState().phase()).toBe('captured');
  });

  it('shows an error and no preview when the capture fails', async () => {
    screen.listSources.mockResolvedValue(
      ok([{ id: 's1', name: 'S', kind: 'screen', thumbnail: 'data:image/jpeg;base64,QQ==' }]),
    );
    screen.capture.mockResolvedValue(fail('capture_failed', 'The screen could not be captured.'));
    await useScreenStore.getState().openPicker({ kind: 'chat' });
    await useScreenStore.getState().capture('s1');
    expect(useScreenStore.getState().preview).toBeNull();
    expect(useScreenStore.getState().error).toBe('The screen could not be captured.');
  });

  it('Cancel discards the image in the main process', () => {
    useScreenStore.setState({ preview: { image, target: { kind: 'chat' } } });
    useScreenStore.getState().cancelPreview();
    expect(screen.discard).toHaveBeenCalledWith('img1');
    expect(useScreenStore.getState().preview).toBeNull();
    expect(useScreenStore.getState().phase()).toBe('idle');
  });

  it('Send in a chat sends the text with the image id and closes the preview', async () => {
    chatSend.mockResolvedValue(true);
    useScreenStore.setState({ preview: { image, target: { kind: 'chat' } } });
    expect(await useScreenStore.getState().send('  What is this?  ')).toBe(true);
    expect(chatSend).toHaveBeenCalledWith('What is this?', 'img1');
    expect(useScreenStore.getState().preview).toBeNull();
  });

  it('Send with no question asks for an explanation; in a session it goes to the answers', async () => {
    answersStart.mockResolvedValue(true);
    useScreenStore.setState({ preview: { image, target: { kind: 'session', sessionId: 'sess' } } });
    await useScreenStore.getState().send('');
    expect(answersStart).toHaveBeenCalledWith({ sessionId: 'sess', question: DEFAULT_IMAGE_QUESTION, imageId: 'img1' });
  });

  it('keeps the preview open and shows the reason when the send is refused', async () => {
    chatSend.mockResolvedValue(false);
    useChatStore.setState({ error: { code: 'image_not_available', message: 'The image is gone.', retryable: false } });
    useScreenStore.setState({ preview: { image, target: { kind: 'chat' } } });
    expect(await useScreenStore.getState().send('q')).toBe(false);
    expect(useScreenStore.getState().preview).not.toBeNull();
    expect(useScreenStore.getState().error).toBe('The image is gone.');
    expect(useScreenStore.getState().sending).toBe(false);
  });

  it('the chip says capturing while main captures, then sending until the reply ended', async () => {
    useScreenStore.getState().init();
    handlers.state?.('capturing');
    expect(useScreenStore.getState().phase()).toBe('capturing');
    handlers.state?.('idle');
    expect(useScreenStore.getState().phase()).toBe('idle');

    chatSend.mockImplementation(() => {
      useChatStore.setState({ runningId: 'm1' });
      return Promise.resolve(true);
    });
    useScreenStore.setState({ preview: { image, target: { kind: 'chat' } } });
    await useScreenStore.getState().send('q');
    expect(useScreenStore.getState().phase()).toBe('sending');
    useChatStore.setState({ runningId: null });
    await Promise.resolve();
    expect(useScreenStore.getState().phase()).toBe('idle');
  });
});
