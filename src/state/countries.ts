import { useCallback, useEffect, useState } from "react";
import { getCountryMarket } from "../lib/countryMarkets";
import { readJson, writeJson } from "../lib/storage";

export const COUNTRY_STORAGE_KEY = "podstacker.discovery.countries.v1";

const EMPTY: readonly string[] = [];
let savedCodes: readonly string[] | undefined;
let readTask: Promise<readonly string[]> | undefined;
let writes: Promise<void> = Promise.resolve();
const listeners = new Set<(codes: readonly string[]) => void>();

function normalizeCodes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const codes = new Set<string>();
  for (const candidate of value) {
    if (typeof candidate !== "string") continue;
    const market = getCountryMarket(candidate);
    if (market) codes.add(market.code);
  }
  return [...codes];
}

export async function getMyCountries(): Promise<readonly string[]> {
  if (savedCodes) return savedCodes;
  if (!readTask) {
    readTask = readJson<unknown>(COUNTRY_STORAGE_KEY, []).then(value => {
      savedCodes = Object.freeze(normalizeCodes(value));
      return savedCodes;
    }).finally(() => { readTask = undefined; });
  }
  return readTask;
}

function changeCountries(update: (codes: readonly string[]) => string[]): Promise<void> {
  const operation = writes.catch(() => {}).then(async () => {
    const current = await getMyCountries();
    const next = update(current);
    if (next.length === current.length && next.every((code, index) => code === current[index])) return;
    await writeJson(COUNTRY_STORAGE_KEY, next);
    savedCodes = Object.freeze(next);
    listeners.forEach(listener => listener(savedCodes!));
  });
  writes = operation;
  return operation;
}

export async function addCountry(code: string): Promise<void> {
  const market = getCountryMarket(code);
  if (!market) throw new Error("This Apple Podcasts market is unsupported");
  await changeCountries(codes => codes.includes(market.code) ? [...codes] : [...codes, market.code]);
}

export function removeCountry(code: string): Promise<void> {
  const target = code.trim().toUpperCase();
  return changeCountries(codes => codes.filter(item => item !== target));
}

export function reorderCountries(order: readonly string[]): Promise<void> {
  const requested = normalizeCodes(order);
  return changeCountries(codes => {
    const existing = new Set(codes);
    const ordered = requested.filter(code => existing.has(code));
    const placed = new Set(ordered);
    return [...ordered, ...codes.filter(code => !placed.has(code))];
  });
}

export function useMyCountries() {
  const [codes, setCodes] = useState<readonly string[]>(() => savedCodes ?? EMPTY);
  const [loading, setLoading] = useState(() => savedCodes === undefined);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCodes(await getMyCountries());
    } catch {
      setError("Could not load My Countries. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    listeners.add(setCodes);
    void reload();
    return () => { listeners.delete(setCodes); };
  }, [reload]);

  return { codes, loading, error, reload, addCountry, removeCountry, reorderCountries };
}
