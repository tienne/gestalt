import XCTest

/// 화면 트리를 호스트가 읽는 JSON 모양으로 바꾼다. 빈 글자와 기본값은 보내지 않는다.
@MainActor
enum TreeReader {
  /// JSON 직렬화가 받는 깊이에 끝이 있어 이보다 깊은 요소는 이 깊이의 형제로 올린다
  private static let maxDepth = 200
  /// 비밀번호 칸(secureTextField)의 value는 이 글자로 바꿔 보낸다
  private static let maskedValue = "••••••"

  private static let typeNames: [XCUIElement.ElementType: String] = [
    .application: "application", .window: "window", .sheet: "sheet", .alert: "alert",
    .button: "button", .radioButton: "radio_button", .checkBox: "check_box",
    .popUpButton: "pop_up_button", .menuButton: "menu_button", .toolbarButton: "toolbar_button",
    .keyboard: "keyboard", .key: "key", .navigationBar: "navigation_bar", .tabBar: "tab_bar",
    .tab: "tab", .toolbar: "toolbar", .statusBar: "status_bar", .table: "table",
    .collectionView: "collection_view", .scrollView: "scroll_view", .cell: "cell",
    .slider: "slider", .pageIndicator: "page_indicator",
    .progressIndicator: "progress_indicator", .activityIndicator: "activity_indicator",
    .segmentedControl: "segmented_control", .picker: "picker", .pickerWheel: "picker_wheel",
    .datePicker: "date_picker", .switch: "switch", .toggle: "toggle", .stepper: "stepper",
    .link: "link", .image: "image", .icon: "icon", .staticText: "static_text",
    .textField: "text_field", .secureTextField: "secure_text_field",
    .searchField: "search_field", .textView: "text_view", .menu: "menu",
    .menuItem: "menu_item", .map: "map", .webView: "web_view",
  ]

  static func read(
    _ front: (bundleId: String, app: XCUIApplication), screenSize: (CGRect) -> CGSize
  ) throws -> [String: Any] {
    let root = try front.app.snapshot()
    guard root.frame.width > 0, root.frame.height > 0 else {
      throw RunnerFailure(code: .internal, message: "화면 크기를 알 수 없어요")
    }
    let screen = screenSize(root.frame)
    var nodes: [[String: Any]] = []
    append(root, depth: 0, to: &nodes)
    return [
      "bundleId": front.bundleId,
      "width": Double(screen.width),
      "height": Double(screen.height),
      "root": nodes[0],
    ]
  }

  private static func append(
    _ element: XCUIElementSnapshot, depth: Int, to siblings: inout [[String: Any]]
  ) {
    var node = describe(element)
    guard depth < maxDepth else {
      siblings.append(node)
      for child in element.children { append(child, depth: depth, to: &siblings) }
      return
    }
    var children: [[String: Any]] = []
    for child in element.children { append(child, depth: depth + 1, to: &children) }
    if !children.isEmpty { node["children"] = children }
    siblings.append(node)
  }

  private static func describe(_ element: XCUIElementSnapshot) -> [String: Any] {
    let frame = element.frame
    let edges = [frame.minX, frame.minY, frame.width, frame.height].map(Double.init)
    var node: [String: Any] = [
      "type": typeNames[element.elementType] ?? "other",
      // 화면에 없는 요소는 무한대가 올 때가 있고 JSON에는 무한대가 없다
      "frame": edges.allSatisfy(\.isFinite) ? edges : [0, 0, 0, 0],
    ]
    let texts = [
      "label": element.label,
      "value": value(of: element),
      "placeholder": element.placeholderValue ?? "",
      "identifier": element.identifier,
    ]
    for (key, text) in texts where !text.isEmpty { node[key] = text }
    if !element.isEnabled { node["enabled"] = false }
    if element.isSelected { node["selected"] = true }
    return node
  }

  private static func value(of element: XCUIElementSnapshot) -> String {
    let value = (element.value as? String) ?? (element.value as? NSNumber)?.stringValue ?? ""
    let isMasked = element.elementType == .secureTextField && !value.isEmpty
      && value != element.placeholderValue
    return isMasked ? maskedValue : value
  }
}
