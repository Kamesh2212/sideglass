import { useEffect, useState } from 'react';
import { DEFAULT_CONTEXT_SECONDS, MAX_CONTEXT_SECONDS, MIN_CONTEXT_SECONDS } from '../../shared/settings';
import {
  DEFAULT_MIN_CONFIDENCE,
  DEFAULT_SURFACED_TYPES,
  EVENT_TYPES,
  EVENT_TYPE_LABELS,
  type EventType,
} from '../../shared/detection';
import type { ModelInfo } from '../../shared/ai';
import { PROVIDER_IDS, PROVIDER_NAMES, type ProviderId } from '../../shared/providers';
import { useSettingsStore } from '../stores/settings-store';
import { focusRing } from './chat/styles';

const switchClass = `mt-1 h-4 w-4 accent-blue-700 ${focusRing}`;
const selectClass = `rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`;
const AUTOMATIC = 'automatic';
/** "unknown" is the model saying "not a question": it cannot be surfaced. */
const CHOICES = EVENT_TYPES.filter((t) => t !== 'unknown');

const encode = (provider: ProviderId, model: string) => `${provider}|${model}`;

type Catalog = Partial<Record<ProviderId, ModelInfo[]>>;

/** Automatic detection: on/off, the types that produce a card, the lowest confidence and the model to use. */
export function DetectionSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.updateDetection);
  const [catalog, setCatalog] = useState<Catalog>({});
  const [current, setCurrent] = useState<{ provider: ProviderId; model: string; automatic: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    for (const provider of PROVIDER_IDS) {
      void window.sideglass.models.list(provider).then((result) => {
        if (active && result.ok) setCatalog((c) => ({ ...c, [provider]: result.value.models }));
      });
    }
    return () => {
      active = false;
    };
  }, []);
  // What "automatic" resolves to now; asked again whenever the choice or the chat target changes.
  const chosen = settings?.detectionModel ?? null;
  const chatTarget = settings?.chatTarget ?? null;
  useEffect(() => {
    let active = true;
    void window.sideglass.detection.model().then((result) => {
      if (active && result.ok) setCurrent(result.value);
    });
    return () => {
      active = false;
    };
  }, [chosen?.provider, chosen?.model, chatTarget?.provider, chatTarget?.model]);

  const types = new Set<EventType>(settings?.detectionTypes ?? DEFAULT_SURFACED_TYPES);
  const toggleType = (type: EventType, on: boolean) => {
    const next = new Set(types);
    if (on) next.add(type);
    else next.delete(type);
    void update({ detectionTypes: CHOICES.filter((t) => next.has(t)) });
  };

  const models = (provider: ProviderId): ModelInfo[] => {
    const list = [...(catalog[provider] ?? [])];
    const wanted = chosen?.provider === provider ? chosen.model : current?.provider === provider ? current.model : null;
    if (wanted && !list.some((m) => m.id === wanted)) {
      list.unshift({ id: wanted, name: wanted, contextWindow: null, maxOutputTokens: null });
    }
    return list;
  };

  return (
    <section aria-labelledby="detection-heading" className="space-y-3" data-testid="detection-settings">
      <h2 id="detection-heading" className="text-sm font-semibold">
        Detection
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="detection-enabled"
          className={switchClass}
          checked={settings?.detectionEnabled ?? false}
          disabled={!settings}
          onChange={(e) => void update({ detectionEnabled: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-medium">Detect questions while listening</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Lines that look like questions are sent, with the three lines before them, to the model below. Everything
            else stays on this PC. Off until you turn it on.
          </span>
        </span>
      </label>
      <fieldset className="space-y-1" data-testid="detection-types">
        <legend className="text-sm font-medium">Show a card for</legend>
        {CHOICES.map((type) => (
          <label key={type} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid={`detection-type-${type}`}
              className={`h-4 w-4 accent-blue-700 ${focusRing}`}
              checked={types.has(type)}
              disabled={!settings}
              onChange={(e) => toggleType(type, e.target.checked)}
            />
            {EVENT_TYPE_LABELS[type]}
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="detection-confidence" className="flex items-center justify-between text-sm font-medium">
          <span>Minimum confidence</span>
          <output htmlFor="detection-confidence" data-testid="detection-confidence-value" className="font-mono text-xs">
            {Math.round((settings?.detectionMinConfidence ?? DEFAULT_MIN_CONFIDENCE) * 100)}%
          </output>
        </label>
        <input
          id="detection-confidence"
          type="range"
          data-testid="detection-confidence"
          min={0}
          max={100}
          step={5}
          className={`mt-1 w-full accent-blue-700 ${focusRing}`}
          value={Math.round((settings?.detectionMinConfidence ?? DEFAULT_MIN_CONFIDENCE) * 100)}
          disabled={!settings}
          onChange={(e) => void update({ detectionMinConfidence: Number(e.target.value) / 100 })}
        />
      </div>
      <div>
        <label htmlFor="detection-model" className="block text-sm font-medium">
          Detection model
        </label>
        <select
          id="detection-model"
          data-testid="detection-model"
          className={`${selectClass} max-w-full`}
          value={chosen ? encode(chosen.provider, chosen.model) : AUTOMATIC}
          disabled={!settings}
          onChange={(e) => {
            if (e.target.value === AUTOMATIC) {
              void update({ detectionModel: null });
              return;
            }
            const [provider, ...rest] = e.target.value.split('|');
            void update({ detectionModel: { provider: provider as ProviderId, model: rest.join('|') } });
          }}
        >
          <option value={AUTOMATIC}>Automatic{current?.automatic ? ` (${current.model})` : ''}</option>
          {PROVIDER_IDS.map((provider) => {
            const list = models(provider);
            return list.length === 0 ? null : (
              <optgroup key={provider} label={PROVIDER_NAMES[provider]}>
                {list.map((m) => (
                  <option key={m.id} value={encode(provider, m.id)}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Automatic uses the small, cheap model of the provider you chat with.
        </p>
      </div>
      <h2 id="answers-heading" className="pt-2 text-sm font-semibold">
        Suggested answers
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="auto-answer"
          className={switchClass}
          checked={(settings?.autoAnswer ?? false) && (settings?.detectionEnabled ?? false)}
          disabled={!settings || !settings.detectionEnabled}
          onChange={(e) => void update({ autoAnswer: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-medium">Answer detected questions automatically</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            {settings?.detectionEnabled
              ? 'The recent conversation is sent to your chat model, and the suggestion appears on the question card. Off: use the Answer button.'
              : 'Turn on question detection first. You can still type a question in the Ask box.'}
          </span>
        </span>
      </label>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="summarize-on-stop"
          className={switchClass}
          checked={settings?.summarizeOnStop ?? false}
          disabled={!settings}
          onChange={(e) => void update({ summarizeOnStop: e.target.checked })}
        />
        <span>
          <span className="block text-sm font-medium">Write meeting notes when a session stops</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            The transcript is sent to your chat model to write a summary, decisions and action items. Off: use the
            Summarize button on a session.
          </span>
        </span>
      </label>
      <div>
        <label htmlFor="context-seconds" className="flex items-center justify-between text-sm font-medium">
          <span>Conversation sent with a question</span>
          <output htmlFor="context-seconds" data-testid="context-seconds-value" className="font-mono text-xs">
            {settings?.contextSeconds ?? DEFAULT_CONTEXT_SECONDS} s
          </output>
        </label>
        <input
          id="context-seconds"
          type="range"
          data-testid="context-seconds"
          min={MIN_CONTEXT_SECONDS}
          max={MAX_CONTEXT_SECONDS}
          step={10}
          className={`mt-1 w-full accent-blue-700 ${focusRing}`}
          value={settings?.contextSeconds ?? DEFAULT_CONTEXT_SECONDS}
          disabled={!settings}
          onChange={(e) => void update({ contextSeconds: Number(e.target.value) })}
        />
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          The last {settings?.contextSeconds ?? DEFAULT_CONTEXT_SECONDS} seconds before the question, as text.
        </p>
      </div>
    </section>
  );
}
