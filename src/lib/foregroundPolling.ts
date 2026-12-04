import { appVisibility, type AppVisibility } from "./appVisibility";

type ForegroundReadOptions<T> = {
  read: () => T | Promise<T>;
  apply: (value: T) => void;
  visibility?: AppVisibility;
  onError?: (error: unknown) => void;
};

export type ForegroundPollingOptions<T> = ForegroundReadOptions<T> & {
  intervalMs: number;
};

export type ForegroundSubscriptionOptions<T> = ForegroundReadOptions<T> & {
  subscribe: (listener: () => void) => () => void;
};

function startForegroundUpdates<T>({
  read, apply, visibility = appVisibility, onError, intervalMs, subscribe,
}: ForegroundReadOptions<T> & {
  intervalMs?: number;
  subscribe?: ForegroundSubscriptionOptions<T>["subscribe"];
}): () => void {
  let disposed = false, foreground = false, epoch = 0;
  let inFlight = false, pending = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribeSource: (() => void) | undefined;

  const isCurrent = (requestEpoch: number) =>
    !disposed && foreground && requestEpoch === epoch;

  async function refresh() {
    if (disposed || !foreground) return;
    if (inFlight) { pending = true; return; }
    inFlight = true;
    pending = false;
    const requestEpoch = epoch;
    try {
      const value = await read();
      if (isCurrent(requestEpoch)) apply(value);
    } catch (error) {
      if (isCurrent(requestEpoch)) onError?.(error);
    } finally {
      inFlight = false;
      // A slow read owns the only slot. Coalesce ticks/notifications/resume
      // into one fresh read once that slot becomes available.
      if (!disposed && foreground && pending) void refresh();
    }
  }

  function stopSource() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    unsubscribeSource?.();
    unsubscribeSource = undefined;
  }

  function updateVisibility() {
    const next = !disposed && visibility.getSnapshot();
    if (next === foreground) return;
    foreground = next;
    ++epoch;
    pending = false;
    stopSource();
    if (!foreground) return;
    if (subscribe) {
      unsubscribeSource = subscribe(() => {
        if (disposed || !foreground) return;
        // A notification supersedes any snapshot that is still being read.
        ++epoch;
        void refresh();
      });
    }
    if (intervalMs !== undefined) timer = setInterval(() => { void refresh(); }, intervalMs);
    void refresh();
  }

  const unsubscribeVisibility = visibility.subscribe(updateVisibility);
  updateVisibility();
  return () => {
    if (disposed) return;
    disposed = true;
    foreground = false;
    ++epoch;
    pending = false;
    stopSource();
    unsubscribeVisibility();
  };
}

/** Poll only while visible; old reads cannot commit after hide or cleanup. */
export function startForegroundPolling<T>(options: ForegroundPollingOptions<T>): () => void {
  return startForegroundUpdates(options);
}

/** Subscribe only while visible and read the latest snapshot once on resume. */
export function startForegroundSubscription<T>(options: ForegroundSubscriptionOptions<T>): () => void {
  return startForegroundUpdates(options);
}
