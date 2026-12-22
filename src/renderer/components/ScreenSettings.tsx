import { useSettingsStore } from '../stores/settings-store';

export function ScreenSettings() {
  const settings = useSettingsStore((s) => s.settings);
  const setScreenContext = useSettingsStore((s) => s.setScreenContext);
  const key = useSettingsStore((s) => s.shortcuts?.askScreen.accelerator);
  return (
    <section aria-labelledby="screen-context-heading" className="space-y-2">
      <h2 id="screen-context-heading" className="text-sm font-semibold">
        Screen context
      </h2>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="screen-context"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={settings?.screenContext ?? false}
          disabled={!settings}
          onChange={(e) => void setScreenContext(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Allow screenshots and image upload</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Off by default. Nothing is captured on its own: you press Screenshot{key ? ` or ${key}` : ''}, review the
            image, and choose to send it with a question. The image goes to your chosen model, stays in memory only and
            is never saved. Use it only where it is allowed.
          </span>
        </span>
      </label>
    </section>
  );
}
