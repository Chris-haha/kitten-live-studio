import Cocoa
import WebKit

class AppDelegate: NSObject, NSApplicationDelegate {
  var window: NSWindow!
  var webView: WKWebView!
  var activityToken: NSObjectProtocol?

  func applicationDidFinishLaunching(_ notification: Notification) {
    // Prevent macOS App Nap from throttling background video playback
    activityToken = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical],
      reason: "Live stream video playback must never throttle in background"
    )

    let config = WKWebViewConfiguration()
    config.mediaTypesRequiringUserActionForPlayback = []
    config.allowsAirPlayForMediaPlayback = false

    let rect = NSRect(x: 40, y: 80, width: 540, height: 960)
    window = NSWindow(
      contentRect: rect,
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    window.title = "小红书AI无边框播放器"
    window.isOpaque = true
    window.backgroundColor = .black
    window.hasShadow = false
    window.isMovableByWindowBackground = true
    window.hidesOnDeactivate = false
    window.canHide = false
    window.level = .normal

    webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 540, height: 960), configuration: config)
    webView.autoresizingMask = [.width, .height]
    window.contentView = webView

    let urlStr = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "http://127.0.0.1:3000/"
    if let url = URL(string: urlStr) {
      webView.load(URLRequest(url: url))
    }

    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
