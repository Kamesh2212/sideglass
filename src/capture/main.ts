// The hidden capture window's page. No UI. Turns microphone and system audio into 20 ms PCM16 frames for main.
import type { AudioErrorCode, AudioSource } from '../shared/audio';
import type { CaptureCommand, CaptureEvent } from './protocol';
import workletUrl from './pcm-worklet.ts?worker&url';

interface AudioBridge {
  onCommand(listener: (command: CaptureCommand) => void): void;
  sendFrame(source: string, seq: number, t: number, data: ArrayBuffer): void;
  sendEvent(event: CaptureEvent): void;
}
declare global {
  interface Window {
    audioBridge: AudioBridge;
  }
}

interface Running {
  stream: MediaStream;
  context: AudioContext;
  node: AudioWorkletNode;
  paused: boolean;
}
const running = new Map<AudioSource, Running>();
const bridge = window.audioBridge;

function toCode(error: unknown): AudioErrorCode {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'audio_permission_denied';
  if (name === 'NotSupportedError' || name === 'TypeError') return 'audio_loopback_unsupported';
  return 'audio_unavailable';
}

async function openStream(source: AudioSource, deviceId?: string): Promise<MediaStream> {
  if (source === 'microphone') {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      video: false,
    });
  }
  // Main answers this request with the primary screen plus `audio: 'loopback'`. The picture is never used.
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  stream.getVideoTracks().forEach((track) => {
    track.stop();
    stream.removeTrack(track);
  });
  if (stream.getAudioTracks().length === 0) throw new DOMException('no loopback audio', 'NotSupportedError');
  return stream;
}

async function start(source: AudioSource, deviceId?: string): Promise<void> {
  await stop(source);
  const stream = await openStream(source, deviceId);
  const context = new AudioContext({ latencyHint: 'interactive' });
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'pcm-processor', { numberOfInputs: 1, numberOfOutputs: 0 });
    const state: Running = { stream, context, node, paused: false };
    let seq = 0;
    node.port.onmessage = (message: MessageEvent<{ data: ArrayBuffer; audioTime: number }>) => {
      if (state.paused) return;
      const { data, audioTime } = message.data;
      // Wall-clock time of the frame's last sample: now, minus how far the audio clock has run past the frame.
      const t = Date.now() - Math.max(0, context.currentTime - audioTime) * 1000;
      bridge.sendFrame(source, seq++, t, data);
    };
    context.createMediaStreamSource(stream).connect(node);
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (running.get(source) !== state) return;
        void stop(source);
        bridge.sendEvent({ type: 'ended', source, error: 'audio_device_lost' });
      });
    }
    running.set(source, state);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
    throw error;
  }
}

async function stop(source: AudioSource): Promise<void> {
  const state = running.get(source);
  if (!state) return;
  running.delete(source);
  state.node.port.onmessage = null;
  state.node.disconnect();
  state.stream.getTracks().forEach((track) => track.stop());
  try {
    await state.context.close();
  } catch {
    // Already closed.
  }
}

async function listMicrophones(): Promise<{ id: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput').map((d) => ({ id: d.deviceId, label: d.label }));
}

bridge.onCommand((command) => {
  const reply = (error?: AudioErrorCode, devices?: { id: string; label: string }[]) =>
    bridge.sendEvent({ type: 'done', id: command.id, ...(error ? { error } : {}), ...(devices ? { devices } : {}) });
  const run = async (): Promise<void> => {
    switch (command.cmd) {
      case 'start':
        await start(command.source, command.deviceId);
        return reply();
      case 'stop':
        await stop(command.source);
        return reply();
      case 'pause':
      case 'resume': {
        const state = running.get(command.source);
        if (state) state.paused = command.cmd === 'pause';
        return reply();
      }
      case 'list':
        return reply(undefined, await listMicrophones());
    }
  };
  run().catch((error: unknown) => reply(toCode(error)));
});
