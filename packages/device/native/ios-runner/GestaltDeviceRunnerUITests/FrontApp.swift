import XCTest

/// XCTest와 iOS에 공개되지 않은 이름들. 없는 Xcode에서는 optional 호출이 nil을 돌려줘서 앱이 죽지 않는다.
@objc private protocol AutomationDevice {
  @objc optional func accessibilityInterface() -> NSObject?
}

@objc private protocol AccessibilityInterface {
  @objc optional func activeApplications() -> [NSObject]?
  @objc optional func applicationProcessTracker() -> NSObject?
}

@objc private protocol ActiveElement {
  @objc optional func processIdentifier() -> Int32
}

@objc private protocol ProcessTracker {
  @objc(monitoredApplicationWithProcessIdentifier:)
  optional func monitoredApplication(processIdentifier: Int32) -> NSObject?
}

@objc private protocol ApplicationProcess {
  @objc optional func bundleID() -> String?
}

@objc private protocol InteractionSettings {
  @objc optional func setCurrentInteractionOptions(_ options: UInt32)
  @objc optional func setDoesNotHandleUIInterruptions(_ ignored: Bool)
}

@objc private protocol InstalledApps {
  @objc optional func applicationIsInstalled(_ bundleId: String) -> Bool
}

/// 지금 화면에 보이는 앱을 찾는다.
@MainActor
final class FrontApp {
  static let homeScreen = "com.apple.springboard"
  /// 조작 앞뒤로 앱이 멈추기를 기다리지 않는다. 기다리면 계속 움직이는 화면에서는 1분씩 걸리기 때문이다
  private static let skipQuiescence: UInt32 = 0b11

  /// 비공개 이름이 사라진 Xcode에서 대신 쓴다
  private var lastLaunched: String?

  func application(_ bundleId: String) -> XCUIApplication {
    let app = XCUIApplication(bundleIdentifier: bundleId)
    let settings = unsafeBitCast(app, to: InteractionSettings.self)
    // XCTest는 조작을 막는 시스템 알림을 스스로 눌러 닫는다. 이 이름이 있는 Xcode에서는 그 동작을 끈다
    settings.setDoesNotHandleUIInterruptions?(true)
    settings.setCurrentInteractionOptions?(Self.skipQuiescence)
    return app
  }

  /// 안 깔린 앱을 열면 XCTest가 5분 넘게 기다리고 그동안 다른 요청도 못 받는다.
  /// 실기기에서는 이 값을 믿을 수 없어 늘 false다. 호스트가 먼저 확인해야 한다.
  func isMissing(_ bundleId: String) -> Bool {
    #if targetEnvironment(simulator)
      let shared = NSSelectorFromString("defaultWorkspace")
      guard let type = NSClassFromString("LSApplicationWorkspace") as? NSObject.Type,
        type.responds(to: shared),
        let workspace = type.perform(shared)?.takeUnretainedValue()
      else { return false }
      return unsafeBitCast(workspace, to: InstalledApps.self).applicationIsInstalled?(bundleId)
        == false
    #else
      return false
    #endif
  }

  func launched(_ bundleId: String) {
    lastLaunched = bundleId
  }

  /// 앱이 바뀌는 동안에는 앞 앱도 떠 있다고 나온다. 그때 답하면 다음 요청이 물러나는 앱을 조작하다 1분 넘게 멈춘다.
  func waitUntilCurrent(_ bundleId: String, timeout: TimeInterval) -> Bool {
    let deadline = Date(timeIntervalSinceNow: timeout)
    while !hasSystemAlert, current().bundleId != bundleId {
      guard Date() < deadline else { return false }
      RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
    }
    return true
  }

  /// iPad의 창 모드에서는 앱이 화면 일부만 차지한다. 그때만 홈 화면의 크기를 쓴다.
  /// 홈 화면은 iPhone에서 앱을 따라 돌지 않아 화면을 다 채운 앱이면 앱의 크기가 맞다.
  func screenSize(showing frame: CGRect) -> CGSize {
    fillsScreen(frame) ? frame.size : application(Self.homeScreen).frame.size
  }

  func fillsScreen(_ frame: CGRect) -> Bool {
    Self.matches(frame.size, UIScreen.main.bounds.size)
      || Self.matches(frame.size, application(Self.homeScreen).frame.size)
  }

  private static func matches(_ size: CGSize, _ screen: CGSize) -> Bool {
    size == screen || size == CGSize(width: screen.height, height: screen.width)
  }

  private var hasSystemAlert: Bool {
    application(Self.homeScreen).alerts.firstMatch.exists
  }

  func current() -> (bundleId: String, app: XCUIApplication) {
    let home = application(Self.homeScreen)
    if hasSystemAlert { return (Self.homeScreen, home) }
    let candidates = activeBundleIds() + [lastLaunched].compactMap { $0 }
    for bundleId in candidates where bundleId != Self.homeScreen {
      let app = application(bundleId)
      if app.state == .runningForeground { return (bundleId, app) }
    }
    return (Self.homeScreen, home)
  }

  private func activeBundleIds() -> [String] {
    let device = unsafeBitCast(XCUIDevice.shared, to: AutomationDevice.self)
    guard let interface = device.accessibilityInterface?() else { return [] }
    let accessibility = unsafeBitCast(interface, to: AccessibilityInterface.self)
    guard let tracker = accessibility.applicationProcessTracker?() else { return [] }
    let processes = unsafeBitCast(tracker, to: ProcessTracker.self)
    return (accessibility.activeApplications?() ?? []).compactMap { element in
      guard let pid = unsafeBitCast(element, to: ActiveElement.self).processIdentifier?(),
        let process = processes.monitoredApplication?(processIdentifier: pid)
      else { return nil }
      return unsafeBitCast(process, to: ApplicationProcess.self).bundleID?()
    }
  }
}
