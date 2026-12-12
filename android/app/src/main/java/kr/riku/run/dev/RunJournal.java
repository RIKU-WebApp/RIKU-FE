package kr.riku.run.dev;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.location.Location;
import com.getcapacitor.JSObject;
import java.io.File;
import org.json.JSONArray;
import org.json.JSONObject;

/** Single-segment outbox. Only the service's serial worker accesses this database. */
final class RunJournal extends SQLiteOpenHelper {
    private static final int PAGE_SIZE = 256;

    RunJournal(Context context) {
        super(context, new File(context.getNoBackupFilesDir(), "run-gps.db").getPath(), null, 1);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        // A null reason indicates collection had not stopped before the last commit.
        db.execSQL("CREATE TABLE session (slot INTEGER PRIMARY KEY CHECK(slot=1), " +
            "owner TEXT NOT NULL, run TEXT NOT NULL, reason TEXT)");
        db.execSQL("CREATE TABLE fixes (seq INTEGER PRIMARY KEY, t INTEGER NOT NULL, " +
            "lat REAL NOT NULL, lng REAL NOT NULL, accuracy REAL NOT NULL, speed REAL)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int from, int to) {
        throw new IllegalStateException("GPS 저장소 버전을 확인해 주세요.");
    }

    boolean occupied() {
        try (Cursor row = getReadableDatabase().rawQuery("SELECT 1 FROM session", null)) {
            return row.moveToFirst();
        }
    }

    void begin(String owner, String id) {
        getWritableDatabase().execSQL("INSERT INTO session(slot,owner,run) VALUES(1,?,?)",
            new Object[] { owner, id });
    }

    void append(long epochMs, Location fix) {
        ContentValues point = new ContentValues(5);
        point.put("t", epochMs);
        point.put("lat", fix.getLatitude());
        point.put("lng", fix.getLongitude());
        point.put("accuracy", fix.getAccuracy());
        if (fix.hasSpeed() && Float.isFinite(fix.getSpeed()) && fix.getSpeed() >= 0) {
            point.put("speed", fix.getSpeed());
        }
        getWritableDatabase().insertOrThrow("fixes", null, point);
    }

    void end(String reason) {
        getWritableDatabase().execSQL("UPDATE session SET reason=?", new Object[] { reason });
    }

    void clear(String owner, String id) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            if (db.delete("session", "owner=? AND run=?", new String[] { owner, id }) == 1) {
                db.delete("fixes", null, null);
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    JSObject read(String owner, int offset, boolean collecting) {
        JSONArray fixes = new JSONArray();
        JSObject result = new JSObject().put("id", JSONObject.NULL)
            .put("active", false).put("fixes", fixes).put("more", false);
        SQLiteDatabase db = getReadableDatabase();
        try (Cursor row = db.rawQuery("SELECT run,reason FROM session WHERE owner=?", new String[] { owner })) {
            if (!row.moveToFirst()) return result;
            result.put("id", row.getString(0));
            String reason = row.getString(1);
            if (reason == null && collecting) result.put("active", true);
            else if (reason == null) result.put("error", "측정이 중단돼 마지막으로 받은 위치까지 복구했어요.");
            else if (!reason.isEmpty()) result.put("error", reason);
        }
        // Row IDs start at one for each empty table. No individual fix is deleted.
        try (Cursor rows = db.rawQuery(
            "SELECT t,lat,lng,accuracy,speed FROM fixes WHERE seq>? ORDER BY seq LIMIT " + (PAGE_SIZE + 1),
            new String[] { Integer.toString(offset) }
        )) {
            while (rows.moveToNext()) {
                if (fixes.length() == PAGE_SIZE) {
                    result.put("more", true);
                    break;
                }
                fixes.put(new JSObject().put("t", rows.getLong(0)).put("lat", rows.getDouble(1))
                    .put("lng", rows.getDouble(2)).put("accuracy", rows.getDouble(3))
                    .put("speed", rows.isNull(4) ? JSONObject.NULL : rows.getDouble(4)));
            }
        }
        return result;
    }
}
