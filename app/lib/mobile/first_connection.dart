import 'package:flutter/services.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import 'machines_store.dart';
import 'pair_scanner.dart';

enum _PairError { invalid, expired, used, locked, unreachable }

class FirstConnection extends StatefulWidget {
  const FirstConnection({
    super.key,
    required this.store,
    required this.deviceName,
    this.onPaired,
  });

  final MachinesStore store;
  final String deviceName;
  final VoidCallback? onPaired;

  @override
  State<FirstConnection> createState() => _FirstConnectionState();
}

class _FirstConnectionState extends State<FirstConnection> {
  late final TextEditingController _device = TextEditingController(
    text: widget.deviceName,
  );
  bool _busy = false;
  bool _fromCamera = false;
  _PairError? _error;

  Future<void> _attempt({required bool camera}) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
      _fromCamera = camera;
    });
    try {
      final raw = camera
          ? await Navigator.of(context).push<String>(
              MaterialPageRoute(builder: (_) => const PairScanner()),
            )
          : (await Clipboard.getData(Clipboard.kTextPlain))?.text ?? '';
      if (!mounted || raw == null) return;
      final code = raw.trim();
      if (!code.startsWith('krill://pair?')) {
        setState(() => _error = _PairError.invalid);
        return;
      }
      final name = _device.text.trim();
      await widget.store.pair(code, name.isEmpty ? widget.deviceName : name);
      if (mounted) widget.onPaired?.call();
    } on Exception catch (error) {
      if (mounted) setState(() => _error = _pairError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    _device.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final error = switch (_error) {
      _PairError.invalid => copy.m5_error_invalid,
      _PairError.expired => copy.m5_error_expired,
      _PairError.used => copy.m5_error_used,
      _PairError.locked => copy.m5_error_locked,
      _PairError.unreachable => copy.m5_error_unreachable,
      null => null,
    };
    return Scaffold(
      appBar: widget.onPaired == null ? null : AppBar(),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(KrillSpace.mobileEdge),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const ExcludeSemantics(
                    child: Image(
                      image: AssetImage('assets/brand/mark.png'),
                      height: 64,
                    ),
                  ),
                  const SizedBox(height: 12),
                  MobileTitle(copy.m5_brand, align: TextAlign.center),
                  const SizedBox(height: 8),
                  Text(
                    copy.m5_tagline,
                    style: KrillType.mobileBody,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 8),
                  Text(
                    copy.m5_prereq,
                    style: KrillType.mobileMeta,
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 24),
                  TextField(
                    controller: _device,
                    enabled: !_busy,
                    maxLength: 64,
                    decoration: InputDecoration(
                      labelText: copy.m5_device_name,
                      counterText: '',
                    ),
                  ),
                  const SizedBox(height: 12),
                  if (error != null) ...[
                    Semantics(
                      liveRegion: true,
                      child: Text(
                        error,
                        style: KrillType.mobileBody.copyWith(
                          color: KrillColors.feedbackError,
                        ),
                      ),
                    ),
                    TextButton(
                      onPressed: _busy
                          ? null
                          : () => _attempt(camera: _fromCamera),
                      child: Text(copy.common_retry),
                    ),
                  ],
                  FilledButton(
                    style: FilledButton.styleFrom(
                      minimumSize: const Size(0, KrillSizes.touchMin),
                    ),
                    onPressed: _busy ? null : () => _attempt(camera: true),
                    child: Text(_busy ? copy.m5_connecting : copy.m5_scan),
                  ),
                  OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size(0, KrillSizes.touchMin),
                    ),
                    onPressed: _busy ? null : () => _attempt(camera: false),
                    child: Text(copy.m5_paste),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class MobileTitle extends StatelessWidget {
  const MobileTitle(this.title, {super.key, this.align});

  final String title;
  final TextAlign? align;

  @override
  Widget build(BuildContext context) => Focus(
    autofocus: true,
    child: Semantics(
      header: true,
      child: Text(title, style: KrillType.uiTitle, textAlign: align),
    ),
  );
}

_PairError _pairError(Exception error) {
  final message = error is AnyhowException ? error.message : error.toString();
  if (message.contains('invalid pairing URI')) return _PairError.invalid;
  if (message.endsWith('rejected: expired')) return _PairError.expired;
  if (message.endsWith('rejected: used')) return _PairError.used;
  if (message.endsWith('rejected: locked')) return _PairError.locked;
  return _PairError.unreachable;
}
