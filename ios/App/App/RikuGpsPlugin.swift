import Capacitor
import CoreLocation
import UIKit

final class RikuViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(RikuGpsPlugin())
    }
}

@objc(RikuGpsPlugin)
public final class RikuGpsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RikuGpsPlugin"
    public let jsName = "RikuGps"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    @objc func start(_ call: CAPPluginCall) {
        guard let key = call.sessionKey() else { return }
        DispatchQueue.main.async { GpsRecorder.shared.start(key, call: call) }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let owner = call.getString("owner"), !owner.isEmpty,
              let offset = call.getInt("offset"), offset >= 0 else {
            call.reject(GpsFailure.mismatch.rawValue)
            return
        }
        DispatchQueue.main.async {
            GpsRecorder.shared.access({ $0.read(owner: owner, offset: offset) }) { result in
                switch result {
                case .success(let page): call.resolve(page)
                case .failure(let error): call.reject(GpsFailure.message(error))
                }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        guard let key = call.sessionKey() else { return }
        DispatchQueue.main.async { GpsRecorder.shared.stop(key, call: call) }
    }

    @objc func clear(_ call: CAPPluginCall) {
        guard let key = call.sessionKey() else { return }
        DispatchQueue.main.async {
            GpsRecorder.shared.access({ try $0.clear(key) }, then: call.complete)
        }
    }
}

private extension CAPPluginCall {
    func sessionKey() -> GpsSession? {
        guard let owner = getString("owner"), !owner.isEmpty,
              let id = getString("id"), !id.isEmpty else {
            reject(GpsFailure.mismatch.rawValue)
            return nil
        }
        return GpsSession(owner: owner, id: id)
    }

    func complete(_ result: Result<Void, Error>) {
        switch result {
        case .success: resolve()
        case .failure(let error): reject(GpsFailure.message(error))
        }
    }
}

// Core Location lives on the main run loop, independently of WebView reloads.
// Storage operations are FIFO so a stop resolves only after all earlier fixes.
private final class GpsRecorder {
    static let shared = GpsRecorder()
    private let io = DispatchQueue(label: "kr.riku.run.dev.gps")
    private var journal: GpsJournal?
    private var current: Segment?

    func access<T>(_ work: @escaping (GpsJournal) throws -> T,
                   then: @escaping (Result<T, Error>) -> Void) {
        io.async {
            let result = Result {
                if let journal = self.journal { return try work(journal) }
                let folder = try FileManager.default.url(for: .applicationSupportDirectory,
                    in: .userDomainMask, appropriateFor: nil, create: true)
                let journal = try GpsJournal(directory: folder)
                self.journal = journal
                return try work(journal)
            }
            DispatchQueue.main.async { then(result) }
        }
    }

    func start(_ key: GpsSession, call: CAPPluginCall) {
        guard current == nil else {
            call.reject(GpsFailure.busy.rawValue)
            return
        }
        guard UIApplication.shared.applicationState == .active else {
            call.reject(GpsFailure.foreground.rawValue)
            return
        }
        let segment = Segment(key: key, call: call)
        current = segment
        access({ try $0.checkEmpty() }) { result in
            guard self.current === segment else { return }
            switch result {
            case .success: segment.requestLocation()
            case .failure(let error): self.end(segment, failure: error as? GpsFailure ?? .storage)
            }
        }
    }

    func stop(_ key: GpsSession, call: CAPPluginCall) {
        if let segment = current {
            guard segment.key == key else {
                call.reject(GpsFailure.mismatch.rawValue)
                return
            }
            end(segment, call: call)
        } else {
            // The OS may have killed the app, or the native timeout fired.
            access({ try $0.stop(key) }, then: call.complete)
        }
    }

    func end(_ segment: Segment, failure: GpsFailure? = nil, call: CAPPluginCall? = nil) {
        guard current === segment else { return }
        current = nil
        segment.cancel()
        let pending = segment.pending
        pending?.reject((failure ?? .cancelled).rawValue)
        guard segment.opening else {
            call?.resolve()
            return
        }
        access({ journal in
            try journal.stop(segment.key, error: failure)
            // Cancellation during the async open cannot leave a phantom run.
            if pending != nil { try journal.clear(segment.key) }
        }) { result in call?.complete(result) }
    }

    func open(_ segment: Segment) {
        guard current === segment, !segment.opening else { return }
        segment.opening = true
        access({ try $0.begin(segment.key) }) { result in
            guard self.current === segment else { return }
            switch result {
            case .success: segment.beginUpdates()
            case .failure(let error):
                segment.opening = false
                self.end(segment, failure: error as? GpsFailure ?? .storage)
            }
        }
    }
}

// A new manager per segment prevents late callbacks from an old run being
// accepted after pause/resume, even when both segments share the same run ID.
private final class Segment: NSObject, CLLocationManagerDelegate {
    let key: GpsSession
    var pending: CAPPluginCall?
    var opening = false
    private let manager = CLLocationManager()
    private var timer: Timer?
    private var requested = false
    private var started = Date.distantFuture
    private var lastTime: Int64 = 0
    private var hasFix = false
    private var closed = false

    init(key: GpsSession, call: CAPPluginCall) {
        self.key = key
        pending = call
        super.init()
    }

    func requestLocation() {
        guard UIApplication.shared.applicationState == .active else { return fail(.foreground) }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(didBecomeActive(_:)),
                           name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(didEnterBackground(_:)),
                           name: UIApplication.didEnterBackgroundNotification, object: nil)
        manager.delegate = self
        schedule(after: 60, failure: .permission)
        checkPermission()
    }

    @objc private func didBecomeActive(_ notification: Notification) {
        checkPermission()
    }

    @objc private func didEnterBackground(_ notification: Notification) {
        if pending != nil { fail(.foreground) }
    }

    private func checkPermission() {
        guard !closed else { return }
        switch manager.authorizationStatus {
        case .notDetermined:
            guard pending != nil else { return fail(.permission) }
            if !requested {
                requested = true
                manager.requestWhenInUseAuthorization()
            }
        case .authorizedAlways, .authorizedWhenInUse:
            guard manager.accuracyAuthorization == .fullAccuracy else { return fail(.precise) }
            // Permission prompts can briefly put the scene in the inactive state.
            if pending != nil && UIApplication.shared.applicationState == .active {
                GpsRecorder.shared.open(self)
            }
        default:
            fail(.permission)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        checkPermission()
    }

    func beginUpdates() {
        guard UIApplication.shared.applicationState == .active else { return fail(.foreground) }
        guard manager.authorizationStatus == .authorizedWhenInUse ||
              manager.authorizationStatus == .authorizedAlways else { return fail(.permission) }
        guard manager.accuracyAuthorization == .fullAccuracy else { return fail(.precise) }
        manager.activityType = .fitness
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        manager.showsBackgroundLocationIndicator = true
        manager.allowsBackgroundLocationUpdates = true
        started = Date()
        schedule(after: 60, failure: .timeout)
        manager.startUpdatingLocation()
        pending?.resolve()
        pending = nil
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard !closed, pending == nil else { return }
        let now = Date()
        let elapsed = now.timeIntervalSince(started)
        guard elapsed >= 0, elapsed < 43_200 else { return fail(.limit) }
        if !hasFix && elapsed >= 60 { return fail(.timeout) }
        var batch: [GpsFix] = []
        for location in locations {
            let stamp = location.timestamp
            let accuracy = location.horizontalAccuracy
            guard stamp >= started, stamp.timeIntervalSince(now) <= 1,
                  CLLocationCoordinate2DIsValid(location.coordinate),
                  accuracy.isFinite, accuracy > 0 else { continue }
            let t = Int64((stamp.timeIntervalSince1970 * 1000).rounded())
            guard t > lastTime else { continue }
            lastTime = t
            if !hasFix && accuracy <= 35 {
                hasFix = true
                schedule(after: 43_200 - elapsed, failure: .limit)
            }
            let speed = location.speed
            batch.append(GpsFix(t: t, lat: location.coordinate.latitude,
                                lng: location.coordinate.longitude, accuracy: accuracy,
                                speed: speed.isFinite && speed >= 0 ? speed : nil))
        }
        guard !batch.isEmpty else { return }
        GpsRecorder.shared.access({ try $0.append(batch) }) { result in
            if case .failure = result { self.fail(.storage) }
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // Core Location automatically retries temporary loss of a location fix.
        switch (error as? CLError)?.code {
        case .locationUnknown, .network: return
        case .denied: fail(.permission)
        default: fail(.unavailable)
        }
    }

    func locationManagerDidPauseLocationUpdates(_ manager: CLLocationManager) {
        fail(.unavailable)
    }

    private func schedule(after seconds: TimeInterval, failure: GpsFailure) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            self?.fail(failure)
        }
    }

    private func fail(_ failure: GpsFailure) {
        GpsRecorder.shared.end(self, failure: failure)
    }

    func cancel() {
        closed = true
        NotificationCenter.default.removeObserver(self)
        timer?.invalidate()
        manager.delegate = nil
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
    }
}
