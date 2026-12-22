// Sandboxed preload of the hidden capture window. It exposes five functions and nothing else: no generic IPC.
import { contextBridge, ipcRenderer } from 'electron';
import type { CaptureCommand, CaptureEvent } from './protocol';

// Inlined: a sandboxed preload may import only `electron` at runtime.
const CHANNELS = {
  command: 'audio-capture:command',
  frame: 'audio-capture:frame',
  event: 'audio-capture:event',
  ready: 'audio-capture:ready',
} as const;

contextBridge.exposeInMainWorld('audioBridge', {
  onCommand(listener: (command: CaptureCommand) => void): void {
    ipcRenderer.on(CHANNELS.command, (_event, command: CaptureCommand) => listener(command));
    ipcRenderer.send(CHANNELS.ready);
  },
  sendFrame(source: string, seq: number, t: number, data: ArrayBuffer): void {
    ipcRenderer.send(CHANNELS.frame, { source, seq, t, data });
  },
  sendEvent(event: CaptureEvent): void {
    ipcRenderer.send(CHANNELS.event, event);
  },
});
