import { expect, type Locator, type Page } from "@playwright/test";
import { wav } from "./share";

// Dragging files from "the desktop" over the app, for the drop tests (#329, #336).

export type Drop = { name: string; type: string; base64: string };
export const audio = (name: string, buffer = wav(1)): Drop => ({ name, type: "audio/wav", base64: buffer.toString("base64") });
export const text = (name: string): Drop => ({ name, type: "text/plain", base64: Buffer.from("not audio").toString("base64") });

/**
 * Drags files from "the desktop" over `target` (dragenter, dragover); returns the DataTransfer to drop there. First waits
 * until the page takes drops: React holds back a dragenter sent while it hydrates and sends it again a moment later, which
 * can be after the drop, and the drop badge then stays (#989). A real drag's files can't be read by then, so the app ignores it.
 */
export async function dragFiles(page: Page, target: Locator, files: Drop[]) {
  const dataTransfer = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.type }));
    }
    return dt;
  }, files);
  // The app cancels a dragover once it listens.
  await expect
    .poll(() => target.evaluate((el, dataTransfer) => !el.dispatchEvent(new DragEvent("dragover", { dataTransfer, bubbles: true, cancelable: true, clientX: 400, clientY: 300 })), dataTransfer))
    .toBe(true);
  await target.dispatchEvent("dragenter", { dataTransfer, clientX: 400, clientY: 300 });
  await target.dispatchEvent("dragover", { dataTransfer, clientX: 400, clientY: 300 });
  return dataTransfer;
}
