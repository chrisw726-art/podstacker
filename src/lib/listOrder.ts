export function cleanOrder(ids: readonly string[]): string[] { return [...new Set(ids.filter(id => typeof id === "string" && id.length > 0))]; }
export function applyListOrder<T>(items: readonly T[], order: readonly string[], key: (item: T) => string): T[] {
  const map = new Map(items.map(item => [key(item), item]));
  const ids = cleanOrder([...order, ...items.map(key)]);
  return ids.filter(id => map.has(id)).map(id => map.get(id)!);
}
export function moveListItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1); next.splice(to, 0, item); return next;
}
