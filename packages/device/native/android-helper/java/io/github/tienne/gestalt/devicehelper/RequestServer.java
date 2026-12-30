package io.github.tienne.gestalt.devicehelper;

import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Process;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 기기 안의 유닉스 소켓으로만 요청을 받는다. 호스트는 adb forward로 이 소켓에 닿는다.
 * 연결 하나에 요청 하나이고 한 번에 하나씩 처리한다. 요청을 받기 전에 토큰을 안다는 것을 먼저 보인다.
 */
final class RequestServer {
    private static final int READ_TIMEOUT_MS = 5_000;
    private static final int MAX_REQUEST_BYTES = 1024 * 1024;
    /** 이 시간 동안 접속이 없으면 스스로 끝낸다. 호스트가 정리하지 못하고 죽은 경우를 위한 것이다. */
    private static final int IDLE_TIMEOUT_SECONDS = 300;

    private static final int ROOT_UID = 0;
    private static final String PROOF_ALGORITHM = "HmacSHA256";

    private final String socketName;
    private final byte[] token;
    private final TreeReader treeReader;
    private final TextInput textInput;
    private final ScheduledExecutorService idleTimer =
            Executors.newSingleThreadScheduledExecutor();

    private LocalServerSocket server;
    private volatile boolean closed;

    RequestServer(String socketName, String token, TreeReader treeReader, TextInput textInput) {
        this.socketName = socketName;
        this.token = token.getBytes(StandardCharsets.UTF_8);
        this.treeReader = treeReader;
        this.textInput = textInput;
    }

    void open() throws IOException {
        server = new LocalServerSocket(socketName);
    }

    void serve() throws IOException {
        try {
            while (!closed) {
                ScheduledFuture<?> idle =
                        idleTimer.schedule(this::stop, IDLE_TIMEOUT_SECONDS, TimeUnit.SECONDS);
                try (LocalSocket socket = server.accept()) {
                    idle.cancel(false);
                    if (!closed) handle(socket);
                } catch (IOException e) {
                    // 상대가 중간에 끊은 것이다. 다음 연결은 계속 받는다
                    idle.cancel(false);
                }
            }
        } finally {
            idleTimer.shutdownNow();
            server.close();
        }
    }

    /** accept는 다른 스레드에서 닫아도 안 풀려서 스스로 한 번 연결해 깨운다. */
    private void stop() {
        closed = true;
        try (LocalSocket wake = new LocalSocket()) {
            wake.connect(new LocalSocketAddress(socketName));
        } catch (IOException ignored) {
            // 이미 닫혔으면 깨울 것도 없다
        }
    }

    private void handle(LocalSocket socket) throws IOException {
        // adbd는 shell이나 root로 돈다. 그 밖의 uid는 응답 없이 끊는 것까지가 이 검사의 범위다
        int uid = socket.getPeerCredentials().getUid();
        if (uid != Process.SHELL_UID && uid != ROOT_UID) return;

        socket.setSoTimeout(READ_TIMEOUT_MS);
        InputStream input = new BufferedInputStream(socket.getInputStream());
        OutputStream output = socket.getOutputStream();
        if (answer(output, () -> prove(readLine(input)))) {
            answer(output, () -> dispatch(readLine(input)));
        }
    }

    private interface Reply {
        JSONObject create()
                throws IOException, GeneralSecurityException, JSONException, Protocol.Failure;
    }

    /** 성공으로 답했으면 true. */
    private static boolean answer(OutputStream output, Reply reply) throws IOException {
        JSONObject response = new JSONObject();
        boolean ok = false;
        try {
            try {
                response.put("result", reply.create());
                response.put("ok", true);
                ok = true;
            } catch (Protocol.Failure e) {
                putError(response, e.code, e.getMessage());
            } catch (GeneralSecurityException
                    | JSONException
                    | RuntimeException
                    | StackOverflowError e) {
                putError(response, Protocol.INTERNAL, String.valueOf(e));
            }
        } catch (JSONException e) {
            throw new IOException(e);
        }
        output.write((response + "\n").getBytes(StandardCharsets.UTF_8));
        output.flush();
        return ok;
    }

    private static void putError(JSONObject response, String code, String message)
            throws JSONException {
        response.put("ok", false);
        response.put("error", new JSONObject().put("code", code).put("message", message));
    }

    private static JSONObject parse(String line) throws Protocol.Failure {
        try {
            return new JSONObject(line);
        } catch (JSONException e) {
            throw new Protocol.Failure(Protocol.BAD_REQUEST, "JSON이 아니에요");
        }
    }

    private static void checkVersion(JSONObject message) throws Protocol.Failure {
        if (message.optInt("v") == Protocol.VERSION) return;
        throw new Protocol.Failure(
                Protocol.UNSUPPORTED, "모르는 형식 버전이에요: " + message.opt("v"));
    }

    private JSONObject prove(String line)
            throws GeneralSecurityException, JSONException, Protocol.Failure {
        JSONObject greeting = parse(line);
        checkVersion(greeting);
        String nonce = greeting.optString("nonce");
        if (nonce.isEmpty()) throw new Protocol.Failure(Protocol.BAD_REQUEST, "nonce가 없어요");

        Mac mac = Mac.getInstance(PROOF_ALGORITHM);
        mac.init(new SecretKeySpec(token, PROOF_ALGORITHM));
        StringBuilder proof = new StringBuilder();
        for (byte value : mac.doFinal(nonce.getBytes(StandardCharsets.UTF_8))) {
            proof.append(String.format("%02x", value));
        }
        return new JSONObject().put("proof", proof.toString());
    }

    private JSONObject dispatch(String line) throws Protocol.Failure, JSONException {
        JSONObject request = parse(line);
        // 토큰이 틀리면 나머지가 어떻게 틀렸는지 알려주지 않는다
        byte[] received = request.optString("token").getBytes(StandardCharsets.UTF_8);
        if (!MessageDigest.isEqual(received, token)) {
            throw new Protocol.Failure(Protocol.UNAUTHORIZED, "세션 토큰이 달라요");
        }
        checkVersion(request);
        JSONObject params = request.optJSONObject("params");
        if (params == null) params = new JSONObject();

        String method = request.optString("method");
        switch (method) {
            case Protocol.METHOD_HELLO:
                return new JSONObject().put("protocol", Protocol.VERSION);
            case Protocol.METHOD_READ_TREE:
                return treeReader.read();
            case Protocol.METHOD_INPUT_TEXT:
                if (!(params.opt("text") instanceof String)) {
                    throw new Protocol.Failure(Protocol.BAD_REQUEST, "text가 없어요");
                }
                textInput.type(params.getString("text"));
                return new JSONObject();
            case Protocol.METHOD_CLOSE:
                closed = true;
                return new JSONObject();
            default:
                throw new Protocol.Failure(Protocol.UNSUPPORTED, "모르는 요청이에요: " + method);
        }
    }

    private static String readLine(InputStream input) throws IOException, Protocol.Failure {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        while (true) {
            int next = input.read();
            if (next < 0) throw new IOException("request ended early");
            if (next == '\n') return new String(line.toByteArray(), StandardCharsets.UTF_8);
            line.write(next);
            if (line.size() > MAX_REQUEST_BYTES) {
                throw new Protocol.Failure(Protocol.BAD_REQUEST, "요청이 너무 커요");
            }
        }
    }
}
