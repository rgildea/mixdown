import "client-only";

// Cloudflare Turnstile (ADR 0035, #23): the check Supabase asks for before a new session or a sign-in email. The page
// only fetches the token. Supabase checks it with Cloudflare, once, so nothing here or on our server may.

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** How long the check may take, the script included. Solving a checkbox doesn't count. */
const LIMIT_MS = 10_000;

type Turnstile = {
  render: (box: HTMLElement, options: Record<string, unknown>) => string | undefined;
  remove: (widgetId: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let script: Promise<Turnstile> | undefined;

// Once per page. A failed load is forgotten, so the next press tries again (a blocker may be off by then).
function loadTurnstile(): Promise<Turnstile> {
  script ??= new Promise<Turnstile>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = SCRIPT;
    el.async = true;
    el.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("the script set nothing up")));
    el.onerror = () => {
      el.remove();
      reject(new Error("the script didn't load"));
    };
    document.head.append(el);
  }).catch((error: unknown) => {
    script = undefined;
    throw error;
  });
  return script;
}

/**
 * Runs the check in `box` and returns its token, for one request. Each call draws a new widget, as a token works once.
 * `onAsking` hears when Cloudflare shows a checkbox to click, and when it's done. Rejects when the check fails, can't
 * load or takes over 10 seconds.
 */
export async function captchaToken(box: HTMLElement, siteKey: string, onAsking: (asking: boolean) => void): Promise<string> {
  let timer: number | undefined;
  let giveUp = () => {};
  const tooLong = new Promise<never>((_, reject) => {
    giveUp = () => reject(new Error("the check took too long"));
  });
  const startClock = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(giveUp, LIMIT_MS);
  };
  startClock();
  try {
    const turnstile = await Promise.race([loadTurnstile(), tooLong]);
    let widget: string | undefined;
    const token = new Promise<string>((resolve, reject) => {
      widget = turnstile.render(box, {
        sitekey: siteKey,
        appearance: "interaction-only",
        theme: getComputedStyle(document.documentElement).colorScheme === "light" ? "light" : "dark",
        // The next press is the retry.
        retry: "never",
        // No hidden field: the login form would send it to our server too.
        "response-field": false,
        callback: resolve,
        "error-callback": (code: string) => {
          reject(new Error(`Turnstile error ${code}`));
          return true;
        },
        "unsupported-callback": () => reject(new Error("Turnstile doesn't support this browser")),
        "before-interactive-callback": () => {
          window.clearTimeout(timer);
          onAsking(true);
        },
        "after-interactive-callback": () => {
          startClock();
          onAsking(false);
        },
      });
    });
    try {
      return await Promise.race([token, tooLong]);
    } finally {
      if (widget) turnstile.remove(widget);
    }
  } finally {
    window.clearTimeout(timer);
    onAsking(false);
  }
}
