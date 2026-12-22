import { useScreenStore, type ChipPhase } from '../stores/screen-store';

const TEXT: Record<Exclude<ChipPhase, 'idle'>, string> = {
  capturing: 'Capturing screen…',
  captured: 'Screen captured',
  sending: 'Sending image',
};

/** Visible whenever a capture is being taken, an image is waiting for a decision, or an image is on its way to a model. */
export function ScreenChip() {
  const capturing = useScreenStore((s) => s.capturing);
  const sending = useScreenStore((s) => s.sending);
  const held = useScreenStore((s) => s.preview !== null);
  const phase: ChipPhase = capturing ? 'capturing' : sending ? 'sending' : held ? 'captured' : 'idle';
  if (phase === 'idle') return null;
  return (
    <span
      role="status"
      data-testid="screen-chip"
      data-phase={phase}
      className="no-drag rounded-full border border-amber-600 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-100"
    >
      {TEXT[phase]}
    </span>
  );
}
