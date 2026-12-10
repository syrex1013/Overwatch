// Text recognition helper for ImageOSINT.
//
// Reads every text line the macOS Vision framework can find in one image and
// prints one tab-separated record per line:
//
//   confidence \t x \t y \t width \t height \t text
//
// Coordinates are normalised (0-1) with the origin at the bottom-left, which is
// what Vision reports. Build with:
//
//   swiftc -O pilot/ocr.swift -o .pilot-cache/ocr
//
// lib/ocr.mjs builds and caches this automatically.

import CoreImage
import Foundation
import Vision

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(2)
}

guard CommandLine.arguments.count > 1 else { fail("usage: ocr <image>") }
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
    fail("cannot read image")
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US", "pl-PL", "de-DE"]

let handler = VNImageRequestHandler(cgImage: image, options: [:])
do {
    try handler.perform([request])
} catch {
    fail("recognition failed: \(error)")
}

for observation in request.results ?? [] {
    guard let candidate = observation.topCandidates(1).first else { continue }
    let box = observation.boundingBox
    let text = candidate.string.replacingOccurrences(of: "\t", with: " ").replacingOccurrences(of: "\n", with: " ")
    let fields: [String] = [
        String(format: "%.4f", candidate.confidence),
        String(format: "%.4f", box.origin.x),
        String(format: "%.4f", box.origin.y),
        String(format: "%.4f", box.size.width),
        String(format: "%.4f", box.size.height),
        text,
    ]
    print(fields.joined(separator: "\t"))
}
