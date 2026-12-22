import { useEffect, useRef, useState } from 'react';
import type { ModelInfo } from '../../../shared/ai';
import { PROVIDER_IDS, PROVIDER_NAMES, type ProviderId } from '../../../shared/providers';
import { useChatStore } from '../../stores/chat-store';
import { focusRing } from './styles';

type Catalog = Partial<Record<ProviderId, ModelInfo[]>>;

/** The default provider (Anthropic) is listed first. */
const PICKER_ORDER: readonly ProviderId[] = ['anthropic', ...PROVIDER_IDS.filter((p) => p !== 'anthropic')];

const encode = (provider: ProviderId, model: string) => `${provider}|${model}`;

/** The models of each provider, plus the chosen one when the list does not have it. */
export function groupModels(catalog: Catalog, target: { provider: ProviderId; model: string }) {
  return PICKER_ORDER.map((provider) => {
    const models = [...(catalog[provider] ?? [])];
    if (target.provider === provider && !models.some((m) => m.id === target.model)) {
      models.unshift({ id: target.model, name: target.model, contextWindow: null, maxOutputTokens: null });
    }
    return { provider, models };
  }).filter((g) => g.models.length > 0);
}

/** One compact select, grouped by provider. A change affects the next send only. */
export function ModelSelect({ disabled }: { disabled?: boolean }) {
  const target = useChatStore((s) => s.target);
  const setTarget = useChatStore((s) => s.setTarget);
  const focusTick = useChatStore((s) => s.modelFocusTick);
  const [catalog, setCatalog] = useState<Catalog>({});
  const select = useRef<HTMLSelectElement>(null);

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

  useEffect(() => {
    if (focusTick > 0) select.current?.focus();
  }, [focusTick]);

  return (
    <select
      ref={select}
      data-testid="model-select"
      aria-label="Model"
      disabled={disabled}
      value={encode(target.provider, target.model)}
      onChange={(e) => {
        const [provider, ...rest] = e.target.value.split('|');
        setTarget({ provider: provider as ProviderId, model: rest.join('|') });
      }}
      className={`min-w-0 max-w-56 rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
    >
      {groupModels(catalog, target).map((group) => (
        <optgroup key={group.provider} label={PROVIDER_NAMES[group.provider]}>
          {group.models.map((m) => (
            <option key={m.id} value={encode(group.provider, m.id)}>
              {m.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
