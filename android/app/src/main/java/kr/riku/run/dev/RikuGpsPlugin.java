package kr.riku.run.dev;

import android.Manifest;
import android.os.Build;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "RikuGps",
    permissions = {
        @Permission(alias = "location", strings = {
            Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION
        }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class RikuGpsPlugin extends Plugin {
    private static final String INVALID = "러닝 기록 정보를 확인해 주세요.";
    private static final String CANCELLED = "러닝 시작을 취소했어요.";
    // Accessed on the main thread. Revoking a pending start must also cancel
    // its permission result, even if another screen owns the WebView by then.
    private PluginCall requesting;
    private boolean cancelled;

    private static boolean valid(String value) {
        return value != null && !value.trim().isEmpty() && value.length() <= 512;
    }

    private static boolean identified(PluginCall call) {
        return valid(call.getString("owner")) && valid(call.getString("id"));
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!identified(call)) {
            call.reject(INVALID);
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (requesting != null) {
                call.reject("이미 위치 권한을 확인하고 있어요.");
                return;
            }
            if (!visible()) {
                call.reject("앱을 화면에 연 상태에서 시작해 주세요.");
                return;
            }
            boolean location = getPermissionState("location") != PermissionState.GRANTED;
            boolean notify = Build.VERSION.SDK_INT >= 33 &&
                getPermissionState("notifications") == PermissionState.PROMPT;
            if (!location && !notify) {
                launch(call);
                return;
            }
            requesting = call;
            cancelled = false;
            String[] aliases = location && notify ? new String[] { "location", "notifications" }
                : new String[] { location ? "location" : "notifications" };
            try {
                requestPermissionForAliases(aliases, call, "afterPermissions");
            } catch (RuntimeException e) {
                requesting = null;
                call.reject("위치 권한을 요청하지 못했어요. 앱 설정을 확인해 주세요.");
            }
        });
    }

    private boolean visible() {
        return getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
    }

    @PermissionCallback
    private void afterPermissions(PluginCall call) {
        if (requesting != call) return;
        requesting = null;
        if (cancelled) call.reject(CANCELLED);
        else launch(call);
    }

    private void launch(PluginCall call) {
        if (!visible()) {
            call.reject("앱을 화면에 연 상태에서 다시 시작해 주세요.");
        } else if (getPermissionState("location") != PermissionState.GRANTED) {
            call.reject("앱 권한에서 위치 접근과 정확한 위치를 허용해 주세요.");
        } else {
            RunLocationService.start(getContext().getApplicationContext(), call);
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        Integer offset = call.getInt("offset");
        if (!valid(call.getString("owner")) || offset == null || offset < 0) {
            call.reject(INVALID);
            return;
        }
        RunLocationService.read(getContext().getApplicationContext(), call, offset);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (!identified(call)) {
            call.reject(INVALID);
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (requesting != null && call.getString("owner").equals(requesting.getString("owner")) &&
                call.getString("id").equals(requesting.getString("id"))) cancelled = true;
            RunLocationService.stop(call);
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        if (!identified(call)) {
            call.reject(INVALID);
            return;
        }
        RunLocationService.clear(getContext().getApplicationContext(), call);
    }

    @Override
    protected void handleOnDestroy() {
        // Do not stop a user-started service when Android recreates the Activity.
        cancelled = true;
    }
}
