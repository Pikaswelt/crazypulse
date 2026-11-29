package com.crazypulse.app;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;

public final class ParallelDownloader {
    public interface ProgressListener {
        void onProgress(long downloadedBytes, long totalBytes);
    }

    private static final int BUFFER_SIZE = 131072; // 128 KB
    private static final long PROBE_CHUNK_BYTES = 512 * 1024L; // 512 KB
    private static final long MIN_PARALLEL_TOTAL_BYTES = 1024 * 1024L; // 1 MB
    private static final Pattern CONTENT_RANGE_PATTERN =
            Pattern.compile("bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)");

    private ParallelDownloader() {}

    public static void download(
            OkHttpClient client,
            String url,
            File destFile,
            String userAgent,
            int maxConcurrency,
            ProgressListener listener
    ) throws IOException {
        File tmpFile = new File(destFile.getParentFile(), destFile.getName() + ".part");
        if (tmpFile.exists()) {
            //noinspection ResultOfMethodCallIgnored
            tmpFile.delete();
        }

        try {
            if (maxConcurrency <= 1) {
                downloadSingleStream(client, url, tmpFile, userAgent, listener);
            } else {
                downloadMultiRange(client, url, tmpFile, userAgent, maxConcurrency, listener);
            }

            if (destFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                destFile.delete();
            }
            if (!tmpFile.renameTo(destFile)) {
                throw new IOException("Failed to finalize downloaded file: " + destFile.getName());
            }
        } catch (IOException e) {
            if (tmpFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                tmpFile.delete();
            }
            throw e;
        }
    }

    private static void downloadSingleStream(
            OkHttpClient client,
            String url,
            File tmpFile,
            String userAgent,
            ProgressListener listener
    ) throws IOException {
        Request req = new Request.Builder()
                .url(url)
                .header("User-Agent", userAgent)
                .build();

        try (Response resp = client.newCall(req).execute()) {
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " while downloading");
            }
            ResponseBody body = resp.body();
            if (body == null) {
                throw new IOException("Empty download response");
            }
            long total = body.contentLength();
            streamToFile(body.byteStream(), tmpFile, 0L, total, new AtomicLong(0L), listener);
        }
    }

    private static void downloadMultiRange(
            OkHttpClient client,
            String url,
            File tmpFile,
            String userAgent,
            int maxConcurrency,
            ProgressListener listener
    ) throws IOException {
        Request probeReq = new Request.Builder()
                .url(url)
                .header("User-Agent", userAgent)
                .header("Range", "bytes=0-" + (PROBE_CHUNK_BYTES - 1))
                .build();

        try (Response resp = client.newCall(probeReq).execute()) {
            if (resp.code() == 416) {
                downloadSingleStream(client, url, tmpFile, userAgent, listener);
                return;
            }
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " while downloading");
            }

            ResponseBody body = resp.body();
            if (body == null) {
                throw new IOException("Empty download response");
            }

            if (resp.code() != 206) {
                long total = body.contentLength();
                streamToFile(body.byteStream(), tmpFile, 0L, total, new AtomicLong(0L), listener);
                return;
            }

            long totalBytes = parseTotalFromContentRange(resp.header("Content-Range"));
            if (totalBytes <= 0) {
                long total = body.contentLength();
                streamToFile(body.byteStream(), tmpFile, 0L, total, new AtomicLong(0L), listener);
                return;
            }

            try (RandomAccessFile raf = new RandomAccessFile(tmpFile, "rw")) {
                raf.setLength(totalBytes);
            }

            AtomicLong downloaded = new AtomicLong(0L);
            long firstEnd = streamToRandomAccess(
                    body.byteStream(),
                    tmpFile,
                    0L,
                    totalBytes,
                    downloaded,
                    listener
            );

            if (firstEnd >= totalBytes) {
                return;
            }

            long remainingStart = firstEnd;
            long remainingBytes = totalBytes - remainingStart;
            int workers = remainingBytes >= MIN_PARALLEL_TOTAL_BYTES
                    ? Math.max(2, Math.min(maxConcurrency, 6))
                    : 1;

            if (workers == 1) {
                downloadRangeChunk(
                        client,
                        url,
                        tmpFile,
                        userAgent,
                        remainingStart,
                        totalBytes - 1,
                        totalBytes,
                        downloaded,
                        listener
                );
                return;
            }

            ExecutorService pool = Executors.newFixedThreadPool(workers);
            List<Future<Void>> futures = new ArrayList<>(workers);
            long chunkSize = (remainingBytes + workers - 1) / workers;

            try {
                for (int i = 0; i < workers; i++) {
                    long start = remainingStart + i * chunkSize;
                    if (start >= totalBytes) break;
                    long end = Math.min(totalBytes - 1, start + chunkSize - 1);
                    final long fStart = start;
                    final long fEnd = end;
                    futures.add(pool.submit((Callable<Void>) () -> {
                        downloadRangeChunk(
                                client,
                                url,
                                tmpFile,
                                userAgent,
                                fStart,
                                fEnd,
                                totalBytes,
                                downloaded,
                                listener
                        );
                        return null;
                    }));
                }

                for (Future<Void> f : futures) {
                    f.get();
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                for (Future<Void> f : futures) f.cancel(true);
                throw new IOException("Download interrupted", e);
            } catch (ExecutionException e) {
                for (Future<Void> f : futures) f.cancel(true);
                Throwable cause = e.getCause();
                if (cause instanceof IOException) {
                    throw (IOException) cause;
                }
                throw new IOException("Parallel download failed", cause);
            } finally {
                pool.shutdownNow();
            }
        }
    }

    private static void downloadRangeChunk(
            OkHttpClient client,
            String url,
            File tmpFile,
            String userAgent,
            long start,
            long end,
            long totalBytes,
            AtomicLong downloaded,
            ProgressListener listener
    ) throws IOException {
        Request req = new Request.Builder()
                .url(url)
                .header("User-Agent", userAgent)
                .header("Range", "bytes=" + start + "-" + end)
                .build();

        try (Response resp = client.newCall(req).execute()) {
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " on range chunk");
            }
            ResponseBody body = resp.body();
            if (body == null) {
                throw new IOException("Empty range chunk response");
            }
            streamToRandomAccess(body.byteStream(), tmpFile, start, totalBytes, downloaded, listener);
        }
    }

    private static long parseTotalFromContentRange(String header) {
        if (header == null) return -1L;
        Matcher m = CONTENT_RANGE_PATTERN.matcher(header);
        if (!m.find()) return -1L;
        String totalStr = m.group(3);
        if (totalStr == null || "*".equals(totalStr)) return -1L;
        try {
            return Long.parseLong(totalStr);
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    private static void streamToFile(
            InputStream in,
            File file,
            long offset,
            long totalBytes,
            AtomicLong downloaded,
            ProgressListener listener
    ) throws IOException {
        try (InputStream input = in;
             FileOutputStream out = new FileOutputStream(file, offset > 0)) {
            byte[] buf = new byte[BUFFER_SIZE];
            int n;
            while ((n = input.read(buf)) != -1) {
                out.write(buf, 0, n);
                long cur = downloaded.addAndGet(n);
                if (listener != null) {
                    listener.onProgress(cur, totalBytes);
                }
            }
        }
    }

    private static long streamToRandomAccess(
            InputStream in,
            File file,
            long startOffset,
            long totalBytes,
            AtomicLong downloaded,
            ProgressListener listener
    ) throws IOException {
        long written = 0L;
        try (InputStream input = in;
             RandomAccessFile raf = new RandomAccessFile(file, "rw")) {
            raf.seek(startOffset);
            byte[] buf = new byte[BUFFER_SIZE];
            int n;
            while ((n = input.read(buf)) != -1) {
                raf.write(buf, 0, n);
                written += n;
                long cur = downloaded.addAndGet(n);
                if (listener != null) {
                    listener.onProgress(cur, totalBytes);
                }
            }
        }
        return startOffset + written;
    }
}
