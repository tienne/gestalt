package io.github.tienne.gestalt.devicehelper;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.os.Bundle;

/** am instrument로 띄운다. 접근성 연결을 얻은 뒤 요청을 받고 세션이 끝나면 스스로 꺼진다. */
public final class HelperInstrumentation extends Instrumentation {
    private static final String ARG_TOKEN = "token";
    private static final String ARG_SOCKET = "socket";
    private static final String STATUS_READY = "gestalt_ready";
    private static final String RESULT_ERROR = "gestalt_error";

    private String token;
    private String socketName;

    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        token = arguments.getString(ARG_TOKEN, "");
        socketName = arguments.getString(ARG_SOCKET, "");
        start();
    }

    @Override
    public void onStart() {
        super.onStart();
        Bundle result = new Bundle();
        int resultCode = Activity.RESULT_OK;
        try {
            if (token.isEmpty() || socketName.isEmpty()) {
                throw new IllegalArgumentException("token and socket are required");
            }
            // 이 플래그가 없으면 사용자가 켜 둔 TalkBack 같은 접근성 서비스가 꺼진다
            UiAutomation automation =
                    getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            RequestServer server =
                    new RequestServer(
                            socketName,
                            token,
                            new TreeReader(getTargetContext(), automation),
                            new TextInput(automation));
            server.open();
            Bundle ready = new Bundle();
            ready.putString(STATUS_READY, socketName);
            sendStatus(0, ready);
            server.serve();
        } catch (Exception e) {
            resultCode = Activity.RESULT_CANCELED;
            result.putString(RESULT_ERROR, String.valueOf(e));
        }
        finish(resultCode, result);
    }
}
