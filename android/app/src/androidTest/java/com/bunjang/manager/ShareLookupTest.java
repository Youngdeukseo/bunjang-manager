package com.bunjang.manager;

import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.lang.reflect.Method;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class ShareLookupTest {
    private void deliver(MainActivity activity, Intent intent) {
        try {
            Method method = MainActivity.class.getDeclaredMethod("captureShare", Intent.class);
            method.setAccessible(true);
            method.invoke(activity, intent);
        } catch (Exception e) { throw new AssertionError(e); }
    }
    @Test public void textShareConsumedOnce() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                MainActivity.ShareInbox inbox = activity.new ShareInbox();
                Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain");
                intent.putExtra(Intent.EXTRA_TEXT, "Test product https://m.bunjang.co.kr/products/460952090");
                deliver(activity, intent);
                assertTrue(inbox.take().contains("460952090"));
                assertEquals("", inbox.take());
                deliver(activity, intent);
                assertEquals("", inbox.take());
            });
        }
    }
    @Test public void imageShareRunsRealOcr() throws Exception {
        AtomicReference<MainActivity.ShareInbox> inbox = new AtomicReference<>();
        AtomicReference<File> fixture = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                try {
                    Bitmap bitmap = Bitmap.createBitmap(1000, 400, Bitmap.Config.ARGB_8888);
                    Canvas canvas = new Canvas(bitmap);
                    canvas.drawColor(Color.WHITE);
                    Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
                    paint.setColor(Color.BLACK);
                    paint.setTextSize(84);
                    canvas.drawText("Pokemon Card", 40, 120, paint);
                    canvas.drawText("27,000", 40, 260, paint);
                    File file = new File(activity.getCacheDir(), "ocr-regression.png");
                    fixture.set(file);
                    try (FileOutputStream out = new FileOutputStream(file)) { bitmap.compress(Bitmap.CompressFormat.PNG, 100, out); }
                    bitmap.recycle();
                    Uri uri = androidx.core.content.FileProvider.getUriForFile(activity, activity.getPackageName()+".fileprovider", file);
                    Intent intent = new Intent(Intent.ACTION_SEND).setType("image/png");
                    intent.putExtra(Intent.EXTRA_STREAM, uri);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    inbox.set(activity.new ShareInbox());
                    deliver(activity, intent);
                } catch (Exception e) { throw new AssertionError(e); }
            });
            String raw = "";
            long deadline = android.os.SystemClock.elapsedRealtime() + 60000;
            while (android.os.SystemClock.elapsedRealtime() < deadline) {
                raw = inbox.get().takeOcr();
                if (!raw.isEmpty()) break;
                Thread.sleep(250);
            }
            assertFalse("OCR did not return", raw.isEmpty());
            JSONObject result = new JSONObject(raw);
            assertFalse(result.toString(), result.has("error"));
            assertTrue(result.toString(), result.getString("text").replaceAll("[^0-9]", "").contains("27000"));
            assertTrue(result.getJSONArray("lines").length() > 0);
            assertEquals("", inbox.get().takeOcr());
            assertFalse(inbox.get().isScanning());
        } finally { if (fixture.get() != null) fixture.get().delete(); }
    }
    @Test public void missingImageReportsError() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                MainActivity.ShareInbox inbox = activity.new ShareInbox();
                deliver(activity, new Intent(Intent.ACTION_SEND).setType("image/png"));
                assertTrue(inbox.takeOcr().contains("error"));
                assertFalse(inbox.isScanning());
            });
        }
    }
}
