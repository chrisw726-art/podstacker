const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const moduleRoot = path.join(root, 'modules/podstacker-clips');

test('native clips autolink for Android and Apple without an npm or playback-engine replacement', () => {
  const cli = path.join(root, 'node_modules/expo-modules-autolinking/bin/expo-modules-autolinking');
  for (const platform of ['android', 'apple']) {
    const result = JSON.parse(execFileSync(process.execPath, [cli, 'resolve', '--platform', platform, '--json'], { cwd: root, encoding: 'utf8' }));
    const linked = result.modules.find(item => item.packageName === 'podstacker-clips');
    assert.ok(linked, `${platform}: local module must be linked into the real app`);
    if (platform === 'android') assert.deepEqual(linked.projects[0].modules, ['expo.modules.podstackerclips.PodStackerClipsModule']);
    else {
      assert.deepEqual(linked.modules, ['PodStackerClipsModule']);
      assert.equal(linked.pods[0].podName, 'PodStackerClips');
    }
  }
});

test('processing library version matches the existing Media3 player and requests no recording permission', () => {
  const playback = fs.readFileSync(path.join(root, 'node_modules/expo-audio/android/build.gradle'), 'utf8');
  const processing = fs.readFileSync(path.join(moduleRoot, 'android/build.gradle'), 'utf8');
  const playerVersion = playback.match(/androidxMedia3Version\s*=\s*"([^"]+)"/)[1];
  const processingVersion = processing.match(/androidx\.media3:media3-transformer:([^']+)/)[1];
  assert.equal(processingVersion, playerVersion, 'Google requires all Media3 modules to have one matching version');
  const manifest = fs.readFileSync(path.join(moduleRoot, 'android/src/main/AndroidManifest.xml'), 'utf8');
  assert.doesNotMatch(manifest, /uses-permission|service|activity/);
  const ios = fs.readFileSync(path.join(moduleRoot, 'ios/PodStackerClipsModule.swift'), 'utf8');
  const android = fs.readFileSync(path.join(moduleRoot, 'android/src/main/java/expo/modules/podstackerclips/PodStackerClipsModule.kt'), 'utf8');
  // Keep file processing from becoming another audio-focus/session authority.
  assert.doesNotMatch(android, /AudioManager|AudioTrack\(|AudioRecord\(|MediaSession\.Builder|requestAudioFocus/);
  assert.doesNotMatch(ios, /AVAudioSession\.sharedInstance|AVPlayer\(|AVAudioRecorder\(/);
});
