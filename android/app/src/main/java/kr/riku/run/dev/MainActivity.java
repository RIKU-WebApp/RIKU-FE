package kr.riku.run.dev;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(RikuGpsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
