import { describe, expect, it } from 'vitest';
import { OFFICIAL_REALTIME_URL, resolveRealtimeUrl } from '../../src/services/ai/endpoints';
import { isAllowedRealtimeUrl } from '../../src/services/transcription/realtime-guard';
import { Resampler16to24 } from '../../src/services/transcription/resample';

describe('Resampler16to24', () => {
  it('makes 3 samples for every 2, keeping a constant level', () => {
    const out = new Resampler16to24().process(new Int16Array(1600).fill(1000));
    expect(out.length).toBeGreaterThanOrEqual(2398);
    expect(out.length).toBeLessThanOrEqual(2400);
    expect(new Set(out)).toEqual(new Set([1000]));
  });

  it('interpolates between neighbours', () => {
    const out = new Resampler16to24().process(Int16Array.from([0, 300, 600, 900]));
    // input positions 0, 2/3, 4/3, 2, 8/3
    expect([...out]).toEqual([0, 200, 400, 600, 800]);
  });

  it('gives the same result in any chunking, with no seam at the edges', () => {
    const signal = Int16Array.from({ length: 1000 }, (_, i) => Math.round(8000 * Math.sin(i / 7)));
    const whole = new Resampler16to24().process(signal);
    const parts = new Resampler16to24();
    const pieces = [signal.slice(0, 1), signal.slice(1, 321), signal.slice(321, 322), signal.slice(322)];
    const joined = pieces.flatMap((piece) => [...parts.process(piece)]);
    expect(joined).toEqual([...whole]);
  });

  it('copes with empty input', () => {
    expect(new Resampler16to24().process(new Int16Array(0)).length).toBe(0);
  });
});

describe('realtime address allow-list', () => {
  const packaged = { allowLocalTest: false };
  const dev = { allowLocalTest: true };

  it('allows only the OpenAI realtime URL in a packaged build', () => {
    expect(isAllowedRealtimeUrl(OFFICIAL_REALTIME_URL, packaged)).toBe(true);
    expect(isAllowedRealtimeUrl('ws://127.0.0.1:4000/openai/v1/realtime?intent=transcription', packaged)).toBe(false);
  });

  it('allows the local test server only when unpackaged', () => {
    expect(isAllowedRealtimeUrl('ws://127.0.0.1:4000/openai/v1/realtime?intent=transcription', dev)).toBe(true);
  });

  it.each([
    'wss://api.anthropic.com/v1/realtime?intent=transcription',
    'wss://api.openai.com.evil.example/v1/realtime?intent=transcription',
    'wss://evil.example/v1/realtime?intent=transcription',
    'ws://api.openai.com/v1/realtime?intent=transcription',
    'wss://api.openai.com/v1/realtime?intent=transcription&x=1',
    'wss://user@api.openai.com/v1/realtime?intent=transcription',
    'wss://api.openai.com/v1/live/sessions',
    'wss://api.openai.com:444/v1/realtime?intent=transcription',
    'ws://localhost:4000/openai/v1/realtime?intent=transcription',
    'ws://127.0.0.2:4000/openai/v1/realtime?intent=transcription',
    'ws://127.0.0.1:0/openai/v1/realtime?intent=transcription',
    'ws://127.0.0.1:70000/openai/v1/realtime?intent=transcription',
    'ws://127.0.0.1:4000/other',
    'http://127.0.0.1:4000/openai/v1/realtime?intent=transcription',
    '',
  ])('refuses %j', (url) => {
    expect(isAllowedRealtimeUrl(url, dev)).toBe(false);
  });
});

describe('resolveRealtimeUrl', () => {
  it('is the official URL by default and when packaged', () => {
    expect(resolveRealtimeUrl({ isPackaged: false, env: {} })).toBe(OFFICIAL_REALTIME_URL);
    expect(resolveRealtimeUrl({ isPackaged: true, env: { SIDEGLASS_TEST_AI_BASE_URL: 'http://127.0.0.1:4567' } })).toBe(
      OFFICIAL_REALTIME_URL,
    );
  });

  it('follows the test base URL when unpackaged, and passes the allow-list', () => {
    const url = resolveRealtimeUrl({ isPackaged: false, env: { SIDEGLASS_TEST_AI_BASE_URL: 'http://127.0.0.1:4567' } });
    expect(url).toBe('ws://127.0.0.1:4567/openai/v1/realtime?intent=transcription');
    expect(isAllowedRealtimeUrl(url, { allowLocalTest: true })).toBe(true);
  });

  it('ignores a bad test base URL', () => {
    expect(resolveRealtimeUrl({ isPackaged: false, env: { SIDEGLASS_TEST_AI_BASE_URL: 'http://evil.example' } })).toBe(
      OFFICIAL_REALTIME_URL,
    );
  });
});
