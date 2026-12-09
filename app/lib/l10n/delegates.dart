import 'package:material_ui/material_ui.dart';

import 'app_localizations.dart';

/// Localization delegates for an app built from material_ui widgets.
///
/// The generated [AppLocalizations.localizationsDelegates] list points at
/// flutter_localizations, whose material types are not the ones material_ui
/// widgets look up, so a Korean locale would leave text fields without
/// MaterialLocalizations.
const List<LocalizationsDelegate<dynamic>> appLocalizationsDelegates = [
  AppLocalizations.delegate,
  ...GlobalMaterialLocalizations.delegates,
];
