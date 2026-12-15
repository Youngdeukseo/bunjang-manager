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
        new Thread(() -> {
            try {
                android.graphics.BitmapFactory.Options bounds = new android.graphics.BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                try (java.io.InputStream in = getContentResolver().openInputStream(uri)) {
                    android.graphics.BitmapFactory.decodeStream(in, null, bounds);
                }
                android.graphics.BitmapFactory.Options opt = new android.graphics.BitmapFactory.Options();
                opt.inPreferredConfig = android.graphics.Bitmap.Config.ARGB_8888;
                opt.inSampleSize = 1;
                while ((long)(bounds.outWidth / opt.inSampleSize) * (bounds.outHeight / opt.inSampleSize) > 24000000L) opt.inSampleSize *= 2;
                android.graphics.Bitmap bitmap;
                try (java.io.InputStream in = getContentResolver().openInputStream(uri)) {
                    bitmap = android.graphics.BitmapFactory.decodeStream(in, null, opt);
                }
                if (bitmap == null) { fail("이미지 열기 실패"); return; }
                TextRecognizer recognizer = TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());
                JSONArray lines = new JSONArray();
                runOnUiThread(() -> scanTile(bitmap, recognizer, lines, 0));
            } catch (Exception e) { fail("이미지 열기 실패"); }
        }).start();
    }
    // Overlapping, width-relative tiles preserve small letters in long screenshots.
    // Convert dark UI text to dark-on-light and retain original image coordinates.
    private void scanTile(android.graphics.Bitmap source, TextRecognizer recognizer, JSONArray lines, int top) {
        int w = source.getWidth(), h = source.getHeight();
        if (top >= h) {
            try {
                JSONObject result = new JSONObject();
                result.put("lines", lines);
                StringBuilder raw = new StringBuilder();
                for(int i=0;i<lines.length();i++){ JSONObject line=lines.optJSONObject(i); if(line!=null) raw.append(line.optString("text")).append("\\n"); }
                result.put("text", raw.toString());
                publish(result);
            } catch (Exception e) { fail("인식 결과 처리 실패"); }
            recognizer.close(); source.recycle(); return;
        }
        final int tileHeight = Math.min(h-top, Math.max(1, w*2));
        final int scaledWidth = Math.max(1, Math.min(1600, Math.max(w, 1080)));
        final float scale = (float)scaledWidth/w;
        final int scaledHeight = Math.max(1, Math.round(tileHeight*scale));
        android.graphics.Bitmap tile = android.graphics.Bitmap.createBitmap(scaledWidth, scaledHeight, android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas canvas = new android.graphics.Canvas(tile);
        android.graphics.Paint paint = new android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG);
        // Detect dark screen background at the left margin, ignoring the product photograph where possible.
        int dark = 0, samples = 0;
        for(int y=top;y<top+tileHeight;y+=Math.max(1,w/20)){
            int c=source.getPixel(Math.min(w-1,Math.max(0,w/40)),y);
            if(android.graphics.Color.red(c)+android.graphics.Color.green(c)+android.graphics.Color.blue(c)<240) dark++;
            samples++;
        }
        android.graphics.ColorMatrix mono = new android.graphics.ColorMatrix();
        mono.setSaturation(0);
        if(dark*2>samples) mono.postConcat(new android.graphics.ColorMatrix(new float[]{-1,0,0,0,255,0,-1,0,0,255,0,0,-1,0,255,0,0,0,1,0}));
        paint.setColorFilter(new android.graphics.ColorMatrixColorFilter(mono));
        canvas.drawBitmap(source,new android.graphics.Rect(0,top,w,top+tileHeight),new android.graphics.Rect(0,0,scaledWidth,scaledHeight),paint);
        recognizer.process(InputImage.fromBitmap(tile,0)).addOnCompleteListener(task -> {
            if(task.isSuccessful() && task.getResult()!=null){
                for(Text.TextBlock block:task.getResult().getTextBlocks()) for(Text.Line line:block.getLines()){
                    try{
                        android.graphics.Rect rect=line.getBoundingBox();
                        if(rect==null) continue;
                        JSONObject item=new JSONObject();
                        int y=top+Math.round(rect.top/scale), x=Math.round(rect.left/scale), height=Math.max(1,Math.round(rect.height()/scale));
                        boolean duplicate=false;
                        for(int i=0;i<lines.length();i++){
                            JSONObject old=lines.optJSONObject(i);
                            if(old!=null && Math.abs(old.optInt("y")-y)<Math.max(4,height/2) && Math.abs(old.optInt("x")-x)<Math.max(4,height/2) && old.optString("text").equals(line.getText())){duplicate=true;break;}
                        }
                        if(!duplicate){item.put("text",line.getText());item.put("y",y);item.put("x",x);item.put("h",height);lines.put(item);}
                    }catch(Exception ignored){}
                }
            }
            tile.recycle();
            if(!task.isSuccessful() && lines.length()==0 && top+tileHeight>=h){recognizer.close();source.recycle();fail("문자 인식 실패");return;}
            int next=top+tileHeight>=h?h:top+Math.max(1,tileHeight-w/3);
            scanTile(source,recognizer,lines,next);
        });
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
