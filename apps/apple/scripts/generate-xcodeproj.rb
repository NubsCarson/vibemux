#!/usr/bin/env ruby
# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'xcodeproj'

APPLE_DIR = File.expand_path('..', __dir__)
PROJ_PATH = File.join(APPLE_DIR, 'Vibemux.xcodeproj')
ASSETS_DIR = File.join(APPLE_DIR, 'Resources', 'Assets.xcassets')
APPICON_DIR = File.join(ASSETS_DIR, 'AppIcon.appiconset')

# 1. Generate clean native 1024x1024 AppIcon asset catalog for both iOS 26 & macOS 26
FileUtils.mkdir_p(APPICON_DIR)
File.write(
  File.join(ASSETS_DIR, 'Contents.json'),
  JSON.pretty_generate({ info: { author: 'xcode', version: 1 } }) + "\n"
)

icon_png = File.join(APPICON_DIR, 'AppIcon-1024.png')
swift_icon_script = <<~SWIFT
  import AppKit
  import CoreGraphics
  import Foundation

  let outPath = CommandLine.arguments[1]
  let px = 1024
  let size = CGFloat(px)
  guard let rep = NSBitmapImageRep(
      bitmapDataPlanes: nil,
      pixelsWide: px,
      pixelsHigh: px,
      bitsPerSample: 8,
      samplesPerPixel: 4,
      hasAlpha: true,
      isPlanar: false,
      colorSpaceName: .deviceRGB,
      bytesPerRow: 0,
      bitsPerPixel: 0
  ) else { exit(1) }

  NSGraphicsContext.saveGraphicsState()
  guard let ctx = NSGraphicsContext(bitmapImageRep: rep) else { exit(1) }
  NSGraphicsContext.current = ctx
  let cg = ctx.cgContext

  let rect = CGRect(x: 0, y: 0, width: size, height: size)
  let colorSpace = CGColorSpaceCreateDeviceRGB()

  // Deep obsidian glass gradient backdrop
  let bgColors = [
      CGColor(red: 0.10, green: 0.125, blue: 0.175, alpha: 1.0),
      CGColor(red: 0.04, green: 0.048, blue: 0.068, alpha: 1.0),
  ] as CFArray
  if let grad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 1.0]) {
      cg.drawLinearGradient(
          grad,
          start: CGPoint(x: rect.midX, y: rect.maxY),
          end: CGPoint(x: rect.midX, y: rect.minY),
          options: []
      )
  }

  // Subtle emerald + cyan studio luminance
  let glowColors = [
      CGColor(red: 0.20, green: 0.78, blue: 0.66, alpha: 0.28),
      CGColor(red: 0.20, green: 0.78, blue: 0.66, alpha: 0.0),
  ] as CFArray
  if let radial = CGGradient(colorsSpace: colorSpace, colors: glowColors, locations: [0.0, 1.0]) {
      cg.drawRadialGradient(
          radial,
          startCenter: CGPoint(x: size * 0.30, y: size * 0.72),
          startRadius: 0,
          endCenter: CGPoint(x: size * 0.30, y: size * 0.72),
          endRadius: size * 0.68,
          options: []
      )
  }

  // Terminal chevron ">"
  cg.setLineCap(.round)
  cg.setLineJoin(.round)
  cg.setLineWidth(size * 0.072)
  cg.setStrokeColor(CGColor(red: 0.30, green: 0.88, blue: 0.66, alpha: 1.0))

  let cx = size * 0.26
  let cy = size * 0.52
  let armW = size * 0.20
  let armH = size * 0.165
  cg.move(to: CGPoint(x: cx, y: cy + armH))
  cg.addLine(to: CGPoint(x: cx + armW, y: cy))
  cg.addLine(to: CGPoint(x: cx, y: cy - armH))
  cg.strokePath()

  // Cursor "_"
  cg.setStrokeColor(CGColor(red: 0.90, green: 0.93, blue: 0.98, alpha: 0.94))
  let ux = size * 0.54
  let uy = cy - armH
  cg.move(to: CGPoint(x: ux, y: uy))
  cg.addLine(to: CGPoint(x: ux + size * 0.20, y: uy))
  cg.strokePath()

  NSGraphicsContext.restoreGraphicsState()
  guard let data = rep.representation(using: .png, properties: [:]) else { exit(1) }
  try data.write(to: URL(fileURLWithPath: outPath))
SWIFT

unless File.exist?(icon_png)
  IO.popen(['swift', '-', icon_png], 'w') { |io| io.write(swift_icon_script) }
  raise 'Failed to render AppIcon-1024.png' unless $?.success?
end

File.write(
  File.join(APPICON_DIR, 'Contents.json'),
  JSON.pretty_generate({
    images: [
      { filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
      { filename: 'AppIcon-1024.png', idiom: 'mac', scale: '2x', size: '512x512' },
    ],
    info: { author: 'xcode', version: 1 },
  }) + "\n"
)

# 2. Generate clean Vibemux.xcodeproj referencing local Package.swift (VibemuxKit)
FileUtils.rm_rf(PROJ_PATH)
project = Xcodeproj::Project.new(PROJ_PATH)
project.root_object.attributes['LastUpgradeCheck'] = '2600'

# Local Swift Package reference pointing at apps/apple/Package.swift
pkg_ref = project.new(Xcodeproj::Project::Object::XCLocalSwiftPackageReference)
pkg_ref.relative_path = '.'
project.root_object.package_references << pkg_ref

# Groups
sources_group = project.main_group.new_group('Sources', 'Sources')
mac_group = sources_group.new_group('VibemuxMac', 'VibemuxMac')
ios_group = sources_group.new_group('VibemuxIOS', 'VibemuxIOS')
live_activity_group = sources_group.new_group('VibemuxLiveActivity', 'VibemuxLiveActivity')
config_group = project.main_group.new_group('Config', 'Config')
resources_group = project.main_group.new_group('Resources', 'Resources')

mac_app_file = mac_group.new_file('VibemuxMacApp.swift')
ios_app_file = ios_group.new_file('VibemuxIOSApp.swift')
live_activity_file = live_activity_group.new_file('VibemuxLiveActivityBundle.swift')
config_group.new_file('VibemuxMac-Info.plist')
config_group.new_file('VibemuxIOS-Info.plist')
config_group.new_file('VibemuxLiveActivity-Info.plist')
config_group.new_file('VibemuxMac.entitlements')
config_group.new_file('VibemuxMacSharedKeychain.entitlements.template')
config_group.new_file('VibemuxSharedKeychain.entitlements.template')
config_group.new_file('Signing.xcconfig.template')
assets_ref = resources_group.new_file('Assets.xcassets')

def attach_package_product(project, target, pkg_ref, product_name)
  dep = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
  dep.package = pkg_ref
  dep.product_name = product_name
  target.package_product_dependencies << dep

  build_file = project.new(Xcodeproj::Project::Object::PBXBuildFile)
  build_file.product_ref = dep
  target.frameworks_build_phase.files << build_file
end

def normalize_keychain_access_group(raw_group, dev_team)
  group = raw_group.to_s.strip
  loop do
    prev = group
    group = group.delete_prefix('$(AppIdentifierPrefix)').strip
    group = group.delete_prefix("#{dev_team}.").strip unless dev_team.empty?
    group = group.delete_prefix('.').strip
    break if group == prev
  end
  group.empty? ? 'dev.vibemux.shared' : group
end

dev_team = ENV.fetch('VIBEMUX_DEVELOPMENT_TEAM', '').strip
keychain_access_group = normalize_keychain_access_group(
  ENV.fetch('VIBEMUX_KEYCHAIN_ACCESS_GROUP', ''),
  dev_team
)
mac_bundle_id = ENV.fetch('VIBEMUX_BUNDLE_ID', 'dev.vibemux.mac').strip
mac_bundle_id = 'dev.vibemux.mac' if mac_bundle_id.empty?
ios_bundle_id = ENV.fetch('VIBEMUX_IOS_BUNDLE_ID', 'dev.vibemux.ios').strip
ios_bundle_id = 'dev.vibemux.ios' if ios_bundle_id.empty?
use_shared_keychain = !dev_team.empty?

common_settings = {
  'SWIFT_VERSION' => '6.0',
  'MARKETING_VERSION' => '0.1.0',
  'CURRENT_PROJECT_VERSION' => '1',
  'DEVELOPMENT_TEAM' => dev_team,
  'CODE_SIGN_STYLE' => 'Automatic',
  'GENERATE_INFOPLIST_FILE' => 'YES',
  'INFOPLIST_KEY_CFBundleDisplayName' => 'Vibemux',
  'ASSETCATALOG_COMPILER_APPICON_NAME' => 'AppIcon',
  'ENABLE_PREVIEWS' => 'YES',
  'SWIFT_STRICT_CONCURRENCY' => 'complete',
  'VIBEMUX_KEYCHAIN_ACCESS_GROUP' => keychain_access_group,
}

ghostty_xcframework_path = File.join(APPLE_DIR, 'Frameworks', 'GhosttyKit.xcframework')
has_ghosttykit = File.exist?(ghostty_xcframework_path)
has_ghosttykit_macos = has_ghosttykit && Dir.glob(File.join(ghostty_xcframework_path, 'macos-*')).any?
has_ghosttykit_ios = has_ghosttykit && Dir.glob(File.join(ghostty_xcframework_path, 'ios-*')).any?
ghostty_ref = nil
if has_ghosttykit
  frameworks_group = project.main_group.new_group('Frameworks', 'Frameworks')
  ghostty_ref = frameworks_group.new_file('GhosttyKit.xcframework')
end

def attach_optional_ghosttykit(target, ghostty_ref, ghostty_xcframework_path)
  return unless ghostty_ref

  is_static_xcframework = Dir.glob(File.join(ghostty_xcframework_path, '**', '*.a')).any?
  target.frameworks_build_phase.add_file_reference(ghostty_ref, true)
  unless is_static_xcframework
    embed_frameworks_phase = target.copy_files_build_phases.find { |p| p.name == 'Embed Frameworks' } ||
                             target.new_copy_files_build_phase('Embed Frameworks')
    embed_frameworks_phase.dst_subfolder_spec = '10' # Frameworks
    embed_file = embed_frameworks_phase.add_file_reference(ghostty_ref, true)
    embed_file.settings = { 'ATTRIBUTES' => ['CodeSignOnCopy', 'RemoveHeadersOnCopy'] }
  end

  target.build_configurations.each do |cfg|
    search_paths = Array(cfg.build_settings['FRAMEWORK_SEARCH_PATHS'])
    search_paths = ['$(inherited)'] if search_paths.empty?
    unless search_paths.include?('$(PROJECT_DIR)/Frameworks')
      search_paths << '$(PROJECT_DIR)/Frameworks'
    end
    cfg.build_settings['FRAMEWORK_SEARCH_PATHS'] = search_paths
    if is_static_xcframework
      other_ldflags = Array(cfg.build_settings['OTHER_LDFLAGS'])
      other_ldflags = ['$(inherited)'] if other_ldflags.empty?
      other_ldflags << '-lc++' unless other_ldflags.include?('-lc++')
      cfg.build_settings['OTHER_LDFLAGS'] = other_ldflags
    end
  end
end

# Target 1: VibemuxMac (macOS 26 Liquid Glass)
mac_target = project.new_target(:application, 'VibemuxMac', :osx, '26.0')
mac_target.add_file_references([mac_app_file])
mac_target.resources_build_phase.add_file_reference(assets_ref)
attach_package_product(project, mac_target, pkg_ref, 'VibemuxKit')

mac_target.build_configurations.each do |cfg|
  cfg.build_settings.merge!(common_settings)
  cfg.build_settings.merge!(
    'PRODUCT_NAME' => 'Vibemux',
    'VIBEMUX_BUNDLE_ID' => mac_bundle_id,
    'PRODUCT_BUNDLE_IDENTIFIER' => '$(VIBEMUX_BUNDLE_ID)',
    'INFOPLIST_FILE' => 'Config/VibemuxMac-Info.plist',
    'VIBEMUX_MAC_ENTITLEMENTS' => use_shared_keychain ? 'Config/VibemuxMacSharedKeychain.entitlements.template' : 'Config/VibemuxMac.entitlements',
    'CODE_SIGN_ENTITLEMENTS' => '$(VIBEMUX_MAC_ENTITLEMENTS)',
    'MACOSX_DEPLOYMENT_TARGET' => '26.0',
    'SUPPORTED_PLATFORMS' => 'macosx',
    'COMBINE_HIDPI_IMAGES' => 'YES',
    'ENABLE_HARDENED_RUNTIME' => 'YES'
  )
end
attach_optional_ghosttykit(mac_target, has_ghosttykit_macos ? ghostty_ref : nil, ghostty_xcframework_path)

# Target 2: VibemuxLiveActivity (iOS 26 Dynamic Island & Lock Screen Live Activity Widget Extension)
# Intentionally never attaches shared keychain entitlements.
live_activity_target = project.new_target(:app_extension, 'VibemuxLiveActivity', :ios, '26.0')
live_activity_target.add_file_references([live_activity_file])
attach_package_product(project, live_activity_target, pkg_ref, 'VibemuxLiveActivityKit')

live_activity_target.build_configurations.each do |cfg|
  cfg.build_settings.merge!(common_settings)
  cfg.build_settings.delete('ASSETCATALOG_COMPILER_APPICON_NAME')
  cfg.build_settings.delete('VIBEMUX_KEYCHAIN_ACCESS_GROUP')
  cfg.build_settings.merge!(
    'PRODUCT_NAME' => 'VibemuxLiveActivity',
    'VIBEMUX_IOS_BUNDLE_ID' => ios_bundle_id,
    'PRODUCT_BUNDLE_IDENTIFIER' => '$(VIBEMUX_IOS_BUNDLE_ID).LiveActivity',
    'INFOPLIST_FILE' => 'Config/VibemuxLiveActivity-Info.plist',
    'INFOPLIST_KEY_CFBundleDisplayName' => 'Vibemux Live Activity',
    'IPHONEOS_DEPLOYMENT_TARGET' => '26.0',
    'SDKROOT' => 'iphoneos',
    'SUPPORTED_PLATFORMS' => 'iphoneos iphonesimulator',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'SUPPORTS_MACCATALYST' => 'NO',
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'SKIP_INSTALL' => 'YES',
    'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  )
end

# Target 3: VibemuxIOS (iOS 26 Liquid Glass Companion for iPhone & Simulator)
ios_target = project.new_target(:application, 'VibemuxIOS', :ios, '26.0')
ios_target.add_file_references([ios_app_file])
ios_target.resources_build_phase.add_file_reference(assets_ref)
attach_package_product(project, ios_target, pkg_ref, 'VibemuxKit')

# Embed VibemuxLiveActivity.appex into VibemuxIOS PlugIns
ios_target.add_dependency(live_activity_target)
embed_phase = ios_target.new_copy_files_build_phase('Embed Foundation Extensions')
embed_phase.dst_subfolder_spec = '13' # PlugIns
embed_build_file = embed_phase.add_file_reference(live_activity_target.product_reference)
embed_build_file.settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }

ios_target.build_configurations.each do |cfg|
  cfg.build_settings.merge!(common_settings)
  cfg.build_settings.merge!(
    'PRODUCT_NAME' => 'Vibemux',
    'VIBEMUX_IOS_BUNDLE_ID' => ios_bundle_id,
    'PRODUCT_BUNDLE_IDENTIFIER' => '$(VIBEMUX_IOS_BUNDLE_ID)',
    'INFOPLIST_FILE' => 'Config/VibemuxIOS-Info.plist',
    'INFOPLIST_KEY_UILaunchScreen_Generation' => 'YES',
    'VIBEMUX_IOS_ENTITLEMENTS' => use_shared_keychain ? 'Config/VibemuxSharedKeychain.entitlements.template' : '',
    'CODE_SIGN_ENTITLEMENTS' => '$(VIBEMUX_IOS_ENTITLEMENTS)',
    'IPHONEOS_DEPLOYMENT_TARGET' => '26.0',
    'SDKROOT' => 'iphoneos',
    'SUPPORTED_PLATFORMS' => 'iphoneos iphonesimulator',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'SUPPORTS_MACCATALYST' => 'NO',
    'ALWAYS_EMBED_SWIFT_STANDARD_LIBRARIES' => 'YES'
  )
end
attach_optional_ghosttykit(ios_target, has_ghosttykit_ios ? ghostty_ref : nil, ghostty_xcframework_path)

# Project-level settings
project.build_configurations.each do |cfg|
  cfg.build_settings['SWIFT_VERSION'] = '6.0'
end

project.save

# 3. Create shared Xcode schemes so xcodebuild -scheme VibemuxIOS / VibemuxMac work immediately
[mac_target, ios_target].each do |target|
  scheme = Xcodeproj::XCScheme.new
  scheme.add_build_target(target)
  if target == ios_target
    scheme.add_build_target(live_activity_target)
  end
  scheme.set_launch_target(target)
  scheme.save_as(PROJ_PATH, target.name, true)
end

puts "==> Generated #{PROJ_PATH} with targets: VibemuxMac, VibemuxIOS, VibemuxLiveActivity"
