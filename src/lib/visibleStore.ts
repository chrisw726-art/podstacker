import type { AppVisibility } from "./appVisibility";

export type SnapshotSource<T> = {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
};

/** Freeze presentation while hidden; the source continues processing every event. */
export function createVisibleStore<T>(source: SnapshotSource<T>, visibility: AppVisibility): SnapshotSource<T> {
  let snapshot = source.getSnapshot();
  const listeners = new Set<() => void>();
  let offSource: (() => void) | undefined;
  let offVisibility: (() => void) | undefined;

  const publish = () => {
    if (!visibility.getSnapshot()) return;
    const next = source.getSnapshot();
    if (Object.is(next, snapshot)) return;
    snapshot = next;
    listeners.forEach(listener => listener());
  };
  const syncVisibility = () => {
    if (visibility.getSnapshot()) {
      if (!offSource && listeners.size) offSource = source.subscribe(publish);
      publish();
    } else {
      offSource?.();
      offSource = undefined;
    }
  };

  return {
    getSnapshot() {
      // A newly mounted root must see the live runtime, even if no provider
      // was subscribed when Android restored the Activity. Active subscribers
      // are updated through publish so one reader cannot swallow their notification.
      if (!listeners.size && visibility.getSnapshot()) snapshot = source.getSnapshot();
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        offVisibility = visibility.subscribe(syncVisibility);
        syncVisibility();
      }
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        listeners.delete(listener);
        if (!listeners.size) {
          offSource?.(); offSource = undefined;
          offVisibility?.(); offVisibility = undefined;
        }
      };
    },
  };
}
