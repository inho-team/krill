// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'event.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$WatchEvent {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WatchEvent()';
}


}

/// @nodoc
class $WatchEventCopyWith<$Res>  {
$WatchEventCopyWith(WatchEvent _, $Res Function(WatchEvent) __);
}


/// Adds pattern-matching-related methods to [WatchEvent].
extension WatchEventPatterns on WatchEvent {
/// A variant of `map` that fallback to returning `orElse`.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case _:
///     return orElse();
/// }
/// ```

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( WatchEvent_Doc value)?  doc,TResult Function( WatchEvent_GitChanged value)?  gitChanged,TResult Function( WatchEvent_GitJob value)?  gitJob,TResult Function( WatchEvent_Inbox value)?  inbox,TResult Function( WatchEvent_Wiki value)?  wiki,TResult Function( WatchEvent_WikiSynced value)?  wikiSynced,TResult Function( WatchEvent_HostsChanged value)?  hostsChanged,TResult Function( WatchEvent_Lsp value)?  lsp,required TResult orElse(),}){
final _that = this;
switch (_that) {
case WatchEvent_Doc() when doc != null:
return doc(_that);case WatchEvent_GitChanged() when gitChanged != null:
return gitChanged(_that);case WatchEvent_GitJob() when gitJob != null:
return gitJob(_that);case WatchEvent_Inbox() when inbox != null:
return inbox(_that);case WatchEvent_Wiki() when wiki != null:
return wiki(_that);case WatchEvent_WikiSynced() when wikiSynced != null:
return wikiSynced(_that);case WatchEvent_HostsChanged() when hostsChanged != null:
return hostsChanged(_that);case WatchEvent_Lsp() when lsp != null:
return lsp(_that);case _:
  return orElse();

}
}
/// A `switch`-like method, using callbacks.
///
/// Callbacks receives the raw object, upcasted.
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case final Subclass2 value:
///     return ...;
/// }
/// ```

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( WatchEvent_Doc value)  doc,required TResult Function( WatchEvent_GitChanged value)  gitChanged,required TResult Function( WatchEvent_GitJob value)  gitJob,required TResult Function( WatchEvent_Inbox value)  inbox,required TResult Function( WatchEvent_Wiki value)  wiki,required TResult Function( WatchEvent_WikiSynced value)  wikiSynced,required TResult Function( WatchEvent_HostsChanged value)  hostsChanged,required TResult Function( WatchEvent_Lsp value)  lsp,}){
final _that = this;
switch (_that) {
case WatchEvent_Doc():
return doc(_that);case WatchEvent_GitChanged():
return gitChanged(_that);case WatchEvent_GitJob():
return gitJob(_that);case WatchEvent_Inbox():
return inbox(_that);case WatchEvent_Wiki():
return wiki(_that);case WatchEvent_WikiSynced():
return wikiSynced(_that);case WatchEvent_HostsChanged():
return hostsChanged(_that);case WatchEvent_Lsp():
return lsp(_that);}
}
/// A variant of `map` that fallback to returning `null`.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case _:
///     return null;
/// }
/// ```

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( WatchEvent_Doc value)?  doc,TResult? Function( WatchEvent_GitChanged value)?  gitChanged,TResult? Function( WatchEvent_GitJob value)?  gitJob,TResult? Function( WatchEvent_Inbox value)?  inbox,TResult? Function( WatchEvent_Wiki value)?  wiki,TResult? Function( WatchEvent_WikiSynced value)?  wikiSynced,TResult? Function( WatchEvent_HostsChanged value)?  hostsChanged,TResult? Function( WatchEvent_Lsp value)?  lsp,}){
final _that = this;
switch (_that) {
case WatchEvent_Doc() when doc != null:
return doc(_that);case WatchEvent_GitChanged() when gitChanged != null:
return gitChanged(_that);case WatchEvent_GitJob() when gitJob != null:
return gitJob(_that);case WatchEvent_Inbox() when inbox != null:
return inbox(_that);case WatchEvent_Wiki() when wiki != null:
return wiki(_that);case WatchEvent_WikiSynced() when wikiSynced != null:
return wikiSynced(_that);case WatchEvent_HostsChanged() when hostsChanged != null:
return hostsChanged(_that);case WatchEvent_Lsp() when lsp != null:
return lsp(_that);case _:
  return null;

}
}
/// A variant of `when` that fallback to an `orElse` callback.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case _:
///     return orElse();
/// }
/// ```

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( String path,  DocEventKindView kind,  PlatformInt64 version,  bool? dirty,  List<TextChangeView>? changes,  HolderView? holder,  String? diskHash,  String? newPath)?  doc,TResult Function( String root)?  gitChanged,TResult Function( String root,  PlatformInt64? job)?  gitJob,TResult Function( PlatformInt64? id)?  inbox,TResult Function( PlatformInt64? batch)?  wiki,TResult Function()?  wikiSynced,TResult Function()?  hostsChanged,TResult Function( String method,  String? token,  String paramsJson)?  lsp,required TResult orElse(),}) {final _that = this;
switch (_that) {
case WatchEvent_Doc() when doc != null:
return doc(_that.path,_that.kind,_that.version,_that.dirty,_that.changes,_that.holder,_that.diskHash,_that.newPath);case WatchEvent_GitChanged() when gitChanged != null:
return gitChanged(_that.root);case WatchEvent_GitJob() when gitJob != null:
return gitJob(_that.root,_that.job);case WatchEvent_Inbox() when inbox != null:
return inbox(_that.id);case WatchEvent_Wiki() when wiki != null:
return wiki(_that.batch);case WatchEvent_WikiSynced() when wikiSynced != null:
return wikiSynced();case WatchEvent_HostsChanged() when hostsChanged != null:
return hostsChanged();case WatchEvent_Lsp() when lsp != null:
return lsp(_that.method,_that.token,_that.paramsJson);case _:
  return orElse();

}
}
/// A `switch`-like method, using callbacks.
///
/// As opposed to `map`, this offers destructuring.
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case Subclass2(:final field2):
///     return ...;
/// }
/// ```

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( String path,  DocEventKindView kind,  PlatformInt64 version,  bool? dirty,  List<TextChangeView>? changes,  HolderView? holder,  String? diskHash,  String? newPath)  doc,required TResult Function( String root)  gitChanged,required TResult Function( String root,  PlatformInt64? job)  gitJob,required TResult Function( PlatformInt64? id)  inbox,required TResult Function( PlatformInt64? batch)  wiki,required TResult Function()  wikiSynced,required TResult Function()  hostsChanged,required TResult Function( String method,  String? token,  String paramsJson)  lsp,}) {final _that = this;
switch (_that) {
case WatchEvent_Doc():
return doc(_that.path,_that.kind,_that.version,_that.dirty,_that.changes,_that.holder,_that.diskHash,_that.newPath);case WatchEvent_GitChanged():
return gitChanged(_that.root);case WatchEvent_GitJob():
return gitJob(_that.root,_that.job);case WatchEvent_Inbox():
return inbox(_that.id);case WatchEvent_Wiki():
return wiki(_that.batch);case WatchEvent_WikiSynced():
return wikiSynced();case WatchEvent_HostsChanged():
return hostsChanged();case WatchEvent_Lsp():
return lsp(_that.method,_that.token,_that.paramsJson);}
}
/// A variant of `when` that fallback to returning `null`
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case _:
///     return null;
/// }
/// ```

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( String path,  DocEventKindView kind,  PlatformInt64 version,  bool? dirty,  List<TextChangeView>? changes,  HolderView? holder,  String? diskHash,  String? newPath)?  doc,TResult? Function( String root)?  gitChanged,TResult? Function( String root,  PlatformInt64? job)?  gitJob,TResult? Function( PlatformInt64? id)?  inbox,TResult? Function( PlatformInt64? batch)?  wiki,TResult? Function()?  wikiSynced,TResult? Function()?  hostsChanged,TResult? Function( String method,  String? token,  String paramsJson)?  lsp,}) {final _that = this;
switch (_that) {
case WatchEvent_Doc() when doc != null:
return doc(_that.path,_that.kind,_that.version,_that.dirty,_that.changes,_that.holder,_that.diskHash,_that.newPath);case WatchEvent_GitChanged() when gitChanged != null:
return gitChanged(_that.root);case WatchEvent_GitJob() when gitJob != null:
return gitJob(_that.root,_that.job);case WatchEvent_Inbox() when inbox != null:
return inbox(_that.id);case WatchEvent_Wiki() when wiki != null:
return wiki(_that.batch);case WatchEvent_WikiSynced() when wikiSynced != null:
return wikiSynced();case WatchEvent_HostsChanged() when hostsChanged != null:
return hostsChanged();case WatchEvent_Lsp() when lsp != null:
return lsp(_that.method,_that.token,_that.paramsJson);case _:
  return null;

}
}

}

/// @nodoc


class WatchEvent_Doc extends WatchEvent {
  const WatchEvent_Doc({required this.path, required this.kind, required this.version, this.dirty,  List<TextChangeView>? changes, this.holder, this.diskHash, this.newPath}): _changes = changes,super._();


/// Absolute document path before this event.
 final  String path;
/// Reason for the event.
 final  DocEventKindView kind;
/// Current document version.
 final  PlatformInt64 version;
/// Whether the daemon buffer has unsaved edits, when reported.
 final  bool? dirty;
/// Sequential changes, if included.
 final  List<TextChangeView>? _changes;
/// Sequential changes, if included.
 List<TextChangeView>? get changes {
  final value = _changes;
  if (value == null) return null;
  if (_changes is EqualUnmodifiableListView) return _changes;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableListView(value);
}

/// Current editing lease holder, if any.
 final  HolderView? holder;
/// Known disk hash, or none on deletion.
 final  String? diskHash;
/// New absolute path on a rename.
 final  String? newPath;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_DocCopyWith<WatchEvent_Doc> get copyWith => _$WatchEvent_DocCopyWithImpl<WatchEvent_Doc>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_Doc&&(identical(other.path, path) || other.path == path)&&(identical(other.kind, kind) || other.kind == kind)&&(identical(other.version, version) || other.version == version)&&(identical(other.dirty, dirty) || other.dirty == dirty)&&const DeepCollectionEquality().equals(other.changes, _changes)&&(identical(other.holder, holder) || other.holder == holder)&&(identical(other.diskHash, diskHash) || other.diskHash == diskHash)&&(identical(other.newPath, newPath) || other.newPath == newPath));
}


@override
int get hashCode {
    return Object.hash(runtimeType,path,kind,version,dirty,const DeepCollectionEquality().hash(_changes),holder,diskHash,newPath);
}

@override
String toString() {
    return 'WatchEvent.doc(path: $path, kind: $kind, version: $version, dirty: $dirty, changes: $changes, holder: $holder, diskHash: $diskHash, newPath: $newPath)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_DocCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_DocCopyWith(WatchEvent_Doc value, $Res Function(WatchEvent_Doc) _then) = _$WatchEvent_DocCopyWithImpl;
@useResult
$Res call({
 String path, DocEventKindView kind, PlatformInt64 version, bool? dirty, List<TextChangeView>? changes, HolderView? holder, String? diskHash, String? newPath
});




}
/// @nodoc
class _$WatchEvent_DocCopyWithImpl<$Res>
    implements $WatchEvent_DocCopyWith<$Res> {
  _$WatchEvent_DocCopyWithImpl(this._self, this._then);

  final WatchEvent_Doc _self;
  final $Res Function(WatchEvent_Doc) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? path = null,Object? kind = null,Object? version = null,Object? dirty = freezed,Object? changes = freezed,Object? holder = freezed,Object? diskHash = freezed,Object? newPath = freezed,}) {
  return _then(WatchEvent_Doc(
path: null == path ? _self.path : path // ignore: cast_nullable_to_non_nullable
as String,kind: null == kind ? _self.kind : kind // ignore: cast_nullable_to_non_nullable
as DocEventKindView,version: null == version ? _self.version : version // ignore: cast_nullable_to_non_nullable
as PlatformInt64,dirty: freezed == dirty ? _self.dirty : dirty // ignore: cast_nullable_to_non_nullable
as bool?,changes: freezed == changes ? _self._changes : changes // ignore: cast_nullable_to_non_nullable
as List<TextChangeView>?,holder: freezed == holder ? _self.holder : holder // ignore: cast_nullable_to_non_nullable
as HolderView?,diskHash: freezed == diskHash ? _self.diskHash : diskHash // ignore: cast_nullable_to_non_nullable
as String?,newPath: freezed == newPath ? _self.newPath : newPath // ignore: cast_nullable_to_non_nullable
as String?,
  ));
}


}

/// @nodoc


class WatchEvent_GitChanged extends WatchEvent {
  const WatchEvent_GitChanged({required this.root}): super._();


/// Worktree root.
 final  String root;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_GitChangedCopyWith<WatchEvent_GitChanged> get copyWith => _$WatchEvent_GitChangedCopyWithImpl<WatchEvent_GitChanged>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_GitChanged&&(identical(other.root, root) || other.root == root));
}


@override
int get hashCode {
    return Object.hash(runtimeType,root);
}

@override
String toString() {
    return 'WatchEvent.gitChanged(root: $root)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_GitChangedCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_GitChangedCopyWith(WatchEvent_GitChanged value, $Res Function(WatchEvent_GitChanged) _then) = _$WatchEvent_GitChangedCopyWithImpl;
@useResult
$Res call({
 String root
});




}
/// @nodoc
class _$WatchEvent_GitChangedCopyWithImpl<$Res>
    implements $WatchEvent_GitChangedCopyWith<$Res> {
  _$WatchEvent_GitChangedCopyWithImpl(this._self, this._then);

  final WatchEvent_GitChanged _self;
  final $Res Function(WatchEvent_GitChanged) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? root = null,}) {
  return _then(WatchEvent_GitChanged(
root: null == root ? _self.root : root // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class WatchEvent_GitJob extends WatchEvent {
  const WatchEvent_GitJob({required this.root, this.job}): super._();


/// Worktree root.
 final  String root;
/// Job number, or none when the daemon omitted it.
 final  PlatformInt64? job;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_GitJobCopyWith<WatchEvent_GitJob> get copyWith => _$WatchEvent_GitJobCopyWithImpl<WatchEvent_GitJob>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_GitJob&&(identical(other.root, root) || other.root == root)&&(identical(other.job, job) || other.job == job));
}


@override
int get hashCode {
    return Object.hash(runtimeType,root,job);
}

@override
String toString() {
    return 'WatchEvent.gitJob(root: $root, job: $job)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_GitJobCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_GitJobCopyWith(WatchEvent_GitJob value, $Res Function(WatchEvent_GitJob) _then) = _$WatchEvent_GitJobCopyWithImpl;
@useResult
$Res call({
 String root, PlatformInt64? job
});




}
/// @nodoc
class _$WatchEvent_GitJobCopyWithImpl<$Res>
    implements $WatchEvent_GitJobCopyWith<$Res> {
  _$WatchEvent_GitJobCopyWithImpl(this._self, this._then);

  final WatchEvent_GitJob _self;
  final $Res Function(WatchEvent_GitJob) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? root = null,Object? job = freezed,}) {
  return _then(WatchEvent_GitJob(
root: null == root ? _self.root : root // ignore: cast_nullable_to_non_nullable
as String,job: freezed == job ? _self.job : job // ignore: cast_nullable_to_non_nullable
as PlatformInt64?,
  ));
}


}

/// @nodoc


class WatchEvent_Inbox extends WatchEvent {
  const WatchEvent_Inbox({this.id}): super._();


/// Item that changed, if reported.
 final  PlatformInt64? id;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_InboxCopyWith<WatchEvent_Inbox> get copyWith => _$WatchEvent_InboxCopyWithImpl<WatchEvent_Inbox>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_Inbox&&(identical(other.id, id) || other.id == id));
}


@override
int get hashCode {
    return Object.hash(runtimeType,id);
}

@override
String toString() {
    return 'WatchEvent.inbox(id: $id)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_InboxCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_InboxCopyWith(WatchEvent_Inbox value, $Res Function(WatchEvent_Inbox) _then) = _$WatchEvent_InboxCopyWithImpl;
@useResult
$Res call({
 PlatformInt64? id
});




}
/// @nodoc
class _$WatchEvent_InboxCopyWithImpl<$Res>
    implements $WatchEvent_InboxCopyWith<$Res> {
  _$WatchEvent_InboxCopyWithImpl(this._self, this._then);

  final WatchEvent_Inbox _self;
  final $Res Function(WatchEvent_Inbox) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? id = freezed,}) {
  return _then(WatchEvent_Inbox(
id: freezed == id ? _self.id : id // ignore: cast_nullable_to_non_nullable
as PlatformInt64?,
  ));
}


}

/// @nodoc


class WatchEvent_Wiki extends WatchEvent {
  const WatchEvent_Wiki({this.batch}): super._();


/// Batch the event concerns, if any.
 final  PlatformInt64? batch;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_WikiCopyWith<WatchEvent_Wiki> get copyWith => _$WatchEvent_WikiCopyWithImpl<WatchEvent_Wiki>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_Wiki&&(identical(other.batch, batch) || other.batch == batch));
}


@override
int get hashCode {
    return Object.hash(runtimeType,batch);
}

@override
String toString() {
    return 'WatchEvent.wiki(batch: $batch)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_WikiCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_WikiCopyWith(WatchEvent_Wiki value, $Res Function(WatchEvent_Wiki) _then) = _$WatchEvent_WikiCopyWithImpl;
@useResult
$Res call({
 PlatformInt64? batch
});




}
/// @nodoc
class _$WatchEvent_WikiCopyWithImpl<$Res>
    implements $WatchEvent_WikiCopyWith<$Res> {
  _$WatchEvent_WikiCopyWithImpl(this._self, this._then);

  final WatchEvent_Wiki _self;
  final $Res Function(WatchEvent_Wiki) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? batch = freezed,}) {
  return _then(WatchEvent_Wiki(
batch: freezed == batch ? _self.batch : batch // ignore: cast_nullable_to_non_nullable
as PlatformInt64?,
  ));
}


}

/// @nodoc


class WatchEvent_WikiSynced extends WatchEvent {
  const WatchEvent_WikiSynced(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_WikiSynced);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WatchEvent.wikiSynced()';
}


}




/// @nodoc


class WatchEvent_HostsChanged extends WatchEvent {
  const WatchEvent_HostsChanged(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_HostsChanged);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WatchEvent.hostsChanged()';
}


}




/// @nodoc


class WatchEvent_Lsp extends WatchEvent {
  const WatchEvent_Lsp({required this.method, this.token, required this.paramsJson}): super._();


/// Original LSP method.
 final  String method;
/// Reply token as JSON text (a string or a number), or none when
/// absent or `null`; notifications have none.
 final  String? token;
/// Original LSP parameters as JSON text (`null` when absent).
 final  String paramsJson;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchEvent_LspCopyWith<WatchEvent_Lsp> get copyWith => _$WatchEvent_LspCopyWithImpl<WatchEvent_Lsp>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchEvent_Lsp&&(identical(other.method, method) || other.method == method)&&(identical(other.token, token) || other.token == token)&&(identical(other.paramsJson, paramsJson) || other.paramsJson == paramsJson));
}


@override
int get hashCode {
    return Object.hash(runtimeType,method,token,paramsJson);
}

@override
String toString() {
    return 'WatchEvent.lsp(method: $method, token: $token, paramsJson: $paramsJson)';
}


}

/// @nodoc
abstract mixin class $WatchEvent_LspCopyWith<$Res> implements $WatchEventCopyWith<$Res> {
  factory $WatchEvent_LspCopyWith(WatchEvent_Lsp value, $Res Function(WatchEvent_Lsp) _then) = _$WatchEvent_LspCopyWithImpl;
@useResult
$Res call({
 String method, String? token, String paramsJson
});




}
/// @nodoc
class _$WatchEvent_LspCopyWithImpl<$Res>
    implements $WatchEvent_LspCopyWith<$Res> {
  _$WatchEvent_LspCopyWithImpl(this._self, this._then);

  final WatchEvent_Lsp _self;
  final $Res Function(WatchEvent_Lsp) _then;

/// Create a copy of WatchEvent
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? method = null,Object? token = freezed,Object? paramsJson = null,}) {
  return _then(WatchEvent_Lsp(
method: null == method ? _self.method : method // ignore: cast_nullable_to_non_nullable
as String,token: freezed == token ? _self.token : token // ignore: cast_nullable_to_non_nullable
as String?,paramsJson: null == paramsJson ? _self.paramsJson : paramsJson // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
