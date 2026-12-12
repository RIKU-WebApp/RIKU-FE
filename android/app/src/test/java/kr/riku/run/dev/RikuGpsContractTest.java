package kr.riku.run.dev;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.junit.Test;

public final class RikuGpsContractTest {
    @Test
    public void webBridgeExposesOnlyTheFourPromiseMethods() {
        CapacitorPlugin plugin = RikuGpsPlugin.class.getAnnotation(CapacitorPlugin.class);
        assertEquals("RikuGps", plugin.name());
        Set<String> names = new HashSet<>();
        for (Method method : RikuGpsPlugin.class.getDeclaredMethods()) {
            PluginMethod endpoint = method.getAnnotation(PluginMethod.class);
            if (endpoint == null) continue;
            assertTrue(names.add(method.getName()));
            assertTrue(Modifier.isPublic(method.getModifiers()));
            assertArrayEquals(new Class<?>[] { PluginCall.class }, method.getParameterTypes());
            assertEquals(PluginMethod.RETURN_PROMISE, endpoint.returnType());
        }
        assertEquals(new HashSet<>(Arrays.asList("start", "read", "stop", "clear")), names);
    }

    @Test
    public void runtimePermissionGroupsAreScopedToLocationAndNotifications() {
        Map<String, Set<String>> groups = new HashMap<>();
        for (Permission permission : RikuGpsPlugin.class.getAnnotation(CapacitorPlugin.class).permissions()) {
            groups.put(permission.alias(), new HashSet<>(Arrays.asList(permission.strings())));
        }
        assertEquals(2, groups.size());
        assertEquals(new HashSet<>(Arrays.asList(
            Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION
        )), groups.get("location"));
        assertEquals(new HashSet<>(Arrays.asList(Manifest.permission.POST_NOTIFICATIONS)),
            groups.get("notifications"));
    }
}
