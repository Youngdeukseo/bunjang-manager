package com.bunjang.manager;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions;
import org.json.JSONObject;
import org.json.JSONArray;

public class MainActivity extends BridgeActivity {
    private String pendingShare = "", pendingOcr = "";
    private boolean scanning = false;
    private static final int PICK_IMAGE = 791;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getBridge().getWebView().addJavascriptInterface(new ShareInbox(), "BunjangShareInbox");
        captureShare(getIntent());
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        captureShare(intent);
    }
    private void captureShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType();
        if (type != null && type.startsWith("image/")) {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri == null && intent.getClipData() != null && intent.getClipData().getItemCount() > 0) uri = intent.getClipData().getItemAt(0).getUri();
            intent.setAction(Intent.ACTION_MAIN);
            intent.removeExtra(Intent.EXTRA_STREAM);
            scan(uri);
        } else if ("text/plain".equals(type)) {
            CharSequence shared = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            synchronized (this) { if (shared != null) pendingShare = shared.toString().substring(0, Math.min(shared.length(), 20000)); }
            intent.removeExtra(Intent.EXTRA_TEXT);
            intent.setAction(Intent.ACTION_MAIN);
        }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK_IMAGE && result == RESULT_OK && data != null) scan(data.getData());
    }
    private void publish(JSONObject result) {
        synchronized (this) { pendingOcr = result.toString(); scanning = false; }
    }
    private void fail(String message) {
        JSONObject result = new JSONObject();
        try { result.put("error", message); } catch (Exception ignored) {}
        publish(result);
    }
    private void scan(Uri uri) {
        synchronized (this) { if (scanning) return; scanning = true; pendingOcr = ""; }
        if (uri == null || !"content".equals(uri.getScheme())) { fail("이미지를 읽지 못했어요"); return; }
        try {
            InputImage image = InputImage.fromFilePath(this, uri);
            TextRecognizer recognizer = TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());
            recognizer.process(image).addOnSuccessListener(text -> {
                try {
                    JSONObject result = new JSONObject();
                    JSONArray lines = new JSONArray();
                    for (Text.TextBlock block : text.getTextBlocks()) {
                        for (Text.Line line : block.getLines()) {
                            JSONObject item = new JSONObject();
                            item.put("text", line.getText());
                            android.graphics.Rect rect = line.getBoundingBox();
                            if (rect != null) { item.put("y", rect.top); item.put("x", rect.left); item.put("h", rect.height()); }
                            lines.put(item);
                        }
                    }
                    result.put("text", text.getText());
                    result.put("lines", lines);
                    publish(result);
                } catch (Exception e) { fail("인식 결과 처리 실패"); }
            }).addOnFailureListener(e -> fail("문자 인식 실패")).addOnCompleteListener(task -> recognizer.close());
        } catch (Exception e) { fail("이미지 열기 실패"); }
    }
    public final class ShareInbox {
        @JavascriptInterface public void pickImage() {
            runOnUiThread(() -> {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.setType("image/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                startActivityForResult(intent, PICK_IMAGE);
            });
        }
        @JavascriptInterface public boolean isScanning() { synchronized (MainActivity.this) { return scanning; } }
        @JavascriptInterface public String takeOcr() { synchronized (MainActivity.this) { String result = pendingOcr; pendingOcr = ""; return result; } }
        @JavascriptInterface public String take() { synchronized (MainActivity.this) { String result = pendingShare; pendingShare = ""; return result; } }
    }
}
