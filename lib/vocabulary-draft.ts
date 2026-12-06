import { PARTS_OF_SPEECH, type NewWord } from "../types/index.ts";
import { normalizeLanguagePreferences } from "./languages.ts";
import { makeGapQuestion } from "./test-helpers.ts";

export const MAX_VOCABULARY_LENGTH = 100;
export const MAX_EXAMPLE_LENGTH = 500;
const EXTRA_EXAMPLE_COUNT = 2;
const MAX_SUGGESTIONS = 3;
const MAX_SUGGESTION_LENGTH = 120;
const suggestionList = {
  type: "array",
  maxItems: MAX_SUGGESTIONS,
  items: { type: "string", minLength: 1, maxLength: MAX_SUGGESTION_LENGTH },
} as const;

export const VOCABULARY_DRAFT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["meaning", "partOfSpeech", "originalTranslation", "examples", "synonyms", "commonPhrases"],
  properties: {
    meaning: { type: "string", minLength: 1, maxLength: 160 },
    partOfSpeech: { type: "string", enum: PARTS_OF_SPEECH },
    originalTranslation: { type: "string", minLength: 1, maxLength: 800 },
    synonyms: suggestionList,
    commonPhrases: suggestionList,
    examples: {
      type: "array",
      minItems: EXTRA_EXAMPLE_COUNT,
      maxItems: EXTRA_EXAMPLE_COUNT,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sentence", "translation"],
        properties: {
          sentence: { type: "string", minLength: 1, maxLength: MAX_EXAMPLE_LENGTH },
          translation: { type: "string", minLength: 1, maxLength: 800 },
        },
      },
    },
  },
} as const;

function readText(value: unknown, maximum: number) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= maximum ? text : "";
}

export function readVocabularyInput(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const word = readText(data.word, MAX_VOCABULARY_LENGTH);
  const sentence = readText(data.sentence, MAX_EXAMPLE_LENGTH);
  if (!word || !sentence) return null;
  return { word, sentence, explanationLanguage: normalizeLanguagePreferences(data).explanationLanguage };
}

function exampleKey(text: string) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function readSuggestions(value: unknown, word: string) {
  if (!Array.isArray(value)) return null;
  const seen = new Set([exampleKey(word)]);
  const suggestions: string[] = [];
  for (const item of value.slice(0, MAX_SUGGESTIONS)) {
    const suggestion = readText(item, MAX_SUGGESTION_LENGTH);
    const key = exampleKey(suggestion);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    suggestions.push(suggestion);
  }
  return suggestions;
}

export function parseVocabularyDraft(value: unknown, word: string, originalSentence: string) {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  const meaning = readText(data.meaning, 160);
  const originalTranslation = readText(data.originalTranslation, 800);
  const partOfSpeech = PARTS_OF_SPEECH.find((part) => part === data.partOfSpeech);
  if (!meaning || !originalTranslation || !partOfSpeech) return null;
  if (!Array.isArray(data.examples) || data.examples.length !== EXTRA_EXAMPLE_COUNT) return null;
  const synonyms = readSuggestions(data.synonyms, word);
  const commonPhrases = readSuggestions(data.commonPhrases, word);
  if (!synonyms || !commonPhrases) return null;

  const seen = new Set([exampleKey(originalSentence)]);
  const examples: { sentence: string; translation: string }[] = [];
  for (const example of data.examples) {
    if (!example || typeof example !== "object") return null;
    const sentence = readText(example.sentence, MAX_EXAMPLE_LENGTH);
    const translation = readText(example.translation, 800);
    const key = exampleKey(sentence);
    if (!key || !translation || seen.has(key) || makeGapQuestion(sentence, word).sentence === sentence) return null;
    seen.add(key);
    examples.push({ sentence, translation });
  }

  return { meaning, partOfSpeech, originalTranslation, examples, synonyms, commonPhrases };
}

export function buildQuickWord(
  word: string,
  sentence: string,
  draft: NonNullable<ReturnType<typeof parseVocabularyDraft>>,
  categories: string[],
): NewWord {
  return {
    word,
    chineseMeaning: draft.meaning,
    chineseMeanings: [draft.meaning],
    partsOfSpeech: [draft.partOfSpeech],
    sentences: [sentence, ...draft.examples.map((example) => example.sentence)],
    sentenceExplanations: [draft.originalTranslation, ...draft.examples.map((example) => example.translation)],
    synonyms: draft.synonyms,
    commonPhrases: draft.commonPhrases,
    categories,
  };
}
