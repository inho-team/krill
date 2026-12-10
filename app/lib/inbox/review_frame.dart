import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

class ReviewFrame extends StatelessWidget {
  const ReviewFrame({
    super.key,
    required this.header,
    required this.items,
    this.secondary,
    required this.primary,
    this.banner,
  });

  final Widget header;
  final List<Widget> items;
  final Widget? secondary;
  final Widget primary;
  final Widget? banner;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Expanded(
        child: ListView(
          padding: const EdgeInsets.all(KrillSpace.mobileEdge),
          children: [header, ?banner, ...items],
        ),
      ),
      const Divider(height: KrillSizes.border),
      Padding(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            if (secondary case final action?)
              Flexible(child: _target(action))
            else
              const Spacer(),
            const SizedBox(width: KrillSpace.rowGap),
            Flexible(child: _target(primary)),
          ],
        ),
      ),
    ],
  );

  Widget _target(Widget child) => ConstrainedBox(
    constraints: const BoxConstraints(
      minWidth: KrillSizes.touchMin,
      minHeight: KrillSizes.touchMin,
    ),
    child: child,
  );
}
