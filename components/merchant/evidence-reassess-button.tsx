"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { reassessReturnEvidenceAction } from "@/features/merchants/actions";

export function EvidenceReassessButton({
  returnRequestId,
  hasEvidence,
}: {
  returnRequestId: string;
  hasEvidence: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [statusNote, setStatusNote] = React.useState<string | null>(null);

  if (!hasEvidence) return null;

  function handleRun() {
    setStatusNote(null);
    startTransition(async () => {
      const res = await reassessReturnEvidenceAction(returnRequestId);
      if (res.error) {
        setStatusNote(res.error);
      } else {
        setStatusNote(
          `Completed via ${res.provider ?? "deterministic"} (${res.modelId ?? "deterministic-v1"}).`
        );
        router.refresh();
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant="secondary"
        disabled={isPending}
        onClick={handleRun}
      >
        <Sparkles className="h-3.5 w-3.5 text-accent" />
        {isPending ? "Inspecting..." : "Run Vision AI Inspection"}
      </Button>
      {isPending ? (
        <span className="text-[11px] text-muted-foreground">
          Inspecting uploaded evidence photos via Gemini Vision...
        </span>
      ) : null}
      {statusNote ? (
        <span className="font-mono text-[10px] text-muted-foreground">
          {statusNote}
        </span>
      ) : null}
    </div>
  );
}
