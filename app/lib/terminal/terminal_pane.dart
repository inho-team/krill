import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:xterm_plus/xterm_plus.dart' as vt;

import '../editor/desktop/open_editor.dart';
import '../editor/desktop/path_links.dart';
import '../l10n/app_localizations.dart';
import '../src/rust/api/session.dart';
import '../src/rust/api/terminal.dart' as bridge;
import '../theme/tokens.dart';
import 'replay_gate.dart';

abstract interface class TerminalPort {
  Future<bridge.AttachInfo> info();
  Stream<bridge.OutputBatch> read();
  void consume(int bytes);
  void resize(int cols, int rows);
  FutureOr<void> write(List<int> bytes);
  Future<void> detach();
}

typedef TerminalConnector = Future<TerminalPort> Function(
  int id,
  int cols,
  int rows,
  BigInt? resume,
);

class PhoneTerminalControls {
  _TerminalPaneState? _pane;

  void key(vt.TerminalKey key, {bool ctrl = false, bool alt = false}) =>
      _pane?._sendKey(key, ctrl: ctrl, alt: alt);

  void paste(String text) => _pane?._paste(text);

  void toggleKeyboard() {
    final view = _pane?._view.currentState;
    if (view == null) return;
    if (view.hasInputConnection) {
      view.closeKeyboard();
    } else {
      view.requestKeyboard();
    }
  }
}

class TerminalPane extends StatefulWidget {
  const TerminalPane({
    super.key,
    required this.session,
    required this.termId,
    this.cwd,
    this.inputBlocked = false,
    this.onFocus,
    this.focusNode,
    this.autofocus = false,
    this.connector,
    this.onInput,
    this.onKeyEvent,
    this.connectionInterrupted = false,
    this.phone = false,
    this.controls,
    this.fontSize,
    this.transformInput,
  });

  final Session? session;
  final int termId;
  final String? cwd;
  final bool inputBlocked;
  final VoidCallback? onFocus;
  final FocusNode? focusNode;
  final bool autofocus;
  final TerminalConnector? connector;
  final ValueChanged<String>? onInput;
  final FocusOnKeyEventCallback? onKeyEvent;
  final bool connectionInterrupted;
  final bool phone;
  final PhoneTerminalControls? controls;
  final double? fontSize;
  final String Function(String)? transformInput;

  @override
  State<TerminalPane> createState() => _TerminalPaneState();
}

class _TerminalPaneState extends State<TerminalPane> {
  static const _retryDelay = Duration(seconds: 1);
  static const _maxPendingUnits = 32768;

  late final vt.Terminal _terminal;
  final FocusNode _localFocus = FocusNode();
  final _view = GlobalKey<vt.TerminalViewState>();
  final Queue<String> _pending = Queue();
  late ByteConversionSink _decoder;
  ReplayGate _gate = ReplayGate(0);
  int _pendingUnits = 0;
  BigInt? _cursor;
  BigInt? _replayEnd;
  bool _renderingReplay = false;
  bool _receivedReplay = false;
  bool _opening = true;
  bool _reconnecting = false;
  String? _inputError;
  int _generation = 0;
  int _cols = 80;
  int _rows = 24;
  TerminalPort? _port;
  StreamSubscription<bridge.OutputBatch>? _output;
  Timer? _retry;
  AppLifecycleListener? _lifecycle;
  bool _foreground = true;
  bool _directInput = false;
  String? _transformedInput;

  FocusNode get _focus => widget.focusNode ?? _localFocus;
  bool get _waitingForReplay =>
      _opening || _reconnecting || _gate.replaying || _renderingReplay;
  bool get _canAttach =>
      _foreground && (widget.session != null || widget.connector != null);

  @override
  void initState() {
    super.initState();
    _terminal = vt.Terminal(
      maxLines: 2000,
      onOutput: _sendOutput,
      onResize: _resize,
    )..addInputListener(_queueInput);
    _decoder = _newDecoder();
    _focus.addListener(_focused);
    widget.controls?._pane = this;
    if (widget.phone) {
      _lifecycle = AppLifecycleListener(onPause: _pause, onResume: _resume);
    }
    _openAfterFrame();
  }

  @override
  void didUpdateWidget(TerminalPane oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.controls != oldWidget.controls) {
      oldWidget.controls?._pane = null;
      widget.controls?._pane = this;
    }
    if (widget.focusNode != oldWidget.focusNode) {
      (oldWidget.focusNode ?? _localFocus).removeListener(_focused);
      _focus.addListener(_focused);
    }
    if (widget.inputBlocked && !oldWidget.inputBlocked) _clearPending();
    if (widget.termId != oldWidget.termId) {
      _cursor = null;
      _clearPending();
      _resetTerminal();
    }
    if (widget.session != oldWidget.session ||
        widget.phone != oldWidget.phone ||
        widget.termId != oldWidget.termId) {
      _inputError = null;
      _invalidateAttachment();
      _opening = true;
      _openAfterFrame();
    }
  }

  void _openAfterFrame() {
    final generation = _generation;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_current(generation)) unawaited(_attach());
    });
  }

  Future<void> _attach() async {
    if (!_canAttach) return;
    final generation = ++_generation;
    final cols = _cols;
    final rows = _rows;
    final resume = _cursor;
    _opening = true;
    TerminalPort? port;
    try {
      final connect = widget.connector ?? _attachRust;
      port = await connect(widget.termId, cols, rows, resume);
      if (!_current(generation)) {
        await port.detach();
        return;
      }
      final info = await port.info();
      if (!_current(generation)) {
        await port.detach();
        return;
      }
      if (info.lost && resume != null) _resetTerminal();
      _gate = ReplayGate(info.replayBytes.toInt());
      _replayEnd = info.liveStart;
      _port = port;
      _opening = false;
      if (_reconnecting) setState(() => _reconnecting = false);
      if (_cols != cols || _rows != rows) port.resize(_cols, _rows);
      if (!_gate.replaying) _finishReplay();
      if (!_current(generation)) return;
      _output = port.read().listen(
        (batch) {
          if (!_current(generation)) return;
          final recovery = batch.recovery;
          if (recovery != null) {
            _resetTerminal();
            _cursor = null;
            _gate = ReplayGate(recovery.replayBytes.toInt());
            _replayEnd = recovery.liveStart;
            if (!_gate.replaying) _finishReplay();
          }
          if (batch.bytes.isNotEmpty) {
            _receive(batch.bytes);
            port?.consume(batch.bytes.length);
          }
        },
        onError: (Object error) {
          if (error.toString().contains('closed:eof')) {
            if (_current(generation)) _invalidateAttachment();
          } else {
            _lost(generation);
          }
        },
        onDone: () => _lost(generation),
      );
    } on Exception {
      if (port != null && _port != port) unawaited(_detach(port));
      _lost(generation);
    }
  }

  Future<TerminalPort> _attachRust(
    int id,
    int cols,
    int rows,
    BigInt? resume,
  ) async {
    final session = widget.session;
    if (session == null) throw StateError('Terminal session is unavailable');
    final terminal = widget.phone
        ? await session.attachPhone(
            id: id,
            cols: cols,
            rows: rows,
            resume: resume,
          )
        : await session.attach(id: id, cols: cols, rows: rows, resume: resume);
    return _RustPort(terminal);
  }

  void _pause() {
    _foreground = false;
    _invalidateAttachment();
  }

  void _resume() {
    if (_foreground) return;
    _foreground = true;
    setState(() => _opening = true);
    _openAfterFrame();
  }

  bool _current(int generation) => mounted && generation == _generation;

  void _receive(List<int> bytes) {
    final replayCount = math.min(bytes.length, _gate.remaining);
    if (replayCount > 0) {
      _receivedReplay = true;
      _renderingReplay = true;
      try {
        _decoder.addSlice(bytes, 0, replayCount, false);
      } finally {
        _renderingReplay = false;
      }
      _gate.consumed(replayCount);
      if (!_gate.replaying) _finishReplay();
      if (_port == null) return;
    }
    if (replayCount < bytes.length) {
      _decoder.addSlice(bytes, replayCount, bytes.length, false);
      _cursor = _cursor! + BigInt.from(bytes.length - replayCount);
    }
  }

  void _finishReplay() {
    _receivedReplay = false;
    _cursor = _replayEnd;
    while (_pending.isNotEmpty && _port != null) {
      final text = _pending.removeFirst();
      _pendingUnits -= text.length;
      _sendOutput(text);
    }
  }

  void _queueInput(String text) {
    // The emulator's user-input listener never receives automatic replies.
    if (widget.inputBlocked || text.isEmpty) return;
    final transformed = _directInput ? text : widget.transformInput?.call(text);
    if (!_waitingForReplay) {
      _transformedInput = transformed;
      return;
    }
    final input = transformed ?? text;
    if (_pendingUnits + input.length > _maxPendingUnits) {
      _showInputError('terminal_input_queue_full');
      return;
    }
    _pending.addLast(input);
    _pendingUnits += input.length;
  }

  void _sendOutput(String text) {
    text = _transformedInput ?? text;
    _transformedInput = null;
    final port = _port;
    if (port == null || widget.inputBlocked || _waitingForReplay) return;
    final generation = _generation;
    final termId = widget.termId;
    final session = widget.session;
    if (_inputError != null) setState(() => _inputError = null);
    try {
      final written = port.write(utf8.encode(text));
      if (written is Future<void>) {
        unawaited(
          written.then(
            (_) {
              if (_current(generation)) widget.onInput?.call(text);
            },
            onError: (Object error) {
              if (mounted &&
                  widget.termId == termId &&
                  widget.session == session) {
                _showInputError(error.toString());
              }
            },
          ),
        );
      } else {
        widget.onInput?.call(text);
      }
    } on Exception {
      _lost(generation);
    }
  }

  void _showInputError(String error) {
    final reason = switch (error) {
      _ when error.contains('terminal_input_queue_full') => 'full',
      _ when error.contains('terminal_input_closed') => 'closed',
      _ when error.contains('terminal_input_write_failed') => 'write',
      _ => 'unknown',
    };
    setState(() => _inputError = reason);
  }

  String _terminalMessage(AppLocalizations strings) {
    if (_reconnecting || widget.connectionInterrupted) {
      return strings.d1_reconnect_badge;
    }
    return switch (_inputError) {
      'full' => strings.d1_input_full,
      'closed' => strings.d1_input_closed,
      'write' => strings.d1_input_write_failed,
      _ => strings.d1_input_unconfirmed,
    };
  }

  void _sendKey(vt.TerminalKey key, {required bool ctrl, required bool alt}) {
    _directInput = true;
    try {
      _terminal.keyInput(key, ctrl: ctrl, alt: alt);
    } finally {
      _directInput = false;
    }
  }

  void _paste(String text) {
    _directInput = true;
    try {
      _terminal.paste(text);
    } finally {
      _directInput = false;
    }
  }

  void _resize(int cols, int rows, int pixelWidth, int pixelHeight) {
    _cols = cols.clamp(1, 65535);
    _rows = rows.clamp(1, 65535);
    final port = _port;
    if (port == null) return;
    final generation = _generation;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_current(generation)) return;
      try {
        port.resize(_cols, _rows);
      } on Exception {
        _lost(generation);
      }
    });
  }

  void _focused() {
    if (_focus.hasFocus) widget.onFocus?.call();
  }

  void _lost(int generation) {
    if (!_current(generation)) return;
    _invalidateAttachment();
    setState(() => _reconnecting = true);
    _retry = Timer(_retryDelay, () => unawaited(_attach()));
  }

  void _invalidateAttachment() {
    _generation++;
    _opening = false;
    _retry?.cancel();
    _retry = null;
    unawaited(_output?.cancel());
    _output = null;
    final port = _port;
    _port = null;
    if (port != null) unawaited(_detach(port));
    if (_receivedReplay) {
      // Sanitized partial replay cannot be translated back to a source offset.
      _receivedReplay = false;
      _cursor = null;
      _resetTerminal();
    }
    _gate = ReplayGate(0);
  }

  void _resetTerminal() {
    _decoder = _newDecoder();
    _terminal.resetTerminal();
  }

  ByteConversionSink _newDecoder() =>
      const Utf8Decoder(allowMalformed: true)
          .startChunkedConversion(_TerminalTextSink(_terminal.write));

  void _clearPending() {
    _pending.clear();
    _pendingUnits = 0;
  }

  Future<void> _detach(TerminalPort port) async {
    try {
      await port.detach();
    } on Exception {
      // The daemon may already have closed this attachment.
    }
  }

  @override
  void dispose() {
    _lifecycle?.dispose();
    widget.controls?._pane = null;
    _invalidateAttachment();
    _focus.removeListener(_focused);
    _localFocus.dispose();
    _terminal.removeInputListener(_queueInput);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      vt.TerminalView(
        _terminal,
        key: _view,
        theme: _terminalTheme,
        textStyle: widget.fontSize == null
            ? _terminalStyle
            : vt.TerminalStyle.fromTextStyle(
                KrillType.mobileTerminal.copyWith(fontSize: widget.fontSize),
              ),
        focusNode: _focus,
        autofocus: widget.autofocus,
        readOnly: widget.inputBlocked,
        onKeyEvent: widget.onKeyEvent,
        onTapUp: widget.cwd == null
            ? null
            : (details, cell) {
                final keyboard = HardwareKeyboard.instance;
                final modifier = defaultTargetPlatform == TargetPlatform.macOS
                    ? keyboard.isMetaPressed
                    : keyboard.isControlPressed;
                if (!modifier ||
                    cell.y < 0 ||
                    cell.y >= _terminal.buffer.lines.length) {
                  return;
                }
                final line = _terminal.buffer.lines[cell.y];
                final offset = line.getText(0, cell.x, false).length;
                final link = parsePathLink(line.getText(), offset, widget.cwd!);
                if (link == null) return;
                unawaited(
                  openEditor(
                    context,
                    link.path,
                    line: link.line - 1,
                    character: link.column == null ? null : link.column! - 1,
                  ),
                );
              },
        padding: const EdgeInsets.all(KrillSpace.sheetInset),
        shortcuts: defaultTargetPlatform == TargetPlatform.windows
            ? _windowsClipboardShortcuts
            : _metaClipboardShortcuts,
      ),
      if (_reconnecting || widget.connectionInterrupted || _inputError != null)
        Positioned(
          right: KrillSpace.sheetInset,
          bottom: KrillSpace.sheetInset,
          child: Semantics(
            liveRegion: true,
            child: DecoratedBox(
              decoration: const BoxDecoration(
                color: KrillColors.surfaceRaised,
                borderRadius: BorderRadius.all(
                  Radius.circular(KrillRadius.chip),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.rowX,
                ),
                child: Text(
                  _terminalMessage(AppLocalizations.of(context)),
                  style: KrillType.uiMeta,
                ),
              ),
            ),
          ),
        ),
    ],
  );
}

class _RustPort implements TerminalPort {
  _RustPort(this._terminal);

  final bridge.Terminal _terminal;
  Future<void> _writes = Future.value();
  int _queuedBytes = 0;
  int _queuedWrites = 0;
  bool _detached = false;

  @override
  Future<bridge.AttachInfo> info() => _terminal.info();

  @override
  Stream<bridge.OutputBatch> read() => _terminal.output();

  @override
  void consume(int bytes) => _terminal.consumeOutput(bytes: bytes);

  @override
  void resize(int cols, int rows) => _terminal.resize(cols: cols, rows: rows);

  @override
  Future<void> write(List<int> bytes) {
    final interrupt = bytes.length == 1 && bytes.first == 3;
    if (_queuedWrites >= (interrupt ? 72 : 64) ||
        (!interrupt && _queuedBytes + bytes.length > 4 * 1024 * 1024)) {
      return Future.error(Exception('terminal_input_queue_full'));
    }
    _queuedWrites++;
    _queuedBytes += bytes.length;
    Future<void> send() {
      if (_detached) {
        return Future.error(Exception('terminal_input_closed'));
      }
      return _terminal.write(bytes: bytes);
    }

    final sent = interrupt ? send() : _writes.then((_) => send());
    if (!interrupt) _writes = sent.then((_) {}, onError: (Object _) {});
    return sent.whenComplete(() {
      _queuedWrites--;
      _queuedBytes -= bytes.length;
    });
  }

  @override
  Future<void> detach() async {
    _detached = true;
    try {
      await _terminal.detach();
    } finally {
      _terminal.dispose();
    }
  }
}

class _TerminalTextSink implements Sink<String> {
  const _TerminalTextSink(this.write);

  final ValueChanged<String> write;

  @override
  void add(String data) => write(data);

  @override
  void close() {}
}

const _metaClipboardShortcuts = <ShortcutActivator, Intent>{
  SingleActivator(LogicalKeyboardKey.keyC, meta: true):
      CopySelectionTextIntent.copy,
  SingleActivator(LogicalKeyboardKey.keyV, meta: true): PasteTextIntent(
    SelectionChangedCause.keyboard,
  ),
};

const _windowsClipboardShortcuts = <ShortcutActivator, Intent>{
  SingleActivator(LogicalKeyboardKey.keyC, control: true, shift: true):
      CopySelectionTextIntent.copy,
  SingleActivator(LogicalKeyboardKey.insert, control: true):
      CopySelectionTextIntent.copy,
  SingleActivator(LogicalKeyboardKey.keyV, control: true, shift: true):
      PasteTextIntent(SelectionChangedCause.keyboard),
  SingleActivator(LogicalKeyboardKey.insert, shift: true): PasteTextIntent(
    SelectionChangedCause.keyboard,
  ),
};

final _terminalStyle = vt.TerminalStyle.fromTextStyle(KrillType.terminal);
const _ansi = vt.TerminalThemes.defaultTheme;
final _terminalTheme = vt.TerminalTheme(
  cursor: KrillColors.textTerminal,
  selectionCursor: KrillColors.accentBase,
  selection: KrillColors.selectionTerminal,
  foreground: KrillColors.textTerminal,
  background: KrillColors.surfaceSheet,
  black: _ansi.black,
  red: _ansi.red,
  green: _ansi.green,
  yellow: _ansi.yellow,
  blue: _ansi.blue,
  magenta: _ansi.magenta,
  cyan: _ansi.cyan,
  white: _ansi.white,
  brightBlack: _ansi.brightBlack,
  brightRed: _ansi.brightRed,
  brightGreen: _ansi.brightGreen,
  brightYellow: _ansi.brightYellow,
  brightBlue: _ansi.brightBlue,
  brightMagenta: _ansi.brightMagenta,
  brightCyan: _ansi.brightCyan,
  brightWhite: _ansi.brightWhite,
  searchHitBackground: KrillColors.selectionTerminal,
  searchHitBackgroundCurrent: KrillColors.accentBase,
  searchHitForeground: KrillColors.accentForeground,
);
