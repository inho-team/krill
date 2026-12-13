import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/watch/event.dart';
import '../src/rust/api/wiki_share.dart';
import '../theme/tokens.dart';
import '../wiki/wiki_model.dart';

class HostsSettings extends StatefulWidget {
  const HostsSettings({
    super.key,
    required this.call,
    required this.events,
    required this.machineId,
    this.load,
    this.qr,
  });

  final JsonRpc call;
  final Stream<WatchEvent> events;
  final String machineId;
  final Future<HostsView> Function()? load;
  final Future<HostQr> Function(String)? qr;

  @override
  State<HostsSettings> createState() => _HostsSettingsState();
}

class _HostsSettingsState extends State<HostsSettings> {
  late final StreamSubscription<WatchEvent> _events;
  late Future<HostsView> _view;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _view = _load();
    _events = widget.events.where(isWikiShareEvent).listen((_) {
      if (mounted) unawaited(_refresh());
    });
  }

  Future<HostsView> _load() async {
    if (widget.load case final load?) return load();
    final status = await readShareStatus(widget.call);
    final roster = await widget.call('hosts.list', {});
    return hostsView(
      statusJson: jsonEncode(status),
      rosterJson: jsonEncode(roster),
      machineId: widget.machineId,
      pairingSupported: true,
      now: DateTime.now().millisecondsSinceEpoch,
    );
  }

  Future<void> _refresh() async {
    final view = _load();
    // A block body: an arrow would hand the Future to setState, which asserts.
    setState(() {
      _view = view;
    });
    try {
      await view;
    } catch (_) {
      // FutureBuilder shows the read error and retry action.
    }
  }

  @override
  void dispose() {
    unawaited(_events.cancel());
    super.dispose();
  }

  void _notice(String text) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await action();
    } catch (error) {
      if (!mounted) return;
      final copy = AppLocalizations.of(context);
      _notice(switch (rpcCode(error)) {
        'wiki_curator_no_secretary' => copy.hosts_no_secretary,
        'wiki_curator_reachable' => copy.hosts_curator_reachable,
        _ => rpcText(copy, error),
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<bool> _confirm(String message, String action) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(AppLocalizations.of(context).editor_cancel),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      ) ==
      true;

  Future<void> _mutate(String method, JsonObject params) async {
    await widget.call(method, params);
    if (mounted) await _refresh();
  }

  Future<void> _remove(HostRow host) => _run(() async {
    final copy = AppLocalizations.of(context);
    if (await _confirm(
          copy.hosts_remove_confirm(host.name),
          copy.hosts_remove,
        ) &&
        mounted) {
      await _mutate('hosts.remove', {'name': host.name});
    }
  });

  Future<void> _handover(HostRow host) => _run(() async {
    final copy = AppLocalizations.of(context);
    if (!await _confirm(
          copy.hosts_handover_confirm(host.name),
          copy.hosts_handover,
        ) ||
        !mounted) {
      return;
    }
    try {
      await _mutate('wiki.curator_handover', {
        'to': host.id,
        'drop_pending': false,
      });
    } catch (error) {
      if (rpcCode(error) != 'wiki_share_pending_batch' || !mounted) rethrow;
      if (await _confirm(
            copy.hosts_handover_pending,
            copy.hosts_handover_drop,
          ) &&
          mounted) {
        await _mutate('wiki.curator_handover', {
          'to': host.id,
          'drop_pending': true,
        });
      }
    }
  });

  Future<void> _takeover() => _run(() async {
    final copy = AppLocalizations.of(context);
    if (await _confirm(copy.hosts_takeover_confirm, copy.hosts_takeover) &&
        mounted) {
      await _mutate('wiki.curator_takeover', {'confirm': true});
    }
  });

  Future<void> _pair(HostsView view) => _run(() async {
    final copy = AppLocalizations.of(context);
    final choice = await showDialog<_PairAction>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(copy.hosts_add),
        content: view.pairing == HostPairing.cli
            ? Text(copy.hosts_pair_cli)
            : null,
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(copy.common_close),
          ),
          if (view.pairing == HostPairing.local) ...[
            TextButton(
              onPressed: () => Navigator.pop(context, _PairAction.join),
              child: Text(copy.hosts_join),
            ),
            FilledButton(
              onPressed: view.canOffer
                  ? () => Navigator.pop(context, _PairAction.offer)
                  : null,
              child: Text(copy.hosts_offer),
            ),
          ],
        ],
      ),
    );
    if (!mounted) return;
    switch (choice) {
      case _PairAction.offer:
        await _offer();
      case _PairAction.join:
        final uri = await showDialog<String>(
          context: context,
          builder: (context) => _JoinHostDialog(copy: copy),
        );
        if (mounted && uri != null) await _mutate('hosts.join', {'uri': uri});
      case null:
        break;
    }
  });

  Future<void> _offer() async {
    final result = await widget.call('hosts.offer', {});
    final uri = result['uri'] as String;
    final qr = await (widget.qr?.call(uri) ?? hostOfferQr(uri: uri));
    if (!mounted) return;
    final copy = AppLocalizations.of(context);
    final expires = result['expires_at'] as int?;
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(copy.hosts_pair_uri),
        scrollable: true,
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Semantics(
              label: copy.hosts_pair_qr,
              image: true,
              child: CustomPaint(
                painter: _QrPainter(qr),
                size: const Size.square(220),
              ),
            ),
            if (expires != null)
              Text(
                copy.hosts_pair_expires(
                  DateFormat.jm(
                    copy.localeName,
                  ).format(DateTime.fromMillisecondsSinceEpoch(expires * 1000)),
                ),
              ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(copy.common_close),
          ),
          FilledButton(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: uri));
              if (mounted && context.mounted) _notice(copy.hosts_pair_copied);
            },
            child: Text(copy.hosts_pair_copy),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(copy.hosts_title)),
      body: SafeArea(
        child: FutureBuilder<HostsView>(
          future: _view,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(rpcText(copy, snapshot.error!)),
                    TextButton(
                      onPressed: _refresh,
                      child: Text(copy.common_retry),
                    ),
                  ],
                ),
              );
            }
            final view = snapshot.data;
            if (view == null) {
              return const Center(child: CircularProgressIndicator());
            }
            return RefreshIndicator(
              onRefresh: _refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.all(KrillSpace.mobileEdge),
                children: [
                  if (view.listenerOff)
                    Padding(
                      padding: const EdgeInsets.only(bottom: KrillSpace.rowX),
                      child: Text(copy.hosts_listener_help),
                    ),
                  for (final host in view.hosts) _host(copy, host),
                  Wrap(
                    spacing: KrillSpace.rowGap,
                    children: [
                      if (view.pairing != HostPairing.unavailable)
                        FilledButton(
                          onPressed: _busy ? null : () => _pair(view),
                          child: Text(copy.hosts_add),
                        ),
                      if (view.canTakeover)
                        TextButton(
                          onPressed: _busy ? null : _takeover,
                          child: Text(copy.hosts_takeover),
                        ),
                    ],
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Widget _host(AppLocalizations copy, HostRow host) {
    final offline = host.offlineDays;
    final sync = host.syncMinutes;
    final listener = switch (host.listener) {
      HostListener.enabled => copy.hosts_listener_enabled,
      HostListener.disabled => copy.hosts_listener_disabled,
      HostListener.unknown => copy.hosts_listener_unknown,
    };
    return Padding(
      padding: const EdgeInsets.only(bottom: KrillSpace.rowX),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Divider(),
          Wrap(
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: KrillSpace.rowGap,
            children: [
              Text(
                host.name,
                style: offline == null ? KrillType.uiBody : KrillType.uiMeta,
              ),
              if (host.curator)
                Text(copy.hosts_curator, style: KrillType.uiMeta),
            ],
          ),
          Text(
            [
              listener,
              if (sync != null)
                copy.hosts_last_sync(sync)
              else
                copy.hosts_no_sync,
              if (offline != null)
                offline == 0
                    ? copy.hosts_offline
                    : copy.hosts_offline_days(offline),
            ].join(' · '),
            style: KrillType.uiMeta,
          ),
          if (host.canRemove || host.canHandover)
            Wrap(
              children: [
                if (host.canHandover)
                  TextButton(
                    onPressed: _busy ? null : () => _handover(host),
                    child: Text(copy.hosts_handover),
                  ),
                if (host.canRemove)
                  TextButton(
                    onPressed: _busy ? null : () => _remove(host),
                    child: Text(copy.hosts_remove),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

enum _PairAction { offer, join }

class _JoinHostDialog extends StatefulWidget {
  const _JoinHostDialog({required this.copy});

  final AppLocalizations copy;

  @override
  State<_JoinHostDialog> createState() => _JoinHostDialogState();
}

class _JoinHostDialogState extends State<_JoinHostDialog> {
  String _uri = '';

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.copy.hosts_join),
    content: TextField(
      onChanged: (value) => setState(() => _uri = value.trim()),
      decoration: InputDecoration(labelText: widget.copy.hosts_pair_uri),
      autocorrect: false,
      enableSuggestions: false,
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(widget.copy.editor_cancel),
      ),
      FilledButton(
        onPressed: _uri.isEmpty ? null : () => Navigator.pop(context, _uri),
        child: Text(widget.copy.hosts_join),
      ),
    ],
  );
}

class _QrPainter extends CustomPainter {
  const _QrPainter(this.qr);
  final HostQr qr;

  @override
  void paint(Canvas canvas, Size size) {
    const margin = 4;
    final width = qr.width;
    final cell = (math.min(size.width, size.height) / (width + 2 * margin))
        .floorToDouble();
    final offset = (math.min(size.width, size.height) - width * cell) / 2;
    canvas.drawRect(Offset.zero & size, Paint()..color = Colors.white);
    final ink = Paint()..color = Colors.black;
    for (var row = 0; row < width; row++) {
      for (var col = 0; col < width; col++) {
        if (qr.dark[row * width + col] != 0) {
          canvas.drawRect(
            Rect.fromLTWH(offset + col * cell, offset + row * cell, cell, cell),
            ink,
          );
        }
      }
    }
  }

  @override
  bool shouldRepaint(covariant _QrPainter oldDelegate) => oldDelegate.qr != qr;
}
