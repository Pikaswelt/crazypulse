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
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import okhttp3.OkHttpClient;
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
    private static final String MEDIA_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ExecutorService transferPool = Executors.newFixedThreadPool(4);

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
                String thumbUrl = pickThumbnailUrl(info.getThumbnails());

                Future<Boolean> thumbFuture = null;
                if (thumbUrl != null && !thumbUrl.isEmpty() && !thumbFile.exists()) {
                    final String fThumbUrl = thumbUrl;
                    thumbFuture = transferPool.submit((Callable<Boolean>) () -> {
                        try {
                            ParallelDownloader.download(
                                    downloader.getClient(),
                                    fThumbUrl,
                                    thumbFile,
                                    MEDIA_USER_AGENT,
                                    1,
                                    null
                            );
                            return true;
                        } catch (Exception ignored) {
                            return false;
                        }
                    });
                }

                if (!finalMp4.exists() || finalMp4.length() < 1024) {
                    VideoStream adaptiveVideo = pickBestAdaptiveMp4(info.getVideoOnlyStreams());
                    AudioStream bestAudio = pickBestM4aAudio(info.getAudioStreams());
                    VideoStream progressive = pickBestProgressiveMp4(info.getVideoStreams());

                    if (adaptiveVideo != null && bestAudio != null) {
                        File tempVideo = new File(songDir, "video_only.mp4");
                        File tempAudio = new File(songDir, "audio_only.m4a");
                        File tempMuxed = new File(songDir, "video.mp4.tmp");
                        try {
                            downloadAdaptivePairParallel(
                                    adaptiveVideo.getContent(),
                                    tempVideo,
                                    bestAudio.getContent(),
                                    tempAudio
                            );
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
                            final AtomicInteger lastPct = new AtomicInteger(10);
                            ParallelDownloader.download(
                                    downloader.getClient(),
                                    progressive.getContent(),
                                    tempProg,
                                    MEDIA_USER_AGENT,
                                    4,
                                    (done, total) -> {
                                        if (total > 0) {
                                            int pct = 10 + (int) (((double) done / total) * 78.0);
                                            if (pct > lastPct.get()) {
                                                lastPct.set(pct);
                                                emitProgress("downloading", pct, "Downloading music video... " + pct + "%");
                                            }
                                        }
                                    }
                            );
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

                // Wait briefly for parallel thumbnail cache if still finishing
                if (thumbFuture != null) {
                    try {
                        thumbFuture.get();
                    } catch (Exception ignored) {
                        // Non-fatal
                    }
                }
                String localThumbPath = "";
                if (thumbFile.exists()) {
                    localThumbPath = thumbFile.getAbsolutePath();
                } else if (thumbUrl != null) {
                    localThumbPath = thumbUrl;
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

    private void downloadAdaptivePairParallel(
            String videoUrl,
            File videoDest,
            String audioUrl,
            File audioDest
    ) throws IOException {
        OkHttpClient client = downloader.getClient();
        AtomicLong videoDone = new AtomicLong(0L);
        AtomicLong videoTotal = new AtomicLong(0L);
        AtomicLong audioDone = new AtomicLong(0L);
        AtomicLong audioTotal = new AtomicLong(0L);
        AtomicInteger lastPct = new AtomicInteger(10);

        Runnable updateCombinedProgress = () -> {
            long vt = videoTotal.get();
            long at = audioTotal.get();
            if (vt <= 0 && at <= 0) return;
            long total = (vt > 0 ? vt : 0L) + (at > 0 ? at : 0L);
            long done = videoDone.get() + audioDone.get();
            if (total > 0) {
                int pct = 10 + (int) Math.min(76.0, ((double) done / total) * 76.0);
                int prev = lastPct.get();
                if (pct > prev && lastPct.compareAndSet(prev, pct)) {
                    emitProgress("downloading", pct, "Downloading 720p video & audio... " + pct + "%");
                }
            }
        };

        emitProgress("downloading", 10, "Downloading 720p video & audio...");

        Future<Void> vFuture = transferPool.submit((Callable<Void>) () -> {
            ParallelDownloader.download(client, videoUrl, videoDest, MEDIA_USER_AGENT, 4, (done, total) -> {
                videoDone.set(done);
                if (total > 0) videoTotal.set(total);
                updateCombinedProgress.run();
            });
            return null;
        });

        Future<Void> aFuture = transferPool.submit((Callable<Void>) () -> {
            ParallelDownloader.download(client, audioUrl, audioDest, MEDIA_USER_AGENT, 2, (done, total) -> {
                audioDone.set(done);
                if (total > 0) audioTotal.set(total);
                updateCombinedProgress.run();
            });
            return null;
        });

        try {
            vFuture.get();
            aFuture.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            vFuture.cancel(true);
            aFuture.cancel(true);
            throw new IOException("Download interrupted", e);
        } catch (ExecutionException e) {
            vFuture.cancel(true);
            aFuture.cancel(true);
            Throwable cause = e.getCause();
            if (cause instanceof IOException) {
                throw (IOException) cause;
            }
            throw new IOException("Media download failed", cause);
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
            muxInterleavedTracks(
                    muxer,
                    videoExtractor,
                    muxVideoTrack,
                    audioExtractor,
                    muxAudioTrack,
                    bufSize
            );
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

    private void muxInterleavedTracks(
            MediaMuxer muxer,
            MediaExtractor videoExtractor,
            int muxVideoTrack,
            MediaExtractor audioExtractor,
            int muxAudioTrack,
            int bufSize
    ) {
        ByteBuffer buffer = ByteBuffer.allocateDirect(bufSize);
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

        long vTime = videoExtractor.getSampleTime();
        long aTime = audioExtractor.getSampleTime();

        while (vTime >= 0 || aTime >= 0) {
            boolean writeVideo = aTime < 0 || (vTime >= 0 && vTime <= aTime);
            MediaExtractor extractor = writeVideo ? videoExtractor : audioExtractor;
            int muxTrack = writeVideo ? muxVideoTrack : muxAudioTrack;

            info.offset = 0;
            info.size = extractor.readSampleData(buffer, 0);
            if (info.size < 0) {
                if (writeVideo) {
                    vTime = -1;
                } else {
                    aTime = -1;
                }
                continue;
            }
            info.presentationTimeUs = extractor.getSampleTime();
            info.flags = extractor.getSampleFlags();
            muxer.writeSampleData(muxTrack, buffer, info);
            extractor.advance();

            if (writeVideo) {
                vTime = videoExtractor.getSampleTime();
            } else {
                aTime = audioExtractor.getSampleTime();
            }
        }
    }
}
