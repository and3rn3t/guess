// Reveal-character section of GameOver — extracted in RF.4.
// Asks the user what character they were thinking of; submits to onReveal.

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RevealCandidate, RevealResponse } from "@/lib/gameApi";
import { CATEGORY_LABELS, type CharacterCategory } from "@/lib/types";
import { motion } from "motion/react";
import { useState } from "react";

interface GameOverRevealProps {
  onReveal: (characterName: string, characterId?: string | null) => Promise<RevealResponse>;
}

interface CandidateListProps {
  candidates: RevealCandidate[];
  disabled: boolean;
  onPick: (characterId: string | null) => void;
}

function CandidateList({ candidates, disabled, onPick }: Readonly<CandidateListProps>) {
  return (
    <div role="group" aria-label="Which one did you mean?" className="space-y-2">
      <p className="text-sm font-medium text-foreground" role="status">
        Which one did you mean?
      </p>
      {candidates.map((candidate) => (
        <Button
          key={candidate.id}
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() => onPick(candidate.id)}
          className="w-full h-auto min-h-11 justify-start gap-3 py-2 text-left whitespace-normal"
        >
          {candidate.imageUrl ? (
            <img src={candidate.imageUrl} alt="" className="size-10 shrink-0 rounded-md object-cover" />
          ) : (
            <span
              aria-hidden="true"
              className="size-10 shrink-0 rounded-md bg-muted flex items-center justify-center text-muted-foreground"
            >
              {candidate.name.charAt(0)}
            </span>
          )}
          <span className="min-w-0">
            <span className="block text-sm font-medium">{candidate.name}</span>{" "}
            <span className="block text-xs font-normal">
              {CATEGORY_LABELS[candidate.category as CharacterCategory] ?? candidate.category}
            </span>
          </span>
        </Button>
      ))}
      <Button
        type="button"
        variant="ghost"
        disabled={disabled}
        onClick={() => onPick(null)}
        className="w-full min-h-11"
      >
        None of these
      </Button>
    </div>
  );
}

export function GameOverReveal({ onReveal }: Readonly<GameOverRevealProps>) {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "failed" | "done">("idle");
  const [result, setResult] = useState<RevealResponse | null>(null);
  const [candidates, setCandidates] = useState<RevealCandidate[]>([]);

  const submit = async (characterId?: string | null) => {
    if (input.trim().length === 0 || status === "loading") return;
    setStatus("loading");
    try {
      const response = await onReveal(input.trim(), characterId);
      if (response.candidates?.length) {
        setCandidates(response.candidates);
        setStatus("idle");
        return;
      }
      setResult(response);
      setStatus("done");
    } catch {
      setStatus("failed");
    }
  };

  return (
    <div className="bg-linear-to-br from-primary/8 to-secondary/5 rounded-xl p-4 border border-primary/30 text-left space-y-3">
      {status === "done" && result ? (
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center space-y-1"
        >
          {result.found ? (
            <>
              <p className="text-sm font-medium text-foreground">
                Got it —{" "}
                <span className="text-accent">{result.characterName}</span>!
              </p>
              <p className="text-xs text-muted-foreground">
                {result.attributesFilled
                  ? `Used your answers to fill in ${result.attributesFilled} attribute${result.attributesFilled === 1 ? "" : "s"}. I'll be smarter next time!`
                  : "Your answers have been recorded to help me improve!"}
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-foreground">
                Thanks for telling me!
              </p>
              <p className="text-xs text-muted-foreground">
                {input} isn&apos;t in my database yet — your answers have been
                logged so they can be added.
              </p>
            </>
          )}
        </motion.div>
      ) : (
        <>
          <p className="text-sm font-medium text-foreground">
            Who were you thinking of?
          </p>
          <p className="text-xs text-muted-foreground">
            Your answer helps train me for future games.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Input
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setCandidates([]);
              }}
              placeholder="Character name…"
              disabled={status === "loading"}
              className="h-11 text-base"
              maxLength={200}
              autoComplete="off"
              inputMode="text"
              enterKeyHint="done"
              autoCapitalize="words"
              autoCorrect="on"
              onFocus={(e) => {
                const el = e.currentTarget;
                setTimeout(
                  () =>
                    el.scrollIntoView({ behavior: "smooth", block: "nearest" }),
                  300,
                );
              }}
            />
            <Button
              type="submit"
              size="sm"
              disabled={input.trim().length === 0 || status === "loading"}
              className="shrink-0"
            >
              {status === "loading" ? "Saving…" : "Submit"}
            </Button>
          </form>
          {status === "failed" && (
            <p role="alert" className="text-sm font-medium text-foreground">
              That didn&apos;t save. Please try again in a while.
            </p>
          )}
          {candidates.length > 0 && (
            <CandidateList
              candidates={candidates}
              disabled={status === "loading"}
              onPick={(characterId) => void submit(characterId)}
            />
          )}
        </>
      )}
    </div>
  );
}
