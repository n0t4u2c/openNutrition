package ch.duartesantos.opennutrition;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import androidx.core.content.FileProvider;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * App updates without a store: the StuFood releases on GitHub say which build is the newest
 * (version.json on the latest release), the app compares that with itself, and Android
 * installs the new APK over the old one. Same package and same signing key, so everything the app
 * has stored stays where it is.
 *
 * Only this one address is ever asked, over https, whatever server the app talks to otherwise.
 */
final class Updates {

    /** https://opennutrition.ch/app/ in a release build (a local test server in a debug build). */
    static final String DOWNLOAD_PREFIX = BuildConfig.UPDATE_BASE;
    static final String MANIFEST_URL = DOWNLOAD_PREFIX + "version.json";
    static final String CHANNEL = "updates";
    static final int NOTIFICATION_ID = 7001;
    static final String EXTRA_OPEN_UPDATES = "openUpdates";
    /** The notification said "ready": tapping it goes straight to Android's installer. */
    static final String EXTRA_INSTALL = "installUpdate";
    private static final String PREFS = "openNutritionUpdates";
    private static final String KEY_NOTIFIED = "notifiedBuild";
    private static final String KEY_NOTIFIED_READY = "notifiedReadyBuild";
    private static final String WORK = "update-check";
    private static final String WORK_NOW = "update-check-now";

    /** Download progress, 0..100 (or -1 when the size is unknown). */
    interface Progress {
        void at(int percent, long bytes);
    }

    /** What the site offers. */
    static final class Release {
        String version = "";
        long build;
        String url = "";
        String sha256 = "";
        long size;
        String notes = "";
        int minSdk;
    }

    static final class UpdateException extends Exception {
        final String code;

        UpdateException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private Updates() {}

    static long installedBuild(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    static String installedVersion(Context context) {
        try {
            String v = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            return v == null ? "" : v;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    /**
     * Opens an address and follows up to five redirects, as long as every hop stays on https: a
     * GitHub release hands its files out from a second host. Never on the main thread.
     */
    private static HttpURLConnection open(String url, int connectMs, int readMs) throws java.io.IOException, UpdateException {
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(connectMs);
            c.setReadTimeout(readMs);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            int status = c.getResponseCode();
            if (status != 301 && status != 302 && status != 303 && status != 307 && status != 308) return c;
            String to = c.getHeaderField("Location");
            c.disconnect();
            if (to == null) throw new UpdateException("server", "The update server answered " + status);
            url = new URL(new URL(url), to).toString();
            if (!url.startsWith("https://")) throw new UpdateException("server", "The update server left https");
        }
        throw new UpdateException("server", "The update server redirected too many times");
    }

    /** Asks the site. Never on the main thread. */
    static Release fetch() throws UpdateException {
        HttpURLConnection c = null;
        try {
            c = open(MANIFEST_URL, 10_000, 10_000);
            int status = c.getResponseCode();
            if (status != 200) throw new UpdateException("server", "The update server answered " + status);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > 200_000) throw new UpdateException("server", "The update information is too large");
                }
            }
            JSONObject android = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).getJSONObject("android");
            Release r = new Release();
            r.version = android.getString("version");
            r.build = android.getLong("build");
            r.url = android.getString("url");
            r.sha256 = android.getString("sha256").toLowerCase(Locale.ROOT);
            r.size = android.optLong("size", 0);
            r.minSdk = android.optInt("minSdk", 0);
            JSONObject notes = android.optJSONObject("notes");
            if (notes != null) {
                String lang = Locale.getDefault().getLanguage();
                r.notes = notes.optString(lang, notes.optString("en", ""));
            }
            if (!r.url.startsWith(DOWNLOAD_PREFIX) || !r.sha256.matches("[0-9a-f]{64}")) {
                throw new UpdateException("server", "The update information is not usable");
            }
            return r;
        } catch (UpdateException e) {
            throw e;
        } catch (java.io.IOException e) {
            throw new UpdateException("offline", "The update server could not be reached");
        } catch (Exception e) {
            throw new UpdateException("server", "The update information could not be read");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    static boolean isNewer(Context context, Release r) {
        return r.build > installedBuild(context) && Build.VERSION.SDK_INT >= r.minSdk;
    }

    /**
     * Every six hours when there is a network (Android keeps the schedule across restarts), and once
     * right away each time the app is opened, so a new build is found the day it comes out.
     */
    static void schedule(Context context) {
        try {
            Constraints net = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
            PeriodicWorkRequest work = new PeriodicWorkRequest.Builder(UpdateWorker.class, 6, TimeUnit.HOURS).setConstraints(net).build();
            WorkManager wm = WorkManager.getInstance(context);
            wm.enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.UPDATE, work);
            wm.enqueueUniqueWork(WORK_NOW, ExistingWorkPolicy.KEEP, new OneTimeWorkRequest.Builder(UpdateWorker.class).setConstraints(net).build());
        } catch (Exception e) {
            // no background checks then; Settings, Updates still asks when it is opened
        }
    }

    /** Wi-Fi or another network that costs nothing per megabyte: the APK may download by itself. */
    static boolean freeNetwork(Context context) {
        try {
            ConnectivityManager cm = context.getSystemService(ConnectivityManager.class);
            return cm != null && cm.getActiveNetwork() != null && !cm.isActiveNetworkMetered();
        } catch (Exception e) {
            return false;
        }
    }

    private static File dir(Context context) {
        return new File(context.getCacheDir(), "updates");
    }

    private static File fileFor(Context context, Release r) {
        return new File(dir(context), "openNutrition-" + r.build + ".apk");
    }

    /** The APK for this release, already downloaded and checked, or null. */
    static File ready(Context context, Release r) {
        File f = fileFor(context, r);
        if (!f.isFile()) return null;
        try {
            verify(context, f, r);
            return f;
        } catch (UpdateException e) {
            return null;
        }
    }

    /** One download at a time: the periodic check, the one at app start and the button can meet. */
    private static final Object LOCK = new Object();

    /** Downloads the release (or takes the one already here) and checks it. Never on the main thread. */
    static File obtain(Context context, Release r, Progress progress) throws UpdateException {
        synchronized (LOCK) {
            try {
                return obtainLocked(context, r, progress);
            } catch (UpdateException e) {
                android.util.Log.w("openNutrition", "update " + r.build + ": " + e.code + " " + e.getMessage());
                throw e;
            }
        }
    }

    private static File obtainLocked(Context context, Release r, Progress progress) throws UpdateException {
        File have = ready(context, r);
        if (have != null) {
            if (progress != null) progress.at(100, have.length());
            return have;
        }
        File apk = download(context, r, progress);
        verify(context, apk, r);
        return apk;
    }

    private static File download(Context context, Release r, Progress progress) throws UpdateException {
        File dir = dir(context);
        // old downloads go first: only one APK is ever kept
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        if (!dir.exists() && !dir.mkdirs()) throw new UpdateException("space", "No place to store the download");
        if (r.size > 0 && dir.getUsableSpace() < r.size * 2 + 20_000_000L) {
            throw new UpdateException("space", "Not enough free storage for the update");
        }
        // written under another name and renamed when complete: a half-written file never counts
        File target = fileFor(context, r);
        File out = new File(dir, target.getName() + ".part");
        HttpURLConnection c = null;
        try {
            c = open(r.url, 15_000, 30_000);
            int status = c.getResponseCode();
            if (status != 200) throw new UpdateException("server", "The download answered " + status);
            long total = r.size > 0 ? r.size : c.getContentLengthLong();
            long done = 0;
            int lastPercent = -2;
            try (InputStream in = c.getInputStream(); FileOutputStream fo = new FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    fo.write(buf, 0, n);
                    done += n;
                    if (done > 300_000_000L) throw new UpdateException("server", "The download is far too large");
                    int percent = total > 0 ? (int) Math.min(100, done * 100 / total) : -1;
                    if (percent != lastPercent) {
                        lastPercent = percent;
                        if (progress != null) progress.at(percent, done);
                    }
                }
            }
            if (!out.renameTo(target)) throw new UpdateException("space", "The download could not be stored");
            return target;
        } catch (UpdateException e) {
            out.delete();
            throw e;
        } catch (java.io.IOException e) {
            out.delete();
            boolean full = dir.getUsableSpace() < 5_000_000L;
            throw new UpdateException(full ? "space" : "offline", full ? "The storage is full" : "The download broke off");
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** The file the site described, and this app in a newer build: nothing else goes to the installer. */
    static void verify(Context context, File apk, Release r) throws UpdateException {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            try (InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : md.digest()) hex.append(String.format("%02x", b));
            if (!hex.toString().equals(r.sha256)) {
                apk.delete();
                throw new UpdateException("checksum", "The download is damaged");
            }
        } catch (UpdateException e) {
            throw e;
        } catch (Exception e) {
            apk.delete();
            throw new UpdateException("checksum", "The download could not be checked");
        }
        PackageInfo info = context.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        if (info == null || !context.getPackageName().equals(info.packageName) || PackageInfoCompat.getLongVersionCode(info) <= installedBuild(context)) {
            apk.delete();
            throw new UpdateException("package", "The download is not a newer openNutrition");
        }
    }

    /** Android's installer for a checked APK. Android asks the person to confirm; data stays. */
    static Intent installIntent(Context context, File apk) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        return new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    /**
     * The newest checked download in the cache, if it is a newer build of this app (the SHA-256 was
     * checked when it was downloaded; the cache is the app's own, nobody else writes there).
     */
    static File readyAny(Context context) {
        File[] files = dir(context).listFiles();
        if (files == null) return null;
        File best = null;
        long bestBuild = installedBuild(context);
        for (File f : files) {
            PackageInfo info = context.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
            if (info == null || !context.getPackageName().equals(info.packageName)) continue;
            long b = PackageInfoCompat.getLongVersionCode(info);
            if (b > bestBuild) {
                best = f;
                bestBuild = b;
            }
        }
        return best;
    }

    /** After an update: the downloads that are not newer than what is installed now go. */
    static void cleanup(Context context) {
        File[] files = dir(context).listFiles();
        if (files == null) return;
        long now = installedBuild(context);
        for (File f : files) {
            PackageInfo info = f.getName().endsWith(".apk") ? context.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0) : null;
            if (info == null || PackageInfoCompat.getLongVersionCode(info) <= now) f.delete();
        }
    }

    /** Whether Android lets this app open its installer without first visiting the settings. */
    static boolean mayInstall(Context context) {
        return Build.VERSION.SDK_INT < 26 || context.getPackageManager().canRequestPackageInstalls();
    }

    /**
     * One notification per new build, not one per check; once more when the download is ready
     * ("tap to install"), unless that was already said.
     */
    static void notifyOnce(Context context, Release r, boolean ready) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long said = prefs.getLong(KEY_NOTIFIED, 0);
        boolean saidReady = prefs.getLong(KEY_NOTIFIED_READY, 0) >= r.build;
        if (said >= r.build && (!ready || saidReady)) return;
        if (
            Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return;
        NotificationManagerCompat nm = NotificationManagerCompat.from(context);
        if (!nm.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, context.getString(R.string.update_channel), NotificationManager.IMPORTANCE_DEFAULT);
            context.getSystemService(NotificationManager.class).createNotificationChannel(ch);
        }
        Intent open = new Intent(context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(EXTRA_OPEN_UPDATES, true)
            .putExtra(EXTRA_INSTALL, ready);
        PendingIntent tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String text = context.getString(ready ? R.string.update_ready_text : R.string.update_text);
        NotificationCompat.Builder b = new NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_on)
            .setColor(0xFFA3E635)
            .setContentTitle(context.getString(R.string.update_title, r.version))
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(r.notes.isEmpty() ? text : text + "\n\n" + r.notes))
            .setAutoCancel(true)
            .setContentIntent(tap);
        if (ready) b.addAction(0, context.getString(R.string.update_install), tap);
        try {
            nm.notify(NOTIFICATION_ID, b.build());
            SharedPreferences.Editor e = prefs.edit().putLong(KEY_NOTIFIED, r.build);
            if (ready) e.putLong(KEY_NOTIFIED_READY, r.build);
            e.apply();
        } catch (SecurityException e) {
            // notifications were switched off in between
        }
    }
}
