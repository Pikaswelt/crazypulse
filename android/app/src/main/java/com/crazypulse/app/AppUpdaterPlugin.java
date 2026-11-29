package com.crazypulse.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String GITHUB_LATEST_API =
            "https://api.github.com/repos/Pikaswelt/crazypulse/releases/latest";
    private static final Pattern SEMVER_PATTERN = Pattern.compile("(\\d+)\\.(\\d+)\\.(\\d+)");

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final OkHttpClient httpClient = new OkHttpClient.Builder()
            .followRedirects(true)
            .followSslRedirects(true)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .build();

    private volatile boolean checkInFlight = false;
    private volatile File pendingInstallAfterPermission = null;

    private File getPendingUpdateDir() {
        File dir = new File(getContext().getFilesDir(), "pending-update");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private File getPendingMetaFile() {
        return new File(getContext().getFilesDir(), "pending-update.json");
    }

    private String getInstalledVersionName() {
        try {
            Context ctx = getContext();
            PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return pInfo.versionName != null ? pInfo.versionName : "0.0.0";
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    private int[] normalizeSemver(String raw) {
        if (raw == null) return new int[] {0, 0, 0};
        Matcher m = SEMVER_PATTERN.matcher(raw);
        if (!m.find()) return new int[] {0, 0, 0};
        try {
            return new int[] {
                    Integer.parseInt(m.group(1)),
                    Integer.parseInt(m.group(2)),
                    Integer.parseInt(m.group(3))
            };
        } catch (NumberFormatException e) {
            return new int[] {0, 0, 0};
        }
    }

    private boolean isNewerVersion(String remoteVer, String currentVer) {
        int[] r = normalizeSemver(remoteVer);
        int[] c = normalizeSemver(currentVer);
        for (int i = 0; i < 3; i++) {
            if (r[i] > c[i]) return true;
            if (r[i] < c[i]) return false;
        }
        return false;
    }

    private boolean isAllowedGitHubAssetUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            URL u = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
            return "github.com".equals(host) || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    private void emitProgress(String status, int percent, long downloadedBytes, long totalBytes, String message) {
        JSObject data = new JSObject();
        data.put("status", status);
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        data.put("message", message);
        notifyListeners("updateProgress", data);
    }

    private void cleanupStagedUpdate() {
        try {
            File meta = getPendingMetaFile();
            if (meta.exists()) {
                //noinspection ResultOfMethodCallIgnored
                meta.delete();
            }
        } catch (Exception ignored) {
        }
        try {
            File dir = new File(getContext().getFilesDir(), "pending-update");
            if (dir.exists()) {
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File f : files) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        JSObject res = new JSObject();
        res.put("version", getInstalledVersionName());
        call.resolve(res);
    }

    @PluginMethod
    public void applyPendingUpdateOnStartup(PluginCall call) {
        JSObject res = new JSObject();
        File metaFile = getPendingMetaFile();
        if (!metaFile.exists()) {
            res.put("launched", false);
            call.resolve(res);
            return;
        }

        try {
            String raw = readFileUtf8(metaFile);
            JSONObject meta = new JSONObject(raw);
            String stagedVersion = meta.optString("version", "");
            String apkPath = meta.optString("apkPath", "");
            File apkFile = apkPath.isEmpty() ? null : new File(apkPath);

            if (apkFile == null || !apkFile.exists() || !isNewerVersion(stagedVersion, getInstalledVersionName())) {
                cleanupStagedUpdate();
                res.put("launched", false);
                call.resolve(res);
                return;
            }

            //noinspection ResultOfMethodCallIgnored
            metaFile.delete();
            launchApkInstaller(apkFile);
            res.put("launched", true);
            call.resolve(res);
        } catch (Exception e) {
            cleanupStagedUpdate();
            res.put("launched", false);
            call.resolve(res);
        }
    }

    @PluginMethod
    public void checkForUpdates(PluginCall call) {
        if (checkInFlight) {
            call.resolve(new JSObject());
            return;
        }
        checkInFlight = true;
        executor.execute(() -> {
            try {
                String currentVersion = getInstalledVersionName();
                Request req = new Request.Builder()
                        .url(GITHUB_LATEST_API)
                        .header("User-Agent", "CrazyPulse/" + currentVersion + " (Android)")
                        .header("Accept", "application/vnd.github+json")
                        .build();

                try (Response resp = httpClient.newCall(req).execute()) {
                    if (!resp.isSuccessful() || resp.body() == null) {
                        call.resolve(new JSObject());
                        return;
                    }

                    JSONObject release = new JSONObject(resp.body().string());
                    String tagStr = release.optString("tag_name", release.optString("name", ""));
                    int[] nums = normalizeSemver(tagStr);
                    String latestVersion = nums[0] + "." + nums[1] + "." + nums[2];

                    if (!isNewerVersion(latestVersion, currentVersion)) {
                        call.resolve(new JSObject());
                        return;
                    }

                    JSONArray assets = release.optJSONArray("assets");
                    JSONObject apkAsset = null;
                    if (assets != null) {
                        for (int i = 0; i < assets.length(); i++) {
                            JSONObject a = assets.optJSONObject(i);
                            if (a == null) continue;
                            String name = a.optString("name", "");
                            String url = a.optString("browser_download_url", "");
                            if (name.toLowerCase(Locale.ROOT).endsWith(".apk") && isAllowedGitHubAssetUrl(url)) {
                                apkAsset = a;
                                break;
                            }
                        }
                    }

                    if (apkAsset == null) {
                        call.resolve(new JSObject());
                        return;
                    }

                    String rawBody = release.optString("body", "");
                    String releaseNotes = rawBody.length() > 1200 ? rawBody.substring(0, 1200) : rawBody;
                    String safeAssetName = apkAsset
                            .optString("name", "CrazyPulse-" + latestVersion + "-android.apk")
                            .replaceAll("[^a-zA-Z0-9._-]", "_");

                    JSObject info = new JSObject();
                    info.put("currentVersion", currentVersion);
                    info.put("latestVersion", latestVersion);
                    info.put("releaseName", release.optString("name", "CrazyPulse v" + latestVersion));
                    info.put("releaseNotes", releaseNotes);
                    info.put("downloadUrl", apkAsset.optString("browser_download_url", ""));
                    info.put("assetName", safeAssetName);
                    info.put("assetSize", apkAsset.optLong("size", 0));
                    info.put("publishedAt", release.optString("published_at", ""));

                    notifyListeners("updateAvailable", info);
                    call.resolve(info);
                }
            } catch (Exception e) {
                call.resolve(new JSObject());
            } finally {
                checkInFlight = false;
            }
        });
    }

    private String readFileUtf8(File file) throws IOException {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    @PluginMethod
    public void deferUpdateNextStart(PluginCall call) {
        String downloadUrl = call.getString("downloadUrl", "");
        String latestVersion = call.getString("latestVersion", "");
        String assetName = call.getString("assetName", "CrazyPulse-" + latestVersion + "-android.apk");
        Long rawSize = call.getLong("assetSize", 0L);
        long assetSize = rawSize != null ? rawSize : 0L;

        executor.execute(() -> {
            try {
                File apkFile = downloadApk(downloadUrl, latestVersion, assetName, assetSize);
                JSONObject meta = new JSONObject();
                meta.put("version", latestVersion);
                meta.put("apkPath", apkFile.getAbsolutePath());
                meta.put("stagedAt", System.currentTimeMillis());

                try (FileOutputStream fos = new FileOutputStream(getPendingMetaFile())) {
                    fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
                }

                emitProgress(
                        "staged",
                        100,
                        assetSize,
                        assetSize,
                        "v" + latestVersion + " für nächsten Start vorgemerkt"
                );
                call.resolve();
            } catch (Exception e) {
                emitProgress("error", 0, 0, 0, e.getMessage() != null ? e.getMessage() : "Download fehlgeschlagen");
                call.reject(e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void installUpdateNow(PluginCall call) {
        String downloadUrl = call.getString("downloadUrl", "");
        String latestVersion = call.getString("latestVersion", "");
        String assetName = call.getString("assetName", "CrazyPulse-" + latestVersion + "-android.apk");
        Long rawSize = call.getLong("assetSize", 0L);
        long assetSize = rawSize != null ? rawSize : 0L;

        executor.execute(() -> {
            try {
                File apkFile = downloadApk(downloadUrl, latestVersion, assetName, assetSize);
                File meta = getPendingMetaFile();
                if (meta.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    meta.delete();
                }

                emitProgress("installing", 100, apkFile.length(), apkFile.length(), "Installer wird geöffnet...");
                launchApkInstaller(apkFile);
                call.resolve();
            } catch (Exception e) {
                emitProgress("error", 0, 0, 0, e.getMessage() != null ? e.getMessage() : "Update fehlgeschlagen");
                call.reject(e.getMessage(), e);
            }
        });
    }

    private File downloadApk(String downloadUrl, String latestVersion, String assetName, long assetSize)
            throws IOException {
        if (!isAllowedGitHubAssetUrl(downloadUrl)) {
            throw new IOException("Invalid GitHub release download URL.");
        }

        File dir = getPendingUpdateDir();
        String safeName = (assetName != null && !assetName.isEmpty()
                ? assetName
                : "CrazyPulse-" + latestVersion + "-android.apk")
                .replaceAll("[^a-zA-Z0-9._-]", "_");
        File destFile = new File(dir, safeName);

        if (destFile.exists() && assetSize > 0 && destFile.length() == assetSize) {
            emitProgress("staged", 100, assetSize, assetSize, "Update heruntergeladen & bereit");
            return destFile;
        }

        // Remove older APKs in cache directory before downloading new one
        File[] existing = dir.listFiles();
        if (existing != null) {
            for (File f : existing) {
                if (!f.getName().equals(safeName)) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }

        File tmpFile = new File(dir, safeName + ".part");
        emitProgress("downloading", 1, 0, assetSize, "Lade CrazyPulse v" + latestVersion + "...");

        Request req = new Request.Builder()
                .url(downloadUrl)
                .header("User-Agent", "CrazyPulse/" + getInstalledVersionName() + " (Android)")
                .build();

        try (Response resp = httpClient.newCall(req).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                throw new IOException("Update download failed (HTTP " + resp.code() + ")");
            }
            ResponseBody body = resp.body();
            long totalBytes = body.contentLength() > 0 ? body.contentLength() : assetSize;
            long downloaded = 0;
            int lastPct = -1;

            try (InputStream in = body.byteStream();
                 FileOutputStream out = new FileOutputStream(tmpFile)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    downloaded += n;
                    int pct = totalBytes > 0
                            ? Math.min(99, (int) ((downloaded * 100L) / totalBytes))
                            : 50;
                    if (pct != lastPct) {
                        lastPct = pct;
                        emitProgress(
                                "downloading",
                                pct,
                                downloaded,
                                totalBytes,
                                "Lade CrazyPulse v" + latestVersion + "..."
                        );
                    }
                }
            }

            if (destFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                destFile.delete();
            }
            if (!tmpFile.renameTo(destFile)) {
                throw new IOException("Failed to save downloaded APK");
            }

            emitProgress(
                    "staged",
                    100,
                    downloaded,
                    totalBytes > 0 ? totalBytes : downloaded,
                    "Update heruntergeladen & bereit"
            );
            return destFile;
        } catch (IOException e) {
            if (tmpFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmpFile.delete();
            }
            throw e;
        }
    }

    private void launchApkInstaller(File apkFile) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageManager pm = ctx.getPackageManager();
            if (!pm.canRequestPackageInstalls()) {
                pendingInstallAfterPermission = apkFile;
                emitProgress(
                        "installing",
                        100,
                        apkFile.length(),
                        apkFile.length(),
                        "Bitte 'Apps aus dieser Quelle installieren' erlauben..."
                );
                Intent settingsIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                );
                settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(settingsIntent);
                return;
            }
        }

        Uri apkUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
        );
        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(installIntent);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        File pending = pendingInstallAfterPermission;
        if (pending != null && pending.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                    getContext().getPackageManager().canRequestPackageInstalls()) {
                pendingInstallAfterPermission = null;
                launchApkInstaller(pending);
            }
        }
    }
}
