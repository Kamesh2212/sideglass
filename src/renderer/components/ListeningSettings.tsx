import { useEffect, useState } from 'react';
import type { MicrophoneInfo } from '../../shared/audio';
import { RETENTION_DAYS } from '../../shared/sessions';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useSettingsStore } from '../stores/settings-store';
import { focusRing, secondaryButton } from './chat/styles';

const switchClass = `mt-1 h-4 w-4 accent-blue-700 ${focusRing}`;
const selectClass = `rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`;

const RETENTION_LABEL: Record<number, string> = {
  0: 'Keep forever',
  7: 'Delete after 7 days',
  30: 'Delete after 30 days',
  90: 'Delete after 90 days',
};

/** How the level meter's bar maps to the level: speech is quiet in RMS terms, so it is stretched. */
export function meterPercent(level: number): number {
  return Math.round(Math.min(1, Math.max(0, level) * 4) * 100);
}

function MicrophoneTest() {
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const listening = useSessionsStore((s) => isSessionActive(s.runtime));

  useEffect(
    () =>
      window.sideglass.audio.onLevel((event) => {
        setLevel(event.level);
        setTesting(event.active);
      }),
    [],
  );
  // Leaving Settings ends the test: the microphone must not stay open out of sight.
  useEffect(() => () => void window.sideglass.audio.testLevel(false), []);

  const run = async () => {
    setError(null);
    if (testing) {
      await window.sideglass.audio.testLevel(false);
      return;
    }
    const result = await window.sideglass.audio.testLevel(true);
    if (!result.ok) setError(result.error.message);
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="mic-test"
          className={secondaryButton}
          disabled={listening}
          aria-pressed={testing}
          onClick={() => void run()}
        >
          {testing ? 'Stop test' : 'Test microphone'}
        </button>
        <div
          role="meter"
          aria-label="Microphone level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={meterPercent(level)}
          data-testid="mic-level"
          data-active={testing}
          className="h-3 w-40 overflow-hidden rounded border border-neutral-400 bg-neutral-100 dark:border-neutral-500 dark:bg-neutral-800"
        >
          <div
            data-testid="mic-level-bar"
            className="h-full bg-green-700 dark:bg-green-400"
            style={{ width: `${meterPercent(level)}%` }}
          />
        </div>
        <span data-testid="mic-test-status" role="status" className="text-xs text-neutral-600 dark:text-neutral-400">
          {testing ? 'Listening for 5 seconds. Speak now.' : ''}
        </span>
      </div>
      {listening && (
        <p className="text-xs text-neutral-600 dark:text-neutral-400">Stop listening before you test the microphone.</p>
      )}
      {error && (
        <p role="alert" data-testid="mic-test-error" className="text-sm text-red-800 dark:text-red-300">
          {error}
        </p>
      )}
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        The test only shows a level. Nothing is saved or sent anywhere.
      </p>
    </div>
  );
}

export function ListeningSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.updateListening);
  const [microphones, setMicrophones] = useState<MicrophoneInfo[]>([]);
  const [micError, setMicError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void window.sideglass.audio.listMicrophones().then((result) => {
      if (!active) return;
      if (result.ok) setMicrophones(result.value);
      else setMicError(result.error.message);
    });
    return () => {
      active = false;
    };
  }, []);

  const chosen = settings?.microphoneDeviceId ?? '';
  // A saved microphone that is not plugged in stays in the list, so the choice is not silently changed.
  const known = chosen === '' || microphones.some((m) => m.id === chosen);

  return (
    <section aria-labelledby="listening-heading" className="space-y-3" data-testid="listening-settings">
      <h2 id="listening-heading" className="text-sm font-semibold">
        Listening
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="listen-microphone"
          className={switchClass}
          checked={settings?.listenMicrophone ?? true}
          disabled={!settings}
          onChange={(e) => void update({ listenMicrophone: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-medium">Microphone</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">Your voice, shown as “You”.</span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="listen-system"
          className={switchClass}
          checked={settings?.listenSystemAudio ?? true}
          disabled={!settings}
          onChange={(e) => void update({ listenSystemAudio: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-medium">System audio</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            What your PC plays, such as the other people in a call, shown as “Others”.
          </span>
        </span>
      </label>
      <div>
        <label htmlFor="microphone-device" className="block text-sm font-medium">
          Microphone to use
        </label>
        <select
          id="microphone-device"
          data-testid="microphone-device"
          className={selectClass}
          value={chosen}
          disabled={!settings}
          onChange={(e) => void update({ microphoneDeviceId: e.target.value === '' ? null : e.target.value })}
        >
          <option value="">System default</option>
          {!known && <option value={chosen}>Saved microphone (not found)</option>}
          {microphones.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
        {micError && (
          <p role="alert" className="text-xs text-red-800 dark:text-red-300">
            {micError}
          </p>
        )}
      </div>
      <MicrophoneTest />
      <div>
        <label htmlFor="transcript-retention" className="block text-sm font-medium">
          Saved transcripts
        </label>
        <select
          id="transcript-retention"
          data-testid="transcript-retention"
          className={selectClass}
          value={settings?.transcriptRetentionDays ?? 0}
          disabled={!settings}
          onChange={(e) => {
            const days = Number(e.target.value);
            if (days === 0 || days === 7 || days === 30 || days === 90) void update({ transcriptRetentionDays: days });
          }}
        >
          {RETENTION_DAYS.map((days) => (
            <option key={days} value={days}>
              {RETENTION_LABEL[days]}
            </option>
          ))}
        </select>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Older transcripts are deleted when Sideglass starts and when you change this. Audio is never saved.
        </p>
      </div>
    </section>
  );
}
