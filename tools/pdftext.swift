// Prints the text of a PDF (macOS PDFKit). Used by the mask mod when `pdftotext` is not installed.
import Foundation
import PDFKit

guard CommandLine.arguments.count > 1,
      let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])) else { exit(1) }
print(doc.string ?? "")
