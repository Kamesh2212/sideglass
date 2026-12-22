import { describe, expect, it } from 'vitest';
import fixtures from '../fixtures/detection-cases.json';
import { scoreSegment } from '../../src/services/detection/rules';

interface Case {
  text: string;
  label: 'question' | 'other';
  recent?: string[];
}
const cases = fixtures.cases as Case[];
const questions = cases.filter((c) => c.label === 'question');
const others = cases.filter((c) => c.label === 'other');

const run = (c: Case) => scoreSegment(c.text, c.recent ?? []);

describe('stage A rules', () => {
  it('has a fixture set of at least 60 lines with both kinds', () => {
    expect(cases.length).toBeGreaterThanOrEqual(60);
    expect(questions.length).toBeGreaterThanOrEqual(30);
    expect(others.length).toBeGreaterThanOrEqual(30);
  });

  it('finds at least 90 percent of the questions', () => {
    const missed = questions.filter((c) => !run(c).candidate).map((c) => c.text);
    const recall = 1 - missed.length / questions.length;
    expect(recall, `missed: ${JSON.stringify(missed)}`).toBeGreaterThanOrEqual(0.9);
  });

  it('rejects at least 80 percent of the non-questions', () => {
    const wrong = others.filter((c) => run(c).candidate).map((c) => c.text);
    const rejected = 1 - wrong.length / others.length;
    expect(rejected, `accepted: ${JSON.stringify(wrong)}`).toBeGreaterThanOrEqual(0.8);
  });

  it('never treats a filler of fewer than 3 words as a candidate', () => {
    for (const text of ['Why?', 'What?', 'Really?', 'How so?', 'Okay thanks', '']) {
      expect(scoreSegment(text, []).candidate).toBe(false);
    }
  });

  it('gives hints', () => {
    expect(scoreSegment('Write a function that reverses a linked list.', []).hint).toBe('coding_question');
    expect(scoreSegment('How would you design a URL shortener?', []).hint).toBe('system_design_question');
    expect(scoreSegment('Sorry, what do you mean by eventual consistency?', []).hint).toBe('clarification_request');
    expect(scoreSegment('Why did you pick that team?', []).hint).toBe('direct_question');
    expect(scoreSegment('Hello there everyone', []).hint).toBeNull();
  });

  it('is pure: the same input gives the same result', () => {
    const recent = ['How do you structure the retry logic?'];
    expect(scoreSegment('And what about the error handling?', recent)).toEqual(
      scoreSegment('And what about the error handling?', recent),
    );
  });
});
