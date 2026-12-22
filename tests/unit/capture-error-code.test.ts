import { describe, expect, it } from 'vitest';
import { codeForErrorName } from '../../src/capture/error-code';

describe('codeForErrorName', () => {
  it('maps a refused permission to audio_permission_denied for both sources', () => {
    for (const source of ['microphone', 'system'] as const) {
      expect(codeForErrorName('NotAllowedError', source)).toBe('audio_permission_denied');
      expect(codeForErrorName('SecurityError', source)).toBe('audio_permission_denied');
    }
  });

  it('maps a missing or unusable device to audio_unavailable', () => {
    for (const name of ['NotFoundError', 'OverconstrainedError', 'NotReadableError', 'AbortError', '', 'Error']) {
      expect(codeForErrorName(name, 'microphone'), name).toBe('audio_unavailable');
    }
    expect(codeForErrorName('NotSupportedError', 'microphone')).toBe('audio_unavailable');
  });

  it('maps a screen without system audio to audio_loopback_unsupported, for the system source only', () => {
    for (const name of ['NotSupportedError', 'TypeError', 'NoLoopbackError']) {
      expect(codeForErrorName(name, 'system')).toBe('audio_loopback_unsupported');
    }
    expect(codeForErrorName('NotFoundError', 'system')).toBe('audio_unavailable');
  });
});
