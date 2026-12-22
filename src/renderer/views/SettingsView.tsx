import { ApiKeySettings } from '../components/ApiKeySettings';
import { HistoryNotice } from '../components/HistoryNotice';
import { UpdateSettings } from '../components/UpdateSettings';
import { DataSettings } from '../components/DataSettings';
import { DiagnosticsSettings } from '../components/DiagnosticsSettings';
import { CaptureSettings } from '../components/CaptureSettings';
import { ScreenSettings } from '../components/ScreenSettings';
import { ModesSettings } from '../components/ModesSettings';
import { KnowledgeSettings } from '../components/KnowledgeSettings';
import { DetectionSettings } from '../components/DetectionSettings';
import { ListeningSettings } from '../components/ListeningSettings';
import { ShortcutControl } from '../components/ShortcutControl';
import { SHORTCUT_NAMES } from '../../shared/shortcut';
import { MAX_OPACITY, MIN_OPACITY, type Theme } from '../../shared/settings';
import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';

export function SettingsView() {
  const settings = useSettingsStore((s) => s.settings);
  const info = useSettingsStore((s) => s.info);
  const setAlwaysOnTop = useSettingsStore((s) => s.setAlwaysOnTop);
  const setStartWithWindows = useSettingsStore((s) => s.setStartWithWindows);
  const setOpacity = useSettingsStore((s) => s.setOpacity);
  const setCompactMode = useSettingsStore((s) => s.setCompactMode);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const show = useViewStore((s) => s.show);
  return (
    <div data-testid="settings-view" className="space-y-5 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Settings</h1>
        <button
          type="button"
          onClick={() => show('home')}
          className="rounded px-2 py-1 text-sm text-blue-800 underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 dark:text-blue-300 dark:focus-visible:outline-blue-400"
        >
          Back
        </button>
      </div>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="always-on-top"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={settings?.alwaysOnTop ?? false}
          disabled={!settings}
          onChange={(e) => void setAlwaysOnTop(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Always on top</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Keep Sideglass above other windows.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="start-with-windows"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={settings?.startWithWindows ?? false}
          disabled={!settings}
          onChange={(e) => void setStartWithWindows(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Start Sideglass when Windows starts</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            It starts hidden; use the shortcut or the tray icon to show it.
          </span>
        </span>
      </label>

      <div>
        <label htmlFor="opacity" className="flex items-center justify-between text-sm font-medium">
          <span>Window opacity</span>
          <output data-testid="opacity-value" htmlFor="opacity" className="font-mono text-xs">
            {settings?.opacity ?? 100}%
          </output>
        </label>
        <input
          id="opacity"
          type="range"
          data-testid="opacity"
          min={MIN_OPACITY}
          max={MAX_OPACITY}
          step={5}
          className="mt-1 w-full accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          value={settings?.opacity ?? 100}
          disabled={!settings}
          onChange={(e) => void setOpacity(Number(e.target.value))}
        />
        <p className="text-xs text-neutral-600 dark:text-neutral-400">
          Down to {MIN_OPACITY}% so the text stays readable.
        </p>
      </div>

      <label className="block">
        <span className="block text-sm font-medium">Theme</span>
        <select
          data-testid="theme-select"
          className="mt-1 rounded border border-neutral-400 bg-white px-2 py-1 text-sm dark:border-neutral-500 dark:bg-neutral-900"
          value={settings?.theme ?? 'system'}
          disabled={!settings}
          onChange={(e) => void setTheme(e.target.value as Theme)}
        >
          <option value="system">Follow Windows</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          role="switch"
          data-testid="compact-mode"
          className="mt-1 h-4 w-4 accent-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          checked={settings?.compactMode ?? false}
          disabled={!settings}
          onChange={(e) => void setCompactMode(e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">Compact bar</span>
          <span className="block text-xs text-neutral-600 dark:text-neutral-400">
            Shrink to a small bar until you focus it or a reply arrives.
          </span>
        </span>
      </label>

      <section aria-labelledby="shortcuts-heading" className="space-y-3">
        <h2 id="shortcuts-heading" className="text-sm font-semibold">
          Keyboard shortcuts
        </h2>
        {SHORTCUT_NAMES.map((name) => (
          <ShortcutControl key={name} name={name} />
        ))}
      </section>

      <HistoryNotice />

      <ApiKeySettings />

      <ListeningSettings />

      <ModesSettings />

      <KnowledgeSettings />

      <DetectionSettings />

      <ScreenSettings />

      <CaptureSettings />

      <DiagnosticsSettings />

      <UpdateSettings />

      <DataSettings />

      {info && (
        <dl data-testid="app-info" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt className="text-neutral-600 dark:text-neutral-400">Version</dt>
          <dd data-testid="info-version">{info.version}</dd>
          <dt className="text-neutral-600 dark:text-neutral-400">Electron</dt>
          <dd data-testid="info-electron">{info.electron}</dd>
          <dt className="text-neutral-600 dark:text-neutral-400">Windows build</dt>
          <dd data-testid="info-windows-build">{info.windowsBuild}</dd>
        </dl>
      )}
    </div>
  );
}
