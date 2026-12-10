import 'package:material_ui/material_ui.dart';

import '../../../desktop/fuzzy.dart';
import '../../../desktop/palette.dart';
import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../intel/symbols.dart';
import '../path_links.dart';

class SymbolPicker extends StatefulWidget {
  const SymbolPicker({super.key, required this.model});
  final SymbolPickerModel model;

  @override
  State<SymbolPicker> createState() => _SymbolPickerState();
}

class _SymbolPickerState extends State<SymbolPicker> {
  final _scroll = ScrollController();
  int _selected = 0;

  @override
  void initState() {
    super.initState();
    widget.model.addListener(_changed);
  }

  void _changed() => setState(() => _selected = 0);

  void _move(int step) {
    final count = widget.model.results.length;
    if (count == 0) return;
    setState(() => _selected = (_selected + step) % count);
    if (!_scroll.hasClients) return;
    final position = _selected * KrillSizes.rowMenu;
    if (position < _scroll.offset ||
        position + KrillSizes.rowMenu >
            _scroll.offset + _scroll.position.viewportDimension) {
      _scroll.jumpTo(position.clamp(0, _scroll.position.maxScrollExtent));
    }
  }

  @override
  Widget build(BuildContext context) {
    final model = widget.model;
    final l10n = AppLocalizations.of(context);
    final title = model.mode == SymbolPickerMode.document
        ? l10n.editor_symbol_document
        : l10n.editor_symbol_workspace;
    return SearchPopup(
      title: title,
      closeLabel: l10n.common_close,
      inputLabel: title,
      placeholder: title,
      inputEnabled: !model.needsDocument,
      onClose: () => Navigator.pop(context),
      onChanged: model.update,
      onMove: _move,
      onAccept: () {
        if (model.results.elementAtOrNull(_selected) case final selected?) {
          Navigator.pop(context, selected);
        }
      },
      body: model.needsDocument
          ? Padding(
              padding: const EdgeInsets.all(KrillSpace.rowX),
              child: Text(l10n.editor_symbol_open_file),
            )
          : ListView.builder(
              shrinkWrap: true,
              controller: _scroll,
              itemExtent: KrillSizes.rowMenu,
              itemCount: model.results.length,
              itemBuilder: (context, index) {
                final item = model.results[index];
                final symbol = item.symbol;
                final text = symbol.name.runes.toList();
                final match = fuzzyMatch(model.query, symbol.name);
                return InkWell(
                  onTap: () => Navigator.pop(context, item),
                  child: ColoredBox(
                    color: index == _selected
                        ? KrillColors.overlaySelected
                        : Colors.transparent,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: KrillSpace.rowX,
                      ),
                      child: Row(
                        spacing: KrillSpace.rowGap,
                        children: [
                          Text(
                            symbol.kind.characters.firstOrNull?.toUpperCase() ??
                                '',
                            style: KrillType.uiMeta,
                          ),
                          Flexible(
                            child: Text.rich(
                              TextSpan(
                                children: [
                                  for (var i = 0; i < text.length; i++)
                                    TextSpan(
                                      text: String.fromCharCode(text[i]),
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
                          Expanded(
                            child: Text(
                              item.container.isEmpty
                                  ? symbol.detail ?? ''
                                  : item.container,
                              style: KrillType.uiMeta,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          if (symbol.path case final path?)
                            Text(editorBasename(path), style: KrillType.uiMeta),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
    );
  }

  @override
  void dispose() {
    widget.model.removeListener(_changed);
    _scroll.dispose();
    super.dispose();
  }
}
