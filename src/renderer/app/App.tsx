import { useEffect } from 'react';
import { SHORTCUT_LABELS, SHORTCUT_NAMES } from '../../shared/shortcut';
import { JumpEffect } from '../components/JumpEffect';
import { useSearchStore } from '../stores/search-store';
import { UpdateNotice } from '../components/UpdateNotice';
import { useUpdateStore } from '../stores/update-store';
import { ListenNotice } from '../components/ListenNotice';
import { ListeningBanner } from '../components/ListeningBanner';
import { ScreenDialogs } from '../components/ScreenDialogs';
import { TitleBar } from '../components/TitleBar';
import { useCompactBehaviour } from '../lib/use-compact-behaviour';
import { useChatStore } from '../stores/chat-store';
import { useNotesStore } from '../stores/notes-store';
import { useAnswersStore } from '../stores/answers-store';
import { useKnowledgeStore } from '../stores/knowledge-store';
import { useModesStore } from '../stores/modes-store';
import { useDetectionStore } from '../stores/detection-store';
import { useConversationsStore } from '../stores/conversations-store';
import { useSessionHistoryStore } from '../stores/session-history-store';
import { useSessionsStore } from '../stores/sessions-store';
import { useSettingsStore } from '../stores/settings-store';
import { useScreenStore } from '../stores/screen-store';
import { useThemeStore } from '../stores/theme-store';
import { useViewStore } from '../stores/view-store';
import { HomeView } from '../views/HomeView';
import { ConversationsView } from '../views/ConversationsView';
import { ListeningView } from '../views/ListeningView';
import { SessionView } from '../views/SessionView';
import { SettingsView } from '../views/SettingsView';

export function App() {
  const view = useViewStore((s) => s.view);
  const show = useViewStore((s) => s.show);
  const ready = useSettingsStore((s) => s.ready);
  const error = useSettingsStore((s) => s.error);
  const shortcuts = useSettingsStore((s) => s.shortcuts);
  const collapsed = useSettingsStore((s) => s.settings?.compactMode === true && s.collapsed);
  useCompactBehaviour();
  const failed = SHORTCUT_NAMES.filter((name) => shortcuts && !shortcuts[name].registered);

  useEffect(() => useSettingsStore.getState().init(), []);
  useEffect(() => useThemeStore.getState().init(), []);
  useEffect(() => useUpdateStore.getState().init(), []);
  // Keeps the list of conversations current, and closes the open one when it was deleted.
  useEffect(() => useConversationsStore.getState().init(), []);
  useEffect(() => useSessionHistoryStore.getState().init(), []);
  // The listening state, live lines and the banner: always current, in every view.
  useEffect(() => useSessionsStore.getState().init(), []);
  // Detected questions arrive as events, also while another view is open.
  useEffect(() => useDetectionStore.getState().init(), []);
  useEffect(() => useAnswersStore.getState().init(), []);
  useEffect(() => useNotesStore.getState().init(), []);

  useEffect(() => useModesStore.getState().init(), []);
  useEffect(() => useKnowledgeStore.getState().init(), []);
  useEffect(() => useScreenStore.getState().init(), []);
  // Listens from the start, so a reply keeps arriving while Settings is open.
  useEffect(() => useChatStore.getState().init(), []);

  // Ctrl+K anywhere in the window opens the history and puts the keyboard in its search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        show('conversations');
        useSearchStore.getState().requestFocus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show]);

  useEffect(() => {
    const api = window.sideglass.window;
    const stopShown = api.onShown(() => {
      // Put the keyboard in the main control of the current view (the chat input).
      document.getElementById('main-control')?.focus();
    });
    const stopSettings = api.onOpenSettings(() => show('settings'));
    return () => {
      stopShown();
      stopSettings();
    };
  }, [show]);

  return (
    <div className="flex h-screen flex-col bg-(--sg-bg) text-(--sg-fg)">
      <TitleBar slim={collapsed} />
      {!collapsed && <ListeningBanner />}
      {view !== 'listening' && !collapsed && <ListenNotice />}
      {!collapsed && <UpdateNotice />}
      <ScreenDialogs />
      <JumpEffect />
      {error && (
        <p role="alert" className="bg-red-50 px-4 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}
      {ready &&
        !collapsed &&
        shortcuts &&
        failed.map((name) => (
          <p
            key={name}
            role="alert"
            data-testid={`shortcut-notice-${name}`}
            className="bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100"
          >
            The shortcut {shortcuts[name].accelerator} ({SHORTCUT_LABELS[name].toLowerCase()}) could not be registered
            because another program uses it. Choose another one in Settings.
            {name === 'toggleWindow' ? ' The tray icon still works.' : ''}
          </p>
        ))}
      <main
        data-testid={ready ? 'app-ready' : 'app-loading'}
        className={`min-h-0 flex-1 ${collapsed ? 'overflow-hidden' : 'overflow-y-auto'}`}
      >
        {!ready ? (
          <p className="p-4 text-sm text-neutral-600 dark:text-neutral-400">Loading…</p>
        ) : view === 'settings' ? (
          <SettingsView />
        ) : view === 'conversations' ? (
          <ConversationsView />
        ) : view === 'listening' ? (
          <ListeningView />
        ) : view === 'session' ? (
          <SessionView />
        ) : (
          <HomeView />
        )}
      </main>
    </div>
  );
}
