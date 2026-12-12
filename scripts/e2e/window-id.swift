// Print the CGWindowID of the on-screen window whose title matches argv[1],
// or argv[1] itself when it is "#<id>" and that window is on screen.
// Needs the Screen Recording permission (window titles are hidden without it).
import CoreGraphics

let arg = CommandLine.arguments[1]
let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
for w in windows {
  guard let id = w[kCGWindowNumber as String] as? Int else { continue }
  if arg == "#\(id)" || (w[kCGWindowName as String] as? String) == arg { print(id); break }
}
