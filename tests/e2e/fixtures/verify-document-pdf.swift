// Native macOS verification for the opt-in LibreOffice document integration test.
import Foundation
import PDFKit
import AppKit

guard CommandLine.arguments.count == 3,
      let document = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])),
      document.pageCount == 1, let page = document.page(at: 0) else {
    fatalError("Expected a readable, single-page PDF")
}
let text = document.string ?? ""
guard text.contains("Status: APPROVED"), text.contains("Reference: KEEP-731"),
      !text.contains("Status: DRAFT") else { fatalError("PDF content differs from specification") }
let image = page.thumbnail(of: NSSize(width: 1224, height: 1584), for: .mediaBox)
guard let tiff = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else {
    fatalError("Could not render PDF")
}
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
print("Verified one page, approved status, preserved reference; rendered PNG.")
