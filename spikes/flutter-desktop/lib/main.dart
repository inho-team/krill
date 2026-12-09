import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:xterm/xterm.dart';

import 'src/rust/api/terminal.dart' as krill;
import 'src/rust/frb_generated.dart';

const background = Color(0xff17191d);
const foreground = Color(0xffd2d4d9);
const nativeWindow = MethodChannel('krill_spike/window');

Future<void> main(List<String> args) async {
  WidgetsFlutterBinding.ensureInitialized();
  final config = Options(args);
  if (config.renderer != 'empty') {
    final frameworks = File(Platform.resolvedExecutable).parent.parent.path;
    await RustLib.init(
      externalLibrary: ExternalLibrary.open(
        '$frameworks/Frameworks/libkrill_flutter_spike.dylib',
      ),
    );
  }
  runApp(
    MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark().copyWith(scaffoldBackgroundColor: background),
      home: Spike(config),
    ),
  );
}

class Options {
  Options(List<String> args)
    : flags = {
        for (final arg in args.where(
          (arg) => arg.startsWith('--') && arg.contains('='),
        ))
          arg.substring(2, arg.indexOf('=')): arg.substring(
            arg.indexOf('=') + 1,
          ),
      } {
    if (!['A', 'B', 'empty'].contains(renderer)) {
      throw ArgumentError('renderer must be A, B or empty');
    }
    if (renderer != 'empty' && (home.isEmpty || daemon.isEmpty)) {
      throw ArgumentError('launch with tool/spike.sh run A or B');
    }
  }

  final Map<String, String> flags;
  String get renderer => flags['renderer'] ?? 'empty';
  String get home => flags['home'] ?? '';
  String get daemon => flags['daemon'] ?? '';
  String? get automation => flags['automation'];
}

class Spike extends StatefulWidget {
  const Spike(this.options, {super.key});
  final Options options;

  @override
  State<Spike> createState() => _SpikeState();
}

class _SpikeState extends State<Spike> {
  final panes = List.generate(4, (_) => GlobalKey<_PaneState>());
  Timer? timer;
  int count = 1;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    if (widget.options.automation != null) {
      timer = Timer.periodic(
        const Duration(milliseconds: 40),
        (_) => command(),
      );
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      emit('window', {'renderer': widget.options.renderer});
    });
  }

  void emit(String event, [Map<String, Object?> fields = const {}]) {
    final root = widget.options.automation;
    if (root == null) return;
    File('$root/events.jsonl').writeAsStringSync(
      '${jsonEncode({'event': event, ...fields})}\n',
      mode: FileMode.append,
    );
  }

  Future<void> command() async {
    if (busy) return;
    final file = File('${widget.options.automation}/command.json');
    if (!file.existsSync()) return;
    busy = true;
    try {
      final value = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
      file.deleteSync();
      final pane = panes.first.currentState;
      switch (value['name']) {
        case 'four':
          setState(() => count = 4);
        case 'flood':
          await pane!.flood();
        case 'scroll':
          await pane!.scroll();
        case 'send':
          pane!.input(value['text'] as String);
        case 'watch':
          pane!.watch = value['text'] as String;
        case 'screen':
          emit('screen', {'text': await pane!.screen()});
        case 'capture':
          await pane!.capture(value['file'] as String);
        case 'webProcesses':
          emit('webProcesses', {
            'processes': await nativeWindow.invokeMethod('webProcesses'),
          });
        case 'focus':
          await pane!.focus();
        case 'close':
          await nativeWindow.invokeMethod<void>('close');
        default:
          throw ArgumentError('unknown spike command');
      }
    } catch (error) {
      emit('commandError', {'message': '$error'});
    } finally {
      busy = false;
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.options.renderer == 'empty')
      return const Scaffold(body: SizedBox.expand());
    Widget pane(int slot) => Expanded(
      child: Pane(
        key: panes[slot],
        options: widget.options,
        slot: slot,
        emit: emit,
      ),
    );
    return Scaffold(
      body: Column(
        children: [
          SizedBox(
            height: 34,
            child: Row(
              children: [
                const SizedBox(width: 12),
                Text(
                  widget.options.renderer == 'A'
                      ? 'A · WKWebView'
                      : 'B · xterm.dart',
                ),
                const Spacer(),
                TextButton(
                  onPressed: () => setState(() => count = count == 1 ? 4 : 1),
                  child: Text(count == 1 ? '4개 열기' : '1개 보기'),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(child: Row(children: [pane(0), if (count == 4) pane(1)])),
          if (count == 4) Expanded(child: Row(children: [pane(2), pane(3)])),
        ],
      ),
    );
  }
}

typedef Emit = void Function(String event, [Map<String, Object?> fields]);

class Pane extends StatefulWidget {
  const Pane({
    required this.options,
    required this.slot,
    required this.emit,
    super.key,
  });
  final Options options;
  final int slot;
  final Emit emit;

  @override
  State<Pane> createState() => _PaneState();
}

class _PaneState extends State<Pane> {
  final picture = GlobalKey();
  final scrollController = ScrollController();
  final focusNode = FocusNode();
  krill.Attachment? attachment;
  StreamSubscription<String>? subscription;
  WebViewController? web;
  Terminal? terminal;
  String? error;
  String? watch;
  String recent = '';
  bool connecting = false;
  bool initialized = false;
  bool promptSeen = false;
  int cols = 80;
  int rows = 24;
  final sw = Stopwatch();
  int floodNumber = 0;
  String? floodMarker;

  @override
  void initState() {
    super.initState();
    if (widget.options.renderer == 'A') {
      configureWeb().catchError(fail);
    } else {
      terminal = Terminal(
        maxLines: 10000,
        platform: TerminalTargetPlatform.macos,
        onResize: (cols, rows, _, _) => size(cols, rows),
        onOutput: userInput,
      );
    }
  }

  Future<void> configureWeb() async {
    web = WebViewController();
    await web!.setJavaScriptMode(JavaScriptMode.unrestricted);
    await web!.addJavaScriptChannel('Spike', onMessageReceived: webMessage);
    await web!.loadFlutterAsset('assets/web/terminal.html');
  }

  void webMessage(JavaScriptMessage message) {
    if (!mounted) return;
    final data = jsonDecode(message.message) as Map<String, dynamic>;
    switch (data['type']) {
      case 'ready':
      case 'size':
        size(data['cols'] as int, data['rows'] as int);
      case 'input':
        userInput(data['data'] as String);
      case 'paint':
        painted(data['ack'] as String);
      case 'scroll':
        widget.emit('scroll', {'intervals': data['intervals']});
      case 'composition':
        widget.emit('composition', {
          'phase': data['event'],
          'text': data['data'],
        });
      case 'error':
        fail(data['message'] as String);
    }
  }

  void size(int width, int height) {
    if (!mounted || width < 2 || height < 2) return;
    cols = width;
    rows = height;
    if (!connecting) {
      connecting = true;
      scheduleMicrotask(connect);
    } else {
      try {
        attachment?.resize(cols: cols, rows: rows);
      } catch (error) {
        fail(error);
      }
    }
  }

  Future<void> connect() async {
    if (!mounted) return;
    try {
      final opened = await krill.openTerminal(
        home: widget.options.home,
        daemon: widget.options.daemon,
        slot: widget.slot,
        cols: cols,
        rows: rows,
      );
      if (!mounted) {
        await opened.detach();
        return;
      }
      attachment = opened;
      opened.resize(cols: cols, rows: rows);
      final id = await opened.id();
      final lost = await opened.tailLost();
      if (!mounted) return;
      widget.emit('attach', {
        'slot': widget.slot,
        'id': id,
        'lost': lost,
        'cols': cols,
        'rows': rows,
      });
      subscription = opened
          .output()
          .cast<List<int>>()
          .transform(const Utf8Decoder(allowMalformed: true))
          .listen(
            output,
            onError: fail,
            onDone: () {
              if (mounted && error == null) fail('terminal stream closed');
            },
          );
    } catch (error) {
      fail(error);
    }
  }

  void fail(Object exception) {
    if (!mounted) return;
    widget.emit('terminalError', {
      'slot': widget.slot,
      'message': '$exception',
    });
    setState(() => error = '$exception');
  }

  void userInput(String text) {
    widget.emit('input', {'slot': widget.slot, 'text': text});
    input(text);
  }

  void input(String text) {
    try {
      attachment!.write(bytes: Uint8List.fromList(utf8.encode(text)));
    } catch (error) {
      fail(error);
    }
  }

  void output(String text) {
    final scan = recent + text;
    recent = scan.length > 256 ? scan.substring(scan.length - 256) : scan;
    String? ack;
    if (!promptSeen && (scan.contains('spike% ') || scan.contains('spike# '))) {
      promptSeen = true;
      ack = 'ready';
    }
    final marker = floodMarker;
    if (marker != null && scan.contains(marker)) {
      floodMarker = null;
      ack = 'flood';
    }
    final target = watch;
    if (target != null && scan.contains(target)) {
      watch = null;
      ack = 'watch';
    }
    final view = web;
    if (view != null) {
      view
          .runJavaScript('spike.write(${jsonEncode(text)}, ${jsonEncode(ack)})')
          .catchError(fail);
    } else {
      terminal!.write(text);
      if (ack != null) afterFlutterPaint(ack);
    }
  }

  Future<void> afterFlutterPaint(String ack) async {
    await SchedulerBinding.instance.endOfFrame;
    if (mounted) painted(ack);
  }

  void painted(String ack) {
    if (ack == 'ready') initialized = true;
    widget.emit(ack, {
      'slot': widget.slot,
      if (ack == 'flood') 'milliseconds': sw.elapsedMicroseconds / 1000,
    });
  }

  Future<void> flood() async {
    if (!initialized) throw StateError('terminal not yet ready');
    final number = ++floodNumber;
    floodMarker = 'SPIKE_FLOOD_${number}_DONE';
    final command =
        'LC_ALL=C /usr/bin/awk \'BEGIN { for (i=1;i<=8192;i++) '
        'printf "%06d:%119s\\n",i,"x" }\'; printf "\\nSPIKE_FLOOD_%s_DONE\\n" $number\r';
    sw
      ..reset()
      ..start();
    input(command);
  }

  Future<void> scroll() async {
    if (web case final view?) {
      await view.runJavaScript('spike.scroll()');
      return;
    }
    final initial = scrollController.offset;
    final clock = Stopwatch()..start();
    final intervals = <double>[];
    final timings = <FrameTiming>[];
    void collect(List<FrameTiming> frames) => timings.addAll(frames);
    SchedulerBinding.instance.addTimingsCallback(collect);
    final completed = Completer<void>();
    Duration? previous;
    void step(Duration timestamp) {
      if (previous case final last?) {
        intervals.add((timestamp - last).inMicroseconds / 1000);
      }
      previous = timestamp;
      if (clock.elapsedMilliseconds >= 2000 || !mounted) {
        completed.complete();
        return;
      }
      scrollController.jumpTo(
        (scrollController.offset - 48).clamp(0.0, initial),
      );
      SchedulerBinding.instance.scheduleFrameCallback(step);
    }

    SchedulerBinding.instance.scheduleFrameCallback(step);
    await completed.future;
    if (mounted) scrollController.jumpTo(initial);
    await Future<void>.delayed(const Duration(milliseconds: 200));
    SchedulerBinding.instance.removeTimingsCallback(collect);
    widget.emit('scroll', {
      'intervals': intervals,
      'build': timings
          .map((frame) => frame.buildDuration.inMicroseconds / 1000)
          .toList(),
      'raster': timings
          .map((frame) => frame.rasterDuration.inMicroseconds / 1000)
          .toList(),
    });
  }

  Future<void> focus() async {
    await nativeWindow.invokeMethod<void>('activate');
    if (web case final view?) {
      await nativeWindow.invokeMethod<void>('focusWeb');
      await view.runJavaScript('spike.focus()');
    } else {
      focusNode.requestFocus();
      await SchedulerBinding.instance.endOfFrame;
    }
    widget.emit('focused');
  }

  Future<String> screen() async {
    if (web case final view?) {
      return (await view.runJavaScriptReturningResult(
        'spike.screen()',
      )).toString();
    }
    final buffer = terminal!.buffer;
    final start = (buffer.lines.length - terminal!.viewHeight).clamp(
      0,
      buffer.lines.length,
    );
    return [
      for (var row = start; row < buffer.lines.length; row++)
        buffer.lines[row].getText(),
    ].join('\n');
  }

  Future<void> capture(String path) async {
    if (web != null) {
      await nativeWindow.invokeMethod<void>('captureWeb', path);
    } else {
      final boundary =
          picture.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 1);
      final png = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      await File(path).writeAsBytes(png!.buffer.asUint8List());
    }
    widget.emit('capture');
  }

  @override
  void dispose() {
    subscription?.cancel();
    attachment?.detach().catchError((Object _) {});
    scrollController.dispose();
    focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RepaintBoundary(
    key: picture,
    child: switch ((error, web)) {
      (final message?, _) => Center(child: Text(message)),
      (_, final view?) => WebViewWidget(controller: view),
      _ => TerminalView(
        terminal!,
        focusNode: focusNode,
        autofocus: widget.slot == 0,
        scrollController: scrollController,
        textStyle: const TerminalStyle(
          fontFamily: 'JetBrains Mono',
          fontSize: 14,
          height: 1,
        ),
        theme: terminalTheme,
      ),
    },
  );
}

const terminalTheme = TerminalTheme(
  background: background,
  foreground: foreground,
  cursor: foreground,
  selection: Color(0x666f7785),
  black: Color(0xff17191d),
  white: foreground,
  red: Color(0xffdc8c95),
  green: Color(0xffa5c48b),
  yellow: Color(0xffd8be87),
  blue: Color(0xff94b1df),
  magenta: Color(0xffc4a7d9),
  cyan: Color(0xff91c4c8),
  brightBlack: Color(0xff707784),
  brightWhite: Color(0xfff3f4f6),
  brightRed: Color(0xffdc8c95),
  brightGreen: Color(0xffa5c48b),
  brightYellow: Color(0xffd8be87),
  brightBlue: Color(0xff94b1df),
  brightMagenta: Color(0xffc4a7d9),
  brightCyan: Color(0xff91c4c8),
  searchHitBackground: Color(0xffd8be87),
  searchHitBackgroundCurrent: Color(0xffd8be87),
  searchHitForeground: background,
);
