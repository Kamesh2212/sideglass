/** The one place the update feed address lives. Squirrel appends `/RELEASES` and the package file names to it. */
export const UPDATE_FEED_URL = 'https://github.com/Kamesh2212/sideglass/releases/latest/download';

/** GitHub serves release files from these hosts after redirecting from the feed host. */
const GITHUB_UPDATE_HOSTS: readonly string[] = [
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
];

/** The only form a test feed may take: this machine, plain http, a port, a trailing slash. */
const TEST_FEED = /^http:\/\/127\.0\.0\.1:([0-9]{1,5})\/$/;

/**
 * The feed to use: the GitHub one, or the test feed when `SIDEGLASS_UPDATE_FEED_TEST` is set to a local
 * `http://127.0.0.1:<port>/` address. Any other value of the variable is ignored.
 */
export function resolveUpdateFeed(env: Record<string, string | undefined>): { url: string; isTest: boolean } {
  const test = env.SIDEGLASS_UPDATE_FEED_TEST;
  const match = test ? TEST_FEED.exec(test) : null;
  const port = match ? Number(match[1]) : 0;
  if (test && port >= 1 && port <= 65535) return { url: test.replace(/\/$/, ''), isTest: true };
  return { url: UPDATE_FEED_URL, isTest: false };
}

/**
 * Whether the app may reach this address for updates. Nothing is allowed while automatic updates are off. When they
 * are on, only the feed's own host (and GitHub's release file hosts for the real feed) over https; for a test feed,
 * only that exact local origin.
 */
export function isAllowedUpdateUrl(url: string, options: { enabled: boolean; feedUrl: string }): boolean {
  if (!options.enabled) return false;
  let target: URL;
  let feed: URL;
  try {
    target = new URL(url);
    feed = new URL(options.feedUrl);
  } catch {
    return false;
  }
  if (feed.protocol === 'http:') return TEST_FEED.test(`${feed.origin}/`) && target.origin === feed.origin;
  return target.protocol === 'https:' && target.port === '' && GITHUB_UPDATE_HOSTS.includes(target.hostname);
}
