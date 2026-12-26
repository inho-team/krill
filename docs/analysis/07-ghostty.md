# ghostty analysis: libghostty-vt and the krill terminal engine

Base commit: `ghostty-org/ghostty@2b913a8b7ff2c81b557519511e8b2549bc4b0092`

The commit date is 2026-12-18. All paths are relative to `docs/references/ghostty/`. The app version is `1.4.1-dev` (`build.zig.zon:3`) and libghostty-vt is `1.1.1-dev` (`build.zig:16`). Tags run from `vt-1.0.0` (2026-11-06) to `vt-1.1.0` (2026-12-10). The license is MIT (`LICENSE:1`).

## Summary

1. ghostty puts a Swift/AppKit app for macOS and a GTK app for Linux/FreeBSD on top of one Zig core. The only library offered for outside use is **libghostty-vt**, and its C ABI comes with a 1.x stability promise (currently 1.1.0).
2. libghostty-vt is an engine without a PTY or renderer: "put bytes in, get screen state out". Its C API provides a byte limit for scrollback, LZ4 compression when idle, memory usage per terminal, snapshot encode and decode, and render state (change tracking). This fits a resident daemon well.
3. The Metal/OpenGL renderer and font stack are tied to an internal-only API (`ghostty.h`, "libghostty-internal"). That API starts the PTY itself, so it does not fit krill, where the daemon owns the PTY.
4. Prebuilt files exist for macOS, iOS and Windows. The repository CI also builds Android. In Rust, the C headers can be bound through FFI, but the build needs Zig 0.17 and krill gains one `unsafe` FFI crate.
5. The recommended direction for krill is "use libghostty-vt as the screen state engine of the daemon; do not use the renderer, only study its design". The dependency on the Zig toolchain, the lack of a guarantee for the snapshot format and the allowed scope of unsafe need a decision from the user.

---

## 1. Architecture

### 1.1 Core and apprt

- **Core (Zig):** divided into `src/terminal` (VT engine), `src/termio` (PTY and IO threads), `src/renderer` (Metal/OpenGL), `src/font`, `src/config` and `src/input`.
- **apprt:** the Zig side has only two runtimes, `none` and `gtk`. The default on Linux and FreeBSD is GTK. Other operating systems use `none`, which builds only a library without an executable, and Xcode links this library to build the macOS app (`src/apprt/runtime.zig:5-24`).
- **This repository has no Windows desktop app runtime.** Windows is supported only in libghostty-vt.
- **Threads:** each terminal has separate read, write and render threads (`README.md:113-117`).

### 1.2 Two kinds of C API

| API | Header | For | Stability |
|---|---|---|---|
| libghostty-internal | `include/ghostty.h` | macOS app only. Almost no documentation, and it has Metal-only functions | Private contract. "not designed for external use" (`include/ghostty.h:1-11`) |
| **libghostty-vt** | `include/ghostty/vt.h`, `include/ghostty/vt/*.h` (about 30 headers) | External embedders | "The C ABI is stable from 1.0" (`include/ghostty/vt.h:10`) |

- The internal API has only the platform tags `MACOS` and `IOS`, and a surface is given an `nsview` or `uiview` (`include/ghostty.h:86-89`, `:505-516`).
- The surface settings include `command`, `working_directory` and `env_vars` (`include/ghostty.h:524-537`). The only termio backend is `exec` (`src/termio/backend.zig:14-19`). **In other words, an internal surface starts the PTY itself.**

### 1.3 libghostty-vt stability

- **ABI rules:** within 1.x only additions are allowed. Only new functions, new types, new enum values and fields at the end of sized structs can be added (`dist/doxygen/pages/stability.md:12-25`).
- **CI checks:** kept by a golden ABI comparison (`zig build test-lib-vt-abi`) and Linux symbol versions (`GHOSTTY_VT_1.0`) (section "Versioning and ABI" of `PACKAGING-LIBGHOSTTY.md`).
- **Fuzzing:** it says AFL++ runs for 24 hours (`stability.md:3-9`).
- **Exception:** the snapshot byte format is outside the ABI promise. Format version 1 is also "work in progress" (`stability.md:27-30`, `dist/doxygen/pages/guides/snapshots.md:16-18`).
- **Conflicting documents:** `README.md:158-160` still says "API signatures are still in flux". This does not match the documents after 1.0, so the README appears not to have been updated (assumption).

### 1.4 Build requirements and platforms

- **Toolchain:** Zig 0.17.x is required, and major and minor must match exactly (`build.zig.zon:6`, section "Zig Version" of `PACKAGING-LIBGHOSTTY.md`).
- **Building from a git checkout:** `-Demit-lib-vt` is required. Without this option it builds the app.
- **External code linked in:** simdutf and highway (SIMD), uucode (Unicode tables), wuffs (PNG decoding, assumption) and translate_c. All licenses are of the MIT, Apache-2.0, BSD-3 and Unicode-3.0 kind (`deps/libghostty-vt-third-party.json`). There is no runtime dependency other than libc (`dist/doxygen/pages/main.md:16-18`).
- **Prebuilt artifacts:**
  - XCFramework: macOS arm64/x86_64, iOS, iOS simulator (`dist/doxygen/pages/getting-started/installing.md:44,66`)
  - Windows x86_64/aarch64 `windows-gnu` zip (`installing.md:42`)
  - wasm
- **Android:** there is no prebuilt artifact. CI instead builds the three targets aarch64, x86_64 and arm with NDK r29 (`.github/workflows/test.yml:1430-1442`), and the 16KB pages of Android 15+ are supported (`src/build/GhosttyLibVt.zig:315-319`).
- **iOS:** it is among the CI targets (`test.yml:1336-1341`).
- **Windows MSVC DLL:** there is a build path (`GhosttyLibVt.zig:309-312`). The DLL name has no major version, so versions cannot be installed side by side.
- **Optional features:** `-Dvt-features` can leave out search, snapshot, kitty_graphics and others. The function symbols stay, and features left out return `GHOSTTY_UNSUPPORTED` (`dist/doxygen/pages/features.md:1-30`).

### 1.5 Using it from Rust

- This repository has no Rust bindings or examples. The examples are only C, C++, Swift, Zig and wasm (`example/`).
- It is a pure C ABI with handles, so it can be bound with bindgen or hand-written `extern "C"` (assumption).
- **Threading model:** the library creates no threads. Calls on one handle are not thread-safe, and different handles can be used at the same time (`dist/doxygen/pages/conventions.md:79-95`). In Rust this matches a handle type that is `Send` but `!Sync` (assumption).
- **Allocator:** a user allocator can be passed in, and a failed allocation returns `GHOSTTY_OUT_OF_MEMORY` without a panic (`dist/doxygen/pages/memory.md:1-12`). It is easy to pass in the Rust global allocator or one that measures memory.
- **Care when freeing memory:** buffers allocated by the library must be released with `ghostty_free()`, because on Windows the Zig libc and the MSVC CRT use separate heaps (section "Allocating and Freeing Buffers" of `memory.md`). The prebuilt Windows files are `windows-gnu`, so CRT conflicts have to be checked when linking statically with Rust for an MSVC target (assumption).
- **By platform:**

| Platform | Assessment |
|---|---|
| macOS | Can be linked statically with the XCFramework or a build of our own |
| Windows | Dynamic linking of the DLL is safest (assumption) |
| iOS | The XCFramework includes a static library |
| Android | A Zig build step has to be inserted into the `cargo-ndk` build (assumption) |

---

## 2. Terminal emulation

### 2.1 VT parser

- It implements the DEC ANSI parser state machine from vt100.net as is (`src/terminal/Parser.zig:1-4`).
- The state table is built at compile time (`parse_table.zig`).
- Stream processing uses SIMD to "decode UTF-8 in bulk up to the next control sequence" (`src/terminal/stream.zig:915`). It says turning SIMD off is "much slower" (`-Dsimd` in `PACKAGING-LIBGHOSTTY.md`).
- The order of reference for compatibility is standards → xterm → other popular terminals (`README.md:90-96`).

### 2.2 Page memory model

- **Pages:** the screen is a `PageList`, a doubly linked list of pages (`src/terminal/PageList.zig:1-3`). A page is a self-contained unit made of one contiguous memory block, so it is easy to serialize and copy. The design has the renderer copy only visible pages and keeps in mind storing distant scrollback separately (`src/terminal/page.zig:147-161`).
- **Allocation:** page memory comes directly from the OS, not through a Zig allocator. POSIX uses `mmap(PRIVATE|ANONYMOUS)` and Windows uses `VirtualAlloc`, and the OS guarantees zero-filled memory (`page.zig:30-66`).
- **Pool and preallocation:** pages of the standard size are reused from a pool (`page.zig:2164-2174`). 4 pages are reserved in advance, but on an OS with demand paging this uses only address space (`PageList.zig:35-38`).
- **Standard capacity:** 215×215 cells, 128 styles, 8KB of graphemes (`page.zig:2169-2174`).
- **Cells and rows:** a `Cell` is a `packed struct(u64)`, that is **8 bytes**. It holds the code point (u21), style ID, wide flag, hyperlink flag and OSC 133 semantic information (`page.zig:2550-2600`). A `Row` is a u64 too (`page.zig:2346`).
- **Separate storage:** styles, graphemes and hyperlinks are kept by ID in separate tables within the page. Graphemes are stored in chunks of 4 code points (`page.zig:84-118`).

### 2.3 Scrollback and the memory budget

- **Limit:** the library's default limit is 10,000 bytes, which in practice is 1 page. The app default is 50MB, applied to each terminal separately (`src/config/Config.zig:1366-1394`). A byte limit and a line limit can be used together, and whichever is reached first applies. One page is "about 400KB", and removal happens page by page (`dist/doxygen/pages/guides/scrollback.md:15-46`).
- **Memory lookup:** `GHOSTTY_TERMINAL_DATA_MEMORY_USAGE` returns resident and virtual bytes per screen and image usage. The documentation describes its purpose as letting an app with many terminals "compress or close the terminals that use the most" within a budget (`scrollback.md:136-170`).
- **Compression:** old pages are compressed with LZ4, and only the physical memory is returned to the OS with calls of the `madvise` family. The address range stays (`src/terminal/compress.zig:1-11`, `src/terminal/mem.zig:1-40`). There is no timer or background thread. The caller calls `ghostty_terminal_compress(INCREMENTAL)` bit by bit, using an activity token and an idle timer (`scrollback.md:173-220`). The app turns it on by default (`Config.zig:1436`).
- **Note for macOS:** the OS reclaims memory freed by compression lazily, so RSS can look higher than the resident figure (`scrollback.md:163-165`).
- **Claim about scale:** "10,000 active terminals … on a 4 core 8 GB Linux machine" (`dist/doxygen/pages/main.md:13-15`). This repository has nothing to reproduce it with; it is the project's own claim.

### 2.4 Resize and reflow

- `PageList.resize` separates rearranging lines (`resizeCols`, `reflowRow`) from the non-reflow path with the `reflow` option (`PageList.zig:1323-1345`, `:1417`, `:1752`, `:3068`).
- **Note on cost:** resizing **decompresses every** compressed page. Deferring the reflow of off-screen pages remains a TODO (`PageList.zig:1326-1330`). Switching often between phone size and desktop size costs decompressing and recompressing the whole scrollback.
- **Pulling scrollback in:** by default a resize pulls scrollback lines up into the active area. For Windows ConPTY it recommends `GHOSTTY_TERMINAL_OPT_RESIZE_PULL_SCROLLBACK=false` (`scrollback.md:110-134`).

### 2.5 Unicode and graphemes

- Unicode properties are looked up in a LUT based on uucode (`src/unicode/`).
- Width calculation uses the `unicode` method by default, and `legacy` (the wcswidth family) can be chosen. If a program turns on mode 2027, the unicode method is forced (`Config.zig:490-515`).

### 2.6 Kitty protocols

- **Graphics:** images, animation and Unicode placeholders are supported (`src/terminal/kitty/graphics_*.zig`).
- **Other extensions:** there are clipboard and DnD extensions too (`kitty/clipboard*.zig`, `kitty/dnd*.zig`).
- **Keyboard encoding:** it is in `src/input/kitty.zig` and `key_encode.zig`, and the C API is `ghostty_key_encoder_*`.
- **Image storage limit:** the app default is 320MB (`Config.zig:2544`). The library takes a PNG decoder through a callback (`GHOSTTY_SYS_OPT_DECODE_PNG`) (`dist/doxygen/pages/guides/images.md:52`).
- **Added in 1.1.0:** win32-input-mode key encoding and tracking of mode 9001 (`dist/doxygen/pages/release-notes.md:5-30`).

### 2.7 C APIs directly useful to the daemon

| API | What it does |
|---|---|
| `ghostty_terminal_new`, `_vt_write`, `_resize`, `_set`, `_get` (`include/ghostty/vt/terminal.h:3148-3373`) | Creating a terminal, feeding bytes, resizing, settings |
| effects callbacks (`WRITE_PTY`, bell, title, OSC 52 and so on) | The caller has to write responses to the PTY |
| render state (`include/ghostty/vt/render.h:623-1026`) | A copy of the frame. A dirty row iterator (`row_iterator_next_dirty`) and a two-step update shorten the time the IO thread holds the lock (`dist/doxygen/pages/guides/rendering.md:1-60`) |
| snapshot (`include/ghostty/vt/snapshot.h`) | Ordered serialization that sends the state needed for drawing first and old scrollback later. The screen can be shown and live input accepted while history is still arriving. There is an option to compress right after restoring (`snapshots.md:1-80`) |
| formatter, search, selection, tracked grid ref | Text and HTML output, find, selection (including selecting command output based on OSC 133) |

PTY management is not included. The documentation states that the PTY is up to the caller (`dist/doxygen/pages/getting-started/first-terminal.md:4,36`).

---

## 3. Rendering

- **Structure:** `Metal.zig` and `OpenGL.zig` sit on `src/renderer/generic.zig`. Linux uses OpenGL and macOS uses Metal (`README.md:115`).
- **Attaching surfaces on macOS and iOS:** it creates an `IOSurfaceLayer`, which on macOS is set directly as the `layer` of the view (layer-hosting view) and on iOS is attached as a sublayer (`src/renderer/Metal.zig:91-113`). The Swift side calls `ghostty_surface_new` at `macos/Sources/Ghostty/Surface View/SurfaceView_AppKit.swift:386-395`, and this call also initializes terminal IO.
- **Font backends:** CoreText (combined with HarfBuzz or FreeType), fontconfig+FreeType, FreeType for Windows, and web canvas (`src/font/backend.zig:7-34`).
- **Atlas:** Jylänki's rectangle bin packing (`src/font/Atlas.zig:1-16`).
- **GPU memory:** surfaces with the same font settings share the atlas, glyph cache and faces through `SharedGridSet` (`src/font/SharedGridSet.zig:1-9`). No document giving GPU memory in numbers was found.
- **libghostty-vt has no renderer.** It gives only the render state, and the caller draws (`rendering.md:1-20`).

## 4. App features (for reference)

- **macOS app features:** Splits, QuickTerminal, Command Palette, Global Keybinds, AppleScript, App Intents, Secure Input, Settings, Update (`macos/Sources/Features/`).
- **GTK app:** supports tabs, splits, multiple windows and systemd integration (`README.md:121-138`).
- **Settings:** the single file `src/config/Config.zig` has 11,526 lines. Each option has a doc comment, and help is generated from these comments (`helpgen.zig`). There is a compatibility table for renames, for example `scrollback-limit` → `scrollback-limit-bytes` (`Config.zig:98-100`).
- **Quick terminal:** it has a position setting (`Config.zig:2778`).
- **Themes:** the iTerm2 theme bundle comes as a dependency package under MIT (`build.zig.zon:192-201`). The setting is `theme` (`Config.zig:601`).
- **Shell integration:** bash, elvish, fish, nushell and zsh are supported (`src/shell-integration/`). By default the shell is detected automatically (`Config.zig:2966`), and the features are cursor, sudo, title, ssh-env, ssh-terminfo and path (`Config.zig:8972-8979`). OSC 133 prompt marks are stored per cell as `semantic_content` and used for scrolling by prompt and selecting command output.

## 5. Evidence for memory and performance

- **Evidence in the design (code):** 8-byte cells, mmap and pooling per page, separate tables for styles, graphemes and links, byte limits, LZ4 compression and decommit when idle, and an API for memory per terminal. See the citations in section 2.
- **Benchmark code:** `src/benchmark/` has TerminalStream, TerminalParser, TerminalResize, PageCompression, ScrollbackCompression, TerminalSnapshot and others. The repository has no measured results.
- **Project claims:** "within a few % of Alacritty, on the order of 100 times faster than Terminal.app and iTerm" (`README.md:102-108`), "10,000 terminals in 8GB" (`main.md:13-15`). Neither claim can be verified in this repository.
- **License:** the main code is MIT. External code linked in is MIT, Apache-2.0, BSD-3 and Unicode-3.0. A conflict with the allow list in krill's `deny.toml` is unlikely (assumption), but cargo-deny does not see dependencies on the Zig side, so they have to be managed separately.

---

## 6. Conclusions for krill

### Option A: libghostty-vt as the screen state engine of the daemon (recommended candidate)

- **What fits well**
  - It matches a structure where the daemon owns the PTY and has one `GhosttyTerminal` per terminal. The library has no threads, and handles are independent of each other.
  - Resident memory can be controlled directly. A budget policy based on byte limits, an idle compression timer and `MEMORY_USAGE` (compress or clean up from the largest terminal) matches "limits on buffers and caches" in CLAUDE.md.
  - When a client attaches, the ordered restore of a snapshot can send the screen first and stream history later. After that, krill can define its own protocol that sends only the dirty rows of the render state.
  - The OSC 133 semantic information can be used by the mobile Chat UI to separate commands from output (assumption).
- **Costs**
  1. The Zig 0.17 toolchain becomes a build dependency. The pinned toolchain grows from Rust alone to Rust+Zig, and it is needed on all three CI operating systems.
  2. The FFI crate (a candidate for the core layer) needs `#![expect(unsafe_code)]`. CLAUDE.md requires reporting this to the user.
  3. The snapshot format is outside the ABI guarantee. If the library versions of the daemon and the mobile app differ, decoding can fail. It is safer for krill to define the wire format itself and limit snapshots to internal uses such as recovery after a daemon restart (assumption).
  4. Resizing decompresses every compressed page. If the phone size changes often, memory spikes temporarily.
  5. The daemon runs on "the user's server". Linux verification has been postponed, but the target operating systems of the daemon need a decision.

### Option B: libghostty-vt in the clients too

- The daemon sends raw PTY bytes and an initial snapshot, and each client (the gpui desktop, the Rust logic behind Flutter) reproduces the state with the same engine and draws from the render state.
- **Advantage:** the wire is simple, and iOS, Android and Windows behave the same.
- **Disadvantage:** every client spends memory on the engine and has to match the version of the daemon. Bandwidth can be larger or smaller than with cell diffs (assumption).

### Option C: putting the ghostty renderer or surface into the GUI (not recommended)

- `ghostty.h` is a private API, supports only macOS and iOS, and its surface starts the PTY itself (`include/ghostty.h:1-11`, `:524-537`, `src/termio/backend.zig:14`). It conflicts fundamentally with a structure where the daemon owns the PTY, and it does not support Windows either.
- The design is still worth studying. Sharing the font grid (`SharedGridSet`), attaching an `IOSurfaceLayer` and updating by dirty rows can serve as references for the gpui rendering design.

### Option D: borrow only the design and use a Rust engine

Everything below is general knowledge that was not verified this time (assumption).

- **alacritty_terminal:** Apache-2.0, pure Rust, supports reflow, widely used. Scrollback is limited by lines and there is no compression. Cells are larger. No Kitty graphics, but it has the Kitty keyboard.
- **wezterm-term:** MIT. It has the richest features and supports Kitty graphics too. Its publication on crates.io and maintenance are uncertain, and its dependencies are heavy.
- **vt100 crate:** MIT, light and simple. Weak support for reflow and recent protocols.

In short, staying with pure Rust removes the toolchain and unsafe problems. libghostty-vt is ahead in memory budgets by byte, compression, snapshots and breadth of compatibility (assumption).

### Items that need a decision from the user

1. Whether to take in the Zig toolchain as a build dependency or use only prebuilt files. With only prebuilt files, Android and the server OS of the daemon still have to be built by us.
2. Allowing `unsafe` in the FFI crate, and its layer. Whether it goes in core or in "terminal screen and holder" of ide has to be decided.
3. How clients are synchronized. Choose between cell diffs from the daemon (option A) and reproduction on the client (option B). It affects memory and battery on mobile too.
4. The scrollback byte limit per terminal and the idle time before compression. The memory target has not been decided yet.
5. Whether to measure libghostty-vt and alacritty_terminal under the same load, if really needed. This would compare RSS, resize cost and throughput.
