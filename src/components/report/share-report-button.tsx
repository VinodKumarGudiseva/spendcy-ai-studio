"use client";

import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ShareReportButtonProps {
  readonly reportTitle: string;
}

export function ShareReportButton({ reportTitle }: ShareReportButtonProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  async function handleCopy() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    if (!url) {
      setStatus("error");
      return;
    }

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement("input");
        input.value = url;
        input.setAttribute("readonly", "true");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(input);
        if (!copied) {
          throw new Error("Copy failed");
        }
      }
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 2400);
    } catch {
      setStatus("error");
      window.setTimeout(() => setStatus("idle"), 3000);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleCopy}
      aria-label={
        status === "copied"
          ? `Copied share link for ${reportTitle}`
          : `Copy share link for ${reportTitle}`
      }
      className="h-9 shrink-0 gap-2 whitespace-nowrap px-3.5 text-sm font-medium"
    >
      {status === "copied" ? (
        <>
          <Check className="size-4 text-accent-foreground" aria-hidden="true" />
          <span>Link copied</span>
        </>
      ) : status === "error" ? (
        <>
          <Link2 className="size-4 text-destructive" aria-hidden="true" />
          <span>Copy failed</span>
        </>
      ) : (
        <>
          <Copy className="size-4" aria-hidden="true" />
          <span>Share link</span>
        </>
      )}
    </Button>
  );
}
