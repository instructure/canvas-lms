import Cocoa
import WebKit

final class MainWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let webView: WKWebView
    private let stack: ServiceStack
    private let boundsFile: String
    private var lastAutoLogin = Date.distantPast
    private var pendingScreenshotDone = false
    private let logFn: (String) -> Void

    init(stack: ServiceStack, logFn: @escaping (String) -> Void) {
        self.stack = stack
        self.logFn = logFn
        self.boundsFile = (stack.home as NSString).appendingPathComponent("window.json")

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        self.webView = WKWebView(frame: .zero, configuration: config)
        self.webView.allowsBackForwardNavigationGestures = true
        if #available(macOS 13.3, *) {
            self.webView.isInspectable = true
        }

        let frame = MainWindowController.loadFrame(from: boundsFile)
        let window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "OpenLMS"
        window.minSize = NSSize(width: 900, height: 600)
        window.isReleasedWhenClosed = false
        window.contentView = webView
        if frame.origin == .zero { window.center() }

        super.init(window: window)
        window.delegate = self
        webView.navigationDelegate = self
        webView.uiDelegate = self
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) not supported") }

    private static func loadFrame(from path: String) -> NSRect {
        if let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
           let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Double],
           let w = dict["width"], let h = dict["height"], w >= 900, h >= 600 {
            let x = dict["x"] ?? 0
            let y = dict["y"] ?? 0
            return NSRect(x: x, y: y, width: w, height: h)
        }
        return NSRect(x: 0, y: 0, width: 1360, height: 900)
    }

    func saveBounds() {
        guard let f = window?.frame else { return }
        let dict: [String: Double] = [
            "x": Double(f.origin.x),
            "y": Double(f.origin.y),
            "width": Double(f.size.width),
            "height": Double(f.size.height),
        ]
        if let data = try? JSONSerialization.data(withJSONObject: dict) {
            try? data.write(to: URL(fileURLWithPath: boundsFile))
        }
    }

    func windowWillClose(_ notification: Notification) {
        saveBounds()
    }

    func loadURL(_ url: URL) {
        var req = URLRequest(url: url)
        req.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        webView.load(req)
    }

    private func isLocal(_ url: URL?) -> Bool {
        guard let url = url, let base = URL(string: stack.baseUrl) else { return false }
        return url.scheme == base.scheme && url.host == base.host && url.port == base.port
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" || isLocal(url) {
            if navigationAction.shouldPerformDownload {
                decisionHandler(.download)
            } else {
                decisionHandler(.allow)
            }
            return
        }
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disp = http.value(forHTTPHeaderField: "Content-Disposition"),
           disp.lowercased().contains("attachment") {
            decisionHandler(.download)
            return
        }
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url else { return }
        if isLocal(url) && url.path.hasPrefix("/login") && !url.path.hasPrefix("/login/session_token") {
            if Date().timeIntervalSince(lastAutoLogin) > 5.0 {
                lastAutoLogin = Date()
                DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                    guard let self = self else { return }
                    if let sessionUrl = try? self.stack.sessionUrl() {
                        DispatchQueue.main.async { self.loadURL(sessionUrl) }
                    }
                }
                return
            }
        }

        // Smoke-test screenshot hook: OPENLMS_SCREENSHOT=/path/shot.png [OPENLMS_SCREENSHOT_PATH=/courses]
        if let shotPath = ProcessInfo.processInfo.environment["OPENLMS_SCREENSHOT"],
           !shotPath.isEmpty, !pendingScreenshotDone, isLocal(url), !url.path.hasPrefix("/login") {
            if let extraPath = ProcessInfo.processInfo.environment["OPENLMS_SCREENSHOT_PATH"],
               !extraPath.isEmpty, url.path != extraPath {
                if let target = URL(string: "\(stack.baseUrl)\(extraPath)") {
                    loadURL(target)
                }
                return
            }
            pendingScreenshotDone = true
            let delayMs = Double(ProcessInfo.processInfo.environment["OPENLMS_SCREENSHOT_DELAY"] ?? "3500") ?? 3500
            DispatchQueue.main.asyncAfter(deadline: .now() + delayMs / 1000.0) { [weak self] in
                guard let self = self else { return }
                let snapConfig = WKSnapshotConfiguration()
                self.webView.takeSnapshot(with: snapConfig) { image, err in
                    if let img = image,
                       let tiff = img.tiffRepresentation,
                       let rep = NSBitmapImageRep(data: tiff),
                       let png = rep.representation(using: .png, properties: [:]) {
                        try? png.write(to: URL(fileURLWithPath: shotPath))
                        self.logFn("screenshot saved to \(shotPath) (\(self.webView.url?.absoluteString ?? ""))")
                    } else {
                        self.logFn("screenshot failed: \(err?.localizedDescription ?? "unknown")")
                    }
                    NSApp.terminate(nil)
                }
            }
        }
    }

    // MARK: - WKDownloadDelegate

    func download(_ download: WKDownload,
                  decideDestinationUsing response: URLResponse,
                  suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Downloads")
        var dest = downloadsDir.appendingPathComponent(suggestedFilename)
        let ext = dest.pathExtension
        let stem = dest.deletingPathExtension().lastPathComponent
        var n = 2
        while FileManager.default.fileExists(atPath: dest.path) {
            let name = ext.isEmpty ? "\(stem) (\(n))" : "\(stem) (\(n)).\(ext)"
            dest = downloadsDir.appendingPathComponent(name)
            n += 1
        }
        completionHandler(dest)
    }

    // MARK: - WKUIDelegate

    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if isLocal(url) {
                webView.load(navigationAction.request)
            } else {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView,
                 runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { resp in
            completionHandler(resp == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = "OpenLMS"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "OpenLMS"
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView,
                 runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = "OpenLMS"
        alert.informativeText = prompt
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        if alert.runModal() == .alertFirstButtonReturn {
            completionHandler(input.stringValue)
        } else {
            completionHandler(nil)
        }
    }
}
