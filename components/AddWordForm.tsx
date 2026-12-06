"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { parsePastedExamples } from "@/lib/example-paste";
import { makeGapQuestion } from "@/lib/test-helpers";
import { isDuplicateVocabularyError, normalizeVocabularyKey } from "@/lib/vocabulary";
import { buildQuickWord, MAX_EXAMPLE_LENGTH, MAX_VOCABULARY_LENGTH, parseVocabularyDraft } from "@/lib/vocabulary-draft";
import { getLanguageName } from "@/lib/languages";
import { useApp } from "@/components/AppProvider";
import type { NewWord, PartOfSpeech } from "@/types";
import { ExampleGapPreview } from "./ExampleGapPreview";
import { ChineseMeaningFields } from "./ChineseMeaningFields";
import { SpeechButton } from "./SpeechButton";
import { VocabularyCategoryFields } from "./VocabularyCategoryFields";
import { AdvancedWordFields, RequiredMark, WordMetadataFields } from "./WordMetadataFields";

const EMPTY_SENTENCES = () => Array.from({ length: 2 }, () => ({ sentence: "", explanation: "" }));

export function AddWordForm({ onAdd, categories }: {
  onAdd: (word: NewWord) => Promise<unknown>;
  categories: string[];
}) {
  const [word, setWord] = useState("");
  const [chineseMeanings, setChineseMeanings] = useState([""]);
  const [synonyms, setSynonyms] = useState("");
  const [partsOfSpeech, setPartsOfSpeech] = useState<PartOfSpeech[]>([]);
  const [commonPhrases, setCommonPhrases] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [sentences, setSentences] = useState(EMPTY_SENTENCES);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pasteMessage, setPasteMessage] = useState("");
  const [manual, setManual] = useState(false);
  const [phase, setPhase] = useState<"generating" | "saving" | null>(null);
  const submitting = useRef(false);
  const generated = useRef<{ key: string; entry: NewWord } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const wordInputRef = useRef<HTMLInputElement>(null);
  const { user, words, languagePreferences } = useApp();
  const { i18n, t } = useTranslation();
  const learningLanguageName = getLanguageName(languagePreferences.learningLanguage, i18n.resolvedLanguage);
  const explanationLanguageName = getLanguageName(languagePreferences.explanationLanguage, i18n.resolvedLanguage);
  const supportsQuickAdd = languagePreferences.learningLanguage === "en-US";
  const canQuickAdd = Boolean(user) && supportsQuickAdd;
  const quick = canQuickAdd && !manual;
  const busy = phase !== null;

  function updateSentence(index: number, field: "sentence" | "explanation", value: string) {
    setSentences((current) => current.map((entry, i) => i === index ? { ...entry, [field]: value } : entry));
  }

  function pasteExamples(index: number, event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const examples = parsePastedExamples(event.clipboardData.getData("text")).slice(0, 4 - index);
    if (!examples.length) return;
    event.preventDefault();
    setSentences((current) => {
      const next = [...current];
      while (next.length < index + examples.length) next.push({ sentence: "", explanation: "" });
      examples.forEach((example, offset) => { next[index + offset] = example; });
      return next;
    });
    setPasteMessage(t("add.pastedExamples", { count: examples.length }));
  }

  function readManualEntry(savedWord: string): NewWord | undefined {
    const cleanSynonyms = synonyms.split(",").map((item) => item.trim()).filter(Boolean);
    const cleanChineseMeanings = chineseMeanings.map((item) => item.trim()).filter(Boolean);
    const cleanSentences = sentences
      .map(({ sentence, explanation }) => ({ sentence: sentence.trim(), explanation: explanation.trim() }))
      .filter(({ sentence }) => sentence);
    if (!cleanChineseMeanings.length) {
      setError(t("add.chineseMeaningError", { language: explanationLanguageName }));
      return;
    }
    if (!partsOfSpeech.length) {
      setError(t("add.partsOfSpeechError"));
      return;
    }
    if (cleanSentences.length < 2) {
      setError(t("add.minimumError"));
      return;
    }
    const includesTargetWord = cleanSentences.some(({ sentence }) =>
      makeGapQuestion(sentence, word).sentence !== sentence,
    );
    if (!includesTargetWord) {
      setError(t("add.targetError"));
      return;
    }

    return {
      word: savedWord,
      chineseMeaning: cleanChineseMeanings[0],
      chineseMeanings: cleanChineseMeanings,
      synonyms: cleanSynonyms,
      sentences: cleanSentences.map(({ sentence }) => sentence),
      sentenceExplanations: cleanSentences.map(({ explanation }) => explanation),
      partsOfSpeech,
      commonPhrases: commonPhrases.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
      categories: selectedCategories,
    };
  }

  async function generateEntry(savedWord: string, sentence: string) {
    if (!user) throw new Error("unauthorized");
    const { explanationLanguage } = languagePreferences;
    const key = JSON.stringify([user.uid, savedWord, sentence, explanationLanguage]);
    if (generated.current?.key === key) {
      return { ...generated.current.entry, categories: selectedCategories };
    }

    setPhase("generating");
    const token = await user.getIdToken();
    const response = await fetch("/api/vocabulary-drafts", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ word: savedWord, sentence, explanationLanguage }),
    });
    if (!response.ok) throw new Error("generation-failed");
    const draft = parseVocabularyDraft(await response.json(), savedWord, sentence);
    if (!draft) throw new Error("invalid-draft");
    const entry = buildQuickWord(savedWord, sentence, draft, selectedCategories);
    generated.current = { key, entry };
    return entry;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    setSuccess("");
    const savedWord = word.trim();
    const example = sentences[0].sentence.trim();
    if (!savedWord) return setError(t("add.wordRequired"));

    let entry: NewWord | undefined;
    if (quick) {
      if (!example) return setError(t("add.quickSentenceRequired"));
      if (savedWord.length > MAX_VOCABULARY_LENGTH || example.length > MAX_EXAMPLE_LENGTH) {
        return setError(t("add.quickLengthError", { wordMax: MAX_VOCABULARY_LENGTH, sentenceMax: MAX_EXAMPLE_LENGTH }));
      }
      if (makeGapQuestion(example, savedWord).sentence === example) return setError(t("add.quickTargetError"));
      const key = normalizeVocabularyKey(savedWord);
      if (words.some((item) => normalizeVocabularyKey(item.word) === key)) {
        return setError(t("add.duplicateError", { word: savedWord }));
      }
    } else {
      entry = readManualEntry(savedWord);
      if (!entry) return;
    }

    submitting.current = true;
    setError("");
    try {
      if (!entry) entry = await generateEntry(savedWord, example);
      setPhase("saving");
      await onAdd(entry);
      generated.current = null;
      setWord("");
      setChineseMeanings([""]);
      setSynonyms("");
      setPartsOfSpeech([]);
      setCommonPhrases("");
      setSelectedCategories([]);
      setSentences(EMPTY_SENTENCES());
      setPasteMessage("");
      setSuccess(t("add.addedToast", { word: savedWord }));
      requestAnimationFrame(() => {
        formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        wordInputRef.current?.focus({ preventScroll: true });
      });
    } catch (error) {
      if (!entry) setError(t("add.quickGenerateError"));
      else setError(isDuplicateVocabularyError(error)
        ? t("add.duplicateError", { word: savedWord })
        : t("add.saveError"));
    } finally {
      submitting.current = false;
      setPhase(null);
    }
  }

  const wordField = (
    <label className="block text-sm font-bold">
      {t("add.targetWord", { language: learningLanguageName })}<RequiredMark />
      <input
        ref={wordInputRef}
        className="field mt-2"
        required
        maxLength={quick ? MAX_VOCABULARY_LENGTH : undefined}
        value={word}
        onChange={(event) => setWord(event.target.value)}
        placeholder={t("add.targetPlaceholder", { language: learningLanguageName })}
      />
    </label>
  );
  const categoryFields = <VocabularyCategoryFields categories={categories} selected={selectedCategories} onSelectedChange={setSelectedCategories} />;

  return (
    <form ref={formRef} onSubmit={submit} className="card word-form scroll-mt-24 p-6 sm:p-8" aria-busy={busy}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="font-display text-3xl font-semibold">{t("add.eyebrow")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {word.trim() ? <SpeechButton text={word} /> : null}
          {canQuickAdd ? (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
              setManual(quick);
              setError("");
            }}>
              {quick ? t("add.manualMode") : t("add.quickMode")}
            </button>
          ) : null}
        </div>
      </div>
      {!user && supportsQuickAdd ? <Link className="back-link mt-2 inline-block" href="/login">{t("add.quickSignIn")}</Link> : null}
      <fieldset disabled={busy} className="min-w-0">
        {quick ? (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-[var(--muted)]">{t("add.quickHint", { language: explanationLanguageName })}</p>
            <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              {wordField}
              <label className="block text-sm font-bold">
                {t("add.quickSentence")}<RequiredMark />
                <textarea
                  className="field mt-2 min-h-24 resize-y text-base"
                  required
                  maxLength={MAX_EXAMPLE_LENGTH}
                  value={sentences[0].sentence}
                  onChange={(event) => updateSentence(0, "sentence", event.target.value)}
                  placeholder={t("add.quickSentencePlaceholder")}
                />
              </label>
            </div>
            {categoryFields}
          </div>
        ) : (
          <>
            <div className="add-word-primary-grid">
              <section className="add-word-language-card" aria-label={`${learningLanguageName} / ${explanationLanguageName}`}>
                {wordField}
                <ChineseMeaningFields values={chineseMeanings} languageName={explanationLanguageName} onChange={setChineseMeanings} />
              </section>
              <WordMetadataFields selected={partsOfSpeech} languageName={learningLanguageName} onSelectedChange={setPartsOfSpeech}>
                {categoryFields}
              </WordMetadataFields>
            </div>
            <AdvancedWordFields synonyms={synonyms} onSynonymsChange={setSynonyms} commonPhrases={commonPhrases} onCommonPhrasesChange={setCommonPhrases} />
            <div className="add-word-examples-section">
              <div className="sentence-fields-heading flex items-center justify-between">
                <strong className="text-sm">{t("add.sentences")}<RequiredMark /> <span className="font-normal text-[var(--muted)]">{t("add.minimum")}</span></strong>
                {sentences.length < 4 ? <button type="button" className="text-button" onClick={() => setSentences((current) => [...current, { sentence: "", explanation: "" }])}>{t("add.addSentence")}</button> : null}
              </div>
              <p className="-mt-1 text-xs leading-5 text-[var(--muted)]">{t("add.pasteExamplesHint")}</p>
              <span className="sr-only" role="status" aria-live="polite">{pasteMessage}</span>
              <div className="add-word-example-grid">
                {sentences.map(({ sentence, explanation }, index) => (
                  <section key={index} className="add-word-example-card">
                    <div className="add-word-example-heading">
                      <strong>{t("add.sentence", { number: index + 1 })}</strong>
                      {sentence ? <SpeechButton text={sentence} label="" /> : null}
                    </div>
                    <textarea
                      className="field min-h-20 resize-y"
                      required={index < 2}
                      value={sentence}
                      onChange={(event) => updateSentence(index, "sentence", event.target.value)}
                      onPaste={(event) => pasteExamples(index, event)}
                      placeholder={t("add.sentence", { number: index + 1 })}
                      aria-label={t("add.sentence", { number: index + 1 })}
                    />
                    <ExampleGapPreview sentence={sentence} word={word} />
                    <label className="mt-3 block text-sm font-bold">
                      {t("add.sentenceExplanation", { number: index + 1, language: explanationLanguageName })}
                      <input
                        className="field mt-2"
                        value={explanation}
                        onChange={(event) => updateSentence(index, "explanation", event.target.value)}
                        placeholder={t("add.sentenceExplanation", { number: index + 1, language: explanationLanguageName })}
                      />
                    </label>
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </fieldset>
      {error ? (
        <div role="alert" className="essential-toast error">
          <span>{error}</span>
          <button type="button" className="border-0 bg-transparent text-lg" onClick={() => setError("")} aria-label={t("common.dismiss")}>×</button>
        </div>
      ) : null}
      {success ? (
        <div role="status" className="essential-toast success">
          <span>{success}</span>
          <button type="button" className="border-0 bg-transparent text-lg" onClick={() => setSuccess("")} aria-label={t("common.dismiss")}>×</button>
        </div>
      ) : null}
      <button type="submit" className="btn-primary mt-6 min-h-11 w-full sm:w-auto" disabled={busy}>
        {phase === "generating" ? t("add.quickGenerating") : phase === "saving" ? t("common.saving") : quick ? t("add.quickSave") : t("add.save")}
      </button>
    </form>
  );
}
