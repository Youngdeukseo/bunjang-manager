package com.bunjang.manager;

import android.content.Intent;
import android.os.Bundle;
import android.app.Dialog;
import android.graphics.Color;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Button;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import org.json.JSONObject;
import org.json.JSONTokener;
import android.webkit.JavascriptInterface;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private String pendingShare = "";
    private String lookupResult = "";
    private Dialog lookupDialog;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static final String EXTRACT = "(function(){if(!/^\\/products\\/\\d+\\/?$/.test(location.pathname))return null;var m=function(k){var e=document.querySelector('meta[property=\"'+k+'\"],meta[name=\"'+k+'\"],meta[itemprop=\"'+k+'\"]');return e&&e.content};var price=null,name='',image='',status='';function walk(o){if(!o||typeof o!=='object')return;if(Array.isArray(o)){o.forEach(walk);return}if((o['@type']==='Product'||(Array.isArray(o['@type'])&&o['@type'].includes('Product')))&&o.offers){var a=Array.isArray(o.offers)?o.offers[0]:o.offers;if(!a.priceCurrency||a.priceCurrency==='KRW'){price=a.price;name=o.name||'';image=Array.isArray(o.image)?o.image[0]:o.image;status=a.availability||''}}if(o['@graph'])walk(o['@graph'])}document.querySelectorAll('script[type=\"application/ld+json\"]').forEach(function(e){try{walk(JSON.parse(e.textContent))}catch(_){}});if(price==null)price=m('product:price:amount')||m('og:price:amount');var p=String(price||'').replace(/,/g,'');if(!/^\\d+$/.test(p)||Number(p)<=0){var candidates=Array.from(document.querySelectorAll('main h1,main h2,main h3,main [class*=\"price\"],main [class*=\"Price\"]')).map(function(e){return (e.innerText||'').trim()}).filter(function(t){return /^[\\d,]+\\s*원$/.test(t)});var unique=Array.from(new Set(candidates.map(function(t){return t.replace(/[^0-9]/g,'')})));if(unique.length!==1)return null;p=unique[0]}return JSON.stringify({price:Number(p),name:name||m('og:title')||'',image:typeof image==='string'?image:(m('og:image')||''),status:status,url:location.origin+location.pathname})})()";
    private boolean allowed(String url) {
        Uri u = Uri.parse(url);
        String host = u.getHost();
        return "https".equals(u.getScheme()) && ("m.bunjang.co.kr".equals(host) || "www.bunjang.co.kr".equals(host) || "bunjang.co.kr".equals(host) || "go.bgzt.shop".equals(host) || "go.bgzt.link".equals(host));
    }
    private void finishLookup(String id, JSONObject data) {
        try { data.put("id", id); } catch (Exception ignored) {}
        synchronized (this) { lookupResult = data.toString(); }
        if (lookupDialog != null) lookupDialog.dismiss();
    }
    private void startLookup(String id, String url) {
        if (lookupDialog != null) lookupDialog.dismiss();
        if (!allowed(url)) { finishLookup(id, new JSONObject()); return; }
        final Dialog dialog = new Dialog(this);
        lookupDialog = dialog;
        final WebView web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setBackgroundColor(Color.WHITE);
        final TextView info = new TextView(this);
        info.setText("번개장터 상품 페이지 조회 중…");
        info.setTextColor(Color.BLACK);
        info.setPadding(24,24,24,24);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                info.setText("상품 가격 확인 중…");
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && lookupDialog == dialog) {
                    JSONObject result = new JSONObject();
                    try { result.put("error", "페이지 접속 실패 (" + error.getErrorCode() + ")"); } catch (Exception ignored) {}
                    finishLookup(id, result);
                }
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
                if (request.isForMainFrame() && lookupDialog == dialog) {
                    JSONObject result = new JSONObject();
                    try { result.put("error", "페이지 응답 오류 (" + error.getStatusCode() + ")"); } catch (Exception ignored) {}
                    finishLookup(id, result);
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !allowed(request.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String target) {
                return !allowed(target);
            }
        });
        dialog.setTitle("번개장터 상품 가격 조회");
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setBackgroundColor(Color.WHITE);
        panel.addView(info);
        Button cancel = new Button(this);
        cancel.setText("조회 취소 · 직접 입력");
        cancel.setOnClickListener(v -> dialog.dismiss());
        panel.addView(cancel);
        panel.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        dialog.setContentView(panel);
        dialog.setOnDismissListener(d -> {
            if (lookupDialog == dialog) lookupDialog = null;
            web.stopLoading(); web.destroy();
            synchronized (this) {
                if (lookupResult.isEmpty()) {
                    try { lookupResult = new JSONObject().put("id", id).toString(); } catch (Exception ignored) {}
                }
            }
        });
        dialog.show();
        if (dialog.getWindow() != null) dialog.getWindow().setLayout(-1, -1);
        web.loadUrl(url);
        handler.postDelayed(new Runnable() {
            int tries = 0;
            @Override public void run() {
                if (lookupDialog != dialog || !dialog.isShowing()) return;
                if (++tries > 8) {
                    JSONObject result = new JSONObject();
                    try { result.put("error", "상품 페이지에서 가격을 찾지 못했거나 연결 시간이 초과됐어요"); } catch (Exception ignored) {}
                    finishLookup(id, result); return;
                }
                if (!allowed(web.getUrl() == null ? "" : web.getUrl())) { handler.postDelayed(this, 1500); return; }
                web.evaluateJavascript(EXTRACT, value -> {
                    if (lookupDialog != dialog) return;
                    try {
                        Object decoded = new JSONTokener(value).nextValue();
                        if (decoded instanceof String) {
                            JSONObject data = new JSONObject((String) decoded);
                            if (data.optLong("price") > 0) { finishLookup(id, data); return; }
                        }
                    } catch (Exception ignored) {}
                    handler.postDelayed(this, 1500);
                });
            }
        }, 2000);
    }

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
        @JavascriptInterface public void lookup(String id, String url) { runOnUiThread(() -> startLookup(id, url)); }
        @JavascriptInterface public String takeLookup() { synchronized (MainActivity.this) { String result = lookupResult; lookupResult = ""; return result; } }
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
