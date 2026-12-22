import type { EventType } from '../../shared/detection';

/**
 * Stage A of question detection: cheap, pure, English only. It decides whether a final segment is worth a model call;
 * it never decides what the segment means. `hint` is only a guess for the prompt.
 */
export interface RuleResult {
  candidate: boolean;
  hint: EventType | null;
}

const MIN_WORDS = 3;
const THRESHOLD = 2;

const OPENING = new RegExp(
  '^(?:(?:and|so|but|okay|ok|well|now|then)[, ]+)?(?:' +
    [
      'what|why|how|when|where|which|who|whom|whose',
      '(?:can|could|would|should|will|shall|may|might) (?:you|we|i|someone|anyone|one|it|this|that|there)',
      "(?:do|does|did|is|are|was|were|have|has|had|isn't|aren't|don't|doesn't|didn't) (?:you|we|they|it|this|that|there|the|a|an|he|she)",
      'tell me|explain|walk me through|describe|show me|talk (?:me )?through|elaborate',
      'any (?:thoughts|ideas|questions|idea)',
      "(?:so )?what'?s|how'?s",
      'is there|are there',
    ].join('|') +
    ')\\b',
  'i',
);

const REQUEST = new RegExp(
  [
    '\\b(?:can|could|would|will) you (?:please |just |also )?(?:tell|explain|describe|show|walk|give|help|clarify|repeat|share|talk|go over|summari[sz]e|write|implement|design|outline|list)',
    '\\bplease (?:tell|explain|describe|show|walk|give|clarify|repeat|share|go over|summari[sz]e|write|implement|design|outline|list)',
    "\\bi(?:'d| would) (?:like|love|want) (?:you |to )(?:to )?(?:know|hear|see|understand|ask)",
    "\\bi(?:'m| am) (?:curious|wondering|interested in (?:knowing|hearing))",
    '\\bi (?:was|am) wondering',
    '\\bi wonder (?:if|how|why|what|whether)',
    '\\bi(?: just)? (?:wanted|want) to (?:ask|know|understand)',
    '\\b(?:my|one) question (?:is|was|would be)',
    "\\b(?:i'?m|i am) not sure (?:how|why|what|whether|if)",
    '\\bwondering (?:if|how|why|what|whether)',
    '\\bhave you (?:ever|worked|used|seen|built|tried|dealt)',
    '\\bany thoughts on',
    '\\bwhat do you think',
    '\\bthoughts\\?',
    '\\bcould you clarify',
    '\\bwhat do you mean',
    '\\b(?:say|repeat) that again',
    "\\bI didn't (?:catch|get|understand)",
  ].join('|'),
  'i',
);

const CODING = new RegExp(
  [
    '\\b(?:write|implement|code|build|create|define|complete) (?:me )?(?:a|an|the) (?:function|method|class|program|script|algorithm|query|regex|solution|loop|api|endpoint|test)',
    '\\bgiven (?:a|an|the|two|three|some) (?:\\w+ ){0,2}(?:array|list|string|tree|graph|matrix|linked list|integer|number|sequence|set|stack|queue|hash ?map|input)',
    '\\b(?:reverse|sort|merge|traverse|flatten|serialize|deserialize|find) (?:a|an|the) (?:\\w+ ){0,2}(?:array|list|string|tree|graph|linked list|matrix)',
    '\\b(?:in|using|with) (?:python|javascript|typescript|java|c\\+\\+|golang|go|rust|sql|c#)\\b.*\\b(?:write|implement|solve|code)',
    '\\b(?:big[- ]?o|time complexity|space complexity)\\b',
    '\\bleetcode\\b',
  ].join('|'),
  'i',
);

const SYSTEM_DESIGN = new RegExp(
  [
    '\\bdesign (?:a|an|the) (?:\\w+ ){0,3}(?:system|service|architecture|platform|pipeline|database|schema|cache|queue|app|application|feed|api)',
    '\\bhow (?:would|do|did|will|can) (?:you|we) (?:design|architect|scale|shard|partition|replicate)',
    '\\b(?:system design|high[- ]level design|architecture|scalab(?:le|ility)|load balanc\\w+|throughput|availability|sharding|replication|microservices?)\\b',
  ].join('|'),
  'i',
);

const CLARIFICATION =
  /\b(?:what do you mean|could you clarify|can you clarify|can you repeat|could you repeat|say that again|didn'?t (?:catch|get|understand)|sorry,? what|come again|you mean)\b/i;

const FOLLOW_UP =
  /^(?:and|so|but|okay|ok|well|now|then)[, ]+(?:what|how|why|when|where|which|who|can|could|would|do|does|is|are)\b|^(?:what|how) about\b|^and (?:then|what)\b/i;

const TECHNICAL = new RegExp(
  '\\b(?:' +
    [
      'algorithms?',
      'complexity',
      'design',
      'scal(?:e|ing|ability)',
      'database',
      'sql',
      'api',
      'bug',
      'code',
      'function',
      'implement\\w*',
      'architecture',
      'latency',
      'cache|caching',
      'thread|threads|concurrency|async',
      'framework',
      'deploy\\w*',
      'refactor\\w*',
      'index|indexes|indices',
      'transaction',
      'microservices?',
      'kubernetes|docker',
      'memory leak',
      'data structure',
      'recursion',
      'pointer',
      'protocol',
      'encryption|authentication|authorization',
      'throughput',
      'test|testing',
    ].join('|') +
    ')\\b',
  'i',
);

const words = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/** Splits into rough sentences so a question at the end of a longer segment still counts. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function scoreSegment(text: string, recent: readonly string[] = []): RuleResult {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (words(clean) < MIN_WORDS) return { candidate: false, hint: null };

  const parts = sentences(clean);
  let score = 0;
  let questionSentence = '';

  if (/\?\s*["')\]]*$/.test(clean) || parts.some((s) => /\?\s*["')\]]*$/.test(s))) score += 2;
  for (const part of parts) {
    if (OPENING.test(part)) {
      score += 2;
      questionSentence ||= part;
      break;
    }
  }
  if (REQUEST.test(clean)) score += 2;
  if (CODING.test(clean)) score += 2;
  const technical = TECHNICAL.test(clean);
  if (technical) score += 1;
  // A short follow-up right after a question ("and the cache?") is likely a question too.
  const last = recent[recent.length - 1];
  if (last && /\?\s*$/.test(last.trim()) && FOLLOW_UP.test(clean)) score += 1;

  const candidate = score >= THRESHOLD;
  if (!candidate) return { candidate: false, hint: null };

  let hint: EventType = 'direct_question';
  if (CLARIFICATION.test(clean)) hint = 'clarification_request';
  else if (CODING.test(clean)) hint = 'coding_question';
  else if (SYSTEM_DESIGN.test(clean)) hint = 'system_design_question';
  else if (FOLLOW_UP.test(questionSentence || clean) && recent.length > 0) hint = 'follow_up_question';
  else if (technical) hint = 'technical_question';
  return { candidate, hint };
}
