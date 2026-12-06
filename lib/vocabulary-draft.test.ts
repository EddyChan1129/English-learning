import assert from "node:assert/strict";
import test from "node:test";
import { buildQuickWord, parseVocabularyDraft, readVocabularyInput } from "./vocabulary-draft.ts";

const word = "calibration";
const sentence = "The scale needs calibration.";
const aiDraft = {
  meaning: "校準儀器嘅過程",
  partOfSpeech: "noun",
  originalTranslation: "個磅需要校準。",
  synonyms: ["adjustment", "standardization"],
  commonPhrases: ["perform a calibration", "factory calibration"],
  examples: [
    { sentence: "Regular calibration keeps the thermometer accurate.", translation: "定期校準可以維持溫度計嘅準確度。" },
    { sentence: "Check the calibration before the experiment.", translation: "做實驗之前先檢查校準情況。" },
  ],
};

test("saves the original example, generated examples, related vocabulary and selected categories together", () => {
  const draft = parseVocabularyDraft(JSON.stringify(aiDraft), word, sentence);
  assert.ok(draft);
  assert.deepEqual(buildQuickWord(word, sentence, draft, ["Science"]), {
    word,
    chineseMeaning: aiDraft.meaning,
    chineseMeanings: [aiDraft.meaning],
    partsOfSpeech: ["noun"],
    sentences: [sentence, ...aiDraft.examples.map((item) => item.sentence)],
    sentenceExplanations: [aiDraft.originalTranslation, ...aiDraft.examples.map((item) => item.translation)],
    synonyms: aiDraft.synonyms,
    commonPhrases: aiDraft.commonPhrases,
    categories: ["Science"],
  });
});

test("deduplicates suggestions and accepts an empty list when no close match exists", () => {
  const draft = parseVocabularyDraft({
    ...aiDraft,
    synonyms: [" CALIBRATION ", "adjustment", "Adjustment"],
    commonPhrases: [],
  }, word, sentence);
  assert.ok(draft);
  assert.deepEqual(draft.synonyms, ["adjustment"]);
  assert.deepEqual(draft.commonPhrases, []);
  assert.equal(parseVocabularyDraft({ ...aiDraft, commonPhrases: "factory calibration" }, word, sentence), null);
});

test("rejects missing target words, repeated examples and unknown grammar roles", () => {
  const [first, second] = aiDraft.examples;
  for (const examples of [
    [first],
    [first, { ...second, sentence: "Check the batteries." }],
    [{ ...first, sentence: "THE SCALE NEEDS CALIBRATION!" }, second],
    [first, { ...first }],
  ]) {
    assert.equal(parseVocabularyDraft({ ...aiDraft, examples }, word, sentence), null);
  }
  assert.equal(parseVocabularyDraft({ ...aiDraft, partOfSpeech: "invalid" }, word, sentence), null);
});

test("trims source input, keeps language preferences and rejects overlong inputs", () => {
  assert.deepEqual(readVocabularyInput({ word: `  ${word}`, sentence: `${sentence}  `, explanationLanguage: "ja-JP" }), {
    word, sentence, explanationLanguage: "ja-JP",
  });
  assert.deepEqual(readVocabularyInput({ word, sentence, explanationLanguage: "unknown" }), {
    word, sentence, explanationLanguage: "zh-HK",
  });
  assert.equal(readVocabularyInput({ word, sentence: "x".repeat(501) }), null);
  assert.equal(readVocabularyInput({ word, sentence: " " }), null);
});
