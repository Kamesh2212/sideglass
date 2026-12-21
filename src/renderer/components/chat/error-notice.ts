import { errorAction, errorText, type ErrorAction } from '../../../shared/chat';
import type { ErrorCode } from '../../../shared/errors';
import type { ProviderId } from '../../../shared/providers';

export type ActionKind = Exclude<ErrorAction, 'none'>;

export const ACTION_LABELS: Record<ActionKind, string> = {
  retry: 'Try again',
  settings: 'Open Settings',
  model: 'Choose another model',
  new_chat: 'New chat',
};

export interface ErrorNotice {
  text: string;
  /** The one button that helps, or null when nothing does (`busy`, `cancelled`, ...). */
  action: { kind: ActionKind; label: string } | null;
}

export function describeError(code: ErrorCode, provider: ProviderId | null): ErrorNotice {
  const kind = errorAction(code);
  return {
    text: errorText(code, provider),
    action: kind === 'none' ? null : { kind, label: ACTION_LABELS[kind] },
  };
}
