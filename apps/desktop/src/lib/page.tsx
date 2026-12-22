import { lazy, Suspense, useState, type ComponentType, type ReactNode } from "react";

/**
 * A page whose code is fetched apart from the app's, so the window opens without it. Once
 * fetched (`preload`, while nothing else is going on) it opens at once, with no blank moment.
 */
export function page(load: () => Promise<ComponentType>, wait: ReactNode = null): ComponentType & { preload: () => Promise<void> } {
  let ready: ComponentType | null = null;
  let asked: Promise<void> | null = null;
  const preload = () => {
    asked ??= load().then(
      (component) => {
        ready = component;
      },
      (e: unknown) => {
        asked = null; // the next visit tries again
        throw e;
      },
    );
    return asked;
  };
  const Later = lazy(async () => {
    await preload();
    return { default: ready! };
  });
  function Page() {
    // Settled when the page opens: changing it midway would start the page over.
    const [Now] = useState(() => ready);
    if (Now) return <Now />;
    return (
      <Suspense fallback={wait}>
        <Later />
      </Suspense>
    );
  }
  return Object.assign(Page, { preload });
}

/** Fetches the pages one after another, each when the window has nothing better to do. */
export function preloadPages(pages: { preload: () => Promise<void> }[]): () => void {
  let stopped = false;
  const idle = () =>
    new Promise<void>((resolve) => {
      if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 4000 });
      else setTimeout(resolve, 200);
    });
  void (async () => {
    for (const next of pages) {
      await idle();
      if (stopped) return;
      await next.preload().catch(() => undefined);
    }
  })();
  return () => {
    stopped = true;
  };
}
