import { useScreenStore, type ScreenTarget } from '../stores/screen-store';
import { useSettingsStore } from '../stores/settings-store';
import { useViewStore } from '../stores/view-store';
import { focusRing, secondaryButton } from './chat/styles';

/**
 * "Screenshot" and "Upload image". Both are gone while the setting is off, and a note says where to turn it on:
 * nothing can be captured or uploaded until the user allows it.
 */
export function ScreenButtons({ target }: { target: ScreenTarget }) {
  const on = useSettingsStore((s) => s.settings?.screenContext === true);
  const ready = useSettingsStore((s) => s.settings !== null);
  const openPicker = useScreenStore((s) => s.openPicker);
  const upload = useScreenStore((s) => s.upload);
  const busy = useScreenStore((s) => s.capturing || s.picker !== null || s.preview !== null || s.sending);
  const show = useViewStore((s) => s.show);
  if (!ready) return null;
  if (!on) {
    return (
      <button
        type="button"
        data-testid="screen-off-note"
        className={`text-xs text-neutral-600 underline dark:text-neutral-400 ${focusRing}`}
        onClick={() => show('settings')}
      >
        Screenshots are off. Turn on screen context in Settings.
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        data-testid="screenshot-button"
        disabled={busy}
        className={secondaryButton}
        onClick={() => void openPicker(target)}
      >
        Screenshot
      </button>
      <button
        type="button"
        data-testid="upload-button"
        disabled={busy}
        className={secondaryButton}
        onClick={() => void upload(target)}
      >
        Upload image
      </button>
    </>
  );
}
