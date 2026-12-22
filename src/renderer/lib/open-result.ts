import type { SearchResult } from '../../shared/search';
import { useChatStore } from '../stores/chat-store';
import { useJumpStore } from '../stores/jump-store';
import { useSessionHistoryStore } from '../stores/session-history-store';
import { isSessionActive, useSessionsStore } from '../stores/sessions-store';
import { useViewStore } from '../stores/view-store';

/** Opens what a search result points at, at the right place. Resolves with an error message, or null. */
export async function openSearchResult(result: SearchResult): Promise<string | null> {
  const show = useViewStore.getState().show;
  const jump = useJumpStore.getState().jumpTo;
  if (result.kind === 'conversation' || result.kind === 'message') {
    const message = await useChatStore.getState().open(result.parentId);
    if (message) return message;
    if (result.kind === 'message') jump(result.id);
    show('home');
    return null;
  }
  if (result.kind === 'knowledge') {
    show('settings');
    jump(result.id);
    return null;
  }
  const runtime = useSessionsStore.getState().runtime;
  if (isSessionActive(runtime) && runtime.session?.id === result.parentId) {
    show('listening'); // the session that is listening now is shown live
    return null;
  }
  const message = await useSessionHistoryStore.getState().open(result.parentId);
  if (message) return message;
  if (result.kind === 'notes') jump(`notes:${result.parentId}`, true);
  else if (result.kind !== 'session') jump(result.id);
  show('session');
  return null;
}
