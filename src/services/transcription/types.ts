import type { AudioFrame, AudioSource } from '../../shared/audio';
import type { TranscriptionErrorCode } from '../../shared/transcription';

export type { TranscriptSegment, TranscriptionErrorCode } from '../../shared/transcription';

/** Thrown by a provider (or passed to `onError`); only the code is ever shown or logged. */
export class TranscriptionError extends Error {
  readonly code: TranscriptionErrorCode;
  constructor(code: TranscriptionErrorCode) {
    super(code);
    this.name = 'TranscriptionError';
    this.code = code;
  }
}

/** What a provider reports. `text` of a partial is everything heard so far in that item, not only the newest words. */
export interface ProviderSegment {
  /** The provider's id for the utterance. Partials and the final of one utterance share it. */
  id: string;
  text: string;
  isFinal: boolean;
  startMs?: number;
  endMs?: number;
  /** Only when the provider returned a label. Never invented. */
  speaker?: string;
  /** When the provider said the speech stopped (epoch ms, our clock), so the service can time the final's arrival. */
  speechEndedAt?: number;
}

export interface ProviderConfig {
  source: AudioSource;
}

/**
 * One streaming transcription connection for one audio source. Provider-neutral: the service never sees a socket.
 * `sendAudio` takes 20 ms frames in order and must not throw or block; a provider queues while it connects or
 * reconnects. `onError` fires at most once, when the provider has given up.
 */
export interface TranscriptionProvider {
  connect(config: ProviderConfig): Promise<void>;
  sendAudio(frame: AudioFrame): void;
  onSegment(listener: (segment: ProviderSegment) => void): () => void;
  onError(listener: (error: TranscriptionError) => void): () => void;
  close(): Promise<void>;
  /** Frames dropped so far because a reconnect took too long. Optional. */
  droppedFrames?(): number;
}
