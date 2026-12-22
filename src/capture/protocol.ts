/** Messages between main and the capture window. Plain data only; checked on both ends. */
import type { AudioErrorCode, AudioSource } from '../shared/audio';

export const CAPTURE_CHANNELS = {
  /** main -> capture window */
  command: 'audio-capture:command',
  /** capture window -> main */
  frame: 'audio-capture:frame',
  event: 'audio-capture:event',
  /** capture window -> main, once the page is ready for commands */
  ready: 'audio-capture:ready',
} as const;

export type CaptureCommand =
  | { id: number; cmd: 'start'; source: AudioSource; deviceId?: string }
  | { id: number; cmd: 'stop'; source: AudioSource }
  | { id: number; cmd: 'pause'; source: AudioSource }
  | { id: number; cmd: 'resume'; source: AudioSource }
  | { id: number; cmd: 'list' };

export type CaptureEvent =
  /** Answer to a command. `error` is set when it failed. `devices` answers `list`. */
  | { type: 'done'; id: number; error?: AudioErrorCode; devices?: { id: string; label: string }[] }
  /** A running track ended (device unplugged, stream closed). */
  | { type: 'ended'; source: AudioSource; error: AudioErrorCode };
