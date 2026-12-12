package kr.riku.run.dev;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class RunJournalTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    @Rule public final TemporaryFolder files = new TemporaryFolder(app.getCacheDir());

    // Never open or clear the installed app's real outbox.
    private RunJournal open() {
        return new RunJournal(new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() { return files.getRoot(); }
        });
    }

    private static Location fix() {
        Location point = new Location("test");
        point.setLatitude(37.54);
        point.setLongitude(127.076);
        point.setAccuracy(5);
        return point;
    }

    @Test
    public void serviceIsPrivateAndTheAppDoesNotRequestAlwaysOnLocation() throws Exception {
        PackageManager packages = app.getPackageManager();
        ServiceInfo service = packages.getServiceInfo(new ComponentName(app, RunLocationService.class), 0);
        assertFalse(service.exported);
        assertTrue((service.flags & ServiceInfo.FLAG_STOP_WITH_TASK) != 0);
        if (Build.VERSION.SDK_INT >= 29) {
            assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION, service.getForegroundServiceType());
        }
        assertEquals(0, app.getApplicationInfo().flags & ApplicationInfo.FLAG_ALLOW_BACKUP);
        String[] permissions = packages.getPackageInfo(app.getPackageName(),
            PackageManager.GET_PERMISSIONS).requestedPermissions;
        assertTrue(Arrays.asList(permissions).contains(Manifest.permission.ACCESS_FINE_LOCATION));
        assertFalse(Arrays.asList(permissions).contains(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
    }

    @Test
    public void onlyTheMatchingOwnerAndRunCanReadOrRemovePendingData() throws Exception {
        try (RunJournal db = open()) {
            assertFalse(db.occupied());
            db.begin("alice", "first");
            db.append(1000, fix());
            assertTrue(db.read("alice", 0, true).getBoolean("active"));
            JSONObject other = db.read("bob", 0, true);
            assertTrue(other.isNull("id"));
            assertFalse(other.getBoolean("active"));
            assertFalse(other.has("error"));
            assertEquals(0, other.getJSONArray("fixes").length());
            db.end("");
            db.clear("bob", "first");
            db.clear("alice", "other");
            assertTrue(db.occupied());
            assertEquals(1, db.read("alice", 0, false).getJSONArray("fixes").length());
            db.clear("alice", "first");
            assertFalse(db.occupied());
            db.begin("bob", "next");
            assertEquals(0, db.read("bob", 0, true).getJSONArray("fixes").length());
        }
    }

    @Test
    public void interruptionRecoversDurableSamplesWithoutRestartingCollection() throws Exception {
        try (RunJournal db = open()) {
            db.begin("alice", "first");
            db.append(1000, fix());
        }
        try (RunJournal reopened = open()) {
            assertTrue(reopened.occupied());
            JSONObject result = reopened.read("alice", 0, false);
            assertEquals("first", result.getString("id"));
            assertFalse(result.getBoolean("active"));
            assertTrue(result.has("error"));
            JSONObject point = result.getJSONArray("fixes").getJSONObject(0);
            assertEquals(1000, point.getLong("t"));
            assertEquals(37.54, point.getDouble("lat"), 0.000001);
            assertEquals(127.076, point.getDouble("lng"), 0.000001);
            assertTrue(point.has("speed") && point.isNull("speed"));
            reopened.end("stopped");
            assertEquals("stopped", reopened.read("alice", 0, false).getString("error"));
        }
    }

    @Test
    public void paginationIsLosslessAndOffsetsResetOnResume() throws Exception {
        try (RunJournal db = open()) {
            db.begin("alice", "first");
            Location point = fix();
            point.setSpeed(3.5f);
            for (int i = 0; i < 257; i++) db.append(1000L * i, point);
            db.end("");
            JSONObject one = db.read("alice", 0, false);
            JSONArray page = one.getJSONArray("fixes");
            assertFalse(one.has("error"));
            assertTrue(one.getBoolean("more"));
            assertEquals(256, page.length());
            for (int i = 0; i < page.length(); i++) {
                assertEquals(1000L * i, page.getJSONObject(i).getLong("t"));
            }
            JSONObject two = db.read("alice", page.length(), false);
            assertFalse(two.getBoolean("more"));
            JSONArray tail = two.getJSONArray("fixes");
            assertEquals(1, tail.length());
            assertEquals(256000L, tail.getJSONObject(0).getLong("t"));
            assertEquals(3.5, tail.getJSONObject(0).getDouble("speed"), 0.001);
            db.clear("alice", "first");
            db.begin("alice", "first");
            db.append(300000, point);
            assertEquals(0, db.read("alice", 1, true).getJSONArray("fixes").length());
        }
    }
}
