import Cocoa

final class SplashWindow: NSWindow {
    private let statusLabel = NSTextField(labelWithString: "Starting OpenLMS…")
    private let detailLabel = NSTextField(labelWithString: "")
    private let spinner = NSProgressIndicator()

    init() {
        let frame = NSRect(x: 0, y: 0, width: 440, height: 240)
        super.init(
            contentRect: frame,
            styleMask: [.titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isMovableByWindowBackground = true
        isReleasedWhenClosed = false
        backgroundColor = NSColor(calibratedRed: 0.06, green: 0.07, blue: 0.09, alpha: 1.0)
        appearance = NSAppearance(named: .darkAqua)
        standardWindowButton(.closeButton)?.isHidden = true
        standardWindowButton(.miniaturizeButton)?.isHidden = true
        standardWindowButton(.zoomButton)?.isHidden = true
        center()

        let root = NSView(frame: frame)
        root.wantsLayer = true
        contentView = root

        let titleLabel = NSTextField(labelWithString: "OpenLMS")
        titleLabel.font = NSFont.systemFont(ofSize: 28, weight: .semibold)
        titleLabel.textColor = .white
        titleLabel.alignment = .center
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        let subtitleLabel = NSTextField(labelWithString: "Local Personal Canvas")
        subtitleLabel.font = NSFont.systemFont(ofSize: 13, weight: .regular)
        subtitleLabel.textColor = NSColor(white: 0.62, alpha: 1.0)
        subtitleLabel.alignment = .center
        subtitleLabel.translatesAutoresizingMaskIntoConstraints = false

        spinner.style = .spinning
        spinner.controlSize = .regular
        spinner.translatesAutoresizingMaskIntoConstraints = false
        spinner.startAnimation(nil)

        statusLabel.font = NSFont.systemFont(ofSize: 13, weight: .medium)
        statusLabel.textColor = NSColor(white: 0.88, alpha: 1.0)
        statusLabel.alignment = .center
        statusLabel.lineBreakMode = .byTruncatingTail
        statusLabel.translatesAutoresizingMaskIntoConstraints = false

        detailLabel.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        detailLabel.textColor = NSColor(white: 0.55, alpha: 1.0)
        detailLabel.alignment = .center
        detailLabel.lineBreakMode = .byTruncatingMiddle
        detailLabel.translatesAutoresizingMaskIntoConstraints = false

        for v in [titleLabel, subtitleLabel, spinner, statusLabel, detailLabel] {
            root.addSubview(v)
        }

        NSLayoutConstraint.activate([
            titleLabel.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            titleLabel.topAnchor.constraint(equalTo: root.topAnchor, constant: 46),

            subtitleLabel.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            subtitleLabel.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 6),

            spinner.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            spinner.topAnchor.constraint(equalTo: subtitleLabel.bottomAnchor, constant: 24),

            statusLabel.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),
            statusLabel.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            statusLabel.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 18),

            detailLabel.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 24),
            detailLabel.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -24),
            detailLabel.topAnchor.constraint(equalTo: statusLabel.bottomAnchor, constant: 6),
        ])
    }

    func setStatus(_ message: String, isError: Bool = false, isDetail: Bool = false) {
        DispatchQueue.main.async {
            if isDetail {
                self.detailLabel.stringValue = message
            } else {
                self.statusLabel.stringValue = message
                self.statusLabel.textColor = isError
                    ? NSColor(calibratedRed: 1.0, green: 0.45, blue: 0.45, alpha: 1.0)
                    : NSColor(white: 0.88, alpha: 1.0)
                if isError { self.spinner.stopAnimation(nil) }
            }
        }
    }
}
