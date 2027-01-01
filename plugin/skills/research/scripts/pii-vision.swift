// macOS Vision으로 이미지 속 글자와 얼굴, 바코드 위치를 찾고(ocr), 지정한 칸을 가짜 값으로 덮어 그린다(paint).
// 무엇이 개인정보인지는 판정하지 않는다. 그건 ges_research가 한다. 이 파일은 읽기와 그리기만 한다.
//
//   swift pii-vision.swift ocr   <이미지> <결과.json>
//   swift pii-vision.swift paint <이미지> <계획.json> <출력> → 출력 확장자가 jpg면 품질 0.8, 아니면 png
import AppKit
import CoreImage
import Foundation
import Vision

let maxOcrResultBytes = 64 * 1024 * 1024

struct Box: Codable {
  var x: Double
  var y: Double
  var w: Double
  var h: Double
}

struct Token: Codable {
  var start: Int
  var end: Int
  var box: Box
}

// 배경과 다른 색으로 이어진 픽셀 덩어리의 칸이다. 글자 하나보다 크면 core에 줄 가운데 높이에서 차지한 열 구간을 싣는다
struct InkPart: Codable {
  var x: Int
  var y: Int
  var w: Int
  var h: Int
  var core: [[Int]]?
}

struct Line: Codable {
  var text: String
  var box: Box
  var confidence: Double
  var tokens: [Token]
  var ink: [InkPart]
}

struct BarcodeHit: Codable {
  var payload: String?
  var symbology: String
  var box: Box
}

struct OcrResult: Codable {
  var width: Int
  var height: Int
  var languages: [String]
  var lines: [Line]
  var faces: [Box]
  var barcodes: [BarcodeHit]
}

struct PaintItem: Codable {
  var type: String  // text, avatar, barcode
  var box: Box
  var cover: Box?  // 배경색으로 지울 칸. 글자 획을 보고 정한 값이라 box와 다르다
  var text: String?
}

struct PaintPlan: Codable {
  var items: [PaintItem]
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
  exit(1)
}

func loadCGImage(_ path: String) -> CGImage {
  guard let image = NSImage(contentsOfFile: path) else { fail("이미지를 못 열었다: \(path)") }
  var rect = CGRect(origin: .zero, size: image.size)
  guard let cg = image.cgImage(forProposedRect: &rect, context: nil, hints: nil) else {
    fail("이미지를 디코드하지 못했다: \(path)")
  }
  return cg
}

// Vision 좌표는 0~1, 원점이 왼쪽 아래다. 픽셀과 왼쪽 위 원점으로 바꾼다
func toBox(_ normalized: CGRect, _ width: Int, _ height: Int) -> Box {
  Box(
    x: normalized.minX * Double(width),
    y: (1 - normalized.maxY) * Double(height),
    w: normalized.width * Double(width),
    h: normalized.height * Double(height))
}

func makeCanvas(_ cg: CGImage) -> CGContext {
  guard
    let ctx = CGContext(
      data: nil, width: cg.width, height: cg.height, bitsPerComponent: 8, bytesPerRow: cg.width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { fail("캔버스를 못 만들었다") }
  ctx.draw(cg, in: CGRect(x: 0, y: 0, width: cg.width, height: cg.height))
  return ctx
}

struct Run {
  var a: Int
  var b: Int
  var y: Int
}

// 빨강, 초록, 파랑 차이의 합이 이보다 크면 배경이 아니라 획으로 본다
let inkColorDistance = 45
// 줄 상자의 위아래로 이만큼(줄 높이 비율) 더 본다. 상자 밖으로 나온 획과 테두리까지 잡는다
let verticalPadRatio = 0.35
// 줄 높이보다 큰 덩어리는 차지한 열을 가운데 띠에서 다시 잰다.
// 가운데 띠는 위아래에서 줄 높이를 이 수로 나눈 만큼씩 뺀 구간이다
let middleBandInset = 4

// ocr 단계의 픽셀 루프는 while과 &+로 돈다. swift로 바로 실행하면 최적화가 없어 for와 +가 두 배 넘게 느리다

/// 색을 채널마다 32단계로 묶은 번호
@inline(__always) func binKey(_ r: Int, _ g: Int, _ b: Int) -> Int {
  (r &>> 3) &<< 10 | (g &>> 3) &<< 5 | b &>> 3
}

/// 영역에서 가장 흔한 색. 32단계로 묶어 세고 그 묶음의 평균을 낸다
func dominantColor(_ pixels: UnsafePointer<UInt8>, _ rowBytes: Int, _ xs: Range<Int>, _ ys: Range<Int>)
  -> (Int, Int, Int)
{
  var bins = [Int32](repeating: 0, count: 1 << 15)
  var bestKey = 0
  bins.withUnsafeMutableBufferPointer { bins in
    var y = ys.lowerBound
    while y < ys.upperBound {
      var p = pixels + (y &* rowBytes &+ xs.lowerBound &* 4)
      let end = p + xs.count &* 4
      while p < end {
        let key = binKey(Int(p[0]), Int(p[1]), Int(p[2]))
        bins[key] &+= 1
        if bins[key] > bins[bestKey] { bestKey = key }
        p += 4
      }
      y &+= 1
    }
  }
  var red = 0
  var green = 0
  var blue = 0
  var y = ys.lowerBound
  while y < ys.upperBound {
    var p = pixels + (y &* rowBytes &+ xs.lowerBound &* 4)
    let end = p + xs.count &* 4
    while p < end {
      let r = Int(p[0])
      let g = Int(p[1])
      let b = Int(p[2])
      if binKey(r, g, b) == bestKey {
        red &+= r
        green &+= g
        blue &+= b
      }
      p += 4
    }
    y &+= 1
  }
  let n = Int(bins[bestKey])
  return (red / n, green / n, blue / n)
}

/// 배경과 색이 다른 픽셀을 행마다 이어진 구간으로 모으고 위아래로 닿은 구간끼리 묶는다
func connectedRuns(
  _ pixels: UnsafePointer<UInt8>, _ rowBytes: Int, _ xs: Range<Int>, _ ys: Range<Int>,
  _ bg: (Int, Int, Int)
) -> [[Run]] {
  let x0 = xs.lowerBound
  let x1 = xs.upperBound
  let threshold = inkColorDistance
  var runs: [Run] = []
  var parent: [Int] = []
  func root(_ i: Int) -> Int {
    var r = i
    while parent[r] != r { r = parent[r] }
    var c = i
    while parent[c] != r { (c, parent[c]) = (parent[c], r) }
    return r
  }
  var above = 0..<0
  for y in ys {
    let first = runs.count
    var p = pixels + (y &* rowBytes &+ x0 &* 4)
    var start = -1
    var x = x0
    while x < x1 {
      let dr = Int(p[0]) &- bg.0
      let dg = Int(p[1]) &- bg.1
      let db = Int(p[2]) &- bg.2
      let diff = (dr < 0 ? 0 &- dr : dr) &+ (dg < 0 ? 0 &- dg : dg) &+ (db < 0 ? 0 &- db : db)
      if diff > threshold {
        if start < 0 { start = x }
      } else if start >= 0 {
        runs.append(Run(a: start, b: x, y: y))
        start = -1
      }
      p += 4
      x &+= 1
    }
    if start >= 0 { runs.append(Run(a: start, b: x1, y: y)) }
    var j = above.lowerBound
    for i in first..<runs.count {
      parent.append(i)
      while j < above.upperBound && runs[j].b < runs[i].a { j += 1 }
      var k = j
      while k < above.upperBound && runs[k].a <= runs[i].b {
        parent[root(k)] = root(i)
        k += 1
      }
    }
    above = first..<runs.count
  }
  var groups: [Int: [Run]] = [:]
  for i in 0..<runs.count { groups[root(i), default: []].append(runs[i]) }
  return Array(groups.values)
}

/// `rows` 안에서 획이 지나는 열. 밑줄이나 테두리 가로선이 글자를 이어도 글자 사이가 드러난다
func coreColumns(_ runs: [Run], _ rows: Range<Int>) -> [[Int]] {
  var core: [[Int]] = []
  for run in runs.filter({ rows.contains($0.y) }).sorted(by: { $0.a < $1.a }) {
    if let last = core.last, run.a <= last[1] {
      core[core.count - 1][1] = max(last[1], run.b)
    } else {
      core.append([run.a, run.b])
    }
  }
  return core
}

// Vision의 토큰 상자는 글자 폭을 잰 값이 아니라서 글자 중간에서 끝나기도 한다. 어디까지 덮을지는 실제 픽셀로 정한다
func inkParts(_ pixels: UnsafePointer<UInt8>, _ rowBytes: Int, _ w: Int, _ h: Int, _ box: Box)
  -> [InkPart]
{
  let bx0 = max(0, Int(box.x)), bx1 = min(w, Int((box.x + box.w).rounded(.up)))
  let by0 = max(0, Int(box.y)), by1 = min(h, Int((box.y + box.h).rounded(.up)))
  if bx0 >= bx1 || by0 >= by1 { return [] }
  let bg = dominantColor(pixels, rowBytes, bx0..<bx1, by0..<by1)

  let padX = Int(box.h), padY = Int(box.h * verticalPadRatio)
  let xs = max(0, bx0 - padX)..<min(w, bx1 + padX)
  let ys = max(0, by0 - padY)..<min(h, by1 + padY)
  let lineHeight = by1 - by0
  let inset = lineHeight / middleBandInset
  let middle = by0 + inset..<by1 - inset
  return connectedRuns(pixels, rowBytes, xs, ys, bg).map { runs in
    let gx0 = runs.map(\.a).min()!, gx1 = runs.map(\.b).max()!
    let gy0 = runs.map(\.y).min()!, gy1 = runs.map(\.y).max()! + 1
    let big = gx1 - gx0 > lineHeight || gy1 - gy0 > lineHeight
    return InkPart(
      x: gx0, y: gy0, w: gx1 - gx0, h: gy1 - gy0, core: big ? coreColumns(runs, middle) : nil)
  }.sorted { ($0.x, $0.y) < ($1.x, $1.y) }
}

func runOcr(_ path: String, _ output: String) {
  let cg = loadCGImage(path)
  let width = cg.width
  let height = cg.height
  let canvas = makeCanvas(cg)
  let pixels = UnsafePointer(canvas.data!.assumingMemoryBound(to: UInt8.self))

  let text = VNRecognizeTextRequest()
  text.recognitionLevel = .accurate
  text.usesLanguageCorrection = false
  let supported = (try? text.supportedRecognitionLanguages()) ?? []
  let wanted = ["ko-KR", "en-US"].filter { supported.contains($0) }
  if !wanted.isEmpty { text.recognitionLanguages = wanted }

  let faces = VNDetectFaceRectanglesRequest()
  let barcodes = VNDetectBarcodesRequest()

  let handler = VNImageRequestHandler(cgImage: cg, options: [:])
  do {
    try handler.perform([text, faces, barcodes])
  } catch {
    fail("Vision 요청이 실패했다: \(error)")
  }

  var lines: [Line] = []
  for observation in text.results ?? [] {
    guard let candidate = observation.topCandidates(1).first else { continue }
    let string = candidate.string
    let ns = string as NSString
    var tokens: [Token] = []
    let regex = try! NSRegularExpression(pattern: "\\S+")
    for match in regex.matches(in: string, range: NSRange(location: 0, length: ns.length)) {
      guard let range = Range(match.range, in: string),
        let rect = try? candidate.boundingBox(for: range)
      else { continue }
      tokens.append(
        Token(
          start: match.range.location, end: match.range.location + match.range.length,
          box: toBox(rect.boundingBox, width, height)))
    }
    let box = toBox(observation.boundingBox, width, height)
    lines.append(
      Line(
        text: string, box: box, confidence: Double(candidate.confidence), tokens: tokens,
        ink: inkParts(pixels, canvas.bytesPerRow, width, height, box)))
  }

  let result = OcrResult(
    width: width, height: height, languages: wanted,
    lines: lines,
    faces: (faces.results ?? []).map { toBox($0.boundingBox, width, height) },
    barcodes: (barcodes.results ?? []).map {
      BarcodeHit(
        payload: $0.payloadStringValue, symbology: $0.symbology.rawValue,
        box: toBox($0.boundingBox, width, height))
    })
  do {
    let data = try JSONEncoder().encode(result)
    guard data.count <= maxOcrResultBytes else { fail("OCR 결과가 허용 크기를 넘었다.") }
    try data.write(to: URL(fileURLWithPath: output), options: .atomic)
  } catch {
    fail("OCR 결과를 못 썼다: \(error)")
  }
}

struct Rgb {
  var r: Double
  var g: Double
  var b: Double
  var luminance: Double { 0.299 * r + 0.587 * g + 0.114 * b }
  func distance(_ o: Rgb) -> Double { abs(r - o.r) + abs(g - o.g) + abs(b - o.b) }
}

// 칸 바로 바깥 둘레의 중앙값을 배경색으로 본다. 글자가 칸에 꽉 차 있어도 안쪽을 안 읽으니 글자색이 안 섞인다
func backgroundColor(_ pixels: UnsafePointer<UInt8>, _ rowBytes: Int, _ w: Int, _ h: Int, _ box: Box)
  -> Rgb
{
  func at(_ x: Int, _ y: Int) -> Rgb? {
    if x < 0 || y < 0 || x >= w || y >= h { return nil }
    let p = pixels + y * rowBytes + x * 4
    return Rgb(r: Double(p[0]), g: Double(p[1]), b: Double(p[2]))
  }
  let x0 = Int(box.x.rounded(.down)) - 2
  let y0 = Int(box.y.rounded(.down)) - 2
  let x1 = Int((box.x + box.w).rounded(.up)) + 2
  let y1 = Int((box.y + box.h).rounded(.up)) + 2
  var samples: [Rgb] = []
  for x in stride(from: x0, through: x1, by: 2) {
    if let c = at(x, y0) { samples.append(c) }
    if let c = at(x, y1) { samples.append(c) }
  }
  for y in stride(from: y0, through: y1, by: 2) {
    if let c = at(x0, y) { samples.append(c) }
    if let c = at(x1, y) { samples.append(c) }
  }
  if samples.isEmpty { return Rgb(r: 255, g: 255, b: 255) }
  func median(_ values: [Double]) -> Double { values.sorted()[values.count / 2] }
  return Rgb(
    r: median(samples.map { $0.r }), g: median(samples.map { $0.g }),
    b: median(samples.map { $0.b }))
}

// 배경에서 가장 먼 픽셀 몇 개의 평균을 글자색으로 본다
func foregroundColor(
  _ pixels: UnsafePointer<UInt8>, _ rowBytes: Int, _ w: Int, _ h: Int, _ box: Box, _ bg: Rgb
) -> Rgb {
  var far: [(Double, Rgb)] = []
  let x0 = max(0, Int(box.x)), x1 = min(w - 1, Int(box.x + box.w))
  let y0 = max(0, Int(box.y)), y1 = min(h - 1, Int(box.y + box.h))
  if x0 > x1 || y0 > y1 { return bg.luminance > 140 ? Rgb(r: 30, g: 30, b: 30) : Rgb(r: 245, g: 245, b: 245) }
  for y in y0...y1 {
    for x in x0...x1 {
      let p = pixels + y * rowBytes + x * 4
      let c = Rgb(r: Double(p[0]), g: Double(p[1]), b: Double(p[2]))
      far.append((c.distance(bg), c))
    }
  }
  far.sort { $0.0 > $1.0 }
  let top = far.prefix(max(1, far.count / 20))
  if let first = top.first, first.0 < 90 {
    return bg.luminance > 140 ? Rgb(r: 30, g: 30, b: 30) : Rgb(r: 245, g: 245, b: 245)
  }
  let n = Double(top.count)
  return Rgb(
    r: top.reduce(0) { $0 + $1.1.r } / n, g: top.reduce(0) { $0 + $1.1.g } / n,
    b: top.reduce(0) { $0 + $1.1.b } / n)
}

func drawText(_ text: String, in box: Box, imageHeight: Int, color: Rgb) {
  var size = max(6, box.h * 0.85)
  func attributes(_ s: Double) -> [NSAttributedString.Key: Any] {
    [
      .font: NSFont.systemFont(ofSize: s),
      .foregroundColor: NSColor(
        deviceRed: color.r / 255, green: color.g / 255, blue: color.b / 255, alpha: 1),
    ]
  }
  var measured = (text as NSString).size(withAttributes: attributes(size))
  if measured.width > box.w * 1.02 {
    size = max(6, size * (box.w * 1.02) / measured.width)
    measured = (text as NSString).size(withAttributes: attributes(size))
  }
  // 그리기 좌표는 왼쪽 아래 원점이다
  let y = Double(imageHeight) - box.y - box.h + (box.h - measured.height) / 2
  (text as NSString).draw(at: NSPoint(x: box.x, y: y), withAttributes: attributes(size))
}

func drawAvatar(in box: Box, imageHeight: Int) {
  let side = min(box.w, box.h)
  let cx = box.x + box.w / 2
  let cy = Double(imageHeight) - (box.y + box.h / 2)
  let frame = NSRect(x: cx - side / 2, y: cy - side / 2, width: side, height: side)
  NSColor(calibratedWhite: 0.85, alpha: 1).setFill()
  NSBezierPath(ovalIn: frame).fill()
  NSColor(calibratedWhite: 0.97, alpha: 1).setFill()
  let head = NSRect(x: cx - side * 0.17, y: cy + side * 0.02, width: side * 0.34, height: side * 0.34)
  NSBezierPath(ovalIn: head).fill()
  let shoulders = NSRect(x: cx - side * 0.3, y: cy - side * 0.4, width: side * 0.6, height: side * 0.5)
  NSGraphicsContext.saveGraphicsState()
  NSBezierPath(ovalIn: frame).addClip()
  NSBezierPath(ovalIn: shoulders).fill()
  NSGraphicsContext.restoreGraphicsState()
}

func drawBarcode(_ payload: String, in box: Box, imageHeight: Int) {
  let rect = NSRect(
    x: box.x, y: Double(imageHeight) - box.y - box.h, width: box.w, height: box.h)
  NSColor.white.setFill()
  NSBezierPath(rect: rect).fill()
  let square = abs(box.w - box.h) < min(box.w, box.h) * 0.25
  let name = square ? "CIQRCodeGenerator" : "CICode128BarcodeGenerator"
  guard let filter = CIFilter(name: name) else { return }
  filter.setValue(payload.data(using: .ascii) ?? Data(), forKey: "inputMessage")
  guard let output = filter.outputImage else { return }
  let scaled = output.transformed(
    by: CGAffineTransform(
      scaleX: rect.width / output.extent.width, y: rect.height / output.extent.height))
  guard let cg = CIContext().createCGImage(scaled, from: scaled.extent) else { return }
  let ctx = NSGraphicsContext.current!.cgContext
  ctx.interpolationQuality = .none
  ctx.draw(cg, in: rect)
}

func runPaint(_ input: String, _ planPath: String, _ output: String) {
  let cg = loadCGImage(input)
  guard let planData = FileManager.default.contents(atPath: planPath),
    let plan = try? JSONDecoder().decode(PaintPlan.self, from: planData)
  else { fail("계획 파일을 못 읽었다: \(planPath)") }

  let w = cg.width
  let h = cg.height
  let ctx = makeCanvas(cg)
  let rowBytes = ctx.bytesPerRow

  // 비트맵 메모리는 위쪽 행이 먼저다. 덮기 전의 원본 색을 먼저 다 읽어 둔다
  let base = UnsafePointer(ctx.data!.assumingMemoryBound(to: UInt8.self))
  struct Colors { var bg: Rgb; var fg: Rgb }
  var colors: [Colors] = []
  for item in plan.items where item.type == "text" {
    // 넓게 덮는 칸의 둘레는 칩이나 버튼 바깥일 수 있어 글자 칸의 둘레에서 배경색을 뽑는다
    let bg = backgroundColor(base, rowBytes, w, h, item.box)
    let fg = foregroundColor(base, rowBytes, w, h, item.box, bg)
    colors.append(Colors(bg: bg, fg: fg))
  }

  let gc = NSGraphicsContext(cgContext: ctx, flipped: false)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = gc
  // 다 지운 다음에 그린다. 번갈아 하면 옆 항목을 지우다가 방금 그린 가짜 값이 잘린다
  ctx.setShouldAntialias(false)
  for (item, c) in zip(plan.items.filter { $0.type == "text" }, colors) {
    let cover = item.cover ?? item.box
    let x0 = cover.x.rounded(.down), x1 = (cover.x + cover.w).rounded(.up)
    let y0 = cover.y.rounded(.down), y1 = (cover.y + cover.h).rounded(.up)
    NSColor(deviceRed: c.bg.r / 255, green: c.bg.g / 255, blue: c.bg.b / 255, alpha: 1).setFill()
    NSBezierPath(rect: NSRect(x: x0, y: Double(h) - y1, width: x1 - x0, height: y1 - y0)).fill()
  }
  ctx.setShouldAntialias(true)
  var textIndex = 0
  for item in plan.items {
    switch item.type {
    case "text":
      drawText(item.text ?? "", in: item.box, imageHeight: h, color: colors[textIndex].fg)
      textIndex += 1
    case "avatar":
      drawAvatar(in: item.box, imageHeight: h)
    case "barcode":
      drawBarcode(item.text ?? "0000000000", in: item.box, imageHeight: h)
    default:
      break
    }
  }
  NSGraphicsContext.restoreGraphicsState()

  guard let out = ctx.makeImage() else { fail("결과 이미지를 못 만들었다") }
  let rep = NSBitmapImageRep(cgImage: out)
  let lower = output.lowercased()
  let isJpeg = lower.hasSuffix(".jpg") || lower.hasSuffix(".jpeg")
  let data =
    isJpeg
    ? rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    : rep.representation(using: .png, properties: [:])
  guard let bytes = data else { fail("인코딩에 실패했다") }
  do { try bytes.write(to: URL(fileURLWithPath: output)) } catch { fail("파일을 못 썼다: \(error)") }
}

let args = CommandLine.arguments
if args.count >= 4 && args[1] == "ocr" {
  runOcr(args[2], args[3])
} else if args.count >= 5 && args[1] == "paint" {
  runPaint(args[2], args[3], args[4])
} else {
  fail("사용법: ocr <이미지> <결과.json> | paint <이미지> <계획.json> <출력>")
}
