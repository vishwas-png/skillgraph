"use client";
// AdviceChat.tsx — the gap-advice chat (Stage 6 RAG). Each question is answered on its own from
// curated notes; the answer shows which notes it used, so the user can check it.
import { useState, type FormEvent } from "react";
import { BUTTON, Field } from "./Field";
import { ErrorBox } from "./States";
import { useAskAdvice } from "@/lib/queries";
import type { Advice } from "@/lib/types";

interface Turn {
  question: string;
  advice: Advice;
}

const SUGGESTIONS = ["What should I learn first for this job?", "Give me a small project idea."];

export function AdviceChat({ matchId, hasGaps }: { matchId: string; hasGaps: boolean }) {
  const ask = useAskAdvice(matchId);
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);

  function send(q: string) {
    const text = q.trim();
    if (text.length < 3 || ask.isPending) return;
    ask.mutate(text, {
      onSuccess: (advice) => {
        setTurns((t) => [...t, { question: text, advice }]);
        setQuestion("");
      },
    });
  }
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send(question);
  }

  return (
    <section aria-labelledby="advice" className="rounded-lg bg-white p-5 shadow-sm">
      <h2 id="advice" className="mb-1 font-semibold">
        Close the gaps
      </h2>
      <p className="mb-3 text-sm text-slate-500">
        {hasGaps
          ? "Ask how to learn your missing skills. Answers come only from our learning notes, cited below each answer."
          : "No gaps to close — you can still ask for advice."}
      </p>

      {/* aria-live: screen readers announce each new answer as it arrives. */}
      <ol aria-live="polite" className="mb-4 space-y-4">
        {turns.map((t, i) => (
          <li key={i} className="space-y-2">
            <p className="font-medium">You: {t.question}</p>
            <p className="whitespace-pre-line rounded-md bg-slate-50 p-3">{t.advice.answer}</p>
            {t.advice.citations.length > 0 && (
              <p className="text-xs text-slate-500">
                Sources:{" "}
                {t.advice.citations.map((c, j) => (
                  <span key={c.id}>
                    {j > 0 && " · "}
                    <span title={`skill: ${c.skill}`}>
                      {c.title} <code>[{c.id}]</code>
                    </span>
                  </span>
                ))}
              </p>
            )}
          </li>
        ))}
      </ol>

      {turns.length === 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => send(s)}
              disabled={ask.isPending}
              className="rounded-full border border-indigo-200 px-3 py-1 text-sm text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {ask.isError && <ErrorBox error={ask.error} />}

      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <div className="flex-1">
          <Field
            label="Your question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={500}
            placeholder="e.g. How do I get started with Kubernetes?"
          />
        </div>
        <button
          type="submit"
          className={BUTTON}
          disabled={ask.isPending || question.trim().length < 3}
        >
          {ask.isPending ? "Thinking…" : "Ask"}
        </button>
      </form>
    </section>
  );
}
