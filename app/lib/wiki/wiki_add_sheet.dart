import 'dart:convert';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/session.dart' show Session;
import '../src/rust/api/wiki.dart';
import '../theme/tokens.dart';

class WikiDraft {
  const WikiDraft({
    required this.kind,
    required this.name,
    this.text,
    this.url,
    this.bytes,
  });

  final String kind;
  final String name;
  final String? text;
  final String? url;
  final Uint8List? bytes;
}

typedef WikiDestination = ({String name, SessionRpc rpc});

const wikiMaxRawBytes = 12000000;

/// Opens the wiki add form, optionally prefilled from an Android share.
Future<void> showWikiAddSheet(
  BuildContext context, {
  required SessionRpc rpc,
  WikiDraft? initial,
  List<WikiDestination> destinations = const [],
}) async {
  if (initial != null &&
      !const {'text', 'url', 'file'}.contains(initial.kind)) {
    throw ArgumentError.value(initial.kind, 'initial.kind');
  }
  final copy = AppLocalizations.of(context);
  final added = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) =>
        _WikiAddSheet(rpc: rpc, initial: initial, destinations: destinations),
  );
  if (added == true && context.mounted) {
    ScaffoldMessenger.maybeOf(context)
        ?.showSnackBar(SnackBar(content: Text(copy.wiki_added)));
  }
}

class _WikiAddSheet extends StatefulWidget {
  const _WikiAddSheet({
    required this.rpc,
    required this.initial,
    required this.destinations,
  });

  final SessionRpc rpc;
  final WikiDraft? initial;
  final List<WikiDestination> destinations;

  @override
  State<_WikiAddSheet> createState() => _WikiAddSheetState();
}

class _WikiAddSheetState extends State<_WikiAddSheet> {
  late final _name = TextEditingController(text: widget.initial?.name);
  late final _memo = TextEditingController(text: widget.initial?.text);
  late final _url = TextEditingController(text: widget.initial?.url);
  late bool _link = widget.initial?.kind == 'url';
  Uint8List? get _file => widget.initial?.bytes;
  bool get _isFile => widget.initial?.kind == 'file';
  SessionRpc? get _rpc => widget.destinations.isEmpty
      ? widget.rpc
      : _destination == null
      ? null
      : widget.destinations[_destination!].rpc;

  int? _destination;
  bool _submitting = false;
  String? _error;

  TextEditingController get _source => _link ? _url : _memo;

  void _edit() => setState(() => _error = null);

  @override
  void dispose() {
    _name.dispose();
    _memo.dispose();
    _url.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final rpc = _rpc;
    if (_submitting || rpc == null) return;
    final copy = AppLocalizations.of(context);
    final name = _name.text.trim();
    final source = _link ? _url.text.trim() : _memo.text;
    if ((_file?.length ?? utf8.encode(source).length) > wikiMaxRawBytes) {
      setState(() => _error = copy.wiki_too_large);
      return;
    }
    if (_link) {
      final uri = Uri.tryParse(source);
      final web = source.startsWith('http://') || source.startsWith('https://');
      if (uri == null ||
          !web ||
          uri.host.isEmpty ||
          RegExp(r'\s').hasMatch(source)) {
        setState(() => _error = copy.wiki_url_invalid);
        return;
      }
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final WikiAddInput input;
      if (_file case final bytes?) {
        input = WikiAddInput.file(name: name, content: bytes);
      } else if (_link) {
        input = WikiAddInput.url(name: name, url: source);
      } else {
        input = WikiAddInput.text(name: name, text: source);
      }
      await callOnce<void>(
        rpc,
        (Session session, key) =>
            session.wikiAdd(requestId: key.requestId, input: input),
      );
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.of(context).pop(true);
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _error = rpcText(copy, error);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final error = _error;
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: KrillSpace.rowX,
          children: [
            Text(copy.wiki_add_title, style: KrillType.uiTitle),
            if (widget.destinations.isNotEmpty)
              DropdownButton<int>(
                isExpanded: true,
                itemHeight: KrillSizes.touchMin,
                hint: Text(copy.share_pick_machine),
                value: _destination,
                items: [
                  for (final (index, machine) in widget.destinations.indexed)
                    DropdownMenuItem(
                      value: index,
                      child: Text(
                        machine.name,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: _submitting
                    ? null
                    : (value) => setState(() {
                        _destination = value;
                        _error = null;
                      }),
              ),
            if (!_isFile)
              SegmentedButton<bool>(
                style: SegmentedButton.styleFrom(
                  minimumSize: const Size(0, KrillSizes.touchMin),
                ),
                segments: [
                  ButtonSegment(value: false, label: Text(copy.wiki_memo)),
                  ButtonSegment(value: true, label: Text(copy.wiki_link)),
                ],
                selected: {_link},
                onSelectionChanged: _submitting
                    ? null
                    : (selection) => setState(() {
                        _link = selection.single;
                        _error = null;
                      }),
              ),
            TextField(
              controller: _name,
              enabled: !_submitting,
              onChanged: (_) => _edit(),
              decoration: InputDecoration(labelText: copy.wiki_source_name),
            ),
            if (_file case final bytes?)
              Text(copy.share_file_preview(widget.initial!.name, bytes.length))
            else if (!_isFile)
              TextField(
                key: ValueKey(_link),
                controller: _source,
                enabled: !_submitting,
                onChanged: (_) => _edit(),
                keyboardType: _link
                    ? TextInputType.url
                    : TextInputType.multiline,
                minLines: _link ? 1 : 3,
                maxLines: _link ? 1 : 6,
                decoration: InputDecoration(
                  labelText: _link ? copy.wiki_url : copy.wiki_memo_content,
                ),
              ),
            if (error != null)
              Semantics(
                liveRegion: true,
                child: Text(
                  error,
                  style: KrillType.uiBody.copyWith(
                    color: KrillColors.feedbackError,
                  ),
                ),
              ),
            if (_submitting) const LinearProgressIndicator(),
            FilledButton(
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, KrillSizes.touchMin),
              ),
              onPressed:
                  _submitting ||
                      _name.text.trim().isEmpty ||
                      _rpc == null ||
                      (_isFile ? _file == null : _source.text.trim().isEmpty)
                  ? null
                  : _submit,
              child: Text(copy.wiki_add),
            ),
          ],
        ),
      ),
    );
  }
}
