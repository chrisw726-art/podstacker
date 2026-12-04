import { useEffect, useSyncExternalStore } from "react";
import { readJson, writeJson } from "../lib/storage";
import { getSettings } from "./settings";

export type PortraitPlayerLayout = "standard" | "rightThumb" | "leftThumb";
export type LandscapePlayerLayout = "grandTouring" | "road" | "pinCommand";
export type ArtworkSize = "small" | "medium" | "large";
export type PlayerVisualizerKind = "waveform" | "spectrum" | "progress" | "off";
export type PlayerCustomization = {
  portraitLayout: PortraitPlayerLayout;
  portraitArtworkSize: ArtworkSize;
  portraitVisualizer: PlayerVisualizerKind;
  portraitAnimations: boolean;
  landscapeEnabled: boolean;
  landscapeLayout: LandscapePlayerLayout;
  landscapeArtworkSize: ArtworkSize;
  landscapeVisualizer: PlayerVisualizerKind;
  landscapeAnimations: boolean;
  landscapePinMarkers: boolean;
};
export const PLAYER_CUSTOMIZATION_KEY = "podstacker.player.customization.v1";
export const DEFAULT_PLAYER_CUSTOMIZATION: Readonly<PlayerCustomization> = Object.freeze({
  portraitLayout: "standard", portraitArtworkSize: "large", portraitVisualizer: "waveform", portraitAnimations: true,
  landscapeEnabled: true, landscapeLayout: "grandTouring", landscapeArtworkSize: "large", landscapeVisualizer: "waveform",
  landscapeAnimations: true, landscapePinMarkers: true,
});
let snapshot: Readonly<PlayerCustomization> = DEFAULT_PLAYER_CUSTOMIZATION;
let loaded = false;
let readTask: Promise<Readonly<PlayerCustomization>> | undefined;
let writes: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
function announce() { listeners.forEach(listener => listener()); }
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function option<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  return typeof value === "string" && choices.includes(value as T) ? value as T : fallback;
}
function normalize(value: unknown, legacyLayout?: unknown): Readonly<PlayerCustomization> {
  const saved = record(value), defaults = DEFAULT_PLAYER_CUSTOMIZATION;
  const boolean = (key: keyof PlayerCustomization) => typeof saved[key] === "boolean" ? saved[key] as boolean : defaults[key] as boolean;
  return Object.freeze({
    portraitLayout: option(saved.portraitLayout ?? legacyLayout, ["standard", "rightThumb", "leftThumb"], defaults.portraitLayout),
    portraitArtworkSize: option(saved.portraitArtworkSize, ["small", "medium", "large"], defaults.portraitArtworkSize),
    portraitVisualizer: option(saved.portraitVisualizer, ["waveform", "spectrum", "progress", "off"], defaults.portraitVisualizer),
    portraitAnimations: boolean("portraitAnimations"), landscapeEnabled: boolean("landscapeEnabled"),
    landscapeLayout: option(saved.landscapeLayout, ["grandTouring", "road", "pinCommand"], defaults.landscapeLayout),
    landscapeArtworkSize: option(saved.landscapeArtworkSize, ["small", "medium", "large"], defaults.landscapeArtworkSize),
    landscapeVisualizer: option(saved.landscapeVisualizer, ["waveform", "spectrum", "progress", "off"], defaults.landscapeVisualizer),
    landscapeAnimations: boolean("landscapeAnimations"), landscapePinMarkers: boolean("landscapePinMarkers"),
  });
}
export async function getPlayerCustomization(): Promise<Readonly<PlayerCustomization>> {
  if (loaded) return snapshot;
  if (!readTask) readTask = (async () => {
    const saved = await readJson<unknown>(PLAYER_CUSTOMIZATION_KEY, undefined);
    const value = record(saved);
    // A read-only fallback preserves the last selected layout. It neither migrates nor rewrites old settings.
    let legacyLayout: unknown;
    if (value.portraitLayout === undefined) legacyLayout = (await getSettings().catch(() => undefined))?.playerLayout;
    snapshot = normalize(saved, legacyLayout); loaded = true; announce();
    return snapshot;
  })().finally(() => { readTask = undefined; });
  return readTask;
}
export function updatePlayerCustomization(patch: Partial<PlayerCustomization>): Promise<void> {
  const operation = writes.catch(() => {}).then(async () => {
    await getPlayerCustomization();
    const previous = snapshot, next = normalize({ ...previous, ...patch });
    if (Object.keys(next).every(key => next[key as keyof PlayerCustomization] === previous[key as keyof PlayerCustomization])) return;
    // Presentation changes are immediate; the audio controller is never called here.
    snapshot = next; announce();
    try { await writeJson(PLAYER_CUSTOMIZATION_KEY, next); }
    catch (error) { if (snapshot === next) { snapshot = previous; announce(); } throw error; }
  });
  writes = operation;
  return operation;
}
export function resetPlayerCustomization(section: "portrait" | "landscape" | "all" = "all"): Promise<void> {
  const patch: Partial<PlayerCustomization> = {};
  for (const key of Object.keys(DEFAULT_PLAYER_CUSTOMIZATION) as Array<keyof PlayerCustomization>) {
    if (section === "all" || key.startsWith(section)) Object.assign(patch, { [key]: DEFAULT_PLAYER_CUSTOMIZATION[key] });
  }
  return updatePlayerCustomization(patch);
}
export function subscribePlayerCustomization(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function getPlayerCustomizationSnapshot() { return snapshot; }
export function usePlayerCustomization(): Readonly<PlayerCustomization> {
  const value = useSyncExternalStore(subscribePlayerCustomization, getPlayerCustomizationSnapshot, getPlayerCustomizationSnapshot);
  useEffect(() => { void getPlayerCustomization().catch(error => console.warn("Player customization could not be loaded", error)); }, []);
  return value;
}
