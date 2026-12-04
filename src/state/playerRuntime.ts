import { audioFactory } from "../lib/audioEngine";
import { appVisibility } from "../lib/appVisibility";
import { createVisibleStore } from "../lib/visibleStore";
import { readJson, writeJson } from "../lib/storage";
import { getPodcastDownloadQueue } from "../lib/downloadPlaybackQueue";
import { deleteDownload } from "./downloads";
import { getSettings } from "./settings";
import { shouldAutoDeleteEpisode } from "../lib/episodeDeletion";
import { PlaybackController } from "./playbackController";

function createRuntime() {
  const controller = new PlaybackController(audioFactory, { readJson, writeJson }, {
    shouldDelete: async id => {
      try { return await shouldAutoDeleteEpisode(id); }
      catch (error) { console.warn("Episode retained: Pin safety could not be checked", error); return false; }
    },
    deleteDownload,
  }, { list: getPodcastDownloadQueue, shouldContinue: async () => (await getSettings()).continuousPlay });
  return { controller, presentation: createVisibleStore(controller, appVisibility) };
}
let runtime: ReturnType<typeof createRuntime> | undefined;

/** One audio authority per JS runtime, retained across Activity/root recreation.
 * UI unmount only removes UI subscriptions. Explicit release/delete commands
 * still release audio; process/runtime destruction is handled by the native module.
 */
export function getPlayerRuntime() {
  return runtime ??= createRuntime();
}
