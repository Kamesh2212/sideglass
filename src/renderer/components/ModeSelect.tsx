import { useModesStore, selectedModeOf } from '../stores/modes-store';
import { useSettingsStore } from '../stores/settings-store';
import { focusRing } from './chat/styles';

/** The one mode picker: the choice shapes the next live answer and the next chat message. Next to the model picker. */
export function ModeSelect({ disabled }: { disabled?: boolean }) {
  const modes = useModesStore((s) => s.modes);
  const selectedId = useSettingsStore((s) => s.settings?.selectedModeId);
  const select = useModesStore((s) => s.select);
  const current = selectedModeOf(modes, selectedId);
  if (modes.length === 0 || !current) return null;
  return (
    <select
      data-testid="mode-select"
      aria-label="Mode"
      title={current.description || current.name}
      disabled={disabled}
      value={current.id}
      onChange={(e) => void select(e.target.value)}
      className={`min-w-0 max-w-40 rounded border border-neutral-400 bg-white px-2 py-1.5 text-sm dark:border-neutral-500 dark:bg-neutral-900 ${focusRing}`}
    >
      {modes.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </select>
  );
}
