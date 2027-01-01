use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[test]
fn exits_after_stdin_closes_without_contacting_a_device() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_gestalt-ios-transport"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    stdin
        .write_all(b"{\"version\":1,\"id\":1,\"op\":\"hello\"}\n")
        .unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let (response, completed) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut line = String::new();
        if stdout.read_line(&mut line).is_ok() {
            let _ = response.send(line);
        }
    });
    let greeting = completed.recv_timeout(Duration::from_secs(3));
    drop(stdin);

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        if Instant::now() > deadline {
            child.kill().unwrap();
            child.wait().unwrap();
            panic!("bridge stayed alive after EOF");
        }
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&greeting.unwrap()).unwrap(),
        serde_json::json!({"version": 1, "id": 1, "result": null})
    );
}
