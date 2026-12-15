package com.bunjang.manager;

import android.content.Intent;
import android.os.Bundle;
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
    private volatile String lookupTrace = "대기";
    private String lastShare = "";
    private long lastShareTime = 0;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private static final String EXTRACT = "(function(){if(!/^\\/products\\/\\d+\\/?$/.test(location.pathname))return null;var m=function(k){var e=document.querySelector('meta[property=\"'+k+'\"],meta[name=\"'+k+'\"],meta[itemprop=\"'+k+'\"]');return e&&e.content};var price=null,name='',image='',status='';function walk(o){if(!o||typeof o!=='object')return;if(Array.isArray(o)){o.forEach(walk);return}if((o['@type']==='Product'||(Array.isArray(o['@type'])&&o['@type'].includes('Product')))&&o.offers){var a=Array.isArray(o.offers)?o.offers[0]:o.offers;if(!a.priceCurrency||a.priceCurrency==='KRW'){price=a.price;name=o.name||'';image=Array.isArray(o.image)?o.image[0]:o.image;status=a.availability||''}}if(o['@graph'])walk(o['@graph'])}document.querySelectorAll('script[type=\"application/ld+json\"]').forEach(function(e){try{walk(JSON.parse(e.textContent))}catch(_){}});if(price==null)price=m('product:price:amount')||m('og:price:amount');var p=String(price||'').replace(/,/g,'');if(!/^\\d+$/.test(p)||Number(p)<=0){var candidates=Array.from(document.querySelectorAll('main h1,main h2,main h3,main [class*=\"price\"],main [class*=\"Price\"]')).map(function(e){return (e.innerText||'').trim()}).filter(function(t){return /^[\\d,]+\\s*원$/.test(t)});var unique=Array.from(new Set(candidates.map(function(t){return t.replace(/[^0-9]/g,'')})));if(unique.length!==1)return null;p=unique[0]}return JSON.stringify({price:Number(p),name:name||m('og:title')||'',image:typeof image==='string'?image:(m('og:image')||''),status:status,url:location.origin+location.pathname})})()";
    private boolean allowed(String url) {
        Uri u = Uri.parse(url);
        String host = u.getHost();
        return "https".equals(u.getScheme()) && ("m.bunjang.co.kr".equals(host) || "www.bunjang.co.kr".equals(host) || "bunjang.co.kr".equals(host) || "go.bgzt.shop".equals(host) || "go.bgzt.link".equals(host) || "bunjang.airbridge.io".equals(host));
    }
    // Parse only known product routes and explicit ID fields, including encoded nested links.
    private String productUrl(String raw, int depth) {
        if (raw == null || depth > 8 || raw.length() > 20000) return null;
        raw = raw.trim().replace("&amp;", "&");
        try {
            Uri u = Uri.parse(raw);
            String host = u.getHost(), path = u.getPath(), proto = u.getScheme();
            boolean shop = "m.bunjang.co.kr".equals(host) || "www.bunjang.co.kr".equals(host) || "bunjang.co.kr".equals(host);
            boolean scheme = "bunjang".equals(proto) || "bgzt".equals(proto) || "intent".equals(proto);
            String route = scheme && host != null ? "/" + host + (path == null ? "" : path) : path;
            if ((shop || scheme) && route != null && route.matches("/products?/[0-9]+/?"))
                return "https://m.bunjang.co.kr/products/" + route.replaceAll("[^0-9]", "");
            if ("bunjang".equals(proto) && "goto".equals(host)) {
                String type = u.getQueryParameter("type");
                String val = u.getQueryParameter("val");
                for (String key : new String[]{"https_deeplink","airbridge_deeplink"}) {
                    String nested = productUrl(u.getQueryParameter(key), depth+1);
                    if (nested != null) return nested;
                }
                if (type != null && val != null && type.matches("(?i)products?|product_detail|productDetail|item|pid") && val.matches("[0-9]{5,15}"))
                    return "https://m.bunjang.co.kr/products/" + val;
                String nested = productUrl(val, depth+1);
                if (nested != null) return nested;
            }
            if (scheme && "details".equals(host)) {
                for (String key : new String[]{"id","pid","productId","product_id","productNo","product_no"}) {
                    String value = u.getQueryParameter(key);
                    if (value == null) continue;
                    for (int i=0;i<3;i++) {
                        value = value.trim();
                        if (value.matches("[0-9]{5,15}")) return "https://m.bunjang.co.kr/products/" + value;
                        String decoded = Uri.decode(value);
                        if (decoded.equals(value)) break;
                        value = decoded;
                    }
                    String nested = productUrl(value, depth+1);
                    if (nested != null) return nested;
                }
                if (path != null && path.matches("/[0-9]{5,15}/?")) return "https://m.bunjang.co.kr/products/" + path.replaceAll("[^0-9]", "");
            }
            if (u.isHierarchical() && (allowed(raw) || scheme)) {
                for (String key : new String[]{"url","deeplink_url","deep_link","deeplink","fallback_url","web_url","redirect_url","desktop_url","android_url","browser_fallback_url"}) {
                    String resolved = productUrl(u.getQueryParameter(key), depth+1);
                    if (resolved != null) return resolved;
                }
            }
            if ("intent".equals(proto)) {
                try {
                    Intent intent = Intent.parseUri(raw, Intent.URI_INTENT_SCHEME);
                    String resolved = productUrl(intent.getDataString(), depth+1);
                    if (resolved != null) return resolved;
                    resolved = productUrl(intent.getStringExtra("browser_fallback_url"), depth+1);
                    if (resolved != null) return resolved;
                } catch (Exception ignored) {}
            }
            if (proto == null || raw.startsWith("https%") || raw.startsWith("bunjang%") || raw.startsWith("intent%")) {
                String decoded = Uri.decode(raw);
                if (!decoded.equals(raw)) return productUrl(decoded, depth+1);
            }
        } catch (Exception ignored) {}
        return null;
    }
    private WebView lookupWeb;
    private volatile long generation = 0;
    private void finishLookup(long gen, String id, JSONObject data) {
        if (gen != generation) return;
        generation++;
        try { data.put("id", id); data.put("trace", lookupTrace); } catch (Exception ignored) {}
        synchronized (this) { lookupResult = data.toString(); }
        if (lookupWeb != null) {
            WebView old = lookupWeb;
            lookupWeb = null;
            old.stopLoading();
            old.destroy();
        }
    }
    private JSONObject failure(String message) {
        JSONObject result = new JSONObject();
        try { result.put("error", message); } catch (Exception ignored) {}
        return result;
    }
    private void startLookup(String id, String url) {
        final long gen = ++generation;
        lookupTrace = "단축 링크 확인";
        if (lookupWeb != null) { lookupWeb.stopLoading(); lookupWeb.destroy(); lookupWeb = null; }
        if (!allowed(url)) { finishLookup(gen, id, failure("지원하지 않는 상품 링크")); return; }
        // Resolve standard HTTPS redirects first. Never launch external apps or bypass access restrictions.
        new Thread(() -> {
            String current = url;
            try {
                for (int i = 0; i < 6; i++) {
                    String direct = productUrl(current, 0);
                    if (direct != null) { current = direct; break; }
                    if (!allowed(current)) break;
                    java.net.HttpURLConnection conn = (java.net.HttpURLConnection) new java.net.URL(current).openConnection();
                    try {
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(4000); conn.setReadTimeout(4000);
                        int code = conn.getResponseCode();
                        if (gen == generation) lookupTrace = "HTTP " + code + " · " + Uri.parse(current).getHost();
                        if (code < 300 || code >= 400) break;
                        String location = conn.getHeaderField("Location");
                        if (location == null) break;
                        String directNext = productUrl(location, 0);
                        if (directNext != null) { current = directNext; break; }
                        String next = new java.net.URL(new java.net.URL(current), location).toString();
                        if (!allowed(next)) break;
                        current = next;
                    } finally { conn.disconnect(); }
                }
            } catch (Exception error) { if (gen == generation) lookupTrace = "링크 연결 오류: " + error.getClass().getSimpleName(); }
            final String target = current;
            runOnUiThread(() -> { if (gen == generation) loadProduct(gen, id, target); });
        }).start();
        handler.postDelayed(() -> finishLookup(gen, id, failure("가격 조회 시간 초과")), 25000);
    }
    private boolean routeLookup(WebView web, long gen, String id, String target) {
        if (gen != generation) return true;
        lookupTrace = "이동 요청: " + Uri.parse(target).getScheme() + " · " + Uri.parse(target).getHost();
        try {
            Uri parsed = Uri.parse(target);
            lookupTrace += " · 키: " + parsed.getQueryParameterNames().toString();
            String value = parsed.getQueryParameter("id");
            if (value != null) lookupTrace += " · id 형식: " + (value.matches("[0-9]+") ? "숫자" : value.matches(".*%[0-9A-Fa-f]{2}.*") ? "인코딩" : "문자") + "(" + value.length() + "자)";
            String nested = parsed.getQueryParameter("url");
            if (nested != null) {
                Uri n = Uri.parse(nested);
                lookupTrace += " · url 구조: " + n.getScheme() + "://" + n.getHost() + n.getPath();
                if (n.isHierarchical()) {
                    lookupTrace += " · 내부 키: " + n.getQueryParameterNames();
                    String t = n.getQueryParameter("type"), gotoValue = n.getQueryParameter("val");
                    if (t != null && t.matches("[A-Za-z0-9_-]{1,40}")) lookupTrace += " · type=" + t;
                    if (gotoValue != null) lookupTrace += " · val=" + (gotoValue.matches("[0-9]{5,15}") ? gotoValue : "문자(" + gotoValue.length() + ")");
                    for (String key : new String[]{"https_deeplink","airbridge_deeplink"}) {
                        String link = n.getQueryParameter(key);
                        if (link != null) {
                            Uri l = Uri.parse(link);
                            lookupTrace += " · " + key + ": " + l.getScheme() + "://" + l.getHost() + l.getPath();
                        }
                    }
                    for (String key : new String[]{"id","pid","productId","product_id","productNo","product_no"}) {
                        String v = n.getQueryParameter(key);
                        if (v != null) lookupTrace += " · 내부 " + key + ": " + (v.matches("[0-9]+") ? v : "문자(" + v.length() + ")");
                    }
                }
            }
            if (value != null && value.matches("[A-Za-z0-9_-]{1,30}")) lookupTrace += " · 공개 링크 id: " + value;
        } catch (Exception ignored) {}
        String direct = productUrl(target, 0);
        if (direct != null && !direct.equals(target)) {
            lookupTrace += " → 상품 " + Uri.parse(direct).getLastPathSegment();
            handler.post(() -> { if (gen == generation && lookupWeb == web) web.loadUrl(direct); });
            return true;
        }
        if (!allowed(target)) {
            String reason = "상품 링크 변환 실패: " + Uri.parse(target).getScheme();
            handler.post(() -> finishLookup(gen, id, failure(reason)));
            return true;
        }
        return false;
    }
    private void loadProduct(long gen, String id, String url) {
        lookupTrace += " → 웹 조회 " + Uri.parse(url).getHost();
        final WebView web = new WebView(this);
        lookupWeb = web;
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.layout(0, 0, 1080, 1920);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                if (gen == generation) lookupTrace = "페이지 로딩 완료: " + Uri.parse(url).getHost() + (productUrl(url, 0) != null ? " · 상품 페이지" : " · 상품 ID 미확인");
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return req.isForMainFrame() && routeLookup(web, gen, id, req.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String target) {
                return routeLookup(web, gen, id, target);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) handler.post(() -> finishLookup(gen, id, failure("페이지 접속 실패 (" + err.getErrorCode() + ")")));
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse err) {
                if (req.isForMainFrame()) handler.post(() -> finishLookup(gen, id, failure("페이지 응답 오류 (" + err.getStatusCode() + ")")));
            }
        });
        web.loadUrl(url);
        handler.postDelayed(new Runnable() {
            @Override public void run() {
                if (gen != generation || lookupWeb != web) return;
                if (!allowed(web.getUrl() == null ? "" : web.getUrl())) { handler.postDelayed(this, 1000); return; }
                web.evaluateJavascript(EXTRACT, value -> {
                    if (gen != generation) return;
                    try {
                        Object decoded = new JSONTokener(value).nextValue();
                        if (decoded instanceof String) {
                            JSONObject data = new JSONObject((String) decoded);
                            if (data.optLong("price") > 0) { handler.post(() -> finishLookup(gen, id, data)); return; }
                        }
                    } catch (Exception ignored) {}
                    handler.postDelayed(this, 1000);
                });
            }
        }, 1000);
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
            String value = shared.toString().substring(0, Math.min(shared.length(), 20000));
            long now = android.os.SystemClock.elapsedRealtime();
            if (!value.equals(lastShare) || now - lastShareTime > 3000) {
                pendingShare = value; lastShare = value; lastShareTime = now;
            }
        }
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.setAction(Intent.ACTION_MAIN);
    }

    public final class ShareInbox {
        @JavascriptInterface public void lookup(String id, String url) { runOnUiThread(() -> startLookup(id, url)); }
        @JavascriptInterface public String lookupStatus() { return lookupTrace; }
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
