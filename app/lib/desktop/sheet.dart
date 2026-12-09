import 'package:material_ui/material_ui.dart';

import '../model/protocol.dart';
import '../theme/tokens.dart';

typedef PaneBuilder = Widget Function(int? term, List<int> path);
typedef SplitResizer = void Function(List<int> path, double ratio);

class Sheet extends StatelessWidget {
  const Sheet({
    super.key,
    required this.root,
    required this.paneBuilder,
    required this.onRatioChanged,
    this.zoomed,
  });

  final Node root;
  final PaneBuilder paneBuilder;
  final SplitResizer onRatioChanged;
  final int? zoomed;

  @override
  Widget build(BuildContext context) {
    final term = zoomed;
    final path = term == null ? null : root.panePath(term);
    return Padding(
      padding: const EdgeInsets.all(KrillSpace.sheetInset),
      child: path == null ? _node(root, const []) : paneBuilder(term, path),
    );
  }

  Widget _node(Node node, List<int> path) => switch (node) {
    PaneNode(:final term) => paneBuilder(term, path),
    SplitNode(:final dir, :final ratio, :final a, :final b) => _SplitView(
      key: ValueKey(path.join('.')),
      dir: dir,
      ratio: ratio,
      first: _node(a, [...path, 0]),
      second: _node(b, [...path, 1]),
      onChanged: (value) => onRatioChanged(path, value),
    ),
  };
}

class _SplitView extends StatefulWidget {
  const _SplitView({
    super.key,
    required this.dir,
    required this.ratio,
    required this.first,
    required this.second,
    required this.onChanged,
  });

  final SplitDir dir;
  final double ratio;
  final Widget first;
  final Widget second;
  final ValueChanged<double> onChanged;

  @override
  State<_SplitView> createState() => _SplitViewState();
}

class _SplitViewState extends State<_SplitView> {
  double? _drag;
  bool _hover = false;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final row = widget.dir == SplitDir.row;
      final available =
          (row ? constraints.maxWidth : constraints.maxHeight) -
          KrillSpace.paneGap;
      final size = available.clamp(0.0, double.infinity);
      final first = size * (_drag ?? widget.ratio);
      void update(DragUpdateDetails details) {
        if (size == 0) return;
        final delta = row ? details.delta.dx : details.delta.dy;
        setState(
          () => _drag = ((_drag ?? widget.ratio) + delta / size).clamp(.1, .9),
        );
      }

      void finish() {
        final ratio = _drag;
        if (ratio == null) return;
        widget.onChanged(ratio);
        setState(() => _drag = null);
      }

      return Flex(
        direction: row ? Axis.horizontal : Axis.vertical,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: row ? first : null,
            height: row ? null : first,
            child: widget.first,
          ),
          MouseRegion(
            cursor: row
                ? SystemMouseCursors.resizeColumn
                : SystemMouseCursors.resizeRow,
            onEnter: (_) => setState(() => _hover = true),
            onExit: (_) => setState(() => _hover = false),
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onHorizontalDragUpdate: row ? update : null,
              onVerticalDragUpdate: row ? null : update,
              onHorizontalDragEnd: row ? (_) => finish() : null,
              onVerticalDragEnd: row ? null : (_) => finish(),
              child: SizedBox(
                width: row ? KrillSpace.paneGap : null,
                height: row ? null : KrillSpace.paneGap,
                child: Center(
                  child: SizedBox(
                    width: row ? KrillSizes.border : double.infinity,
                    height: row ? double.infinity : KrillSizes.border,
                    child: ColoredBox(
                      color: _hover || _drag != null
                          ? KrillColors.accentBase
                          : Colors.transparent,
                    ),
                  ),
                ),
              ),
            ),
          ),
          Expanded(child: widget.second),
        ],
      );
    },
  );
}
