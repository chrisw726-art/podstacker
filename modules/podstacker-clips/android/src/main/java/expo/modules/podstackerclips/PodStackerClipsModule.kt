package expo.modules.podstackerclips

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs
import kotlin.math.max

/** Offline file processing only. Never opens AudioTrack, AudioRecord or a media session. */
@androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
class PodStackerClipsModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private val verifier = Executors.newSingleThreadExecutor()
  private val active = AtomicReference<Operation?>(null)
  private val destroyed = AtomicBoolean(false)

  private class Operation(
    val id: String,
    val output: File,
    val startMs: Double,
    val endMs: Double,
    val promise: Promise
  ) {
    val cancelled = AtomicBoolean(false)
    val settled = AtomicBoolean(false)
    var transformer: Transformer? = null // Accessed only on main.
  }

  override fun definition() = ModuleDefinition {
    Name("PodStackerClips")
    Function("getCapabilities") {
      mapOf("version" to 1, "outputFormat" to "audio/mp4", "toleranceMs" to TOLERANCE_MS)
    }
    AsyncFunction("extract") { options: Map<String, Any?>, promise: Promise ->
      try {
        check(!destroyed.get()) { "Audio clip module is shutting down." }
        val source = privateFile(options["sourceUri"] as? String)
        val output = privateFile(options["outputUri"] as? String)
        val start = number(options["startMs"])
        val end = number(options["endMs"])
        require(start >= 0 && end > start && end - start >= 50) { "Choose a clip of at least 50 milliseconds." }
        require(source.isFile && source.length() > 0) { "The original episode audio is missing." }
        require(source != output && !output.exists()) { "The clip destination must be a new file." }
        val id = (options["operationId"] as? String) ?: output.absolutePath
        val op = Operation(id, output, start, end, promise)
        check(active.compareAndSet(null, op)) { "Another clip is already being saved. Please wait." }
        main.post {
          try {
            check(!op.cancelled.get() && !destroyed.get()) { "Clip saving was cancelled." }
            check(output.parentFile?.isDirectory == true || output.parentFile?.mkdirs() == true) { "Cannot create clip storage." }
            // Clip at media timestamps; Transformer transmuxes compatible AAC without re-encoding
            // when possible, otherwise decodes/encodes AAC using the device's MediaCodec.
            val media = MediaItem.Builder().setUri(Uri.fromFile(source))
              .setClippingConfiguration(MediaItem.ClippingConfiguration.Builder()
                .setStartPositionMs(start.toLong()).setEndPositionMs(end.toLong()).build()).build()
            val edited = EditedMediaItem.Builder(media).setRemoveVideo(true).build()
            val context = appContext.reactContext?.applicationContext ?: error("Application context is unavailable.")
            val encoder = DefaultEncoderFactory.Builder(context)
              .setRequestedAudioEncoderSettings(AudioEncoderSettings.Builder().setBitrate(160_000).build()).build()
            val transformer = Transformer.Builder(context).setLooper(Looper.getMainLooper())
              .setAudioMimeType(MimeTypes.AUDIO_AAC).setEncoderFactory(encoder)
              .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, result: ExportResult) {
                  if (op.cancelled.get()) { fail(op, IllegalStateException("Clip saving was cancelled.")); return }
                  try { verifier.execute {
                    try {
                      val measured = decodeAndInspect(output) { op.cancelled.get() || destroyed.get() }
                      val duration = measured["durationMs"] as Double
                      check(abs(duration - (end - start)) <= TOLERANCE_MS) {
                        "The saved clip duration could not be verified. The original episode was kept."
                      }
                      main.post {
                        if (op.cancelled.get() || destroyed.get()) fail(op, IllegalStateException("Clip saving was cancelled."))
                        else if (op.settled.compareAndSet(false, true)) {
                          active.compareAndSet(op, null)
                          op.promise.resolve(measured + mapOf("uri" to Uri.fromFile(output).toString(), "startMs" to start, "endMs" to end))
                        }
                      }
                    } catch (error: Exception) { main.post { fail(op, error) } }
                  } } catch (error: Exception) { fail(op, error) }
                }
                override fun onError(composition: Composition, result: ExportResult, exception: ExportException) {
                  fail(op, exception)
                }
              }).build()
            op.transformer = transformer
            transformer.start(edited, output.absolutePath)
          } catch (error: Exception) { fail(op, error) }
        }
      } catch (error: Exception) { promise.reject("ERR_PIN_CLIP", error.message, error) }
    }
    AsyncFunction("inspect") { options: Map<String, Any?>, promise: Promise ->
      try {
        val file = privateFile(options["uri"] as? String)
        verifier.execute {
          try { promise.resolve(decodeAndInspect(file) { destroyed.get() }) }
          catch (error: Exception) { promise.reject("ERR_PIN_CLIP_VERIFY", error.message, error) }
        }
      } catch (error: Exception) { promise.reject("ERR_PIN_CLIP_VERIFY", error.message, error) }
    }
    AsyncFunction("cancel") { operationId: String, promise: Promise ->
      val op = active.get()
      if (op != null && op.id == operationId) {
        op.cancelled.set(true)
        main.post {
          op.transformer?.cancel()
          // Verification owns a reader until it observes cancellation. Finish cleanup there;
          // deleting a currently decoded output would race a new operation using that path.
          if (!op.output.exists()) fail(op, IllegalStateException("Clip saving was cancelled."))
          else try { verifier.execute { main.post { fail(op, IllegalStateException("Clip saving was cancelled.")) } } }
          catch (error: Exception) { fail(op, error) }
          promise.resolve()
        }
      } else promise.resolve()
    }
    OnDestroy {
      destroyed.set(true)
      active.get()?.let { op ->
        op.cancelled.set(true)
        main.post { op.transformer?.cancel() }
        // Worker drains any verification before deleting only this module's unfinished output.
        verifier.execute { main.post { fail(op, IllegalStateException("Clip saving was interrupted.")) } }
      }
      verifier.shutdown()
    }
  }

  private fun number(value: Any?): Double {
    val result = (value as? Number)?.toDouble() ?: error("Invalid clip timestamp.")
    require(result.isFinite()) { "Invalid clip timestamp." }
    return result
  }

  private fun privateFile(raw: String?): File {
    val uri = Uri.parse(raw ?: error("Missing local audio file."))
    require(uri.scheme == "file") { "Only downloaded, local audio can be converted." }
    val file = File(uri.path ?: error("Invalid local audio path.")).canonicalFile
    val context = appContext.reactContext?.applicationContext ?: error("Application context is unavailable.")
    require(listOf(context.filesDir, context.cacheDir).any {
      file.path.startsWith(it.canonicalPath + File.separator)
    }) { "Audio must be in PodStacker's private storage." }
    return file
  }

  private fun fail(op: Operation, error: Exception) {
    if (!op.settled.compareAndSet(false, true)) return
    op.transformer?.cancel()
    op.output.delete() // Only a newly created destination; never the source.
    active.compareAndSet(op, null)
    op.promise.reject(if (op.cancelled.get()) "ERR_PIN_CLIP_CANCELLED" else "ERR_PIN_CLIP", error.message, error)
  }

  /** Fully decode with bounded codec buffers; metadata alone does not prove a playable clip. */
  private fun decodeAndInspect(file: File, cancelled: () -> Boolean): Map<String, Any> {
    check(file.isFile && file.length() > 0) { "Saved clip is missing or empty." }
    val extractor = MediaExtractor()
    var decoder: MediaCodec? = null
    try {
      extractor.setDataSource(file.absolutePath)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: error("No decodable audio track was found.")
      extractor.selectTrack(track)
      val inputFormat = extractor.getTrackFormat(track)
      val mime = inputFormat.getString(MediaFormat.KEY_MIME) ?: error("Unknown audio format.")
      decoder = MediaCodec.createDecoderByType(mime)
      decoder.configure(inputFormat, null, null, 0)
      decoder.start()
      val info = MediaCodec.BufferInfo()
      var inputEnded = false
      var outputEnded = false
      var frames = 0L
      var rate = inputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
      var channels = inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
      var bytesPerSample = 2
      val deadline = System.nanoTime() + 300_000_000_000L
      var decodedMs = 0.0
      while (!outputEnded) {
        check(!cancelled()) { "Clip verification was cancelled." }
        check(System.nanoTime() < deadline) { "Audio verification timed out. The original episode was kept." }
        if (!inputEnded) {
          val index = decoder.dequeueInputBuffer(10_000)
          if (index >= 0) {
            val buffer = decoder.getInputBuffer(index) ?: error("Audio decoder input is unavailable.")
            val size = extractor.readSampleData(buffer, 0)
            if (size < 0) {
              decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputEnded = true
            } else {
              decoder.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
              extractor.advance()
            }
          }
        }
        val output = decoder.dequeueOutputBuffer(info, 10_000)
        if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          val format = decoder.outputFormat
          rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
          channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
          bytesPerSample = when (if (format.containsKey(MediaFormat.KEY_PCM_ENCODING)) format.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT) {
            AudioFormat.ENCODING_PCM_FLOAT -> 4
            AudioFormat.ENCODING_PCM_8BIT -> 1
            AudioFormat.ENCODING_PCM_16BIT -> 2
            else -> error("Unsupported decoded PCM format.")
          }
        } else if (output >= 0) {
          if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            check(rate > 0 && channels > 0) { "Invalid decoded audio metadata." }
            val count = info.size / (channels * bytesPerSample)
            frames += count
            decodedMs += count * 1000.0 / rate
          }
          outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
          decoder.releaseOutputBuffer(output, false)
        }
      }
      check(frames > 0 && decodedMs.isFinite() && decodedMs > 0) { "The saved audio did not decode." }
      // Metadata can include encoder priming/padding. Reject corruption/truncation beyond tolerance.
      if (inputFormat.containsKey(MediaFormat.KEY_DURATION)) {
        val containerMs = inputFormat.getLong(MediaFormat.KEY_DURATION) / 1000.0
        check(abs(containerMs - decodedMs) <= max(TOLERANCE_MS, 2048_000.0 / rate)) { "Audio duration verification failed." }
      }
      return mapOf("durationMs" to decodedMs, "sizeBytes" to file.length().toDouble(), "decodable" to true)
    } finally {
      try { decoder?.stop() } catch (_: Exception) { }
      decoder?.release()
      extractor.release()
    }
  }

  companion object { const val TOLERANCE_MS = 150.0 }
}
