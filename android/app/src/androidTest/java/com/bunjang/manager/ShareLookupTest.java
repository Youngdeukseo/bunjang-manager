package com.bunjang.manager;

import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.lang.reflect.Method;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class ShareLookupTest {
    @Test public void productRoutes() throws Exception {
        androidx.test.core.app.ActivityScenario<MainActivity> scenario = androidx.test.core.app.ActivityScenario.launch(MainActivity.class);
        try {
            scenario.onActivity(activity -> {
                try {
                    Method parser = MainActivity.class.getDeclaredMethod("productUrl", String.class, int.class);
                    parser.setAccessible(true);
                    String expected = "https://m.bunjang.co.kr/products/457580995";
                    String[] cases = {
                        expected,
                        "intent://details?id=457580995&referrer=share#Intent;scheme=bunjang;end",
                        "intent://details?id=%2534%2535%2537%2535%2538%2530%2539%2539%2535#Intent;scheme=bunjang;end",
                        "intent://details?id=unknown&url=https%253A%252F%252Fm.bunjang.co.kr%252Fproducts%252F457580995#Intent;scheme=bunjang;end",
                        "https://bunjang.airbridge.io/test?deeplink_url=bunjang%3A%2F%2Fdetails%3Fid%3D457580995"
                    };
                    for (String input : cases) assertEquals(input, expected, parser.invoke(activity, input, 0));
                    assertNull(parser.invoke(activity, "https://example.com/products/457580995", 0));
                    assertNull(parser.invoke(activity, "intent://details?referrer=457580995#Intent;scheme=bunjang;end", 0));
                } catch (ReflectiveOperationException ex) { throw new AssertionError(ex); }
            });
        } finally { scenario.close(); }
    }

    @Test public void priceExtractionInRealWebView() throws Exception {
        Field f = MainActivity.class.getDeclaredField("EXTRACT");
        f.setAccessible(true);
        String js = (String) f.get(null);
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        AtomicReference<WebView> ref = new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            WebView web = new WebView(InstrumentationRegistry.getInstrumentation().getTargetContext());
            ref.set(web);
            web.getSettings().setJavaScriptEnabled(true);
            web.setWebViewClient(new WebViewClient() {
                @Override public void onPageFinished(WebView view, String url) {
                    view.evaluateJavascript(js, value -> { result.set(value); done.countDown(); });
                }
            });
            web.loadDataWithBaseURL("https://m.bunjang.co.kr/products/457580995",
                "<html><head><script type='application/ld+json'>{\"@type\":\"Product\",\"name\":\"Test product\",\"offers\":{\"price\":27000,\"priceCurrency\":\"KRW\"}}</script></head><body>Test product</body></html>",
                "text/html", "UTF-8", null);
        });
        try {
            assertTrue("WebView result timeout", done.await(20, TimeUnit.SECONDS));
            Object decoded = new JSONTokener(result.get()).nextValue();
            assertTrue("Missing extracted JSON: " + result.get(), decoded instanceof String);
            assertEquals(27000, new JSONObject((String) decoded).getInt("price"));
        } finally {
            InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> { if (ref.get() != null) ref.get().destroy(); });
        }
    }
    @Test public void liveSharedProductLookup() throws Exception {
        // Public share link previously supplied by the owner; read only, never save to Sheets.
        final String link = "https://go.bgzt.link/9jjay5s";
        androidx.test.core.app.ActivityScenario<MainActivity> scenario = androidx.test.core.app.ActivityScenario.launch(MainActivity.class);
        AtomicReference<MainActivity.ShareInbox> inbox = new AtomicReference<>();
        try {
            scenario.onActivity(activity -> {
                MainActivity.ShareInbox bridge = activity.new ShareInbox();
                inbox.set(bridge);
                bridge.lookup("live-ci", link);
            });
            String raw = "";
            long deadline = android.os.SystemClock.elapsedRealtime() + 40000;
            while (android.os.SystemClock.elapsedRealtime() < deadline) {
                raw = inbox.get().takeLookup();
                if (!raw.isEmpty()) break;
                Thread.sleep(500);
            }
            assertFalse("Live lookup did not return: " + inbox.get().lookupStatus(), raw.isEmpty());
            JSONObject result = new JSONObject(raw);
            assertEquals("live-ci", result.getString("id"));
            assertTrue("Live lookup failed: " + result.optString("error") + " / " + result.optString("trace"), result.optLong("price") > 0);
            assertTrue("Missing canonical product URL", result.optString("url").matches("https://(m\\\\.|www\\\\.)?bunjang\\\\.co\\\\.kr/products/[0-9]+/?"));
            android.util.Log.i("BunjangLiveTest", "Public product lookup passed: price=" + result.getLong("price") + ", url=" + result.getString("url"));
        } finally { scenario.close(); }
    }
}
