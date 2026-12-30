package io.github.tienne.gestalt.devicehelper;

/** 호스트의 local-transport.ts, helper-client.ts와 같은 값이다. 바꾸면 양쪽을 함께 고친다. */
final class Protocol {
    static final int VERSION = 1;

    static final String METHOD_HELLO = "hello";
    static final String METHOD_READ_TREE = "read_tree";
    static final String METHOD_INPUT_TEXT = "input_text";
    static final String METHOD_CLOSE = "close";

    static final String UNAUTHORIZED = "unauthorized";
    static final String BAD_REQUEST = "bad_request";
    static final String UNSUPPORTED = "unsupported";
    static final String REJECTED = "rejected";
    static final String INTERNAL = "internal";

    private Protocol() {}

    /** 호스트에 코드와 함께 돌려줄 실패. INTERNAL이 아니면 기기에 아무것도 하지 않았다는 뜻이다. */
    static final class Failure extends Exception {
        final String code;

        Failure(String code, String message) {
            super(message);
            this.code = code;
        }
    }
}
