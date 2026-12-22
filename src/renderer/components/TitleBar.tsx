import { useChatStore } from '../stores/chat-store';
import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { CaptureChip } from './CaptureChip';
import { ScreenChip } from './ScreenChip';
import { ListeningBanner } from './ListeningBanner';
import { focusRing } from './chat/styles';
import { GearIcon, HideIcon, MinimiseIcon } from './icons';

const button =
  'no-drag inline-flex h-8 w-8 items-center justify-center rounded text-neutral-700 hover:bg-neutral-200 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 ' +
  'dark:text-neutral-300 dark:hover:bg-neutral-700 dark:focus-visible:outline-blue-400';

/** "Control+Shift+Space" shown as "Ctrl+Shift+Space". */
export function shortKeyLabel(accelerator: string): string {
  return accelerator.replace(/^Control\b/, 'Ctrl').replace('+Control+', '+Ctrl+');
}

export function TitleBar({ slim = false }: { slim?: boolean }) {
  const clickThrough = useSettingsStore((s) => s.clickThrough);
  const clickThroughKey = useSettingsStore((s) => s.shortcuts?.toggleClickThrough.accelerator);
  const view = useViewStore((s) => s.view);
  const running = useChatStore((s) => s.runningId !== null);
  const capture = useSettingsStore((s) => s.capture);
  const show = useViewStore((s) => s.show);
  const listening = useSessionsStore((s) => isSessionActive(s.runtime));
  const starting = useSessionsStore((s) => s.runtime.state === 'starting');
  const listen = async () => {
    // A refused start leaves the view as it is: the notice shows where the user is.
    if (await useSessionsStore.getState().start()) show('listening');
  };
  if (slim) {
    // The bar: one thin strip (still a drag area) above the composer. The whole window is 64 px high.
    return (
      <header
        data-testid="titlebar"
        className="titlebar flex h-5 shrink-0 items-center gap-2 overflow-hidden border-b border-neutral-200 bg-neutral-50 px-2 text-xs select-none dark:border-neutral-700 dark:bg-neutral-800"
      >
        <span className="font-semibold">Sideglass</span>
        {listening && <ListeningBanner slim />}
        {!listening && (
          <span data-testid="compact-status" role="status" className="min-w-0 flex-1 truncate">
            {running ? 'Replying�' : 'Ready'}
          </span>
        )}
        {clickThrough && (
          <span data-testid="click-through-marker" className="font-medium text-amber-800 dark:text-amber-200">
            Click-through on{clickThroughKey ? ` (${shortKeyLabel(clickThroughKey)})` : ''}
          </span>
        )}
        {capture?.active && <span>Capture: hidden</span>}
        <ScreenChip />
      </header>
    );
  }
  return (
    <header
      data-testid="titlebar"
      className="titlebar flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-neutral-200 bg-neutral-50 pr-1 pl-3 select-none dark:border-neutral-700 dark:bg-neutral-800"
    >
      <span className="text-sm font-semibold">Sideglass</span>
      {clickThrough && (
        <span
          role="status"
          data-testid="click-through-marker"
          className="ml-2 rounded-full border border-amber-600 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          Click-through on{clickThroughKey ? ` (${shortKeyLabel(clickThroughKey)})` : ''}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <ScreenChip />
        <CaptureChip />
      </div>
      <div className="flex items-center gap-0.5">
        {!listening && (
          <button
            type="button"
            data-testid="listen-button"
            className={`no-drag mr-1 rounded border border-neutral-400 px-2.5 py-1 text-sm font-medium hover:bg-neutral-200 disabled:opacity-60 dark:border-neutral-500 dark:hover:bg-neutral-700 ${focusRing}`}
            disabled={starting}
            onClick={() => void listen()}
          >
            Listen
          </button>
        )}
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
