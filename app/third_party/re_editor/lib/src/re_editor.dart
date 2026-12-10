library re_editor;

import 'dart:async';
import 'dart:math';
import 'dart:ui' as ui;
import 'dart:collection';

import 'package:cupertino_ui/cupertino_ui.dart' show cupertinoTextSelectionControls;
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';


part '_code_floating_cursor.dart';
part '_code_autocomplete.dart';
part '_code_compute.dart';
part '_code_editable.dart';
part '_code_extensions.dart';
part '_code_field.dart';
part '_code_find.dart';
part '_code_formatter.dart';
part '_code_indicator.dart';
part '_code_input.dart';
part '_code_line.dart';
part '_code_lines.dart';
// KRILL(multi-cursor): Include the batch engine and character operations.
part '_code_multi_edit.dart';
part '_code_multi_ops.dart';
// KRILL(multi-cursor): Keep marked text on the primary caret until commit.
part '_code_multi_input.dart';
// KRILL(multi-cursor): Share viewport culling and geometry with paint tests.
part '_code_multi_paint.dart';
// KRILL(multi-cursor): Find literal occurrences across unfolded document text.
part '_code_multi_occurrence.dart';
// KRILL(multi-cursor): Project desktop column gestures through paragraph geometry.
part '_code_multi_gesture.dart';
part '_code_paragraph.dart';
part '_code_scroll.dart';
part '_code_selection.dart';
part '_code_shortcuts.dart';
part '_code_span.dart';
part '_consts.dart';
part 'code_autocomplete.dart';
part 'code_chunk.dart';
part 'code_editor.dart';
part 'code_find.dart';
part 'code_formatter.dart';
part 'code_indicator.dart';
part 'code_line.dart';
part 'code_line_gaps.dart';
part 'code_lines.dart';
// KRILL(multi-cursor): Include the normalized selection model.
part 'code_multi_selection.dart';
part 'code_paragraph.dart';
part 'code_shortcuts.dart';
part 'code_scroll.dart';
part 'code_span.dart';
part 'code_toolbar.dart';
part 'code_text_edit.dart';
