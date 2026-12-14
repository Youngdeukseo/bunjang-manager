package com.bunjang.manager;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private String pendingShare = "";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        captureShare(getIntent());
        getBridge().getWebView().addJavascriptInterface(new ShareInbox(), "BunjangShareInbox");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        captureShare(intent);
    }

    private synchronized void captureShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        if (!"text/plain".equals(intent.getType())) return;
        CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (shared != null && shared.length() > 0) {
            pendingShare = shared.toString().substring(0, Math.min(shared.length(), 20000));
        }
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.setAction(Intent.ACTION_MAIN);
    }

    public final class ShareInbox {
        @JavascriptInterface
        public String take() {
            synchronized (MainActivity.this) {
                String text = pendingShare;
                pendingShare = "";
                return text;
            }
        }
    }
}
