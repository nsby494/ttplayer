import Foundation
let tr = StringTransform("Traditional-Simplified")
var out = ""
var count = 0
for cp in 0x3400...0x9FFF {
    guard let u = UnicodeScalar(cp) else { continue }
    let s = String(u)
    guard let r = s.applyingTransform(tr, reverse: false), r != s, r.unicodeScalars.count == 1 else { continue }
    out += s + r
    count += 1
}
try out.write(toFile: "/tmp/t2s.txt", atomically: true, encoding: .utf8)
print("pairs \(count) bytes \(out.utf8.count)")
