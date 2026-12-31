// 개인정보만 빨강, 나머지 글자는 파랑으로 그린 시험 이미지를 만들고(make) 색별 픽셀 수를 줄마다 센다(count).
//
//   swift pii-leak-sample.swift make  <출력.png>
//   swift pii-leak-sample.swift chip  <출력.png>  흰 바탕에 하늘색 칩(x 100~420, y 30~90) 하나
//   swift pii-leak-sample.swift count <이미지>   → [{"secret":n,"neighbor":n}] 를 stdout으로
import AppKit

let rowHeight = 110
enum Deco { case none, underline, field, face }
let samples: [(font: String, size: Double, before: String, secret: String, after: String, deco: Deco)] = [
  ("system", 42, "", "010-1234-5678", " hong@example.com", .none),
  ("Helvetica", 52, "", "010-1234-5678", " hong@example.com", .none),
  ("Helvetica", 42, "", "010-1234-5678", " hong@example.com", .none),
  ("system", 52, "카드 ", "9410-1234-5678-9012", " 결제", .none),
  ("Helvetica", 42, "카드 ", "9410-1234-5678-9012", " 결제", .none),
  ("AppleSDGothicNeo-Regular", 42, "받는분: ", "김민준", " 고객님", .none),
  ("AppleSDGothicNeo-Regular", 32, "전화 ", "010 1234 5678", " 로 연락", .none),
  ("system", 38, "", "kim.minsu@company.co.kr", " 문의", .none),
  ("system", 42, "", "010-1234-5678", " hong@example.com", .underline),
  ("system", 42, "전화 ", "010-1234-5678", " 로 연락", .field),
  ("Helvetica", 42, "전화 ", "010-1234-5671", "", .face),
]

func canvas(_ width: Int, _ height: Int) -> CGContext {
  CGContext(
    data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

/// 글자와 섞여 안 세지게 회색으로 그린다
func drawDeco(_ deco: Deco, _ text: NSRect) {
  NSColor(deviceWhite: 0.5, alpha: 1).setFill()
  switch deco {
  case .none: break
  case .underline: NSRect(x: text.minX, y: text.minY + 1, width: text.width, height: 2).fill()
  case .field: text.insetBy(dx: -4, dy: -8).frame(withWidth: 2)
  case .face:
    // 마지막 글자 획에 겹쳐 시작해 한 덩어리가 되는 버튼 면. 경계 판정 회귀는 pii-cover.test.ts가 지키고
    // 이 줄은 실제 이미지에서 지운 결과만 본다
    NSRect(x: text.maxX - 10, y: text.minY - 10, width: 80, height: text.height + 20).fill()
  }
}

func write(_ ctx: CGContext, _ path: String) {
  let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
  try! png.write(to: URL(fileURLWithPath: path))
}

func make(_ path: String) {
  let width = 1080
  let height = rowHeight * samples.count
  let ctx = canvas(width, height)
  ctx.setFillColor(CGColor(gray: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
  let red = NSColor(deviceRed: 0.75, green: 0, blue: 0, alpha: 1)
  let blue = NSColor(deviceRed: 0, green: 0, blue: 0.75, alpha: 1)
  for (i, s) in samples.enumerated() {
    let font =
      s.font == "system" ? NSFont.systemFont(ofSize: s.size) : NSFont(name: s.font, size: s.size)!
    let line = NSMutableAttributedString()
    for (text, color) in [(s.before, blue), (s.secret, red), (s.after, blue)] {
      line.append(NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: color]))
    }
    let at = NSPoint(x: 120, y: Double(height - rowHeight * (i + 1) + 25))
    drawDeco(s.deco, NSRect(origin: at, size: line.size()))
    line.draw(at: at)
  }
  write(ctx, path)
}

func makeChip(_ path: String) {
  let ctx = canvas(1080, rowHeight)
  ctx.setFillColor(CGColor(gray: 1, alpha: 1))
  ctx.fill(CGRect(x: 0, y: 0, width: 1080, height: rowHeight))
  ctx.setFillColor(CGColor(red: 0.6, green: 0.7, blue: 1, alpha: 1))
  ctx.fill(CGRect(x: 100, y: rowHeight - 90, width: 320, height: 60))
  write(ctx, path)
}

func count(_ path: String) {
  let image = NSBitmapImageRep(data: try! Data(contentsOf: URL(fileURLWithPath: path)))!.cgImage!
  let ctx = canvas(image.width, image.height)
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
  let pixels = ctx.data!.assumingMemoryBound(to: UInt8.self)
  var rows: [[String: Int]] = []
  for row in 0..<image.height / rowHeight {
    var secret = 0
    var neighbor = 0
    for y in row * rowHeight..<(row + 1) * rowHeight {
      for x in 0..<image.width {
        let p = pixels + y * ctx.bytesPerRow + x * 4
        let diff = Int(p[0]) - Int(p[2])
        if diff > 20 { secret += 1 }
        if diff < -20 { neighbor += 1 }
      }
    }
    rows.append(["secret": secret, "neighbor": neighbor])
  }
  FileHandle.standardOutput.write(try! JSONEncoder().encode(rows))
}

let args = CommandLine.arguments
switch args[1] {
case "make": make(args[2])
case "chip": makeChip(args[2])
default: count(args[2])
}
