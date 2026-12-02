"use client";

import { Button } from "@/components/ui";

/** "Print or save as PDF" (#235): opens the browser's print dialog, where Save as PDF makes the file. No PDF library. */
export function PrintButton() {
  return (
    <Button onClick={() => window.print()} className="gap-2">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M4.5 6V2.5h7V6M4.5 11.5h-2v-5h11v5h-2M4.5 9.5h7v4h-7z" strokeLinejoin="round" />
      </svg>
      Print or save as PDF
    </Button>
  );
}
