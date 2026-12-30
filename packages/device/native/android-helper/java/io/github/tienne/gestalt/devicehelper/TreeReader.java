package io.github.tienne.gestalt.devicehelper;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.content.Context;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.concurrent.TimeoutException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 지금 화면을 호스트의 tree-normalize.ts가 읽는 HelperTree 모양으로 만든다. */
final class TreeReader {
    private static final long QUIET_MS = 300;
    private static final long MAX_WAIT_FOR_QUIET_MS = 2_000;
    private static final long MAX_WAIT_FOR_WINDOW_MS = 3_000;
    private static final long WINDOW_POLL_MS = 100;

    private final Context context;
    private final UiAutomation automation;

    TreeReader(Context context, UiAutomation automation) {
        this.context = context;
        this.automation = automation;
        AccessibilityServiceInfo info = automation.getServiceInfo();
        // uiautomator 덤프와 같은 노드가 나오게 맞춘다
        info.flags |= AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        automation.setServiceInfo(info);
    }

    @SuppressWarnings("deprecation") // 새 API는 30부터 있어서 26을 지원하려면 이쪽을 쓴다
    JSONObject read() throws Protocol.Failure, JSONException {
        try {
            automation.waitForIdle(QUIET_MS, MAX_WAIT_FOR_QUIET_MS);
        } catch (TimeoutException e) {
            // 영상처럼 계속 움직이는 화면이다. 지금 보이는 대로 읽는다
        }
        AccessibilityNodeInfo root = waitForRoot();
        Point size = new Point();
        WindowManager windows = (WindowManager) context.getSystemService(Context.WINDOW_SERVICE);
        windows.getDefaultDisplay().getRealSize(size);

        return new JSONObject()
                .put("package", root.getPackageName() == null ? JSONObject.NULL : root.getPackageName().toString())
                .put("width", size.x)
                .put("height", size.y)
                .put("root", toJson(root));
    }

    private AccessibilityNodeInfo waitForRoot() throws Protocol.Failure {
        long deadline = SystemClock.uptimeMillis() + MAX_WAIT_FOR_WINDOW_MS;
        while (true) {
            AccessibilityNodeInfo root = automation.getRootInActiveWindow();
            if (root != null) return root;
            if (SystemClock.uptimeMillis() >= deadline) {
                throw new Protocol.Failure(Protocol.REJECTED, "읽을 수 있는 화면이 없어요");
            }
            SystemClock.sleep(WINDOW_POLL_MS);
        }
    }

    private static JSONObject toJson(AccessibilityNodeInfo node) throws JSONException {
        Rect bounds = new Rect();
        node.getBoundsInScreen(bounds);
        JSONObject json = new JSONObject();
        json.put("class", node.getClassName() == null ? "" : node.getClassName().toString());
        putText(json, "text", node.getText());
        putText(json, "desc", node.getContentDescription());
        putText(json, "hint", node.getHintText());
        json.put(
                "bounds",
                new JSONArray().put(bounds.left).put(bounds.top).put(bounds.right).put(bounds.bottom));
        putIfTrue(json, "clickable", node.isClickable());
        putIfTrue(json, "checkable", node.isCheckable());
        putIfTrue(json, "checked", node.isChecked());
        putIfTrue(json, "password", node.isPassword());
        putIfTrue(json, "editable", node.isEditable());
        putIfTrue(json, "showingHint", node.isShowingHintText());
        if (!node.isEnabled()) json.put("enabled", false);

        JSONArray children = new JSONArray();
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null && child.isVisibleToUser()) children.put(toJson(child));
        }
        if (children.length() > 0) json.put("children", children);
        return json;
    }

    private static void putText(JSONObject json, String key, CharSequence value)
            throws JSONException {
        if (value != null && value.length() > 0) json.put(key, value.toString());
    }

    private static void putIfTrue(JSONObject json, String key, boolean value)
            throws JSONException {
        if (value) json.put(key, true);
    }
}
