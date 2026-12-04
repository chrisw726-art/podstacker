import data from "../data/usPlaces.json";

export type USState = { code: string; name: string };
export const US_STATES: readonly USState[] = data.states;
export const US_PLACES_ATTRIBUTION = data.attribution;
const cities = data.cities as Record<string, string[]>;

export function getUSState(code: string): USState | undefined {
  return US_STATES.find(state => state.code === code.trim().toUpperCase());
}

export function normalizePlaceName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

// Suggestions are local data, so typing never sends geocoding requests.
// Free text remains available for unincorporated communities absent from Census places.
export function suggestUSCities(stateCode: string, query: string, limit = 5): string[] {
  const term = normalizePlaceName(query);
  if (!term || !getUSState(stateCode)) return [];
  return (cities[stateCode.toUpperCase()] ?? []).filter(city => normalizePlaceName(city).startsWith(term)).slice(0, Math.max(0, Math.min(limit, 12)));
}
