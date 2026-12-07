import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var stack: ServiceStack?
    private var splash: SplashWindow?
    private var mainController: MainWindowController?
    private var logFilePath: String?
    private var shuttingDown = false

    private func resolveRepo() -> String {
        if let envRepo = ProcessInfo.processInfo.environment["OPENLMS_REPO"], !envRepo.isEmpty {
            return envRepo
        }
        if let plistRepo = Bundle.main.object(forInfoDictionaryKey: "OpenLMSRepo") as? String, !plistRepo.isEmpty {
            return plistRepo
        }
        // Fallback when running binary from desktop/dist/
        let exeDir = (Bundle.main.executablePath as NSString?)?.deletingLastPathComponent ?? FileManager.default.currentDirectoryPath
        return ((exeDir as NSString).appendingPathComponent("../..") as NSString).standardizingPath
    }

    func log(_ message: String) {
        let formatter = ISO8601DateFormatter()
        let line = "[\(formatter.string(from: Date()))] \(message)\n"
        if let data = line.data(using: .utf8) {
            FileHandle.standardOutput.write(data)
            if let path = logFilePath {
                if !FileManager.default.fileExists(atPath: path) {
                    FileManager.default.createFile(atPath: path, contents: nil)
                }
                if let h = FileHandle(forWritingAtPath: path) {
                    h.seekToEndOfFile()
                    h.write(data)
                    try? h.close()
                }
            }
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Single-instance check (skip during automated OPENLMS_SCREENSHOT smoke tests)
        let isSmokeTest = !(ProcessInfo.processInfo.environment["OPENLMS_SCREENSHOT"] ?? "").isEmpty
        if !isSmokeTest, let bundleId = Bundle.main.bundleIdentifier {
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
                .filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
            if let first = others.first {
                first.activate(options: [.activateAllWindows])
                NSApp.terminate(nil)
                return
            }
        }

        NSApp.setActivationPolicy(.regular)
        buildMenu()

        let splashWin = SplashWindow()
        self.splash = splashWin
        splashWin.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        let repo = resolveRepo()
        do {
            let s = try ServiceStack(repo: repo) { [weak self] msg, isErr in
                self?.log("status: \(msg)")
                self?.splash?.setStatus(msg, isError: isErr)
            }
            self.stack = s
            self.logFilePath = (s.logDir as NSString).appendingPathComponent("desktop.log")
            let ver = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.2.0"
            log("OpenLMS \(ver) (native WebKit) starting; repo=\(repo)")
        } catch {
            showFatalError("Could not read the OpenLMS environment in \(repo):\n\(error.localizedDescription)")
            return
        }

        boot()
    }

    private func boot() {
        guard let stack = stack else { return }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                if !stack.isSetUp() {
                    var shouldSetup = false
                    DispatchQueue.main.sync {
                        let alert = NSAlert()
                        alert.messageText = "Set up OpenLMS"
                        alert.informativeText = "OpenLMS needs a one-time setup: it installs Homebrew packages, Ruby gems and Node packages, creates your local database and compiles the web app."
                        alert.addButton(withTitle: "Set Up Now")
                        alert.addButton(withTitle: "Quit")
                        shouldSetup = (alert.runModal() == .alertFirstButtonReturn)
                    }
                    if !shouldSetup {
                        DispatchQueue.main.async { NSApp.terminate(nil) }
                        return
                    }
                    self.splash?.setStatus("Setting up (first launch only)…")
                    try stack.runSetup { line in
                        self.splash?.setStatus(line, isDetail: true)
                    }
                }

                try stack.start()
                self.splash?.setStatus("Signing you in…")
                self.log("status: Signing you in…")
                let url = try stack.sessionUrl()

                DispatchQueue.main.async {
                    self.openMainWindow(url: url)
                }
            } catch {
                self.log("boot failed: \(error.localizedDescription)")
                self.splash?.setStatus(error.localizedDescription, isError: true)
                DispatchQueue.main.async {
                    let alert = NSAlert()
                    alert.alertStyle = .critical
                    alert.messageText = "OpenLMS could not start"
                    alert.informativeText = "\(error.localizedDescription)\n\nLogs: \(stack.logDir)"
                    alert.addButton(withTitle: "Open Logs")
                    alert.addButton(withTitle: "Quit")
                    if alert.runModal() == .alertFirstButtonReturn {
                        NSWorkspace.shared.open(URL(fileURLWithPath: stack.logDir))
                    }
                    NSApp.terminate(nil)
                }
            }
        }
    }

    private func openMainWindow(url: URL) {
        guard let stack = stack else { return }
        let ctrl = mainController ?? MainWindowController(stack: stack, logFn: { [weak self] m in self?.log(m) })
        self.mainController = ctrl
        ctrl.loadURL(url)
        ctrl.showWindow(nil)
        ctrl.window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        splash?.close()
        splash = nil
    }

    private func showFatalError(_ detail: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = "OpenLMS"
        alert.informativeText = detail
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // Keep services alive when the window is closed, like other Mac apps; clicking Dock reopens.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if let win = mainController?.window {
            win.makeKeyAndOrderFront(nil)
            return true
        }
        if let stack = stack, splash == nil {
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                if let url = try? stack.sessionUrl() {
                    DispatchQueue.main.async { self?.openMainWindow(url: url) }
                }
            }
        }
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if shuttingDown { return .terminateNow }
        shuttingDown = true
        mainController?.saveBounds()
        guard let stack = stack else { return .terminateNow }
        DispatchQueue.global(qos: .userInitiated).async {
            stack.stop()
            DispatchQueue.main.async {
                NSApp.reply(toApplicationShouldTerminate: true)
            }
        }
        return .terminateLater
    }

    // MARK: - Native Menu Bar

    private func buildMenu() {
        let mainMenu = NSMenu()

        // OpenLMS menu
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "OpenLMS")
        appMenu.addItem(withTitle: "About OpenLMS", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Open Data Folder", action: #selector(openDataFolder), keyEquivalent: "")
        appMenu.addItem(withTitle: "Open Logs", action: #selector(openLogs), keyEquivalent: "")
        appMenu.addItem(withTitle: "Restart Canvas", action: #selector(restartCanvas), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide OpenLMS", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit OpenLMS", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        // Edit menu
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        // View menu
        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        let dashItem = viewMenu.addItem(withTitle: "Dashboard", action: #selector(goDashboard), keyEquivalent: "H")
        dashItem.keyEquivalentModifierMask = [.command, .shift]
        let calItem = viewMenu.addItem(withTitle: "Calendar", action: #selector(goCalendar), keyEquivalent: "C")
        calItem.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Actual Size", action: #selector(zoomReset), keyEquivalent: "0")
        viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        viewItem.submenu = viewMenu
        mainMenu.addItem(viewItem)

        // Go menu
        let goItem = NSMenuItem()
        let goMenu = NSMenu(title: "Go")
        goMenu.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[")
        goMenu.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]")
        goItem.submenu = goMenu
        mainMenu.addItem(goItem)

        // Window menu
        let winItem = NSMenuItem()
        let winMenu = NSMenu(title: "Window")
        winMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = winMenu
        mainMenu.addItem(winItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = winMenu
    }

    @objc private func openDataFolder() {
        if let home = stack?.home { NSWorkspace.shared.open(URL(fileURLWithPath: home)) }
    }

    @objc private func openLogs() {
        if let dir = stack?.logDir { NSWorkspace.shared.open(URL(fileURLWithPath: dir)) }
    }

    @objc private func restartCanvas() {
        guard let stack = stack else { return }
        mainController?.window?.orderOut(nil)
        let s = SplashWindow()
        self.splash = s
        s.setStatus("Restarting Canvas…")
        s.makeKeyAndOrderFront(nil)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            stack.stop()
            self?.boot()
        }
    }

    @objc private func goDashboard() {
        if let url = URL(string: "\(stack?.baseUrl ?? "http://localhost:3939")/") {
            mainController?.loadURL(url)
        }
    }

    @objc private func goCalendar() {
        if let url = URL(string: "\(stack?.baseUrl ?? "http://localhost:3939")/calendar") {
            mainController?.loadURL(url)
        }
    }

    @objc private func reloadPage() { mainController?.webView.reload() }
    @objc private func goBack() { mainController?.webView.goBack() }
    @objc private func goForward() { mainController?.webView.goForward() }
    @objc private func zoomReset() { mainController?.webView.pageZoom = 1.0 }
    @objc private func zoomIn() { if let w = mainController?.webView { w.pageZoom = min(2.0, w.pageZoom + 0.1) } }
    @objc private func zoomOut() { if let w = mainController?.webView { w.pageZoom = max(0.6, w.pageZoom - 0.1) } }
}
