// Print the CGWindowID of the on-screen window whose title matches argv[1].
// Needs the Screen Recording permission (window titles are hidden without it).
import CoreGraphics

let title = CommandLine.arguments[1]
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for w in windows where (w[kCGWindowName as String] as? String) == title {
  if let id = w[kCGWindowNumber as String] as? Int { print(id); break }
}
