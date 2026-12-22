/**
 * Streams arrive word by word, faster than the screen needs them: a long answer would be drawn
 * hundreds of times a second. This hands the events over in groups, twenty times a second.
 */
export function steady<T>(apply: (events: T[]) => void, every = 50): { push: (event: T) => void; flush: () => void } {
  let waiting: T[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!waiting.length) return;
    const events = waiting;
    waiting = [];
    apply(events);
  };
  return {
    push(event) {
      waiting.push(event);
      timer ??= setTimeout(flush, every);
    },
    flush,
  };
}
