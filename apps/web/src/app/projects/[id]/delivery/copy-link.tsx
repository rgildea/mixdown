"use client";

import { useState } from "react";
import { Button, ErrorText, Input } from "@/components/ui";

/** The review link with Copy link, in the Released panel (#584): the studio's next step is sending it to the client. */
export function CopyLink({ url, primary = true }: { url: string; primary?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setError(null);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it manually.");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2 max-sm:flex-col">
        <Input
          readOnly
          value={url}
          aria-label="Review link"
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 font-mono text-sm sm:flex-1"
        />
        <Button variant={primary ? "primary" : "secondary"} onClick={copy} className="max-sm:self-start">
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
