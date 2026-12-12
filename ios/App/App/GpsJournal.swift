import Foundation

struct GpsSession: Codable, Equatable {
    let owner: String
    let id: String
}

struct GpsFix: Codable {
    let t: Int64
    let lat: Double
    let lng: Double
    let accuracy: Double
    let speed: Double?

    var payload: [String: Any] {
        var result: [String: Any] = [
            "t": t, "lat": lat, "lng": lng, "accuracy": accuracy, "speed": NSNull()
        ]
        if let speed { result["speed"] = speed }
        return result
    }
}

enum GpsFailure: String, Error {
    case busy = "이전 러닝을 먼저 복구하고 저장해 주세요."
    case mismatch = "현재 러닝과 일치하지 않아요. 기록을 다시 확인해 주세요."
    case storage = "러닝을 저장할 수 없어요. 기기 저장 공간을 확인하고 다시 시도해 주세요."
    case interrupted = "앱이 종료되어 측정이 멈췄어요. 저장된 위치까지 복구했어요."
    case permission = "설정에서 위치 서비스를 켜고 RIKU DEV에 앱 사용 중 위치 접근을 허용해 주세요."
    case precise = "설정에서 RIKU DEV의 정확한 위치를 켠 뒤 다시 시작해 주세요."
    case cancelled = "러닝 시작을 취소했어요."
    case foreground = "앱 화면을 연 상태에서 러닝을 시작해 주세요."
    case timeout = "1분 동안 정확한 위치를 찾지 못했어요. 탁 트인 곳에서 다시 시도해 주세요."
    case limit = "12시간이 지나 측정을 멈췄어요. 기록을 저장해 주세요."
    case unavailable = "위치 측정이 멈췄어요. 위치 서비스를 확인한 뒤 다시 시도해 주세요."

    static func message(_ error: Error) -> String {
        (error as? GpsFailure ?? .storage).rawValue
    }
}

// Only the recorder's serial IO queue touches this journal. The first line
// identifies one segment, followed by full fixes and an optional stop marker.
// An interrupted process can never reopen it for writing or resume tracking.
final class GpsJournal {
    private let file: URL
    private let encoder = JSONEncoder()
    private var session: GpsSession?
    private var fixes: [GpsFix] = []
    private var writer: FileHandle?
    private var reason: String?

    init(directory: URL) throws {
        var folder = directory.appendingPathComponent("RikuGPS", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try folder.setResourceValues(attributes)
        file = folder.appendingPathComponent("segment.jsonl")

        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return
        }
        // A kill or a full disk can leave the very last write incomplete.
        // A damaged header or corrupt committed line must block new captures.
        guard let end = data.lastIndex(of: 0x0a) else { throw GpsFailure.storage }
        var lines: [Data] = data[..<end].split(separator: 0x0a, omittingEmptySubsequences: false)
        guard let header = lines.first else { throw GpsFailure.storage }
        let decoder = JSONDecoder()
        session = try decoder.decode(GpsSession.self, from: header)
        reason = GpsFailure.interrupted.rawValue
        if let last = lines.last, lines.count > 1,
           let marker = try? decoder.decode(String.self, from: last) {
            reason = marker.isEmpty ? nil : marker
            lines.removeLast()
        }
        fixes = try lines.dropFirst().map { try decoder.decode(GpsFix.self, from: $0) }
    }

    func checkEmpty() throws {
        guard session == nil else { throw GpsFailure.busy }
    }

    func begin(_ key: GpsSession) throws {
        try checkEmpty()
        var header = try encoder.encode(key)
        header.append(0x0a)
        try header.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        session = key
        do {
            let handle = try FileHandle(forWritingTo: file)
            try handle.seekToEnd()
            writer = handle
        } catch {
            // The start promise has not resolved and no fix can exist yet.
            // Do not leave a failed open blocking every subsequent retry.
            if (try? FileManager.default.removeItem(at: file)) != nil {
                session = nil
            } else {
                reason = GpsFailure.storage.rawValue
            }
            throw error
        }
    }

    func append(_ batch: [GpsFix]) throws {
        guard let writer else { throw GpsFailure.storage }
        var data = Data()
        for fix in batch {
            data.append(try encoder.encode(fix))
            data.append(0x0a)
        }
        do {
            try writer.write(contentsOf: data)
            try writer.synchronize()
            fixes.append(contentsOf: batch)
        } catch {
            // Never append after a partial record.
            try? writer.close()
            self.writer = nil
            reason = GpsFailure.storage.rawValue
            throw error
        }
    }

    func read(owner: String, offset: Int) -> [String: Any] {
        guard let session, session.owner == owner else {
            return ["id": NSNull(), "active": false, "fixes": [], "more": false]
        }
        let start = min(max(0, offset), fixes.count)
        let end = min(start + 256, fixes.count)
        var result: [String: Any] = [
            "id": session.id, "active": writer != nil,
            "fixes": fixes[start..<end].map(\.payload), "more": end < fixes.count
        ]
        if let reason { result["error"] = reason }
        return result
    }

    func stop(_ key: GpsSession, error: GpsFailure? = nil) throws {
        guard session == key else { throw GpsFailure.mismatch }
        guard let writer else { return }
        self.writer = nil
        reason = error?.rawValue
        do {
            var terminal = try encoder.encode(reason ?? "")
            terminal.append(0x0a)
            try writer.write(contentsOf: terminal)
            try writer.synchronize()
            try writer.close()
        } catch {
            try? writer.close()
            reason = GpsFailure.storage.rawValue
            throw error
        }
    }

    func clear(_ key: GpsSession) throws {
        guard session == key, writer == nil else { throw GpsFailure.mismatch }
        try FileManager.default.removeItem(at: file)
        session = nil
        fixes.removeAll()
        reason = nil
    }
}
