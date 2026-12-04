import "client-only";

/**
 * Calls `onChange` whenever the page's theme may have changed (#242): the switch setting `<html data-theme>`, or the
 * device turning light or dark while System is picked. For what CSS can't follow by itself, like the waveform's canvas,
 * which reads its colours once. Returns the unsubscribe.
 */
export function onThemeChange(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    mq.removeEventListener("change", onChange);
  };
}
