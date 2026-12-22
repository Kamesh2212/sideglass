import { usedDocuments } from '../lib/knowledge-refs';
import { useKnowledgeStore } from '../stores/knowledge-store';

/** "Used: <titles>" under a reply that had excerpts of the user's documents in its request. */
export function UsedDocuments({ refs, testId }: { refs: readonly string[]; testId: string }) {
  const items = useKnowledgeStore((s) => s.items);
  if (refs.length === 0) return null;
  return (
    <p data-testid={testId} className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
      Used: {usedDocuments(refs, items).join(', ')}
    </p>
  );
}
