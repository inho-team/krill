import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../src/rust/api/machines.dart' show PairingError, PairingErrorCode;
import '../theme/tokens.dart';
import 'machines_store.dart';
import 'pair_scanner.dart';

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
  PairingErrorCode? _error;

  Future<void> _attempt({required bool camera}) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
      _fromCamera = camera;
    });
    String? pastedCode;
    try {
      final raw = camera
          ? await Navigator.of(context).push<String>(
              MaterialPageRoute(builder: (_) => const PairScanner()),
            )
          : (await Clipboard.getData(Clipboard.kTextPlain))?.text ?? '';
      if (!mounted || raw == null) return;
      final code = raw.trim();
      if (!code.startsWith('krill://pair?')) {
        setState(() => _error = PairingErrorCode.invalidUri);
        return;
      }
      if (!camera) pastedCode = raw;
      final name = _device.text.trim();
      await widget.store.pair(code, name.isEmpty ? widget.deviceName : name);
      if (mounted) widget.onPaired?.call();
    } on PairingError catch (error) {
      if (mounted) setState(() => _error = error.code);
    } on Exception {
      if (mounted) setState(() => _error = PairingErrorCode.unreachable);
    } finally {
      if (pastedCode != null) await _clearClipboard(pastedCode);
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _clearClipboard(String pastedCode) async {
    try {
      final current = await Clipboard.getData(Clipboard.kTextPlain);
      if (current?.text == pastedCode) {
        await Clipboard.setData(const ClipboardData(text: ''));
      }
    } on Exception {
      // Clipboard access can fail if the app lost focus during pairing.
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
      PairingErrorCode.invalidUri => copy.m5_error_invalid,
      PairingErrorCode.invalidDeviceName => copy.m5_error_invalid_device_name,
      PairingErrorCode.expired ||
      PairingErrorCode.unknownOffer => copy.m5_error_expired,
      PairingErrorCode.used => copy.m5_error_used,
      PairingErrorCode.rateLimited => copy.m5_error_rate_limited,
      PairingErrorCode.unreachable ||
      PairingErrorCode.registeredLocalStoreFailed => copy.m5_error_unreachable,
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
