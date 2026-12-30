package io.github.tienne.gestalt.devicehelper;

import android.app.UiAutomation;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;

/** 커서가 있는 입력 칸에 글을 끼워 넣는다. 키보드를 거치지 않아 한글도 그대로 들어간다. */
final class TextInput {
    private static final long MAX_WAIT_FOR_CHANGE_MS = 1_500;
    private static final long CHANGE_POLL_MS = 50;

    private final UiAutomation automation;

    TextInput(UiAutomation automation) {
        this.automation = automation;
    }

    void type(String text) throws Protocol.Failure {
        AccessibilityNodeInfo field = automation.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (field == null || !field.isEditable() || !field.isEnabled()) {
            throw new Protocol.Failure(
                    Protocol.REJECTED, "커서가 있는 입력 칸이 없어요. 입력 칸을 먼저 눌러 주세요");
        }
        String before = currentText(field);
        if (field.isPassword() && !before.isEmpty()) {
            // 읽히는 글이 가려진 점이라 이어 붙이면 점이 비밀번호로 들어간다
            throw new Protocol.Failure(
                    Protocol.REJECTED, "비밀번호 칸에 이미 글이 있어요. 지운 뒤 다시 입력해 주세요");
        }

        int start = field.getTextSelectionStart();
        int end = field.getTextSelectionEnd();
        if (start < 0 || end < start || end > before.length()) {
            start = before.length();
            end = start;
        }
        String after = before.substring(0, start) + text + before.substring(end);

        Bundle arguments = new Bundle();
        arguments.putCharSequence(
                AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, after);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments)) {
            throw new Protocol.Failure(Protocol.REJECTED, "입력 칸이 글을 받지 않았어요");
        }
        if (!after.equals(before)) waitForChange(field, before);
        moveCursor(field, start + text.length());
    }

    private static String currentText(AccessibilityNodeInfo field) {
        CharSequence text = field.getText();
        return text == null || field.isShowingHintText() ? "" : text.toString();
    }

    /** 앱이 글을 고쳐 적을 수 있어 똑같은지는 안 보고 바뀌었는지만 본다. */
    private static void waitForChange(AccessibilityNodeInfo field, String before)
            throws Protocol.Failure {
        long deadline = SystemClock.uptimeMillis() + MAX_WAIT_FOR_CHANGE_MS;
        while (true) {
            // 입력하자마자 화면이 넘어가 칸이 사라졌으면 확인할 것이 없다
            if (!field.refresh() || !currentText(field).equals(before)) return;
            if (SystemClock.uptimeMillis() >= deadline) {
                throw new Protocol.Failure(
                        Protocol.INTERNAL, "글을 보냈는데 입력 칸이 그대로예요");
            }
            SystemClock.sleep(CHANGE_POLL_MS);
        }
    }

    private static void moveCursor(AccessibilityNodeInfo field, int position) {
        Bundle arguments = new Bundle();
        arguments.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, position);
        arguments.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, position);
        field.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, arguments);
    }
}
