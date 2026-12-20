import { useViewStore } from '../stores/view-store';
import { CaptureChip } from './CaptureChip';
import { GearIcon, HideIcon, MinimiseIcon } from './icons';

const button =
  'no-drag inline-flex h-8 w-8 items-center justify-center rounded text-neutral-700 hover:bg-neutral-200 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 ' +
  'dark:text-neutral-300 dark:hover:bg-neutral-700 dark:focus-visible:outline-blue-400';

export function TitleBar() {
  const view = useViewStore((s) => s.view);
  const show = useViewStore((s) => s.show);
  return (
    <header
      data-testid="titlebar"
      className="titlebar flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-neutral-200 bg-neutral-50 pr-1 pl-3 select-none dark:border-neutral-700 dark:bg-neutral-800"
    >
      <span className="text-sm font-semibold">Sideglass</span>
      <div className="ml-auto">
        <CaptureChip />
      </div>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className={button}
          aria-label="Settings"
          aria-pressed={view === 'settings'}
          onClick={() => show(view === 'settings' ? 'home' : 'settings')}
        >
          <GearIcon />
        </button>
        <button
          type="button"
          className={button}
          aria-label="Minimise"
          onClick={() => void window.sideglass.window.minimise()}
        >
          <MinimiseIcon />
        </button>
        <button
          type="button"
          className={button}
          aria-label="Hide to tray"
          onClick={() => void window.sideglass.window.hide()}
        >
          <HideIcon />
        </button>
      </div>
    </header>
  );
}
