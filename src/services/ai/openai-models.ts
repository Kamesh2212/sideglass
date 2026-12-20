export interface RawOpenAIModel {
  id: string;
  created?: number | null;
  shutdown_date?: string | null;
}

const WANTED = /^(gpt-|chatgpt-|o\d)/;
const UNWANTED = [
  'audio',
  'realtime',
  'image',
  'tts',
  'transcribe',
  'search',
  'instruct',
  'codex',
  'computer-use',
  'deep-research',
];

/**
 * OpenAI's list mixes chat models with speech, images, embeddings and more. Keeps the ones a chat can use, drops those
 * already shut down, and sorts newest first. Pure, so it can be tested without a network.
 */
export function selectChatModels<T extends RawOpenAIModel>(models: readonly T[], now: number): T[] {
  return models
    .filter((model) => {
      const id = model.id.toLowerCase();
      if (!WANTED.test(id) || UNWANTED.some((word) => id.includes(word))) return false;
      if (model.shutdown_date) {
        const shutdown = Date.parse(model.shutdown_date);
        if (!Number.isNaN(shutdown) && shutdown <= now) return false;
      }
      return true;
    })
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id));
}
