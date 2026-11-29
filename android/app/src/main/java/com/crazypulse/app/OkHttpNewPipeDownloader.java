package com.crazypulse.app;

import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import okhttp3.ConnectionPool;
import okhttp3.Dispatcher;
import okhttp3.OkHttpClient;
import okhttp3.RequestBody;
import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;

public class OkHttpNewPipeDownloader extends Downloader {
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private final OkHttpClient client;

    public OkHttpNewPipeDownloader() {
        Dispatcher dispatcher = new Dispatcher();
        dispatcher.setMaxRequests(32);
        dispatcher.setMaxRequestsPerHost(16);
        this.client = new OkHttpClient.Builder()
                .dispatcher(dispatcher)
                .connectionPool(new ConnectionPool(10, 2, TimeUnit.MINUTES))
                .readTimeout(30, TimeUnit.SECONDS)
                .connectTimeout(15, TimeUnit.SECONDS)
                .followRedirects(true)
                .build();
    }

    public OkHttpClient getClient() {
        return client;
    }

    @Override
    public Response execute(Request request) throws IOException, ReCaptchaException {
        String httpMethod = request.httpMethod();
        String url = request.url();
        Map<String, List<String>> headers = request.headers();
        byte[] dataToSend = request.dataToSend();

        okhttp3.Request.Builder builder = new okhttp3.Request.Builder()
                .url(url)
                .header("User-Agent", USER_AGENT);

        for (Map.Entry<String, List<String>> entry : headers.entrySet()) {
            String headerName = entry.getKey();
            List<String> values = entry.getValue();
            if (values == null || values.isEmpty()) continue;
            builder.removeHeader(headerName);
            for (String v : values) {
                builder.addHeader(headerName, v);
            }
        }

        RequestBody body = null;
        if (dataToSend != null) {
            body = RequestBody.create(dataToSend, null);
        } else if ("POST".equalsIgnoreCase(httpMethod) || "PUT".equalsIgnoreCase(httpMethod)) {
            body = RequestBody.create(new byte[0], null);
        }
        builder.method(httpMethod, body);

        try (okhttp3.Response okResponse = client.newCall(builder.build()).execute()) {
            if (okResponse.code() == 429) {
                throw new ReCaptchaException("reCaptcha challenge requested by YouTube", url);
            }
            String responseBody = okResponse.body() != null ? okResponse.body().string() : "";
            Map<String, List<String>> respHeaders = new HashMap<>();
            for (String name : okResponse.headers().names()) {
                respHeaders.put(name, okResponse.headers().values(name));
            }
            return new Response(
                    okResponse.code(),
                    okResponse.message(),
                    respHeaders,
                    responseBody,
                    okResponse.request().url().toString()
            );
        }
    }
}
