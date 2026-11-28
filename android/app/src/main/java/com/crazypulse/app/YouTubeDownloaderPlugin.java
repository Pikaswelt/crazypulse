package com.crazypulse.app;

import android.app.Activity;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaMuxer;
import android.view.WindowManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.MediaFormat;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.VideoStream;

@CapacitorPlugin(name = "YouTubeDownloader")
public class YouTubeDownloaderPlugin extends Plugin {
    private static volatile boolean initialized = false;
    private static OkHttpNewPipeDownloader downloader;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private synchronized void ensureInit() {
        if (!initialized) {
            downloader = new OkHttpNewPipeDownloader();
            NewPipe.init(downloader);
            initialized = true;
        }
    }

    private void emitProgress(String stage, int percent, String message) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("message", message);
        notifyListeners("downloadProgress", data);
    }

    @PluginMethod
    public void downloadYouTube(PluginCall call) {
        String rawUrl = call.getString("url");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Missing YouTube URL");
            return;
        }

        executor.execute(() -> {
            try {
                ensureInit();
                emitProgress("fetching", 6, "Fetching YouTube track info...");

                StreamInfo info = StreamInfo.getInfo(rawUrl.trim());
                String videoId = sanitizeId(info.getId());
                File libRoot = new File(getContext().getFilesDir(), "library");
                File songDir = new File(libRoot, videoId);
                if (!songDir.exists() && !songDir.mkdirs()) {
                    throw new IOException("Failed to create cache folder");
                }

                File finalMp4 = new File(songDir, "video.mp4");
                File thumbFile = new File(songDir, "thumb.jpg");

                if (!finalMp4.exists() || finalMp4.length() < 1024) {
                    VideoStream adaptiveVideo = pickBestAdaptiveMp4(info.getVideoOnlyStreams());
                    AudioStream bestAudio = pickBestM4aAudio(info.getAudioStreams());
                    VideoStream progressive = pickBestProgressiveMp4(info.getVideoStreams());

                    if (adaptiveVideo != null && bestAudio != null) {
                        File tempVideo = new File(songDir, "video_only.mp4");
                        File tempAudio = new File(songDir, "audio_only.m4a");
                        File tempMuxed = new File(songDir, "video.mp4.tmp");
                        try {
                            downloadFile(adaptiveVideo.getContent(), tempVideo, 10, 68, "Downloading 720p video...");
                            downloadFile(bestAudio.getContent(), tempAudio, 68, 86, "Downloading audio track...");
                            emitProgress("downloading", 88, "Muxing MP4 video & audio...");
                            muxVideoAndAudio(tempVideo, tempAudio, tempMuxed);
                            if (finalMp4.exists()) {
                                //noinspection ResultOfMethodCallIgnored
                                finalMp4.delete();
                            }
                            if (!tempMuxed.renameTo(finalMp4)) {
                                throw new IOException("Failed to finalize muxed MP4 file");
                            }
                        } finally {
                            //noinspection ResultOfMethodCallIgnored
                            tempVideo.delete();
                            //noinspection ResultOfMethodCallIgnored
                            tempAudio.delete();
                            //noinspection ResultOfMethodCallIgnored
                            tempMuxed.delete();
                        }
                    } else if (progressive != null) {
                        File tempProg = new File(songDir, "video.mp4.tmp");
                        try {
                            downloadFile(progressive.getContent(), tempProg, 10, 88, "Downloading music video...");
                            if (finalMp4.exists()) {
                                //noinspection ResultOfMethodCallIgnored
                                finalMp4.delete();
                            }
                            if (!tempProg.renameTo(finalMp4)) {
                                throw new IOException("Failed to finalize MP4 file");
                            }
                        } finally {
                            //noinspection ResultOfMethodCallIgnored
                            tempProg.delete();
                        }
                    } else {
                        throw new IOException("No compatible MP4 stream found for this YouTube video.");
                    }
                }

                // Cache thumbnail locally for offline library view
                String thumbUrl = pickThumbnailUrl(info.getThumbnails());
                String localThumbPath = "";
                if (thumbUrl != null && !thumbUrl.isEmpty()) {
                    if (!thumbFile.exists()) {
                        try {
                            downloadFile(thumbUrl, thumbFile, 88, 91, "Caching cover thumbnail...");
                        } catch (Exception ignored) {
                            // Non-fatal
                        }
                    }
                    if (thumbFile.exists()) {
                        localThumbPath = thumbFile.getAbsolutePath();
                    } else {
                        localThumbPath = thumbUrl;
                    }
                }

                JSObject res = new JSObject();
                res.put("id", videoId);
                res.put("youtubeId", videoId);
                res.put("youtubeUrl", rawUrl.trim());
                res.put("title", info.getName() != null ? info.getName() : "Untitled Track");
                res.put("artist", info.getUploaderName() != null ? info.getUploaderName() : "YouTube");
                res.put("durationSec", info.getDuration());
                res.put("thumbnailUrl", localThumbPath);
                res.put("videoUrl", finalMp4.getAbsolutePath());
                res.put("sizeBytes", finalMp4.length());
                call.resolve(res);
            } catch (Exception e) {
                emitProgress("error", 0, "Download failed: " + e.getMessage());
                call.reject("YouTube download failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void deleteSongMedia(PluginCall call) {
        String songId = sanitizeId(call.getString("songId"));
        if (!songId.isEmpty()) {
            File songDir = new File(new File(getContext().getFilesDir(), "library"), songId);
            deleteRecursive(songDir);
        }
        call.resolve();
    }

    @PluginMethod
    public void getStorageInfo(PluginCall call) {
        File libRoot = new File(getContext().getFilesDir(), "library");
        long totalBytes = computeDirBytes(libRoot);
        JSObject res = new JSObject();
        res.put("totalBytes", totalBytes);
        call.resolve(res);
    }

    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (enabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void exitApp(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(activity::finish);
        }
        call.resolve();
    }

    private long computeDirBytes(File dir) {
        if (dir == null || !dir.exists()) return 0;
        if (dir.isFile()) return dir.length();
        long sum = 0;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) sum += computeDirBytes(c);
        }
        return sum;
    }

    private void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private String sanitizeId(String raw) {
        if (raw == null) return "";
        return raw.replaceAll("[^a-zA-Z0-9_-]", "");
    }

    private int parseHeight(String res) {
        if (res == null) return 0;
        String digits = res.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return 0;
        try {
            return Integer.parseInt(digits);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private VideoStream pickBestAdaptiveMp4(List<VideoStream> streams) {
        if (streams == null) return null;
        VideoStream best = null;
        int bestHeight = 0;
        for (VideoStream s : streams) {
            if (s == null || s.getContent() == null || s.getContent().isEmpty()) continue;
            if (s.getFormat() != MediaFormat.MPEG_4) continue;
            int h = parseHeight(s.getResolution());
            if (h <= 720 && h > bestHeight) {
                bestHeight = h;
                best = s;
            }
        }
        return best;
    }

    private VideoStream pickBestProgressiveMp4(List<VideoStream> streams) {
        if (streams == null) return null;
        VideoStream best = null;
        int bestHeight = 0;
        for (VideoStream s : streams) {
            if (s == null || s.getContent() == null || s.getContent().isEmpty()) continue;
            if (s.getFormat() != MediaFormat.MPEG_4) continue;
            int h = parseHeight(s.getResolution());
            if (h <= 720 && h >= bestHeight) {
                bestHeight = h;
                best = s;
            }
        }
        return best;
    }

    private AudioStream pickBestM4aAudio(List<AudioStream> streams) {
        if (streams == null) return null;
        AudioStream best = null;
        int bestBitrate = -1;
        for (AudioStream s : streams) {
            if (s == null || s.getContent() == null || s.getContent().isEmpty()) continue;
            if (s.getFormat() != MediaFormat.M4A) continue;
            int br = s.getAverageBitrate();
            if (br > bestBitrate) {
                bestBitrate = br;
                best = s;
            }
        }
        return best;
    }

    private String pickThumbnailUrl(List<Image> thumbs) {
        if (thumbs == null || thumbs.isEmpty()) return null;
        Image best = thumbs.get(0);
        for (Image img : thumbs) {
            if (img.getWidth() > best.getWidth()) best = img;
        }
        return best.getUrl();
    }

    private void downloadFile(String url, File dest, int pctStart, int pctEnd, String label)
            throws IOException {
        OkHttpClient client = downloader.getClient();
        Request req = new Request.Builder()
                .url(url)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
                .build();

        try (Response resp = client.newCall(req).execute()) {
            if (!resp.isSuccessful()) {
                throw new IOException("HTTP " + resp.code() + " while downloading media");
            }
            ResponseBody body = resp.body();
            if (body == null) throw new IOException("Empty media response");

            long total = body.contentLength();
            long readSoFar = 0;
            int lastPct = pctStart;

            try (InputStream in = body.byteStream();
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    readSoFar += n;
                    if (total > 0) {
                        int pct = pctStart + (int) (((double) readSoFar / total) * (pctEnd - pctStart));
                        if (pct > lastPct) {
                            lastPct = pct;
                            emitProgress("downloading", pct, label + " " + pct + "%");
                        }
                    }
                }
            }
        }
    }

    private void muxVideoAndAudio(File videoFile, File audioFile, File outputFile) throws IOException {
        MediaExtractor videoExtractor = new MediaExtractor();
        MediaExtractor audioExtractor = new MediaExtractor();
        MediaMuxer muxer = new MediaMuxer(outputFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        try {
            videoExtractor.setDataSource(videoFile.getAbsolutePath());
            int vTrack = findTrack(videoExtractor, "video/");
            if (vTrack < 0) throw new IOException("No video track in downloaded stream");
            videoExtractor.selectTrack(vTrack);
            android.media.MediaFormat vFormat = videoExtractor.getTrackFormat(vTrack);
            int muxVideoTrack = muxer.addTrack(vFormat);

            audioExtractor.setDataSource(audioFile.getAbsolutePath());
            int aTrack = findTrack(audioExtractor, "audio/");
            if (aTrack < 0) throw new IOException("No audio track in downloaded stream");
            audioExtractor.selectTrack(aTrack);
            android.media.MediaFormat aFormat = audioExtractor.getTrackFormat(aTrack);
            int muxAudioTrack = muxer.addTrack(aFormat);

            int vMax = vFormat.containsKey(android.media.MediaFormat.KEY_MAX_INPUT_SIZE)
                    ? vFormat.getInteger(android.media.MediaFormat.KEY_MAX_INPUT_SIZE)
                    : 512 * 1024;
            int aMax = aFormat.containsKey(android.media.MediaFormat.KEY_MAX_INPUT_SIZE)
                    ? aFormat.getInteger(android.media.MediaFormat.KEY_MAX_INPUT_SIZE)
                    : 256 * 1024;
            int bufSize = Math.max(512 * 1024, Math.min(4 * 1024 * 1024, Math.max(vMax, aMax)));

            muxer.start();
            copyTrack(videoExtractor, muxer, muxVideoTrack, bufSize);
            copyTrack(audioExtractor, muxer, muxAudioTrack, bufSize);
            muxer.stop();
        } finally {
            videoExtractor.release();
            audioExtractor.release();
            muxer.release();
        }
    }

    private int findTrack(MediaExtractor extractor, String prefix) {
        int count = extractor.getTrackCount();
        for (int i = 0; i < count; i++) {
            android.media.MediaFormat format = extractor.getTrackFormat(i);
            String mime = format.getString(android.media.MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith(prefix)) {
                return i;
            }
        }
        return -1;
    }

    private void copyTrack(MediaExtractor extractor, MediaMuxer muxer, int muxTrackIdx, int bufSize) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(bufSize);
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (true) {
            info.offset = 0;
            info.size = extractor.readSampleData(buffer, 0);
            if (info.size < 0) break;
            info.presentationTimeUs = extractor.getSampleTime();
            info.flags = extractor.getSampleFlags();
            muxer.writeSampleData(muxTrackIdx, buffer, info);
            extractor.advance();
        }
    }
}
