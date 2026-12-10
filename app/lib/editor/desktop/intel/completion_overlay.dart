import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../../desktop/fuzzy.dart';
import '../../../theme/tokens.dart';
import 'completion_controller.dart';

class CompletionOverlay extends StatefulWidget {
  const CompletionOverlay({
    super.key,
    required this.state,
    required this.onChoose,
    this.docsOnLeft = false,
  });

  final CompletionState state;
  final ValueChanged<int> onChoose;
  final bool docsOnLeft;

  @override
  State<CompletionOverlay> createState() => _CompletionOverlayState();
}

class _CompletionOverlayState extends State<CompletionOverlay> {
  final _scroll = ScrollController();
  static const _row = KrillSizes.pointerMin;

  @override
  void didUpdateWidget(CompletionOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state.selected != widget.state.selected) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted || !_scroll.hasClients) return;
        final y = widget.state.selected * _row;
        final height = _scroll.position.viewportDimension;
        if (y < _scroll.offset || y + _row > _scroll.offset + height) {
          _scroll.jumpTo(y.clamp(0, _scroll.position.maxScrollExtent));
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = widget.state;
    final documentation = state.documentation;
    final height = math.min(completionVisibleRows, state.items.length) * _row;
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = math.min(420.0, constraints.maxWidth);
        final docsWidth = math.min(360.0, constraints.maxWidth - width);
        final showDocs =
            documentation != null &&
            documentation.isNotEmpty &&
            docsWidth >= 180;
        final docs = showDocs
            ? SizedBox(
                width: docsWidth,
                height: math.min(280, constraints.maxHeight),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(KrillSpace.rowX),
                  child: SelectableText(documentation, style: KrillType.uiMeta),
                ),
              )
            : null;
        return Row(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (widget.docsOnLeft) ?docs,
            SizedBox(
              width: width,
              height: math.min(height, constraints.maxHeight),
              child: ListView.builder(
                controller: _scroll,
                padding: EdgeInsets.zero,
                itemExtent: _row,
                itemCount: state.items.length,
                itemBuilder: (context, index) {
                  final item = state.items[index];
                  final label = item.label;
                  final match = fuzzyMatch(state.query, label);
                  final runes = label.runes.toList();
                  return GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onTap: () => widget.onChoose(index),
                    child: ColoredBox(
                      color: index == state.selected
                          ? KrillColors.overlaySelected
                          : Colors.transparent,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: KrillSpace.rowX,
                        ),
                        child: Row(
                          spacing: KrillSpace.rowGap,
                          children: [
                            SizedBox(
                              width: KrillSizes.icon,
                              child: Text(
                                item.kind?.characters.firstOrNull
                                        ?.toUpperCase() ??
                                    '',
                                style: KrillType.uiMeta,
                              ),
                            ),
                            Flexible(
                              child: Text.rich(
                                TextSpan(
                                  children: [
                                    for (var i = 0; i < runes.length; i++)
                                      TextSpan(
                                        text: String.fromCharCode(runes[i]),
                                        style:
                                            match?.positions.contains(i) == true
                                            ? const TextStyle(
                                                color: KrillColors.accentBase,
                                              )
                                            : null,
                                      ),
                                  ],
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (item.detail case final detail?)
                              Flexible(
                                child: Text(
                                  detail,
                                  style: KrillType.uiMeta,
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
            if (!widget.docsOnLeft) ?docs,
          ],
        );
      },
    );
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }
}
