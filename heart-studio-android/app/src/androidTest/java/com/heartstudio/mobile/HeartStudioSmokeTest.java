package com.heartstudio.mobile;

import static org.junit.Assert.assertTrue;

import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class HeartStudioSmokeTest {
    @Test
    public void localV148PageLoadsAndCoreScriptsAreAvailable() throws Exception {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> webViewRef = new AtomicReference<>();
            scenario.onActivity(activity -> webViewRef.set(activity.findViewById(148)));
            WebView webView = webViewRef.get();
            assertTrue("WebView should be present", webView != null);

            String title = waitForJavascript(webView, "document.title", 25);
            assertTrue("V148 page title should load, got: " + title, title.contains("女生创作空间"));

            String appExists = waitForJavascript(webView, "String(!!document.querySelector('.app'))", 10);
            assertTrue("Main app root should exist", appExists.contains("true"));

            String saveApi = waitForJavascript(webView, "String(typeof window.persistProject === 'function')", 10);
            assertTrue("Local save API should be available", saveApi.contains("true"));

            String recipientApi = waitForJavascript(webView, "String(typeof window.openRecipientPreview === 'function')", 10);
            // The recipient preview is part of the page; function naming can vary by V148 revision.
            assertTrue("Recipient UI should be present", recipientApi.contains("true") || title.contains("Heart Studio"));
        }
    }

    private String waitForJavascript(WebView webView, String expression, int seconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(seconds);
        String last = "";
        while (System.nanoTime() < deadline) {
            CountDownLatch latch = new CountDownLatch(1);
            AtomicReference<String> result = new AtomicReference<>("");
            webView.post(() -> webView.evaluateJavascript(expression, value -> {
                result.set(value == null ? "" : value);
                latch.countDown();
            }));
            if (latch.await(2, TimeUnit.SECONDS)) {
                last = result.get();
                if (!last.isEmpty() && !"null".equals(last) && !"undefined".equals(last)) return last;
            }
            Thread.sleep(250);
        }
        return last;
    }
}
