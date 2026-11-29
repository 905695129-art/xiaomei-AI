# Heart Studio V148 Android test build

This is a native Android WebView shell around the exact V148 HTML preview. The HTML is packaged locally in the APK at `app/src/main/assets/index.html`; it does not replace the approved web preview or move the project to another app platform.

## Build in GitHub Actions

The repository workflow `.github/workflows/heart-studio-android.yml` builds a debug APK on GitHub-hosted Ubuntu runners. It installs JDK 17, Android SDK Platform 35 / Build Tools 35.0.0, and Gradle 8.7, then uploads the APK as a downloadable workflow artifact.

## Local build

Open this folder in Android Studio, install Android SDK Platform 35, and build the `:app:assembleDebug` task.

## Device diagnostics

Connect an Android device with USB debugging enabled and filter Logcat:
- `HeartStudioPerf`: periodic V148 page-performance report (when the HTML exposes the diagnostic function).
- `HeartStudioJS`: browser console errors and warnings.

## Honest limitations

- This APK is a V148 local-preview wrapper. Browser localStorage and IndexedDB data are stored on this device.
- It does not add cloud sharing, online accounts, or real payment processing.
- Debug APK is for direct testing, not Play Store distribution.
