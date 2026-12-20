import { HistoryNotice } from '../components/HistoryNotice';
import { useSettingsStore } from '../stores/settings-store';

/** Placeholder: issue 08 replaces it with the chat. */
export function HomeView() {
  const shortcut = useSettingsStore((s) => s.shortcut);
  return (
    <div id="main-control" data-testid="home-view" tabIndex={-1} className="p-4 outline-none">
      <h1 className="text-lg font-semibold">Sideglass</h1>
      <div className="mt-3 empty:hidden">
        <HistoryNotice />
      </div>
      <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
        The assistant is not connected yet. Press <kbd className="font-mono">{shortcut?.accelerator ?? '…'}</kbd> to
        show or hide this window.
      </p>
    </div>
  );
}
