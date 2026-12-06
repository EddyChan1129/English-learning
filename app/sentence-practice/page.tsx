"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { SpeechButton } from "@/components/SpeechButton";
import { StageMascot } from "@/components/StageMascot";
import { AccountRequired } from "@/components/AccountRequired";
import { useApp } from "@/components/AppProvider";
import { recordSentenceAttempt, subscribeToSentenceAttempts } from "@/lib/firestore";
import { parseSentenceEvaluation } from "@/lib/sentence-evaluation";
import { isSentencePracticeEligible, sortSentenceWords, type SentenceWordOrder } from "@/lib/sentence-practice";
import type { SentenceAttemptDocument, SentenceEvaluation, WordDocument } from "@/types";

const MAX_SENTENCE_LENGTH = 500;

export default function SentencePracticePage() {
  const { user, words, wordsLoaded, languagePreferences } = useApp();
  const { t } = useTranslation();
  const eligibleWords = useMemo(
    () => words.filter(isSentencePracticeEligible),
    [words],
  );
  const [attempts, setAttempts] = useState<SentenceAttemptDocument[]>([]);
  const [wordOrder, setWordOrder] = useState<SentenceWordOrder>("az");
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [lastWordId, setLastWordId] = useState<string | null>(null);
  const [sentence, setSentence] = useState("");
  const [evaluation, setEvaluation] = useState<SentenceEvaluation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = currentId ? eligibleWords.find((word) => word.id === currentId) : undefined;

  useEffect(() => user ? subscribeToSentenceAttempts(user.uid, setAttempts) : undefined, [user]);

  const latestScores = useMemo(() => {
    const scores = new Map<string, number>();
    for (const attempt of attempts) {
      if (!scores.has(attempt.wordId) && Number.isFinite(attempt.score)) scores.set(attempt.wordId, attempt.score);
    }
    return scores;
  }, [attempts]);

  const sortedWords = useMemo(
    () => sortSentenceWords(eligibleWords, latestScores, wordOrder),
    [eligibleWords, latestScores, wordOrder],
  );

  async function checkSentence() {
    if (!user || !current || !sentence.trim()) return;
    setBusy(true);
    setError("");
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/sentence-evaluations", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          targetWord: current.word,
          meanings: current.chineseMeanings,
          partsOfSpeech: current.partsOfSpeech,
          sentence: sentence.trim(),
          explanationLanguage: languagePreferences.explanationLanguage,
        }),
      });
      const payload: unknown = await response.json();
      const model = payload && typeof payload === "object" && typeof (payload as { model?: unknown }).model === "string"
        ? (payload as { model: string }).model
        : undefined;
      const result = response.ok ? parseSentenceEvaluation(payload, model) : null;
      if (!result) throw new Error("evaluation-failed");

      setEvaluation(result);
      try {
        await recordSentenceAttempt(user.uid, {
          ...result,
          wordId: current.id,
          targetWord: current.word,
          sentence: sentence.trim(),
        });
      } catch {
        setError(t("sentencePractice.saveWarning"));
      }
    } catch {
      setError(t("sentencePractice.error"));
    } finally {
      setBusy(false);
    }
  }

  function selectWord(wordId: string | null) {
    if (wordId) setLastWordId(wordId);
    setCurrentId(wordId);
    setSentence("");
    setEvaluation(null);
    setError("");
  }

  if (!user) return <AccountRequired feature="ai" />;

  return (
    <div className={`mx-auto ${current ? "max-w-3xl" : "max-w-5xl"}`}>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-3 border-b border-[var(--line)] pb-5">
        <div>
          <h1 className="page-title">{t("sentencePractice.title")}</h1>
          {!current && <p className="mt-2 max-w-2xl text-[var(--muted)]">{t("sentencePractice.description")}</p>}
        </div>
        {wordsLoaded && !current && eligibleWords.length > 0 && (
          <span className="count-label">{t("sentencePractice.eligibleCount", { count: eligibleWords.length })}</span>
        )}
      </header>

      {!wordsLoaded ? (
        <p className="py-24 text-center text-sm text-[var(--muted)]" role="status">{t("sentencePractice.preparing")}</p>
      ) : current ? (
        <PracticeCard
          word={current}
          sentence={sentence}
          evaluation={evaluation}
          busy={busy}
          error={error}
          onSentenceChange={setSentence}
          onCheck={checkSentence}
          onRetry={() => {
            setEvaluation(null);
            setError("");
          }}
          onBack={() => selectWord(null)}
        />
      ) : eligibleWords.length ? (
        <WordLibrary
          words={sortedWords}
          scores={latestScores}
          order={wordOrder}
          lastWordId={lastWordId}
          onOrderChange={setWordOrder}
          onSelect={(word) => selectWord(word.id)}
        />
      ) : (
        <section className="card p-5 text-center sm:p-8">
          <StageMascot stage={0} size={96} className="mx-auto" />
          <h2 className="font-display mt-4 text-3xl font-semibold">{t("sentencePractice.emptyTitle")}</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[var(--muted)]">{t("sentencePractice.emptyDescription")}</p>
          <div className="sentence-empty-actions">
            <Button asChild size="lg"><Link href="/vocab">{t("sentencePractice.browseVocabulary")}</Link></Button>
            <Button asChild size="lg" variant="outline"><Link href="/history">{t("sentencePractice.openHistory")}</Link></Button>
          </div>
        </section>
      )}
    </div>
  );
}

function WordLibrary({ words, scores, order, lastWordId, onOrderChange, onSelect }: {
  words: WordDocument[];
  scores: Map<string, number>;
  order: SentenceWordOrder;
  lastWordId: string | null;
  onOrderChange: (order: SentenceWordOrder) => void;
  onSelect: (word: WordDocument) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="card sentence-library" aria-labelledby="sentence-library-title">
      <div className="sentence-library-header">
        <div>
          <h2 id="sentence-library-title" className="font-display text-2xl font-semibold">{t("sentencePractice.libraryTitle")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("sentencePractice.libraryHint")}</p>
        </div>
        <label className="sentence-sort">
          <span>{t("sentencePractice.sortLabel")}</span>
          <select value={order} onChange={(event) => onOrderChange(event.target.value as SentenceWordOrder)}>
            <option value="az">{t("sentencePractice.sort.az")}</option>
            <option value="za">{t("sentencePractice.sort.za")}</option>
            <option value="unpractised">{t("sentencePractice.sort.unpractised")}</option>
            <option value="scoreLow">{t("sentencePractice.sort.scoreLow")}</option>
            <option value="scoreHigh">{t("sentencePractice.sort.scoreHigh")}</option>
            <option value="testSoonest">{t("sentencePractice.sort.testSoonest")}</option>
            <option value="testLatest">{t("sentencePractice.sort.testLatest")}</option>
          </select>
        </label>
      </div>

      <ul className="sentence-word-list" role="list">
        {words.map((word) => {
          const meaningId = `sentence-meaning-${word.id}`;
          const scoreId = `sentence-score-${word.id}`;
          return (
            <li key={word.id} className="sentence-word-row">
              <button
                type="button"
                className="sentence-word-pick"
                onClick={() => onSelect(word)}
                aria-label={t("sentencePractice.openWord", { word: word.word })}
                aria-describedby={`${meaningId} ${scoreId}`}
                autoFocus={word.id === lastWordId}
              >
                <StageMascot stage={word.stage} size={36} />
                <span className="sentence-word-label">
                  <strong>{word.word}</strong>
                  <small id={meaningId}>{word.chineseMeanings.join(" · ")}</small>
                </span>
                <ScoreStamp id={scoreId} score={scores.get(word.id)} />
              </button>
              <SpeechButton text={word.word} language="en-US" iconOnly className="sentence-speech" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PracticeCard({ word, sentence, evaluation, busy, error, onSentenceChange, onCheck, onRetry, onBack }: {
  word: WordDocument;
  sentence: string;
  evaluation: SentenceEvaluation | null;
  busy: boolean;
  error: string;
  onSentenceChange: (sentence: string) => void;
  onCheck: () => Promise<void>;
  onRetry: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const sentenceInput = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!evaluation && !busy) sentenceInput.current?.focus();
  }, [evaluation, busy]);

  return (
    <section className="card sentence-workspace" aria-labelledby="sentence-target">
      <Button type="button" size="lg" variant="ghost" onClick={onBack} disabled={busy} className="sentence-back">
        {t("sentencePractice.backToWords")}
      </Button>

      <div className="sentence-prompt">
        <div className="min-w-0">
          <p className="text-sm font-bold text-[var(--muted)]">{t("sentencePractice.useWord")}</p>
          <div className="sentence-prompt-word">
            <h2 id="sentence-target" className="font-display text-3xl font-semibold text-[var(--violet)]">{word.word}</h2>
            <SpeechButton text={word.word} language="en-US" iconOnly className="sentence-speech" />
          </div>
        </div>
        <div className="sentence-prompt-stage">
          <StageMascot stage={word.stage} size={36} />
          <span className="stage-badge">{t("common.stageName", { stage: word.stage, label: t(`stages.${word.stage}.label`) })}</span>
        </div>
      </div>
      <WordHints word={word} />

      <form className="mt-6" onSubmit={(event) => {
        event.preventDefault();
        void onCheck();
      }}>
        <label htmlFor="learner-sentence" className="text-sm font-bold">{t("sentencePractice.yourSentence")}</label>
        <textarea
          ref={sentenceInput}
          id="learner-sentence"
          className="field mt-2 min-h-32 resize-y text-base leading-7"
          value={sentence}
          onChange={(event) => onSentenceChange(event.target.value.slice(0, MAX_SENTENCE_LENGTH))}
          disabled={busy || evaluation !== null}
          maxLength={MAX_SENTENCE_LENGTH}
          aria-describedby="sentence-guidance"
          required
        />
        <div className="sentence-form-footer">
          <small id="sentence-guidance" className="text-[var(--muted)]">
            {t("sentencePractice.acceptanceHint", { max: MAX_SENTENCE_LENGTH })}
          </small>
          {!evaluation && (
            <Button size="lg" disabled={busy || !sentence.trim()}>
              {busy ? t("sentencePractice.checking") : t("sentencePractice.check")}
            </Button>
          )}
        </div>
        <span className="sr-only" role="status">{busy ? t("sentencePractice.checking") : ""}</span>
      </form>

      {error && <p className="feedback error mt-4" role="alert">{error}</p>}
      {evaluation && <EvaluationResult evaluation={evaluation} busy={busy} onRetry={onRetry} onChooseAnother={onBack} />}
    </section>
  );
}

function WordHints({ word }: { word: WordDocument }) {
  const { t } = useTranslation();
  return (
    <dl className="sentence-word-hints">
      <div><dt className="inline font-bold">{t("sentencePractice.meaning")}: </dt><dd className="inline text-[var(--muted)]">{word.chineseMeanings.join(" · ")}</dd></div>
      {word.synonyms.length ? <div><dt className="inline font-bold">{t("sentencePractice.synonyms")}: </dt><dd className="inline text-[var(--muted)]">{word.synonyms.join(" · ")}</dd></div> : null}
    </dl>
  );
}

function EvaluationResult({ evaluation, busy, onRetry, onChooseAnother }: {
  evaluation: SentenceEvaluation;
  busy: boolean;
  onRetry: () => void;
  onChooseAnother: () => void;
}) {
  const { t } = useTranslation();
  const resultTitle = useRef<HTMLHeadingElement>(null);
  const passed = evaluation.verdict !== "incorrect";
  const canRevise = evaluation.verdict !== "correct";

  useEffect(() => {
    resultTitle.current?.focus();
  }, []);

  return (
    <section className={`sentence-evaluation ${passed ? "passed" : "needs-work"}`} aria-labelledby="sentence-result-title">
      <div className="sentence-result-heading">
        <div>
          <h3 id="sentence-result-title" ref={resultTitle} tabIndex={-1} className="text-lg font-extrabold">
            {t(`sentencePractice.verdict.${evaluation.verdict}`)}
          </h3>
          <small>{t("sentencePractice.scoreExplanation")}</small>
        </div>
        <ScoreStamp score={evaluation.score} large />
      </div>
      <p className="mt-3 text-sm leading-6">{evaluation.feedback}</p>
      <div className="sentence-correction">
        <small className="font-bold">{t("sentencePractice.suggestedSentence")}</small>
        <div className="sentence-correction-line">
          <p className="font-display text-xl font-semibold">“{evaluation.correctedSentence}”</p>
          <SpeechButton text={evaluation.correctedSentence} language="en-US" label={t("sentencePractice.listen")} iconOnly className="sentence-speech" />
        </div>
        <div className="sentence-translation">
          <small>{t("sentencePractice.sentenceMeaning")}</small>
          <p>{evaluation.translation}</p>
        </div>
      </div>
      <div className="sentence-result-actions">
        {canRevise && <Button type="button" size="lg" onClick={onRetry} disabled={busy}>{t("sentencePractice.tryAgain")}</Button>}
        <Button type="button" size="lg" variant={canRevise ? "outline" : "default"} onClick={onChooseAnother} disabled={busy}>
          {t("sentencePractice.chooseAnother")}
        </Button>
      </div>
      <details className="sentence-result-details">
        <summary>{t("sentencePractice.lessonDetails")}</summary>
        <div className="sentence-result-notes">
          <div className="sentence-structure">
            <h4>{t("sentencePractice.sentenceBlueprint")}</h4>
            <code>{evaluation.sentenceStructure}</code>
            <p>{evaluation.structureExplanation}</p>
          </div>
          <div className="sentence-learning">
            <h4>{t("sentencePractice.reusablePatterns")}</h4>
            <ul role="list">
              {evaluation.learningPoints.map((point, index) => (
                <li key={`${point.pattern}-${index}`}>
                  <small>{t("sentencePractice.fromSentence")}: “{point.phrase}”</small>
                  <p className="sentence-learning-pattern"><code>{point.pattern}</code><strong>{point.meaning}</strong></p>
                  <p>{point.explanation}</p>
                  <p className="sentence-learning-example"><span>{t("sentencePractice.anotherExample")}</span> “{point.example}”</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </section>
  );
}

function ScoreStamp({ id, score, large = false }: { id?: string; score?: number; large?: boolean }) {
  const { t } = useTranslation();
  const level = score === undefined ? "unscored" : score >= 9 ? "high" : score >= 7 ? "pass" : "low";
  return (
    <span id={id} className={`score-stamp ${level} ${large ? "large" : ""}`}>
      {score === undefined ? <small>{t("sentencePractice.notPractised")}</small> : <><strong>{score}</strong><small>/10</small></>}
    </span>
  );
}
