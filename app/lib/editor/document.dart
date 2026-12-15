import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:re_editor/re_editor.dart';

import '../model/protocol.dart';
import '../src/rust/api/doc.dart';
import 'edit_batch.dart';
import 'protocol.dart';
import 'rpc.dart';
import 'save.dart';
import 'syntax.dart';

export 'save.dart';

enum ReadOnlyReason { tooLarge, leasedElsewhere, noLease }

enum DiskState { inSync, changedOnDisk, deletedOnDisk }

enum OpenFailure { binary, forbidden, notFound, other }

enum EditorNotice { reloadedRemote, leaseLost, editRejected }

final _requestRandom = Random.secure();
final _requestPrefix = List.generate(
  16,
  (_) => _requestRandom.nextInt(256).toRadixString(16).padLeft(2, '0'),
).join();
int _requestSequence = 0;

EditKey nextEditKey() => EditKey('$_requestPrefix-${++_requestSequence}');

TextChangeView _toView(Change change) => TextChangeView(
  range: change.range == null
      ? null
      : TextRangeView(
          start: _toPos(change.range!.start),
          end: _toPos(change.range!.end),
        ),
  text: change.text,
);

TextPosView _toPos(Pos pos) =>
    TextPosView(line: pos.line, character: pos.character);

class DocChangeBatch {
  const DocChangeBatch(this.changes, this.version, {required this.local});

  final List<Change> changes;
  final int version;
  final bool local;
}

class EditorDocument extends ChangeNotifier {
  EditorDocument({
    required this.path,
    required this.rpc,
    this.syntax,
    this.autoLease = true,
    this.codeOptions = const CodeLineOptions(indentSize: 4),
  }) {
    controller = CodeLineEditingController(options: codeOptions);
    controller.addListener(_edited);
  }

  String path;
  final EditorRpc rpc;
  final SyntaxHighlighterFactory? syntax;
  final bool autoLease;
  final CodeLineOptions codeOptions;
  int version = 0;
  HolderView? leaseHolder, you;

  /// Error code of the last failed open, or null after a successful one.
  String? openErrorCode;
  bool dirty = false;
  String? diskHash;
  DiskState diskState = DiskState.inSync;
  OpenFailure? failure;
  late final CodeLineEditingController controller;
  SyntaxHighlighter? highlighter;
  SpanCache? spanCache;
  int _syntaxVersion = 0;

  final _notices = StreamController<EditorNotice>.broadcast();
  Stream<EditorNotice> get notices => _notices.stream;
  final _changeBatches = StreamController<DocChangeBatch>.broadcast();
  Stream<DocChangeBatch> get changeBatches => _changeBatches.stream;
  int _revision = 0;

  /// Changes immediately when the visible buffer changes, before an RPC ack.
  int get revision => _revision;
  final _pending = <(List<Change>, CodeLineEditingValue)>[];
  CodeLineEditingValue? _confirmed;
  CodeLineEditingValue? _preComposition;
  CodeLineEditingValue? _lastObservedValue;
  StreamSubscription<DocEvent>? _docEvents;
  StreamSubscription<void>? _reconnected;
  Future<void>? _sending;
  Future<void>? _syncing;
  bool _attached = false;
  bool _closed = false;
  bool _updating = false;
  bool _tooLarge = false;
  bool _sizeRejected = false;
  bool _offline = false;
  bool _awaitingSnapshot = false;
  bool _reconnectPending = false;
  String? _recoveryRemoteText;
  bool _recoveryRemoteDirty = false;
  bool _saveBarrier = false;
  bool _standalone = false;
  bool _standaloneEditable = false;
  Future<SaveResult>? _saving;
  void Function(String from, String to)? onRename;
  int _epoch = 0;
  int _editRejections = 0;

  bool get isAttached => _attached && !_closed;
  bool get leasedByMe => you != null && leaseHolder == you;
  bool get hasUnsavedChanges {
    if (dirty) return true;
    final before = _preComposition?.codeLines;
    return controller.isComposing &&
        before != null &&
        !identical(before, controller.codeLines) &&
        before.asString(controller.options.lineBreak) != controller.text;
  }

  bool get readOnly => _standalone
      ? !_standaloneEditable
      : _tooLarge ||
            !leasedByMe ||
            _awaitingSnapshot ||
            _recoveryRemoteText != null;
  String? get recoveryRemoteText => _recoveryRemoteText;

  void initializeSnapshot(String text, {bool editable = false}) {
    assert(!_attached);
    _standalone = true;
    _standaloneEditable = editable;
    _replaceText(text);
  }

  ReadOnlyReason? get readOnlyReason {
    if (_tooLarge) return ReadOnlyReason.tooLarge;
    if (you == null || leasedByMe) return null;
    return leaseHolder == null
        ? ReadOnlyReason.noLease
        : ReadOnlyReason.leasedElsewhere;
  }

  EditKey requestKey() => nextEditKey();
  int docLineOf(int displayLine) => controller.docLineOf(displayLine);
  int displayLineOf(int docLine) => controller.displayLineOf(docLine);

  Future<void> open() async {
    if (_closed || _attached) return;
    await attach();
    await finishOpen();
  }

  Future<void> attach({bool Function(String canonicalPath)? claimPath}) async {
    _docEvents ??= rpc.docEvents.listen((event) {
      if (_attached) applyEvent(event);
    });
    _reconnected ??= rpc.reconnected.listen(
      (_) => unawaited(_recover(reconnect: true)),
    );
    try {
      final result = await _openRpc(claimPath: claimPath);
      if (_closed || result == null) return;
      _applySnapshot(result);
    } catch (error) {
      _recordOpenFailure(error);
    }
  }

  Future<void> finishOpen() async {
    if (_closed) return;
    try {
      if (failure == null && _attached) {
        if (autoLease && leaseHolder == null && !_tooLarge) await takeLease();
        await initializeSyntax();
      }
    } catch (error) {
      _recordOpenFailure(error);
    }
    if (!_closed) notifyListeners();
  }

  void _recordOpenFailure(Object error) {
    if (_closed) return;
    failure = switch (EditorErrors.code(error)) {
      EditorErrors.fsBinary => OpenFailure.binary,
      EditorErrors.fsForbidden => OpenFailure.forbidden,
      EditorErrors.notFound => OpenFailure.notFound,
      _ => OpenFailure.other,
    };
  }

  Future<DocOpenView?> _openRpc({
    bool Function(String canonicalPath)? claimPath,
  }) async {
    final DocOpenView result;
    try {
      result = await rpc.rpc((session) => session.docOpen(path: path));
      openErrorCode = null;
    } catch (error) {
      openErrorCode = EditorErrors.code(error);
      rethrow;
    }
    final wasAttached = _attached;
    final previous = path;
    final canonical = result.path;
    final next = canonical.isEmpty ? previous : canonical;
    // A rejected claim leaves the connection's attachment with the owner.
    if (!_closed && claimPath != null && !claimPath(next)) return null;
    path = next;
    _attached = true;
    if (_closed) {
      await _closeRpc();
      _attached = false;
    } else if (wasAttached && previous != next) {
      onRename?.call(previous, next);
    }
    return result;
  }

  void _applySnapshot(DocOpenView result, {bool keepBuffer = false}) {
    version = result.version;
    you = result.you;
    leaseHolder = result.lease;
    // A daemon that predates `disk_changed` leaves it to be inferred.
    final diskChanged =
        result.diskChanged ??
        (result.dirty &&
            (diskState == DiskState.changedOnDisk ||
                (diskHash != null && diskHash != result.diskHash)));
    diskHash = result.diskHash;
    diskState = diskHash == null
        ? DiskState.deletedOnDisk
        : diskChanged
        ? DiskState.changedOnDisk
        : DiskState.inSync;
    dirty =
        result.dirty ||
        (keepBuffer && (_pending.isNotEmpty || _recoveryRemoteText != null));
    _tooLarge = result.readOnly || _sizeRejected;
    failure = null;
    if (!keepBuffer) _replaceText(result.text);
  }

  Future<void> initializeSyntax() async {
    final factory = syntax;
    if (factory == null || _closed || failure != null) return;
    final initial = controller.text;
    final initialPath = path;
    try {
      final next = await factory(initialPath, initial);
      if (next == null) return;
      if (_closed || initialPath != path) {
        next.dispose();
        return;
      }
      spanCache?.dispose();
      highlighter = next;
      spanCache = SpanCache(next);
      _syntaxVersion = 0;
      if (controller.text != initial) {
        _highlight([Change(text: controller.text)]);
      }
    } catch (_) {
      // Syntax coloring is optional.
    }
  }

  void _highlight(List<Change> changes) {
    if (highlighter case final parser?) {
      parser.edit(changes, ++_syntaxVersion);
      spanCache?.onChanges(changes, version: _syntaxVersion);
    }
  }

  void _recordChanges(List<Change> changes, {bool local = false}) {
    _revision++;
    _highlight(changes);
    if (_changeBatches.hasListener) {
      _changeBatches.add(
        DocChangeBatch(List.unmodifiable(changes), version, local: local),
      );
    }
  }

  Future<void> applyLocalEdits(List<Change> changes, {Pos? caretAfter}) async {
    if (_closed || readOnly || !leasedByMe || controller.isComposing) {
      throw StateError('The document cannot be edited');
    }
    final edits = <CodeTextEdit>[
      for (final change in changes)
        if (change.range == null)
          CodeTextEdit(0, 0, 0xFFFFFFFF, 0, change.text)
        else
          editsFromChanges([change]).single,
    ];
    controller.applyLocalEdits(
      edits,
      caretAfter: caretAfter == null
          ? null
          : (line: caretAfter.line, character: caretAfter.character),
    );
  }

  /// Waits for the visible document to reach the daemon before a position request.
  Future<bool> synchronizeEdits() async {
    while (_sending != null || _syncing != null) {
      await (_sending ?? _syncing);
    }
    return isAttached &&
        !_offline &&
        !_awaitingSnapshot &&
        _pending.isEmpty &&
        _recoveryRemoteText == null &&
        !controller.isComposing;
  }

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    _epoch++;
    _dropComposition();
    await _docEvents?.cancel();
    await _reconnected?.cancel();
    try {
      await _sending;
      if (_attached) await _closeRpc();
    } on RpcFailure catch (error) {
      final code = EditorErrors.code(error);
      if (code != EditorErrors.unavailable && code != EditorErrors.docNotOpen) {
        rethrow;
      }
    } finally {
      spanCache?.dispose();
      spanCache = null;
      highlighter = null;
    }
  }

  Future<void> takeLease() async {
    if (_tooLarge || _closed) return;
    final result = await _takeLease();
    if (result == null) return;
    if (_awaitingSnapshot) {
      await _recover(reconnect: true);
    } else if (_recoveryRemoteText != null) {
      _recoveryRemoteText = result.text;
    } else {
      _replaceText(result.text);
    }
    if (!_closed) notifyListeners();
  }

  Future<void> _closeRpc() {
    final target = path;
    return rpc.rpc((session) => session.docClose(path: target));
  }

  Future<DocLeaseView?> _takeLease() async {
    final target = path;
    final result = await rpc.rpc(
      (session) =>
          session.docLease(requestId: requestKey().requestId, path: target),
    );
    if (_closed) return null;
    you = leaseHolder = result.you;
    version = result.version;
    return result;
  }

  bool resolveRecovery(String remoteText, {String? localText}) {
    if (_closed ||
        _syncing != null ||
        remoteText != _recoveryRemoteText ||
        (localText != null && (_tooLarge || !leasedByMe))) {
      return false;
    }
    _recoveryRemoteText = null;
    _replaceText(remoteText);
    dirty = _recoveryRemoteDirty;
    if (localText != null && localText != remoteText) {
      final confirmed = _confirmed;
      _replaceText(localText);
      _confirmed = confirmed;
      _pending.add(([Change(text: localText)], controller.value));
      dirty = true;
      _pump();
    }
    notifyListeners();
    return true;
  }

  Future<void> revert() async {
    await _sending;
    _dropComposition();
    final target = path;
    final result = await rpc.rpc(
      (session) =>
          session.docRevert(requestId: requestKey().requestId, path: target),
    );
    if (_closed) return;
    _pending.clear();
    _recoveryRemoteText = null;
    _sizeRejected = false;
    version = result.version;
    _replaceText(result.text);
    dirty = false;
    diskState = DiskState.inSync;
    notifyListeners();
  }

  void _edited() {
    final current = controller.value;
    if (identical(_lastObservedValue, current)) return;
    _lastObservedValue = current;
    if (_closed || _updating || readOnly) return;
    if (controller.isComposing) {
      _preComposition ??= controller.preValue;
      return;
    }
    final composition = _preComposition;
    _preComposition = null;
    final batch = composition == null || composition.selections.isMultiple
        ? controller.lastEditBatch
        : CodeEditBatch.between(
            composition.codeLines,
            current.codeLines,
            lineBreak: controller.options.lineBreak,
          );
    if (batch == null) return;
    final changes = changesFromBatch(batch);
    _recordChanges(changes, local: true);
    if (_standalone) {
      notifyListeners();
      return;
    }
    _pending.add((changes, current));
    dirty = true;
    _pump();
    notifyListeners();
  }

  void _pump() {
    if (_pending.isEmpty ||
        _sending != null ||
        _syncing != null ||
        _offline ||
        _recoveryRemoteText != null ||
        _saveBarrier ||
        _closed ||
        readOnly) {
      return;
    }
    _sending = _send().whenComplete(() {
      _sending = null;
      _pump();
    });
  }

  Future<void> _send() async {
    final epoch = _epoch;
    final batch = List.of(_pending);
    _pending.clear();
    try {
      final target = path;
      final sent = version;
      final changes = [
        for (final (changes, _) in batch) ...changes.map(_toView),
      ];
      final result = await rpc.rpc(
        (session) => session.docChange(
          requestId: requestKey().requestId,
          path: target,
          version: sent,
          changes: changes,
        ),
      );
      if (_epoch != epoch || _closed) return;
      version = result.version;
      _confirmed = batch.last.$2;
      notifyListeners();
    } catch (error) {
      if (_epoch != epoch || _closed) return;
      final code = EditorErrors.code(error);
      if (code == EditorErrors.unavailable) {
        _pending.insertAll(0, batch);
        _offline = true;
        return;
      }
      _editRejections++;
      if (code == EditorErrors.docNotLeased) {
        _loseLease(null);
      } else if (code != EditorErrors.fsTooLarge) {
        _notices.add(EditorNotice.editRejected);
      }
      unawaited(_recoverAfterError(code));
    }
  }

  Future<void> _recoverAfterError(String code) {
    if (code == EditorErrors.fsTooLarge) {
      _tooLarge = _sizeRejected = true;
      notifyListeners();
    }
    return _recover();
  }

  Future<SaveResult> save() => _save();

  Future<SaveResult> saveOverwrite(SaveConflict conflict, {String? text}) =>
      _save(overwrite: conflict, text: text);

  Future<SaveResult> _save({SaveConflict? overwrite, String? text}) =>
      _saving ??= _saveOnce(overwrite, text).whenComplete(() => _saving = null);

  Future<SaveResult> _saveOnce(SaveConflict? overwrite, String? text) async {
    if (_recoveryRemoteText != null) {
      return const SaveFailed(EditorErrors.editConflict);
    }
    if (_awaitingSnapshot) return const SaveFailed(EditorErrors.docNotOpen);
    if (!leasedByMe || _closed) {
      return const SaveFailed(EditorErrors.docNotLeased);
    }
    if (controller.isComposing) return const SaveFailed(EditorErrors.composing);
    final editRejections = _editRejections;
    if (text != null && text != controller.text) {
      final lines = controller.codeLines;
      final current = lines.asString(controller.options.lineBreak);
      final last = CodeLines.fromText(current).last;
      controller.applyLocalEdits([
        CodeTextEdit(0, 0, controller.lineCount - 1, last.length, text),
      ]);
    }
    while (_sending != null || _syncing != null) {
      await (_sending ?? _syncing);
    }
    if (!leasedByMe || _closed) {
      return const SaveFailed(EditorErrors.docNotLeased);
    }
    if (editRejections != _editRejections || _recoveryRemoteText != null) {
      return const SaveFailed(EditorErrors.editConflict);
    }
    if (_awaitingSnapshot) return const SaveFailed(EditorErrors.docNotOpen);
    if (_pending.isNotEmpty || _offline) {
      return const SaveFailed(EditorErrors.unavailable);
    }
    _saveBarrier = true;
    try {
      final target = path;
      final expectMissing = overwrite != null
          ? overwrite.diskHash == null
          : diskState == DiskState.deletedOnDisk;
      final reply = await rpc.rpc(
        (session) => session.docSave(
          requestId: requestKey().requestId,
          path: target,
          baseHash: overwrite?.diskHash,
          expectMissing: expectMissing,
        ),
      );
      final hash = reply.hash;
      if (!_closed) {
        dirty = _pending.isNotEmpty;
        diskHash = hash;
        diskState = DiskState.inSync;
        notifyListeners();
      }
      return Saved(hash);
    } catch (error) {
      final code = EditorErrors.code(error);
      if (code == EditorErrors.fsConflict) return await readConflict();
      if (!_closed) {
        if (code == EditorErrors.unavailable) {
          _offline = true;
        } else {
          await _recoverAfterError(code);
        }
      }
      return SaveFailed(code);
    } finally {
      _saveBarrier = false;
      _pump();
    }
  }

  Future<SaveResult> readConflict() async {
    try {
      final target = path;
      final result = await rpc.rpc((session) => session.fsRead(path: target));
      final text = result.text;
      if (text == null) return const SaveFailed(EditorErrors.fsBinary);
      final hash = result.hash;
      // Saving over the disk file needs its hash; the old cast failed here.
      if (hash == null) throw const FormatException('fs.read without hash');
      return SaveConflict(text, hash);
    } catch (error) {
      final code = EditorErrors.code(error);
      return code == EditorErrors.notFound
          ? const SaveConflict('', null)
          : SaveFailed(code);
    }
  }

  void applyEvent(DocEvent event) {
    if (_closed || event.path != path) return;
    switch (event.kind) {
      case DocEventKind.lease:
        if (leasedByMe && event.holder != you) {
          _loseLease(event.holder);
          unawaited(_recover());
        } else {
          leaseHolder = event.holder;
        }
        notifyListeners();
      case DocEventKind.changed:
        if (event.version <= version) return;
        _dropComposition();
        if (_recoveryRemoteText != null ||
            _pending.isNotEmpty ||
            _sending != null ||
            event.changes == null ||
            event.dirty == null ||
            event.version != version + 1) {
          unawaited(_recover());
          return;
        }
        version = event.version;
        _applyExternal(event.changes!);
        dirty = event.dirty!;
        if (!dirty) {
          diskHash = event.diskHash;
          diskState = diskHash == null
              ? DiskState.deletedOnDisk
              : DiskState.inSync;
        }
        notifyListeners();
      case DocEventKind.disk:
        diskHash = event.diskHash;
        if (event.diskHash == null) {
          diskState = DiskState.deletedOnDisk;
        } else if (dirty) {
          diskState = DiskState.changedOnDisk;
        } else if (event.changes case final changes?) {
          _dropComposition();
          version = event.version;
          _applyExternal(changes);
          diskState = DiskState.inSync;
        } else {
          unawaited(_recover());
        }
        notifyListeners();
      case DocEventKind.saved:
        diskHash = event.diskHash;
        _recoveryRemoteDirty = false;
        dirty =
            _recoveryRemoteText != null ||
            _pending.isNotEmpty ||
            _sending != null;
        diskState = DiskState.inSync;
        notifyListeners();
      case DocEventKind.renamed:
        if (event.newPath case final next?) {
          final from = path;
          path = next;
          onRename?.call(from, next);
          unawaited(
            initializeSyntax().then((_) {
              if (!_closed) notifyListeners();
            }),
          );
          notifyListeners();
        }
    }
  }

  void _loseLease(HolderView? holder) {
    _dropComposition();
    leaseHolder = holder;
    _epoch++;
    _pending.clear();
    if ((_recoveryRemoteText, _confirmed) case (null, final confirmed?)) {
      _setValue(confirmed);
      _recordChanges([Change(text: controller.text)]);
    }
    _notices.add(EditorNotice.leaseLost);
  }

  Future<void> _recover({bool reconnect = false}) {
    if (_syncing case final active?) {
      _reconnectPending = _reconnectPending || reconnect;
      return active;
    }
    return _syncing = _resync(reconnect).whenComplete(() {
      _syncing = null;
      if (_reconnectPending && !_closed) {
        _reconnectPending = false;
        unawaited(_recover(reconnect: true));
      } else {
        _pump();
      }
    });
  }

  Future<void> _resync(bool reconnect) async {
    try {
      await _sending;
      if (_closed || !_attached) return;
      _dropComposition();
      final lineBreak = controller.options.lineBreak;
      final confirmed = _confirmed?.codeLines.asString(lineBreak);
      final result = await _openRpc();
      if (_closed || _reconnectPending || result == null) return;
      if (reconnect) _sizeRejected = false;
      _applySnapshot(result, keepBuffer: true);
      _offline = false;
      var remote = result.text;
      if (reconnect && autoLease && leaseHolder == null && !_tooLarge) {
        final leased = await _takeLease();
        if (leased == null || _reconnectPending) return;
        remote = leased.text;
      }
      _awaitingSnapshot = false;
      final local = controller.text;
      if ((reconnect || _recoveryRemoteText != null) && local != remote) {
        final acknowledged = _pending.lastIndexWhere(
          (edit) => edit.$2.codeLines.asString(lineBreak) == remote,
        );
        if (acknowledged >= 0) {
          _confirmed = _pending[acknowledged].$2;
          _pending.removeRange(0, acknowledged + 1);
        }
        if (_recoveryRemoteText != null || _pending.isNotEmpty) {
          final canReplay =
              leasedByMe &&
              !_tooLarge &&
              (confirmed == remote || acknowledged >= 0);
          if (_recoveryRemoteText != null || !canReplay) {
            _pending.clear();
            _recoveryRemoteText = remote;
            _recoveryRemoteDirty = result.dirty;
          }
          dirty = true;
          notifyListeners();
          return;
        }
        _notices.add(EditorNotice.reloadedRemote);
      }
      _pending.clear();
      _recoveryRemoteText = null;
      dirty = result.dirty;
      _replaceText(remote);
      if (!_closed) notifyListeners();
    } catch (error) {
      if (_closed) return;
      _awaitingSnapshot = true;
      _offline = EditorErrors.code(error) == EditorErrors.unavailable;
      if (!_offline) _notices.add(EditorNotice.editRejected);
      notifyListeners();
    }
  }

  void _dropComposition() {
    if (_preComposition case final before?) {
      _preComposition = null;
      _setValue(before);
    }
  }

  void _setValue(CodeLineEditingValue value) {
    _updating = true;
    try {
      controller.value = value;
    } finally {
      _updating = false;
    }
  }

  void _replaceText(String text, {bool updateSyntax = true}) {
    final lineBreak = text.contains('\r\n')
        ? TextLineBreak.crlf
        : TextLineBreak.lf;
    final previous = controller.text;
    if (previous != text || controller.options.lineBreak != lineBreak) {
      // Narrow the full snapshot to the changed range so unchanged folds and
      // compatible undo entries can survive the replacement.
      final batch = CodeEditBatch.between(
        CodeLines.fromText(previous),
        CodeLines.fromText(text),
        lineBreak: lineBreak,
      );
      final wasUpdating = _updating;
      _updating = true;
      try {
        controller.applyExternalEdits(
          batch?.edits ?? const [],
          lineBreak: lineBreak,
          preserveSelection: true,
        );
      } finally {
        _updating = wasUpdating;
      }
      if (updateSyntax) _recordChanges([Change(text: text)]);
    }
    _confirmed = controller.value;
  }

  void _applyExternal(List<Change> changes) {
    _updating = true;
    try {
      for (final change in changes) {
        if (change.range == null) {
          _replaceText(change.text, updateSyntax: false);
          controller.collapseToPrimary();
        } else {
          controller.applyExternalEdits(editsFromChanges([change]));
        }
      }
      _confirmed = controller.value;
      _recordChanges(changes);
    } finally {
      _updating = false;
    }
  }

  @override
  void dispose() {
    controller.removeListener(_edited);
    controller.dispose();
    unawaited(_notices.close());
    unawaited(_changeBatches.close());
    super.dispose();
  }
}
