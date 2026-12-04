import { useEffect, useState } from "react";
import * as FS from "expo-file-system/legacy";
import { readJson, writeJson } from "../lib/storage";
import { getDownloadErrorMessage, validateDownloadResponse } from "../lib/downloadTransport";
import { appVisibility } from "../lib/appVisibility";
import { startForegroundPolling } from "../lib/foregroundPolling";
import type { Audiobook, AudiobookChapter } from "../types/audiobook";

export const AUDIOBOOK_DOWNLOADS_KEY = "podstacker.audiobooks.downloads.v1";
export const AUDIOBOOK_CATALOG_KEY = "podstacker.audiobooks.catalog.v1";
export const AUDIOBOOK_PROGRESS_KEY = "podstacker.audiobooks.playback.v1";
export type AudiobookProgress = Record<string, { positionSeconds: number; durationSeconds: number; updatedAt: number }>;
export type ChapterDownload = {
  chapter: AudiobookChapter; bookId: string; bookTitle: string; authors: string[]; coverUrl?: string;
  status: "queued" | "downloading" | "paused" | "done" | "error"; progress: number;
  requestedAt: number; downloadedAt?: number; resumeData?: string; errorMessage?: string;
};
const directory = FS.documentDirectory ? FS.documentDirectory + "podstacker-audiobooks/" : null;
let records: Record<string, ChapterDownload> = {}, books: Record<string, Audiobook> = {};
let initialization: Promise<void> | undefined, writes: Promise<unknown> = Promise.resolve();
let queue: string[] = [];
const active = new Map<string, { native?: FS.DownloadResumable }>();
const deleting = new Set<string>(), epochs = new Map<string, number>(), listeners = new Set<() => void>();
function notify() { listeners.forEach(fn => fn()); }
function save(key: string, value: unknown): Promise<void> {
  const snapshot = JSON.parse(JSON.stringify(value));
  const task = writes.catch(() => {}).then(() => writeJson(key, snapshot));
  writes = task; return task;
}
const saveRecords = () => save(AUDIOBOOK_DOWNLOADS_KEY, records);
export function chapterFileUri(id: string) {
  if (!directory) throw new Error("Downloads are available in the installed app.");
  return directory + encodeURIComponent(id) + ".mp3";
}
export function ensureAudiobookDownloads(): Promise<void> {
  if (!initialization) initialization = (async () => {
    if (directory) await FS.makeDirectoryAsync(directory, { intermediates: true });
    const loaded = await Promise.all([readJson<Record<string, ChapterDownload>>(AUDIOBOOK_DOWNLOADS_KEY, {}), readJson<Record<string, Audiobook>>(AUDIOBOOK_CATALOG_KEY, {})]);
    records = loaded[0]; books = loaded[1];
    for (const rec of Object.values(records)) if (rec.status === "downloading" || rec.status === "queued") rec.status = "paused";
    await saveRecords(); notify();
  })().catch(error => { initialization = undefined; throw error; });
  return initialization;
}
export function getAudiobookDownloads() { return records; }
export function subscribeAudiobookDownloads(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export async function getCachedAudiobook(id: string) { await ensureAudiobookDownloads(); return books[id]; }
export async function cacheAudiobook(book: Audiobook) {
  await ensureAudiobookDownloads(); books = { ...books, [book.id]: book };
  await save(AUDIOBOOK_CATALOG_KEY, books);
}
function pump() {
  while (active.size < 2 && queue.length) {
    const id = queue.shift()!, record = records[id];
    if (!record || record.status !== "queued" || deleting.has(id)) continue;
    void run(record);
  }
}
async function run(record: ChapterDownload) {
  const id = record.chapter.id;
  const valid = () => records[id] === record && !deleting.has(id) && record.status === "downloading";
  record.status = "downloading"; delete record.errorMessage;
  const task: { native?: FS.DownloadResumable } = {};
  active.set(id, task); notify();
  try {
    const uri = chapterFileUri(id);
    if (record.resumeData && !(await FS.getInfoAsync(uri)).exists) delete record.resumeData;
    if (!valid()) return;
    const native = FS.createDownloadResumable(record.chapter.audioUrl, uri, {}, progress => {
      if (!valid()) return;
      record.progress = progress.totalBytesExpectedToWrite > 0 ? Math.max(0, Math.min(1, progress.totalBytesWritten / progress.totalBytesExpectedToWrite)) : 0;
      notify();
    }, record.resumeData);
    task.native = native;
    if (!valid()) return;
    const result = record.resumeData ? await native.resumeAsync() : await native.downloadAsync();
    if (!valid()) return;
    validateDownloadResponse(result);
    record.status = "done"; record.progress = 1; record.downloadedAt = Date.now();
    delete record.resumeData; await saveRecords(); notify();
  } catch (error) {
    if (valid()) { record.status = "error"; record.errorMessage = getDownloadErrorMessage(error); delete record.resumeData; await saveRecords().catch(() => {}); notify(); }
  } finally {
    if (task && active.get(id) === task) active.delete(id);
    pump();
  }
}
export async function enqueueAudiobookChapters(book: Audiobook, chapters: readonly AudiobookChapter[] = book.chapters) {
  const epoch = epochs.get(book.id) ?? 0;
  await cacheAudiobook(book);
  if (epoch !== (epochs.get(book.id) ?? 0)) return;
  for (const chapter of chapters) {
    if (chapter.bookId !== book.id || !chapter.audioUrl || deleting.has(chapter.id)) continue;
    const previous = records[chapter.id];
    if (previous && ["done", "downloading", "queued"].includes(previous.status)) continue;
    records[chapter.id] = {
      chapter, bookId: book.id, bookTitle: book.title, authors: book.authors, coverUrl: book.coverUrl,
      status: "queued", progress: previous?.resumeData ? previous.progress : 0, requestedAt: previous?.requestedAt ?? Date.now(),
      ...(previous?.status === "paused" && previous.resumeData ? { resumeData: previous.resumeData } : {}),
    };
    if (!queue.includes(chapter.id)) queue.push(chapter.id);
  }
  await saveRecords(); notify(); pump();
}
export async function pauseAudiobookDownload(chapterId: string) {
  await ensureAudiobookDownloads();
  const record = records[chapterId]; if (!record || !["queued", "downloading"].includes(record.status)) return;
  record.status = "paused"; queue = queue.filter(id => id !== chapterId); notify();
  const task = active.get(chapterId);
  if (task?.native) {
    try { const paused = await task.native.pauseAsync(); if (records[chapterId] === record && record.status === "paused") record.resumeData = paused.resumeData; }
    catch (error) {
      if (records[chapterId] === record && record.status === "paused") {
        // The download may have settled while native pause was in flight.
        // Restore downloading only when that exact task is still active.
        if (active.get(chapterId) === task) record.status = "downloading";
        else delete record.resumeData;
        await saveRecords().catch(() => {});
      }
      notify(); pump(); throw error;
    }
    if (active.get(chapterId) === task) active.delete(chapterId);
  }
  await saveRecords(); notify(); pump();
}
export async function getAudiobookPlaybackUri(chapter: AudiobookChapter): Promise<string> {
  await ensureAudiobookDownloads();
  const record = records[chapter.id];
  if (record?.status === "done" && !deleting.has(chapter.id)) {
    const uri = chapterFileUri(chapter.id);
    if ((await FS.getInfoAsync(uri)).exists && records[chapter.id] === record && !deleting.has(chapter.id)) return uri;
    if (records[chapter.id] === record) {
      record.status = "error"; record.errorMessage = "The downloaded file is missing. Tap Retry to download it again."; record.progress = 0;
      await saveRecords(); notify();
    }
  }
  return chapter.audioUrl;
}
export async function deleteAudiobookAudio(bookId: string, chapterId?: string, beforeDelete?: (ids: string[]) => Promise<void>) {
  epochs.set(bookId, (epochs.get(bookId) ?? 0) + 1);
  await ensureAudiobookDownloads();
  const ids = Object.keys(records).filter(id => records[id].bookId === bookId && (!chapterId || id === chapterId));
  ids.forEach(id => deleting.add(id));
  try {
    if (beforeDelete) await beforeDelete(ids);
    queue = queue.filter(id => !ids.includes(id));
    for (const id of ids) {
      const task = active.get(id);
      if (task) { if (task.native) await task.native.pauseAsync(); if (active.get(id) === task) active.delete(id); }
      await FS.deleteAsync(chapterFileUri(id), { idempotent: true });
      delete records[id];
    }
  } finally {
    try { await saveRecords(); } finally { ids.forEach(id => deleting.delete(id)); notify(); pump(); }
  }
}
export function useAudiobookDownloads() {
  const [value, setValue] = useState<ChapterDownload[]>(() => Object.values(records));
  const [error, setError] = useState<string>(), [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true, initialized = false, initializationError: string | undefined;
    let offDownloads: (() => void) | undefined;
    const update = () => {
      if (!alive || !appVisibility.getSnapshot()) return;
      setValue(Object.values(records));
      setReady(initialized);
      setError(initializationError);
    };
    const syncVisibility = () => {
      offDownloads?.();
      offDownloads = undefined;
      if (!alive || !appVisibility.getSnapshot()) return;
      offDownloads = subscribeAudiobookDownloads(update);
      update();
    };
    const offVisibility = appVisibility.subscribe(syncVisibility);
    syncVisibility();
    ensureAudiobookDownloads().then(() => {
      initialized = true;
      initializationError = undefined;
      update();
    }).catch(() => {
      initializationError = "Could not open audiobook downloads. Check phone storage and try again.";
      update();
    });
    return () => { alive = false; offDownloads?.(); offVisibility(); };
  }, []);
  return { records: value, ready, error };
}
export function useAudiobookProgress() {
  const [progress, setProgress] = useState<AudiobookProgress>({});
  useEffect(() => startForegroundPolling({
    read: () => readJson<AudiobookProgress>(AUDIOBOOK_PROGRESS_KEY, {}),
    apply: setProgress,
    intervalMs: 1000,
  }), []);
  return progress;
}
