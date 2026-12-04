import AVFoundation
import ExpoModulesCore

// Local file processing only. This module never changes AVAudioSession or creates a player.
public final class PodStackerClipsModule: Module {
  private let lock = NSLock()
  private let worker = DispatchQueue(label: "com.podstacker.clip-verification", qos: .utility)
  private var current: ClipOperation?
  private var destroyed = false
  private static let toleranceMs = 150.0

  private final class ClipOperation {
    let id: String
    let output: URL
    let promise: Promise
    var cancelled = false
    var settled = false
    var exporter: AVAssetExportSession?
    init(id: String, output: URL, promise: Promise) {
      self.id = id; self.output = output; self.promise = promise
    }
  }

  public func definition() -> ModuleDefinition {
    Name("PodStackerClips")
    Function("getCapabilities") {
      ["version": 1, "outputFormat": "audio/mp4", "toleranceMs": Self.toleranceMs] as [String: Any]
    }
    AsyncFunction("extract") { (options: [String: Any], promise: Promise) in
      do {
        let source = try self.privateFile(options["sourceUri"] as? String)
        let output = try self.privateFile(options["outputUri"] as? String)
        let start = (options["startMs"] as? NSNumber)?.doubleValue ?? .nan
        let end = (options["endMs"] as? NSNumber)?.doubleValue ?? .nan
        guard start.isFinite, end.isFinite, start >= 0, end - start >= 50 else {
          throw self.failure("Choose a clip of at least 50 milliseconds.")
        }
        guard source != output, FileManager.default.fileExists(atPath: source.path),
              !FileManager.default.fileExists(atPath: output.path) else {
          throw self.failure("The original audio must exist and the clip destination must be a new file.")
        }
        let op = ClipOperation(id: options["operationId"] as? String ?? output.path, output: output, promise: promise)
        self.lock.lock()
        let allowed = self.current == nil && !self.destroyed
        if allowed { self.current = op }
        self.lock.unlock()
        guard allowed else { throw self.failure("Another clip is already being saved. Please wait.") }
        self.worker.async {
          do {
            try self.checkCancellation(op)
            try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
            let asset = AVURLAsset(url: source)
            guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
              throw self.failure("This audio format cannot be converted on this device.")
            }
            exporter.outputURL = output
            exporter.outputFileType = .m4a
            exporter.shouldOptimizeForNetworkUse = false
            exporter.timeRange = CMTimeRange(start: CMTime(seconds: start / 1000, preferredTimescale: 1_000_000),
                                            duration: CMTime(seconds: (end - start) / 1000, preferredTimescale: 1_000_000))
            self.lock.lock(); op.exporter = exporter; self.lock.unlock()
            try self.checkCancellation(op)
            exporter.exportAsynchronously {
              self.worker.async {
                do {
                  try self.checkCancellation(op)
                  guard exporter.status == .completed else {
                    throw exporter.error ?? self.failure("The audio clip could not be saved.")
                  }
                  let inspected = try self.inspectAudio(output) { self.isCancelled(op) }
                  let duration = inspected["durationMs"] as? Double ?? 0
                  guard abs(duration - (end - start)) <= Self.toleranceMs else {
                    throw self.failure("The clip duration could not be verified. The original episode was kept.")
                  }
                  try self.checkCancellation(op)
                  var result = inspected
                  result["uri"] = output.absoluteString
                  result["startMs"] = start
                  result["endMs"] = end
                  self.finish(op, result: result, error: nil)
                } catch { self.finish(op, result: nil, error: error) }
              }
            }
          } catch { self.finish(op, result: nil, error: error) }
        }
      } catch { promise.reject("ERR_PIN_CLIP", error.localizedDescription) }
    }
    AsyncFunction("inspect") { (options: [String: Any], promise: Promise) in
      do {
        let file = try self.privateFile(options["uri"] as? String)
        self.worker.async {
          do { promise.resolve(try self.inspectAudio(file) { self.isDestroyed() }) }
          catch { promise.reject("ERR_PIN_CLIP_VERIFY", error.localizedDescription) }
        }
      } catch { promise.reject("ERR_PIN_CLIP_VERIFY", error.localizedDescription) }
    }
    AsyncFunction("cancel") { (operationId: String) in
      self.lock.lock()
      let op = self.current
      if op?.id == operationId { op?.cancelled = true }
      let exporter = op?.id == operationId ? op?.exporter : nil
      self.lock.unlock()
      exporter?.cancelExport()
    }
    OnDestroy {
      self.lock.lock()
      self.destroyed = true
      self.current?.cancelled = true
      let exporter = self.current?.exporter
      self.lock.unlock()
      exporter?.cancelExport()
    }
  }

  private func failure(_ text: String) -> NSError {
    NSError(domain: "PodStackerClips", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
  }

  private func isDestroyed() -> Bool {
    lock.lock(); defer { lock.unlock() }; return destroyed
  }

  private func isCancelled(_ op: ClipOperation) -> Bool {
    lock.lock(); defer { lock.unlock() }; return op.cancelled || destroyed
  }

  private func checkCancellation(_ op: ClipOperation) throws {
    if isCancelled(op) { throw failure("Clip saving was cancelled.") }
  }

  private func privateFile(_ raw: String?) throws -> URL {
    guard let raw, let url = URL(string: raw), url.isFileURL else {
      throw failure("Only downloaded, local audio can be converted.")
    }
    let resolved = url.standardizedFileURL.resolvingSymlinksInPath()
    // App sandbox only. Never permit source/destination paths in another application's files.
    let roots = [NSHomeDirectory() + "/Documents/", NSHomeDirectory() + "/Library/", NSTemporaryDirectory()]
    guard roots.contains(where: { resolved.path.hasPrefix(URL(fileURLWithPath: $0).resolvingSymlinksInPath().path + "/") }) else {
      throw failure("Audio must be in PodStacker's private storage.")
    }
    return resolved
  }

  private func finish(_ op: ClipOperation, result: [String: Any]?, error: Error?) {
    lock.lock()
    guard !op.settled else { lock.unlock(); return }
    op.settled = true
    if current === op { current = nil }
    let cancelled = op.cancelled || destroyed
    lock.unlock()
    if let error {
      try? FileManager.default.removeItem(at: op.output) // New destination only, never original audio.
      op.promise.reject(cancelled ? "ERR_PIN_CLIP_CANCELLED" : "ERR_PIN_CLIP", error.localizedDescription)
    } else if cancelled {
      try? FileManager.default.removeItem(at: op.output)
      op.promise.reject("ERR_PIN_CLIP_CANCELLED", "Clip saving was cancelled.")
    } else { op.promise.resolve(result) }
  }

  /// Read every PCM buffer, discarding each immediately. A readable header alone is insufficient.
  private func inspectAudio(_ url: URL, cancelled: () -> Bool) throws -> [String: Any] {
    let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
    let bytes = (attributes[.size] as? NSNumber)?.doubleValue ?? 0
    guard bytes > 0 else { throw failure("The saved clip is missing or empty.") }
    let asset = AVURLAsset(url: url)
    guard let track = asset.tracks(withMediaType: .audio).first else { throw failure("No audio track was found.") }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsNonInterleaved: false])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw failure("This audio format cannot be verified.") }
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? failure("The clip could not be decoded.") }
    var decodedMs = 0.0
    var samples: Int64 = 0
    let deadline = Date().addingTimeInterval(300)
    while reader.status == .reading {
      if cancelled() || Date() > deadline {
        reader.cancelReading()
        throw failure(cancelled() ? "Clip verification was cancelled." : "Audio verification timed out.")
      }
      let consumed = try autoreleasepool { () throws -> Bool in
        guard let buffer = output.copyNextSampleBuffer() else { return false }
        guard let format = CMSampleBufferGetFormatDescription(buffer),
              let description = CMAudioFormatDescriptionGetStreamBasicDescription(format),
              description.pointee.mSampleRate > 0 else { throw failure("Invalid decoded audio metadata.") }
        let count = CMSampleBufferGetNumSamples(buffer)
        decodedMs += Double(count) * 1000 / description.pointee.mSampleRate
        samples += Int64(count)
        CMSampleBufferInvalidate(buffer)
        return true
      }
      if !consumed { break }
    }
    guard reader.status == .completed, samples > 0, decodedMs.isFinite, decodedMs > 0 else {
      throw reader.error ?? failure("The saved audio did not decode completely.")
    }
    let containerMs = CMTimeGetSeconds(asset.duration) * 1000
    guard containerMs.isFinite, abs(containerMs - decodedMs) <= Self.toleranceMs else {
      throw failure("Audio duration verification failed.")
    }
    return ["durationMs": decodedMs, "sizeBytes": bytes, "decodable": true]
  }
}
