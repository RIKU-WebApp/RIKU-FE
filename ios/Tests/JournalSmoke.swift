import Foundation

@main
struct JournalSmoke {
    static func expect(_ failure: GpsFailure, _ work: () throws -> Void) throws {
        do {
            try work()
            fatalError("Expected failure")
        } catch let error as GpsFailure {
            precondition(error == failure)
        }
    }

    static func main() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let key = GpsSession(owner: "member", id: "run")
        let other = GpsSession(owner: "other", id: "run")
        let fixes = (0..<257).map { index in
            GpsFix(t: Int64(index) * 1000, lat: 1, lng: 2, accuracy: 3, speed: nil)
        }
        do {
            let journal = try GpsJournal(directory: dir)
            try journal.begin(key)
            try journal.append(fixes)
            try expect(.busy) { try journal.begin(other) }
            try expect(.mismatch) { try journal.clear(key) }
            try expect(.mismatch) { try journal.stop(other) }
            let hidden = journal.read(owner: other.owner, offset: 0)
            precondition(hidden["id"] is NSNull && hidden["active"] as? Bool == false)
            let page = journal.read(owner: key.owner, offset: 0)
            precondition(page["active"] as? Bool == true && page["more"] as? Bool == true)
            precondition((page["fixes"] as? [[String: Any]])?.count == 256)
            precondition(JSONSerialization.isValidJSONObject(page))
            // Simulate termination without calling stop.
        }

        let file = dir.appendingPathComponent("RikuGPS/segment.jsonl")
        let tail = try FileHandle(forWritingTo: file)
        try tail.seekToEnd()
        try tail.write(contentsOf: Data("{".utf8))
        try tail.close()
        let recovered = try GpsJournal(directory: dir)
        let page = recovered.read(owner: key.owner, offset: 256)
        let rest = page["fixes"] as? [[String: Any]]
        precondition(rest?.count == 1 && rest?.first?["speed"] is NSNull)
        precondition(page["active"] as? Bool == false && page["more"] as? Bool == false)
        precondition(page["error"] as? String == GpsFailure.interrupted.rawValue)
        try expect(.busy) { try recovered.begin(key) }
        try expect(.mismatch) { try recovered.clear(other) }
        try recovered.clear(key)
        try recovered.begin(key)
        try recovered.stop(key, error: .timeout)
        let stopped = try GpsJournal(directory: dir)
        precondition(stopped.read(owner: key.owner, offset: 0)["error"] as? String == GpsFailure.timeout.rawValue)
        try stopped.stop(key)
        try stopped.clear(key)
        try stopped.begin(key)
        try stopped.stop(key)
        let clean = try GpsJournal(directory: dir)
        precondition(clean.read(owner: key.owner, offset: 0)["error"] == nil)
    }
}
