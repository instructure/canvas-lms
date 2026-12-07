import Foundation
import Darwin

final class ServiceStack {
    let repo: String
    let env: [String: String]
    let home: String
    let logDir: String
    let pgPort: Int
    let redisPort: Int
    let webPort: Int
    let baseUrl: String

    private var children: [String: pid_t] = [:]
    private var stopping = false
    private let lock = NSLock()
    private let onStatus: (String, Bool) -> Void

    init(repo: String, onStatus: @escaping (String, Bool) -> Void) throws {
        self.repo = repo
        self.onStatus = onStatus
        self.env = try ServiceStack.loadEnv(repo: repo)
        self.home = env["OPENLMS_HOME"] ?? (NSHomeDirectory() + "/Library/Application Support/OpenLMS")
        self.logDir = (home as NSString).appendingPathComponent("logs")
        try FileManager.default.createDirectory(atPath: logDir, withIntermediateDirectories: true)
        self.pgPort = Int(env["OPENLMS_PG_PORT"] ?? "54329") ?? 54329
        self.redisPort = Int(env["OPENLMS_REDIS_PORT"] ?? "63799") ?? 63799
        self.webPort = Int(env["OPENLMS_WEB_PORT"] ?? "3939") ?? 3939
        self.baseUrl = "http://localhost:\(webPort)"
    }

    static func loadEnv(repo: String) throws -> [String: String] {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/bash")
        proc.arguments = ["-c", "source script/openlms/env.sh && env -0"]
        proc.currentDirectoryURL = URL(fileURLWithPath: repo)
        proc.environment = [
            "HOME": NSHomeDirectory(),
            "USER": NSUserName(),
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"
        ]
        let pipe = Pipe()
        let errPipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = errPipe
        try proc.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        guard proc.terminationStatus == 0 else {
            let errText = String(data: errPipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
            throw NSError(domain: "OpenLMS", code: Int(proc.terminationStatus),
                          userInfo: [NSLocalizedDescriptionKey: "Failed to load script/openlms/env.sh: \(errText)"])
        }
        var result: [String: String] = [:]
        for chunk in data.split(separator: 0) {
            if let line = String(data: chunk, encoding: .utf8),
               let idx = line.firstIndex(of: "=") {
                let k = String(line[..<idx])
                let v = String(line[line.index(after: idx)...])
                result[k] = v
            }
        }
        return result
    }

    func isSetUp() -> Bool {
        let fm = FileManager.default
        let hasSecrets = fm.fileExists(atPath: (home as NSString).appendingPathComponent("secrets.env"))
        let hasToken = fm.fileExists(atPath: (home as NSString).appendingPathComponent("tokens/desktop.token"))
        let hasDbYml = fm.fileExists(atPath: (repo as NSString).appendingPathComponent("config/database.yml"))
        let hasProdJs = fm.fileExists(atPath: (repo as NSString).appendingPathComponent("public/dist/webpack-production"))
        let hasDevJs = fm.fileExists(atPath: (repo as NSString).appendingPathComponent("public/dist/webpack-dev"))
        return hasSecrets && hasToken && hasDbYml && (hasProdJs || hasDevJs)
    }

    func runSetup(onLine: @escaping (String) -> Void) throws {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: (repo as NSString).appendingPathComponent("script/openlms/setup"))
        proc.arguments = ["all"]
        proc.currentDirectoryURL = URL(fileURLWithPath: repo)
        proc.environment = env

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = pipe

        let logPath = (logDir as NSString).appendingPathComponent("setup.log")
        FileManager.default.createFile(atPath: logPath, contents: nil)
        let logHandle = FileHandle(forWritingAtPath: logPath)
        logHandle?.seekToEndOfFile()

        pipe.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { return }
            logHandle?.write(data)
            if let text = String(data: data, encoding: .utf8) {
                for line in text.split(separator: "\n") {
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { onLine(trimmed) }
                }
            }
        }

        try proc.run()
        proc.waitUntilExit()
        pipe.fileHandleForReading.readabilityHandler = nil
        try? logHandle?.close()

        guard proc.terminationStatus == 0 else {
            throw NSError(domain: "OpenLMS", code: Int(proc.terminationStatus),
                          userInfo: [NSLocalizedDescriptionKey: "setup failed (exit \(proc.terminationStatus)); see \(logPath)"])
        }
    }

    static func isPortOpen(_ port: Int) -> Bool {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return false }
        defer { close(fd) }

        var tv = timeval(tv_sec: 0, tv_usec: 300_000)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(port).bigEndian
        inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr)

        let res = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return res == 0
    }

    private func waitFor(timeoutSeconds: TimeInterval, intervalSeconds: TimeInterval = 0.25, what: String, check: () -> Bool) throws {
        let deadline = Date().addingTimeInterval(timeoutSeconds)
        while Date() < deadline {
            if check() { return }
            Thread.sleep(forTimeInterval: intervalSeconds)
        }
        throw NSError(domain: "OpenLMS", code: 1,
                      userInfo: [NSLocalizedDescriptionKey: "\(what) did not come up within \(Int(timeoutSeconds))s"])
    }

    private func httpOk(_ urlString: String) -> Bool {
        guard let url = URL(string: urlString) else { return false }
        let sem = DispatchSemaphore(value: 0)
        var ok = false
        var req = URLRequest(url: url)
        req.timeoutInterval = 2.0
        let task = URLSession.shared.dataTask(with: req) { _, response, _ in
            if let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                ok = true
            }
            sem.signal()
        }
        task.resume()
        _ = sem.wait(timeout: .now() + 2.5)
        return ok
    }

    private func spawnService(_ name: String) throws {
        let runner = (repo as NSString).appendingPathComponent("script/openlms/run")
        let logPath = (logDir as NSString).appendingPathComponent("\(name).log")

        let logFd = open(logPath, O_WRONLY | O_CREAT | O_APPEND, 0o644)
        guard logFd >= 0 else {
            throw NSError(domain: "OpenLMS", code: Int(errno),
                          userInfo: [NSLocalizedDescriptionKey: "Cannot open log file \(logPath)"])
        }
        let devNull = open("/dev/null", O_RDONLY)

        var fileActions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&fileActions)
        if devNull >= 0 {
            posix_spawn_file_actions_adddup2(&fileActions, devNull, STDIN_FILENO)
            posix_spawn_file_actions_addclose(&fileActions, devNull)
        }
        posix_spawn_file_actions_adddup2(&fileActions, logFd, STDOUT_FILENO)
        posix_spawn_file_actions_adddup2(&fileActions, logFd, STDERR_FILENO)
        posix_spawn_file_actions_addclose(&fileActions, logFd)

        var spawnAttr: posix_spawnattr_t?
        posix_spawnattr_init(&spawnAttr)
        posix_spawnattr_setflags(&spawnAttr, Int16(POSIX_SPAWN_SETPGROUP))
        posix_spawnattr_setpgroup(&spawnAttr, 0)

        let argvStrings = [runner, name]
        var cArgs: [UnsafeMutablePointer<CChar>?] = argvStrings.map { strdup($0) }
        cArgs.append(nil)

        let envStrings = env.map { "\($0.key)=\($0.value)" }
        var cEnv: [UnsafeMutablePointer<CChar>?] = envStrings.map { strdup($0) }
        cEnv.append(nil)

        var pid: pid_t = 0
        let status = posix_spawn(&pid, runner, &fileActions, &spawnAttr, &cArgs, &cEnv)

        posix_spawn_file_actions_destroy(&fileActions)
        posix_spawnattr_destroy(&spawnAttr)
        close(logFd)
        if devNull >= 0 { close(devNull) }
        for ptr in cArgs { free(ptr) }
        for ptr in cEnv { free(ptr) }

        guard status == 0 else {
            throw NSError(domain: "OpenLMS", code: Int(status),
                          userInfo: [NSLocalizedDescriptionKey: "Failed to spawn \(name): errno \(status)"])
        }

        lock.lock()
        children[name] = pid
        lock.unlock()

        // Reap process asynchronously so exited children don't become zombies.
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var exitStatus: Int32 = 0
            waitpid(pid, &exitStatus, 0)
            guard let self = self else { return }
            self.lock.lock()
            let wasStopping = self.stopping
            if self.children[name] == pid {
                self.children.removeValue(forKey: name)
            }
            self.lock.unlock()
            if !wasStopping {
                self.onStatus("\(name) stopped unexpectedly (status \(exitStatus))", true)
            }
        }
    }

    private func ensure(name: String, port: Int, label: String, timeout: TimeInterval) throws {
        if ServiceStack.isPortOpen(port) { return }
        onStatus("Starting \(label)…", false)
        try spawnService(name)
        try waitFor(timeoutSeconds: timeout, intervalSeconds: 0.2, what: label) {
            ServiceStack.isPortOpen(port)
        }
    }

    func start() throws {
        lock.lock()
        stopping = false
        lock.unlock()

        let group = DispatchGroup()
        var pgErr: Error?
        var redisErr: Error?

        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            do { try self.ensure(name: "postgres", port: self.pgPort, label: "database", timeout: 60) }
            catch { pgErr = error }
            group.leave()
        }

        group.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            do { try self.ensure(name: "redis", port: self.redisPort, label: "cache", timeout: 30) }
            catch { redisErr = error }
            group.leave()
        }

        group.wait()
        if let err = pgErr ?? redisErr { throw err }

        try ensure(name: "web", port: webPort, label: "Canvas", timeout: 120)

        onStatus("Waiting for Canvas to answer…", false)
        try waitFor(timeoutSeconds: 120, intervalSeconds: 0.25, what: "Canvas") {
            self.httpOk("\(self.baseUrl)/health_check")
        }
    }

    func desktopToken() throws -> String {
        let path = (home as NSString).appendingPathComponent("tokens/desktop.token")
        return try String(contentsOfFile: path, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func sessionUrl(returnTo: String? = nil) throws -> URL {
        let dest = returnTo ?? "\(baseUrl)/"
        let encoded = dest.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? dest
        guard let url = URL(string: "\(baseUrl)/login/session_token?return_to=\(encoded)") else {
            throw NSError(domain: "OpenLMS", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid session URL"])
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(try desktopToken())", forHTTPHeaderField: "Authorization")
        req.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        req.timeoutInterval = 15

        let sem = DispatchSemaphore(value: 0)
        var responseData: Data?
        var statusCode = 0
        var reqError: Error?

        URLSession.shared.dataTask(with: req) { data, resp, err in
            responseData = data
            statusCode = (resp as? HTTPURLResponse)?.statusCode ?? 0
            reqError = err
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 20)

        if let err = reqError { throw err }
        guard (200...299).contains(statusCode),
              let data = responseData,
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sessionStr = obj["session_url"] as? String,
              let sessionURL = URL(string: sessionStr) else {
            throw NSError(domain: "OpenLMS", code: statusCode,
                          userInfo: [NSLocalizedDescriptionKey: "Auto sign-in failed (HTTP \(statusCode))"])
        }
        return sessionURL
    }

    private func terminatePid(_ pid: pid_t, signal sig: Int32, timeoutSeconds: TimeInterval = 8) {
        // Try process group first, then direct PID.
        _ = kill(-pid, sig)
        _ = kill(pid, sig)
        let deadline = Date().addingTimeInterval(timeoutSeconds)
        while Date() < deadline {
            if kill(pid, 0) != 0 && errno == ESRCH { return }
            Thread.sleep(forTimeInterval: 0.1)
        }
        _ = kill(-pid, SIGKILL)
        _ = kill(pid, SIGKILL)
    }

    func stop() {
        lock.lock()
        stopping = true
        let active = children
        children.removeAll()
        lock.unlock()

        // Also stop any running on-demand background job worker.
        let jobsPidPath = (home as NSString).appendingPathComponent("jobs.pid")
        if let pidStr = try? String(contentsOfFile: jobsPidPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
           let jobsPid = pid_t(pidStr), jobsPid > 1 {
            terminatePid(jobsPid, signal: SIGTERM, timeoutSeconds: 5)
        }

        for name in ["web", "redis", "postgres"] {
            guard let pid = active[name] else { continue }
            let sig: Int32 = (name == "postgres") ? SIGINT : SIGTERM
            terminatePid(pid, signal: sig, timeoutSeconds: 8)
        }
    }
}
