/**
 * Removes every `OPENAI_*` and `ANTHROPIC_*` variable. Both SDKs read them (key, address, organisation, log level and
 * custom headers) and some have no option to turn that off, so the environment could redirect a key or log requests.
 * Returns the names removed, never the values.
 */
export function removeAiEnvironment(env: Record<string, string | undefined>): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(env)) {
    if (/^(OPENAI|ANTHROPIC)_/i.test(name)) {
      delete env[name];
      removed.push(name);
    }
  }
  return removed;
}
