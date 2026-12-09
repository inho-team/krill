import AppKit
import Carbon
import CoreGraphics
import IOKit.hidsystem

func sourceID(_ source: TISInputSource) -> String {
  let pointer = TISGetInputSourceProperty(source, kTISPropertyInputSourceID)!
  return Unmanaged<CFString>.fromOpaque(pointer).takeUnretainedValue() as String
}

func sourceEnabled(_ source: TISInputSource) -> Bool {
  let pointer = TISGetInputSourceProperty(source, kTISPropertyInputSourceIsEnabled)!
  return CFBooleanGetValue(Unmanaged<CFBoolean>.fromOpaque(pointer).takeUnretainedValue())
}

func select(_ id: String) throws {
  let filter = [kTISPropertyInputSourceID as String: id] as CFDictionary
  let sources = TISCreateInputSourceList(filter, true).takeRetainedValue() as NSArray
  guard let source = (sources as? [TISInputSource])?.first, sourceEnabled(source),
        TISSelectInputSource(source) == noErr else {
    throw InputError("input source is unavailable or disabled: \(id)")
  }
  usleep(250_000)
  guard sourceID(TISCopyCurrentKeyboardInputSource().takeRetainedValue()) == id else {
    throw InputError("macOS did not select \(id)")
  }
}

struct InputError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}

let args = Array(CommandLine.arguments.dropFirst())
do {
  switch args.first {
  case "current":
    print(sourceID(TISCopyCurrentKeyboardInputSource().takeRetainedValue()))
  case "select":
    try select(args[1])
  case "activate":
    guard let pid = pid_t(args[1]),
          let app = NSRunningApplication(processIdentifier: pid),
          app.bundleIdentifier == "dev.krill.app" else {
      throw InputError("input fixture is unavailable")
    }
    app.activate(options: [])
  case "keyboard", "paste":
    guard CGPreflightPostEventAccess(), let pid = pid_t(args[1]),
          let app = NSRunningApplication(processIdentifier: pid),
          app.bundleIdentifier == "dev.krill.app" else {
      throw InputError("target fixture or macOS event permission unavailable")
    }
    func post(_ event: CGEvent) throws {
      guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
        throw InputError("keyboard test stopped because the input fixture lost focus")
      }
      event.post(tap: .cghidEventTap)
    }
    var restore: (() -> Void)?
    var keys = Array(args.dropFirst(2))
    if args.first == "paste" {
      let clipboard = NSPasteboard.general
      let saved = (clipboard.pasteboardItems ?? []).map { item in
        item.types.compactMap { type in item.data(forType: type).map { (type, $0) } }
      }
      clipboard.clearContents()
      clipboard.setString(args[2], forType: .string)
      let temporaryChange = clipboard.changeCount
      restore = {
        guard clipboard.changeCount == temporaryChange else { return }
        clipboard.clearContents()
        let items = saved.map { entries in
          let item = NSPasteboardItem()
          for (type, data) in entries { item.setData(data, forType: type) }
          return item
        }
        if !items.isEmpty { clipboard.writeObjects(items) }
      }
      keys = ["cmd:9"]
    }
    defer { restore?() }
    for token in keys {
      let parts = token.split(separator: ":")
      guard let code = UInt16(parts.last ?? "") else { throw InputError("invalid keycode") }
      let control = parts.first == "ctrl"
      let modifier: CGKeyCode = control ? 59 : 55
      let mask: CGEventFlags = control ? .maskControl : .maskCommand
      let deviceMask = UInt64(control ? NX_DEVICELCTLKEYMASK : NX_DEVICELCMDKEYMASK)
      let flag = parts.count == 1 ? CGEventFlags() : CGEventFlags(rawValue: mask.rawValue | deviceMask)
      func flagsChanged(down: Bool) throws {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: modifier, keyDown: down)!
        event.type = .flagsChanged
        event.flags = down ? flag : []
        try post(event)
        usleep(40_000)
      }
      if !flag.isEmpty { try flagsChanged(down: true) }
      for down in [true, false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)!
        event.flags = flag
        try post(event)
        usleep(65_000)
      }
      if !flag.isEmpty { try flagsChanged(down: false) }
    }
    if restore != nil { usleep(400_000) }
  default:
    throw InputError("expected current, select, activate, keyboard or paste")
  }
} catch {
  fputs("\(error)\n", stderr)
  exit(1)
}
