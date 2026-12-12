package kr.riku.run.dev;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.PluginCall;
import java.util.UUID;

/** The service and the bridge run in the same process. GPS callbacks, journal
 * commits and bridge requests share one queue, so stop is a write barrier. */
public final class RunLocationService extends Service {
    private static final String CHANNEL = "riku-running";
    private static final int NOTIFICATION = 1701;
    private static final String TOKEN = "segment";
    private static final String STOP = "kr.riku.run.dev.STOP_GPS";
    private static final String DISABLED = "휴대폰에서 위치 서비스와 정확한 위치를 켜 주세요.";
    private static final String FAILED = "GPS 측정을 시작할 수 없어요. 앱에서 위치 권한을 확인해 주세요.";
    private static final String STORAGE = "GPS 기록을 저장할 수 없어요. 저장 공간을 확인해 주세요.";
    private static final String INTERRUPTED = "GPS 측정이 중단됐어요. 마지막으로 받은 위치까지 남아 있어요.";
    private static final long FIRST_FIX_MS = 60_000;
    private static final long LIMIT_MS = 12 * 60 * 60 * 1000L;

    private static final Handler WORKER;
    static {
        HandlerThread thread = new HandlerThread("RikuLocation");
        thread.start();
        WORKER = new Handler(thread.getLooper());
    }

    private static RunJournal journal;
    private static Capture current;

    private static RunJournal journal(Context app) {
        if (journal == null) journal = new RunJournal(app);
        return journal;
    }

    static void start(Context app, PluginCall call) {
        WORKER.post(() -> {
            try {
                if (current != null || journal(app).occupied()) {
                    call.reject("이전 GPS 기록이 남아 있어요. 해당 계정에서 기록을 복구한 뒤 시작해 주세요.");
                    return;
                }
                LocationManager manager = app.getSystemService(LocationManager.class);
                if (manager == null || !manager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    call.reject(DISABLED);
                    return;
                }
                Capture capture = new Capture(manager, call);
                current = capture;
                try {
                    ContextCompat.startForegroundService(app, new Intent(app, RunLocationService.class)
                        .putExtra(TOKEN, capture.token));
                    WORKER.postDelayed(capture, 15_000);
                } catch (RuntimeException e) {
                    capture.end(FAILED);
                }
            } catch (RuntimeException e) {
                call.reject(STORAGE);
            }
        });
    }

    static void read(Context app, PluginCall call, int offset) {
        WORKER.post(() -> {
            try {
                call.resolve(journal(app).read(call.getString("owner"), offset, current != null));
            } catch (RuntimeException e) {
                call.reject("GPS 기록을 읽지 못했어요. 잠시 후 다시 시도해 주세요.");
            }
        });
    }

    static void stop(PluginCall call) {
        WORKER.post(() -> {
            if (current != null && current.owner.equals(call.getString("owner")) &&
                current.id.equals(call.getString("id"))) current.end("");
            call.resolve();
        });
    }

    static void clear(Context app, PluginCall call) {
        WORKER.post(() -> {
            if (current != null) {
                call.reject("GPS 측정을 멈춘 뒤 다시 시도해 주세요.");
                return;
            }
            try {
                journal(app).clear(call.getString("owner"), call.getString("id"));
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("GPS 임시 기록을 정리하지 못했어요.");
            }
        });
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String token = intent == null ? null : intent.getStringExtra(TOKEN);
        if (token == null || STOP.equals(intent.getAction())) {
            WORKER.post(() -> {
                if (current == null) stopSelfResult(startId);
                else if (current.token.equals(token)) current.end("알림에서 GPS 측정을 중지했어요.");
            });
            return START_NOT_STICKY;
        }
        try {
            ServiceCompat.startForeground(this, NOTIFICATION, notification(token),
                Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0);
            WORKER.post(() -> {
                if (current != null && current.token.equals(token)) current.attach(this);
                else stopSelfResult(startId);
            });
        } catch (RuntimeException e) {
            WORKER.post(() -> {
                if (current != null && current.token.equals(token)) current.end(FAILED);
                stopSelfResult(startId);
            });
        }
        return START_NOT_STICKY;
    }

    private Notification notification(String token) {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "GPS 러닝", NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent open = PendingIntent.getActivity(this, 0,
            new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
            new Intent(this, RunLocationService.class).setAction(STOP).putExtra(TOKEN, token),
            PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_run_location)
            .setContentTitle("라이쿠 GPS 러닝")
            .setContentText("화면이 꺼져도 위치를 기록하고 있어요.")
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(R.drawable.ic_run_location, "측정 중지", stop)
            .build();
    }

    @Override
    public void onDestroy() {
        WORKER.post(() -> {
            if (current != null && current.service == this) current.end(INTERRUPTED);
        });
        super.onDestroy();
    }

    /** A fresh listener and opaque notification token for each start, even on
     * resume of the same run. Queued callbacks cannot enter a later segment. */
    private static final class Capture implements LocationListener, Runnable {
        final String token = UUID.randomUUID().toString();
        final String owner;
        final String id;
        final LocationManager manager;
        PluginCall pending;
        RunLocationService service;
        long started;
        long wallStart;
        long lastFix = -1;
        boolean locked;

        Capture(LocationManager manager, PluginCall call) {
            this.manager = manager;
            owner = call.getString("owner");
            id = call.getString("id");
            pending = call;
        }

        void attach(RunLocationService host) {
            service = host;
            WORKER.removeCallbacks(this);
            if (host.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                end(DISABLED);
                return;
            }
            started = SystemClock.elapsedRealtime();
            wallStart = System.currentTimeMillis();
            try {
                manager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, WORKER.getLooper());
            } catch (RuntimeException e) {
                end(FAILED);
                return;
            }
            try {
                journal.begin(owner, id);
            } catch (RuntimeException e) {
                end(STORAGE);
                return;
            }
            WORKER.postDelayed(this, FIRST_FIX_MS);
            PluginCall call = pending;
            pending = null;
            call.resolve();
        }

        // Handler timeouts alone are not sufficient across device sleep.
        boolean expired(long now) {
            if (!locked && now - started >= FIRST_FIX_MS) {
                end("1분 동안 정확한 위치를 찾지 못했어요. 탁 트인 곳에서 다시 시작해 주세요.");
                return true;
            }
            if (now - started >= LIMIT_MS) {
                end("연속 측정 12시간이 지나 GPS를 중지했어요.");
                return true;
            }
            return false;
        }

        @Override
        public void run() {
            if (current != this) return;
            if (pending != null) end(FAILED);
            else if (!expired(SystemClock.elapsedRealtime())) WORKER.postDelayed(this, 60_000);
        }

        @Override
        public void onLocationChanged(Location fix) {
            long now = SystemClock.elapsedRealtime();
            if (current != this || expired(now)) return;
            long at = fix.getElapsedRealtimeNanos() / 1_000_000L;
            if (at < started || at <= lastFix || at > now || now - at > 12_000 ||
                !fix.hasAccuracy() || !Float.isFinite(fix.getAccuracy()) || fix.getAccuracy() <= 0 ||
                !Double.isFinite(fix.getLatitude()) || Math.abs(fix.getLatitude()) > 90 ||
                !Double.isFinite(fix.getLongitude()) || Math.abs(fix.getLongitude()) > 180) return;
            // The web metrics engine also needs the weak fixes to detect gaps.
            try {
                journal.append(wallStart + (at - started), fix);
                lastFix = at;
                if (fix.getAccuracy() <= 35) locked = true;
            } catch (RuntimeException e) {
                end(STORAGE);
            }
        }

        @Override
        public void onProviderDisabled(String provider) {
            if (current == this) end(DISABLED);
        }

        @Override
        public void onProviderEnabled(String provider) {}

        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {}

        void end(String reason) {
            if (current != this) return;
            current = null;
            WORKER.removeCallbacks(this);
            try {
                manager.removeUpdates(this);
            } catch (RuntimeException ignored) {
                // Permissions can be revoked while the service is running.
            }
            if (service != null) {
                service.stopForeground(STOP_FOREGROUND_REMOVE);
                service.stopSelf();
            }
            if (pending != null) {
                pending.reject(reason.isEmpty() ? "GPS 측정을 취소했어요." : reason);
                pending = null;
                return;
            }
            try {
                journal.end(reason);
            } catch (RuntimeException ignored) {
                // A null reason still recovers as interrupted once current is null.
            }
        }
    }
}
