/** A stoppable poller: at most one read, and no results from a previous run. */
export function createAsyncPoller<T>(options: {
  read: () => Promise<T>;
  apply: (value: T) => void;
  delay: () => number;
  onError: (error: unknown) => void;
}) {
  let enabled = false;
  let inFlight = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function tick() {
    if (!enabled || inFlight) return;
    inFlight = true;
    const current = generation;
    try {
      const value = await options.read();
      if (enabled && current === generation) options.apply(value);
    } catch (error) {
      if (enabled && current === generation) options.onError(error);
    } finally {
      inFlight = false;
      if (enabled) timer = setTimeout(tick, current === generation ? options.delay() : 0);
    }
  }

  return {
    start() {
      if (enabled) return;
      enabled = true;
      generation++;
      void tick();
    },
    stop() {
      enabled = false;
      generation++;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
