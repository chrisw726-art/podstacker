package expo.modules.audio.service

import androidx.annotation.OptIn
import androidx.media3.common.FlagSet
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import expo.modules.audio.AudioPlayer
import java.util.IdentityHashMap

// PODSTACKER_REMOTE_SESSION_PLAYER_V1
// A command facade over the SAME ExoPlayer; it never creates a playback engine.
@OptIn(UnstableApi::class)
class PodStackerSessionPlayer(private val owner: AudioPlayer) : ForwardingPlayer(owner.ref) {
  private val listenerWrappers = IdentityHashMap<Player.Listener, Player.Listener>()

  override fun getAvailableCommands(): Player.Commands = super.getAvailableCommands().buildUpon()
    .add(Player.COMMAND_SEEK_TO_NEXT)
    .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
    .add(Player.COMMAND_SEEK_TO_PREVIOUS)
    .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
    .build()

  override fun isCommandAvailable(command: Int): Boolean = availableCommands.contains(command)

  // Keep listener arguments consistent with the command getter, including invisible changes.
  override fun addListener(listener: Player.Listener) {
    if (listenerWrappers.containsKey(listener)) return
    var lastCommands = availableCommands
    var visibleCommandsChanged = false
    val wrapped = object : Player.Listener by listener {
      override fun onAvailableCommandsChanged(commands: Player.Commands) {
        val effective = this@PodStackerSessionPlayer.availableCommands
        if (effective != lastCommands) {
          lastCommands = effective
          visibleCommandsChanged = true
          listener.onAvailableCommandsChanged(effective)
        }
      }

      override fun onEvents(player: Player, events: Player.Events) {
        val flags = FlagSet.Builder()
        for (index in 0 until events.size()) {
          val event = events.get(index)
          if (event != Player.EVENT_AVAILABLE_COMMANDS_CHANGED || visibleCommandsChanged) flags.add(event)
        }
        visibleCommandsChanged = false
        val visible = Player.Events(flags.build())
        if (visible.size() > 0) listener.onEvents(this@PodStackerSessionPlayer, visible)
      }
    }
    listenerWrappers[listener] = wrapped
    super.addListener(wrapped)
  }

  override fun removeListener(listener: Player.Listener) {
    listenerWrappers.remove(listener)?.let { super.removeListener(it) }
  }

  private fun handlePlayWhenReady(playWhenReady: Boolean) {
    // Emit intent first; retain immediate native transport without awaiting JS.
    // Raw app methods use owner.ref directly, so they cannot feed this bridge again.
    if (!owner.podStackerMediaCommand(if (playWhenReady) "play" else "pause")) return
    if (!playWhenReady) owner.ref.pause()
    else if (owner.podStackerRemoteReady) owner.ref.play()
  }

  override fun play() = handlePlayWhenReady(true)
  override fun pause() = handlePlayWhenReady(false)
  override fun setPlayWhenReady(playWhenReady: Boolean) = handlePlayWhenReady(playWhenReady)

  // The single native media item has no track queue; the app controller owns navigation.
  override fun seekToNext() { owner.podStackerMediaCommand("next") }
  override fun seekToNextMediaItem() { owner.podStackerMediaCommand("next") }
  override fun seekToPrevious() { owner.podStackerMediaCommand("previous") }
  override fun seekToPreviousMediaItem() { owner.podStackerMediaCommand("previous") }
}

