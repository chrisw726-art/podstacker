module.exports = (function mediaFactory() {
 const fs = require("node:fs"),path = require("node:path");
 function patchModule(input, edit) {
 return edit(input, "REMOTE_COMMAND_CAPABILITY",
`      // PODSTACKER_CLIP_CAPABILITY_V1`,
`      // PODSTACKER_REMOTE_COMMAND_CAPABILITY_V1
      Property("podStackerMediaCommandsVersion") { _: AudioPlayer -> 1 }
      Function("setPodStackerRemoteReady") { player: AudioPlayer, ready: Boolean ->
        runOnMain { player.podStackerRemoteReady = ready }
      }
      // PODSTACKER_CLIP_CAPABILITY_V1`);
}
  function patchPlayer(input, edit) {
  let output = edit(input, "REMOTE_COMMAND_PLAYER",
`  var isActiveForLockScreen = false`,
`  var isActiveForLockScreen = false
  // PODSTACKER_REMOTE_COMMAND_PLAYER_V1
  @Volatile var podStackerRemoteReady = false

  fun podStackerMediaCommand(command: String): Boolean {
    if (!isActiveForLockScreen) return false
    emit("podStackerMediaCommand", mapOf("playerId" to id, "command" to command))
    return true
  }`);
  output = edit(output, "REMOTE_SOURCE_READY",
`  fun setMediaSource(source: MediaSource) {
    ref.setMediaSource(source)`,
`  fun setMediaSource(source: MediaSource) {
    // PODSTACKER_REMOTE_SOURCE_READY_V1
    podStackerRemoteReady = false
    ref.setMediaSource(source)`);
  output = edit(output, "REMOTE_RELEASE_READY",
`  override fun sharedObjectDidRelease() {
    super.sharedObjectDidRelease()`,
`  override fun sharedObjectDidRelease() {
    // PODSTACKER_REMOTE_RELEASE_READY_V1
    podStackerRemoteReady = false
    super.sharedObjectDidRelease()`);
  return output;
 }
 function patchCallback(input, edit) {
  let output = edit(input, "REMOTE_AVAILABLE_COMMANDS",
`            // Remove track navigation commands
            .remove(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .remove(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .remove(Player.COMMAND_SEEK_TO_PREVIOUS)
            .remove(Player.COMMAND_SEEK_TO_NEXT)`,
`            // PODSTACKER_REMOTE_AVAILABLE_COMMANDS_V1
            // Standard AVRCP navigation is dispatched through PodStackerSessionPlayer.
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_NEXT)`);
  output = edit(output, "REMOTE_CUSTOM_RESULT_IMPORT",
`import com.google.common.util.concurrent.ListenableFuture`,
`import com.google.common.util.concurrent.ListenableFuture
// PODSTACKER_REMOTE_CUSTOM_RESULT_IMPORT_V1
import com.google.common.util.concurrent.Futures`);
  output = edit(output, "REMOTE_CUSTOM_RESULT",
`      AudioControlsService.ACTION_SEEK_FORWARD -> {
        session.player.seekTo(session.player.currentPosition + AudioControlsService.SEEK_INTERVAL_MS)
      }
      AudioControlsService.ACTION_SEEK_BACKWARD -> {
        session.player.seekTo(session.player.currentPosition - AudioControlsService.SEEK_INTERVAL_MS)
      }`,
`      // PODSTACKER_REMOTE_CUSTOM_RESULT_V1
      AudioControlsService.ACTION_SEEK_FORWARD -> {
        session.player.seekTo(session.player.currentPosition + AudioControlsService.SEEK_INTERVAL_MS)
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
      }
      AudioControlsService.ACTION_SEEK_BACKWARD -> {
        session.player.seekTo(session.player.currentPosition - AudioControlsService.SEEK_INTERVAL_MS)
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
      }`);
  return output;
 }
 function patchService(input, edit) {
  let output = edit(input, "REMOTE_SESSION_OWNER",
`      val session = MediaSession.Builder(this, player.ref)`,
`      // PODSTACKER_REMOTE_SESSION_OWNER_V1
      val session = MediaSession.Builder(this, PodStackerSessionPlayer(player))`);
  output = edit(output, "REMOTE_INTENT_TRANSPORT",
`    val player = currentPlayer?.ref ?: return`,
`    // PODSTACKER_REMOTE_INTENT_TRANSPORT_V1
    val player = mediaSession?.player ?: currentPlayer?.ref ?: return`);
  const startAnchor =
`  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Handle media button actions dispatched from notification`;
  const legacyStart =
`  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // PODSTACKER_SERVICE_FOREGROUND_START_V1
    // Android can restart this service after losing the in-memory player.
    // Satisfy the foreground deadline even when no media session survived.
    postOrStartForegroundNotification(startInForeground = true)
    if (mediaSession == null) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelfResult(startId)
      return START_NOT_STICKY
    }

    // Handle media button actions dispatched from notification`;
  const guardedStart =
`  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // PODSTACKER_SERVICE_FOREGROUND_START_V1
    // PODSTACKER_SERVICE_RESTART_GUARD_V1
    // A sticky restart has no surviving JS player and must not request playback.
    if (intent == null && mediaSession == null) {
      stopSelfResult(startId)
      return START_NOT_STICKY
    }

    // Explicit foreground-service starts still need prompt notification promotion.
    try {
      postOrStartForegroundNotification(startInForeground = true)
    } catch (error: IllegalStateException) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        error is android.app.ForegroundServiceStartNotAllowedException) {
        clearSessionInternal()
        stopSelfResult(startId)
        return START_NOT_STICKY
      }
      throw error
    }
    if (mediaSession == null) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelfResult(startId)
      return START_NOT_STICKY
    }

    // Handle media button actions dispatched from notification`;
  const lineEnding = output.includes("\r\n") ? "\r\n" : "\n";
  const normalized = output.replace(/\r\n/g, "\n");
  const guardMarker = "PODSTACKER_SERVICE_RESTART_GUARD_V1";
  if (normalized.includes(guardMarker)) {
    if (normalized.split(guardMarker).length !== 2 || normalized.split(guardedStart).length !== 2) {
      throw new Error("SERVICE_RESTART_GUARD: existing native patch changed; inspect manually");
    }
  } else if (normalized.includes("PODSTACKER_SERVICE_FOREGROUND_START_V1")) {
    // Upgrade only the exact November 18 service patch before applying the guard.
    if (normalized.split(legacyStart).length !== 2) {
      throw new Error("SERVICE_FOREGROUND_START: legacy native patch changed; inspect manually");
    }
    output = normalized.replace(legacyStart, startAnchor).replace(/\n/g, lineEnding);
  }
  output = edit(output, "SERVICE_FOREGROUND_START", startAnchor, guardedStart);
  output = edit(output, "SERVICE_PLACEHOLDER",
`    val notification = buildNotification() ?: return`,
`    // PODSTACKER_SERVICE_PLACEHOLDER_V1
    val notification = buildNotification() ?: if (startInForeground) {
      NotificationCompat.Builder(this, CHANNEL_ID)
        .setSmallIcon(androidx.media3.session.R.drawable.media3_icon_circular_play)
        .setContentTitle(applicationInfo.loadLabel(packageManager))
        .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
        .setSilent(true)
        .setShowWhen(false)
        .build()
    } else {
      return
    }`);
  output = edit(output, "SERVICE_DESTROY_CLEANUP",
`  override fun onDestroy() {
    super.onDestroy()
    instance = null
    try {
      scope.cancel()
    } catch (e: Exception) {
      //
    }
    mediaSession?.release()
    currentPlayer = null
  }`,
`  override fun onDestroy() {
    // PODSTACKER_SERVICE_DESTROY_CLEANUP_V1
    if (instance === this) instance = null
    scope.cancel()
    // Detach focus/playback listeners before releasing the media session.
    clearSessionInternal()
    currentArtwork = null
    currentArtworkUrl = null
    super.onDestroy()
  }`);
  return output;
 }
 function generatedFiles() {
  return [{
    file: "android/src/main/java/expo/modules/audio/service/PodStackerSessionPlayer.kt",
    source: fs.readFileSync(path.join(__dirname, "PodStackerSessionPlayer.kt"), "utf8"),
  }];
 }
 return { patchModule, patchPlayer, patchCallback, patchService, generatedFiles };
})();
