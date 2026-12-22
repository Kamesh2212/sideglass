import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLogger, errorName, LOG_FILES } from '../../src/main/log';
import { createAudioCaptureService } from '../../src/services/audio/audio-capture-service';
import { createChatService } from '../../src/services/chat/chat-service';
import { createConversationRepository } from '../../src/services/storage/conversation-repository';
import { openDatabase } from '../../src/services/storage/database';
import { createFieldCipher } from '../../src/services/storage/field-cipher';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { FRAME_BYTES, type AudioFrame } from '../../src/shared/audio';
import { createOpenAIRealtimeProvider } from '../../src/services/transcription/openai-realtime';
import { createTranscriptionService } from '../../src/services/transcription/transcription-service';
import { startFakeRealtimeServer } from '../support/fake-realtime-server';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'sideglass-log-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const logDir = () => path.join(dir, 'logs');
const allLogText = () =>
  readdirSync(logDir())
    .map((f) => readFileSync(path.join(logDir(), f), 'utf8'))
    .join('\n');

describe('logger', () => {
  it('writes time, level, area and code', () => {
    const log = createLogger({ filePath: path.join(logDir(), 'sideglass.log'), now: () => new Date(0) });
    log.info('app', 'start', { version: '0.1.0', build: 26100 });
    expect(allLogText()).toBe('1970-01-01T00:00:00.000Z info app start version=0.1.0 build=26100\n');
  });

  it('rotates at the limit and keeps at most 3 files', () => {
    const file = path.join(logDir(), 'sideglass.log');
    const log = createLogger({ filePath: file, maxBytes: 200 });
    for (let i = 0; i < 100; i++) log.info('test', 'line', { count: i });
    const files = readdirSync(logDir()).sort();
    expect(files).toEqual(['sideglass.log', 'sideglass.log.1', 'sideglass.log.2']);
    expect(files.length).toBe(LOG_FILES);
    for (const f of files) expect(statSync(path.join(logDir(), f)).size).toBeLessThanOrEqual(200);
    // Newest lines are in the main file.
    expect(readFileSync(file, 'utf8')).toContain('count=99');
  });

  it('drops fields outside the allow-list and unsafe values, and never throws', () => {
    const log = createLogger({ filePath: path.join(logDir(), 'sideglass.log') });
    log.error('chat', 'bad code with spaces SG_MARKER_REPLY_1', {
      prompt: 'SG_MARKER_PROMPT_1',
      title: 'SG_MARKER_TITLE_1',
      provider: 'SG_MARKER_KEY_1 sk-secret',
      status: 429,
    });
    const text = allLogText();
    expect(text).not.toContain('SG_MARKER');
    expect(text).toContain('status=429');
    expect(createLogger({ filePath: path.join('Z:\\no\\such\\drive', 'x.log') }).info('a', 'b')).toBeUndefined();
  });

  it('errorName never returns the message', () => {
    expect(errorName(new Error('SG_MARKER_REPLY_2'))).toBe('Error');
    expect(errorName('SG_MARKER_REPLY_3')).toBe('non_error');
  });
});

describe('marker strings never reach the log', () => {
  it('a failing chat with markers in key, prompt, title and reply logs codes only', async () => {
    const db = openDatabase(path.join(dir, 'test.db'));
    try {
      const cipher = createFieldCipher(new Uint8Array(32).fill(5));
      let ids = 0;
      const repository = createConversationRepository({
        db,
        cipher: () => cipher,
        now: Date.now,
        newId: () => `id${++ids}`,
      });
      const log = createLogger({ filePath: path.join(logDir(), 'sideglass.log') });
      let settings = { ...DEFAULT_SETTINGS };
      const service = createChatService({
        repository,
        providers: {
          openai: {
            // The error echoes the request, as SDK errors can.
            // eslint-disable-next-line require-yield
            async *stream(request) {
              throw new Error(`SG_MARKER_KEY_1 ${JSON.stringify(request)} SG_MARKER_REPLY_1`);
            },
          },
          anthropic: {
            async *stream() {
              yield { type: 'text' as const, delta: 'SG_MARKER_REPLY_2' };
              yield { type: 'done' as const, stopReason: 'end' as const };
            },
          },
        },
        limitsOf: () => null,
        settings: {
          get: () => settings,
          update: (patch) => void (settings = { ...settings, ...patch }),
        },
        emit: () => undefined,
        now: Date.now,
        onFailure: (provider, code) => log.warn('chat', code, { provider }),
      });
      service.send({
        conversationId: null,
        provider: 'openai',
        model: 'm',
        text: 'SG_MARKER_PROMPT_1 SG_MARKER_TITLE_1',
      });
      service.send({ conversationId: null, provider: 'anthropic', model: 'm', text: 'SG_MARKER_PROMPT_2' });
      await new Promise((r) => setTimeout(r, 200));
      const text = allLogText();
      expect(text).toMatch(/warn chat unknown provider=openai/);
      expect(text).not.toContain('SG_MARKER');
    } finally {
      db.close();
    }
  });

  it('audio capture: frame bytes, device names and error text never reach the log', async () => {
    const log = createLogger({ filePath: path.join(logDir(), 'sideglass.log') });
    const frameListeners = new Set<(payload: unknown) => void>();
    const endedListeners = new Set<(source: 'microphone' | 'system', code: 'audio_device_lost') => void>();
    const marker = new TextEncoder().encode('SG_MARKER_AUDIO_1'.padEnd(640, 'x'));
    const service = createAudioCaptureService({
      transport: {
        start: async () => undefined,
        stop: async () => undefined,
        setPaused: async () => undefined,
        listMicrophones: async () => [{ id: 'SG_MARKER_AUDIO_2', label: "SG_MARKER_AUDIO_3 Alex's Headset" }],
        onFrame: (l) => {
          frameListeners.add(l);
          return () => void frameListeners.delete(l);
        },
        onSourceEnded: (l) => {
          endedListeners.add(l);
          return () => void endedListeners.delete(l);
        },
      },
      // The same call the app makes in main/index.ts.
      onError: (_source, code) => log.warn('audio', code),
    });
    service.onFrame(() => undefined);
    await service.listMicrophones();
    await service.start('microphone', 'SG_MARKER_AUDIO_4');
    for (const l of frameListeners) l({ source: 'microphone', seq: 0, t: 1, data: marker.buffer });
    for (const l of endedListeners) l('microphone', 'audio_device_lost');
    const text = allLogText();
    expect(text).toMatch(/warn audio audio_device_lost/);
    expect(text).not.toContain('SG_MARKER');
    expect(text).not.toContain('Headset');
  });

  it('transcription: transcript text, audio, the key and provider error text never reach the log', async () => {
    const log = createLogger({ filePath: path.join(logDir(), 'sideglass.log') });
    const server = await startFakeRealtimeServer();
    const frameListeners = new Set<(frame: AudioFrame) => void>();
    const heard: string[] = [];
    const service = createTranscriptionService({
      audio: {
        onFrame: (l) => {
          frameListeners.add(l);
          return () => void frameListeners.delete(l);
        },
      },
      // The same wiring as main/index.ts: codes only go to the log.
      createProvider: () =>
        createOpenAIRealtimeProvider({
          getKey: async () => 'sk-SG_MARKER_KEY_9-0000000000000000',
          url: server.url,
          allowLocalTest: true,
          backoffMs: [10, 10, 10],
        }),
      now: Date.now,
      onSegment: (segment) => heard.push(segment.text),
      onStatus: () => undefined,
      onFailure: (_source, code) => log.warn('transcription', code),
    });
    try {
      await service.start('SG_MARKER_SESSION_1');
      const audio = new Uint8Array(FRAME_BYTES).fill(7);
      for (const l of frameListeners) l({ source: 'microphone', seq: 0, t: 1, data: audio });
      const until = async (check: () => boolean) => {
        for (let i = 0; i < 300 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
      };
      await until(() => server.connections.length === 1);
      server.emit({
        type: 'conversation.item.input_audio_transcription.delta',
        item_id: 'a',
        delta: 'SG_MARKER_TEXT_1',
      });
      server.emit({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'a',
        transcript: 'SG_MARKER_TEXT_2',
      });
      server.emit({ type: 'error', error: { code: 'x', message: 'SG_MARKER_ERROR_1 sk-SG_MARKER_KEY_9' } });
      await until(() => heard.includes('SG_MARKER_TEXT_2'));
      expect(heard).toContain('SG_MARKER_TEXT_2'); // The text did reach the consumer ...
      server.rejectNext(500, 3);
      server.dropAll(); // ... and a drop that cannot be repaired is logged as a code.
      await until(() => service.status().microphone.state === 'error');
    } finally {
      await service.stop();
      await server.close();
    }
    const text = allLogText();
    expect(text).toMatch(/warn transcription transcription_disconnected/);
    expect(text).not.toContain('SG_MARKER');
    expect(text).not.toContain('sk-');
  });
});
