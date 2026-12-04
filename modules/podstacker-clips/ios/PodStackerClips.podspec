Pod::Spec.new do |s|
  s.name = 'PodStackerClips'
  s.version = '1.0.0'
  s.summary = 'Offline audio clip extraction for PodStacker'
  s.description = 'Private native file processing, without microphone access or an independent player.'
  s.license = { :type => 'Proprietary' }
  s.author = { 'PodStacker' => '' }
  s.homepage = 'https://bywojo.com'
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'AVFoundation', 'CoreMedia', 'AudioToolbox'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
