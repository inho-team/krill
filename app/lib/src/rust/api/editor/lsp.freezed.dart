// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'lsp.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$Base {

 Object get field0;



@override
bool operator ==(Object other) {
  final _this = this as Base;
  return identical(this, other) || (other.runtimeType == runtimeType&&other is Base&&const DeepCollectionEquality().equals(other.field0, _this.field0));
}


@override
int get hashCode {
  final _this = this as Base;
  return Object.hash(runtimeType,const DeepCollectionEquality().hash(_this.field0));
}

@override
String toString() {
  final _this = this as Base;
  return 'Base(field0: ${_this.field0})';
}


}

/// @nodoc
class $BaseCopyWith<$Res>  {
$BaseCopyWith(Base _, $Res Function(Base) __);
}


/// Adds pattern-matching-related methods to [Base].
extension BasePatterns on Base {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( Base_Version value)?  version,TResult Function( Base_Hash value)?  hash,required TResult orElse(),}){
final _that = this;
switch (_that) {
case Base_Version() when version != null:
return version(_that);case Base_Hash() when hash != null:
return hash(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( Base_Version value)  version,required TResult Function( Base_Hash value)  hash,}){
final _that = this;
switch (_that) {
case Base_Version():
return version(_that);case Base_Hash():
return hash(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( Base_Version value)?  version,TResult? Function( Base_Hash value)?  hash,}){
final _that = this;
switch (_that) {
case Base_Version() when version != null:
return version(_that);case Base_Hash() when hash != null:
return hash(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( PlatformInt64 field0)?  version,TResult Function( String field0)?  hash,required TResult orElse(),}) {final _that = this;
switch (_that) {
case Base_Version() when version != null:
return version(_that.field0);case Base_Hash() when hash != null:
return hash(_that.field0);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( PlatformInt64 field0)  version,required TResult Function( String field0)  hash,}) {final _that = this;
switch (_that) {
case Base_Version():
return version(_that.field0);case Base_Hash():
return hash(_that.field0);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( PlatformInt64 field0)?  version,TResult? Function( String field0)?  hash,}) {final _that = this;
switch (_that) {
case Base_Version() when version != null:
return version(_that.field0);case Base_Hash() when hash != null:
return hash(_that.field0);case _:
  return null;

}
}

}

/// @nodoc


class Base_Version extends Base {
  const Base_Version(this.field0): super._();


@override final  PlatformInt64 field0;

/// Create a copy of Base
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$Base_VersionCopyWith<Base_Version> get copyWith => _$Base_VersionCopyWithImpl<Base_Version>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is Base_Version&&(identical(other.field0, field0) || other.field0 == field0));
}


@override
int get hashCode {
    return Object.hash(runtimeType,field0);
}

@override
String toString() {
    return 'Base.version(field0: $field0)';
}


}

/// @nodoc
abstract mixin class $Base_VersionCopyWith<$Res> implements $BaseCopyWith<$Res> {
  factory $Base_VersionCopyWith(Base_Version value, $Res Function(Base_Version) _then) = _$Base_VersionCopyWithImpl;
@useResult
$Res call({
 PlatformInt64 field0
});




}
/// @nodoc
class _$Base_VersionCopyWithImpl<$Res>
    implements $Base_VersionCopyWith<$Res> {
  _$Base_VersionCopyWithImpl(this._self, this._then);

  final Base_Version _self;
  final $Res Function(Base_Version) _then;

/// Create a copy of Base
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? field0 = null,}) {
  return _then(Base_Version(
null == field0 ? _self.field0 : field0 // ignore: cast_nullable_to_non_nullable
as PlatformInt64,
  ));
}


}

/// @nodoc


class Base_Hash extends Base {
  const Base_Hash(this.field0): super._();


@override final  String field0;

/// Create a copy of Base
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$Base_HashCopyWith<Base_Hash> get copyWith => _$Base_HashCopyWithImpl<Base_Hash>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is Base_Hash&&(identical(other.field0, field0) || other.field0 == field0));
}


@override
int get hashCode {
    return Object.hash(runtimeType,field0);
}

@override
String toString() {
    return 'Base.hash(field0: $field0)';
}


}

/// @nodoc
abstract mixin class $Base_HashCopyWith<$Res> implements $BaseCopyWith<$Res> {
  factory $Base_HashCopyWith(Base_Hash value, $Res Function(Base_Hash) _then) = _$Base_HashCopyWithImpl;
@useResult
$Res call({
 String field0
});




}
/// @nodoc
class _$Base_HashCopyWithImpl<$Res>
    implements $Base_HashCopyWith<$Res> {
  _$Base_HashCopyWithImpl(this._self, this._then);

  final Base_Hash _self;
  final $Res Function(Base_Hash) _then;

/// Create a copy of Base
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? field0 = null,}) {
  return _then(Base_Hash(
null == field0 ? _self.field0 : field0 // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc
mixin _$EditStep {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is EditStep);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'EditStep()';
}


}

/// @nodoc
class $EditStepCopyWith<$Res>  {
$EditStepCopyWith(EditStep _, $Res Function(EditStep) __);
}


/// Adds pattern-matching-related methods to [EditStep].
extension EditStepPatterns on EditStep {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( EditStep_Text value)?  text,TResult Function( EditStep_Create value)?  create,TResult Function( EditStep_Rename value)?  rename,TResult Function( EditStep_Delete value)?  delete,required TResult orElse(),}){
final _that = this;
switch (_that) {
case EditStep_Text() when text != null:
return text(_that);case EditStep_Create() when create != null:
return create(_that);case EditStep_Rename() when rename != null:
return rename(_that);case EditStep_Delete() when delete != null:
return delete(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( EditStep_Text value)  text,required TResult Function( EditStep_Create value)  create,required TResult Function( EditStep_Rename value)  rename,required TResult Function( EditStep_Delete value)  delete,}){
final _that = this;
switch (_that) {
case EditStep_Text():
return text(_that);case EditStep_Create():
return create(_that);case EditStep_Rename():
return rename(_that);case EditStep_Delete():
return delete(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( EditStep_Text value)?  text,TResult? Function( EditStep_Create value)?  create,TResult? Function( EditStep_Rename value)?  rename,TResult? Function( EditStep_Delete value)?  delete,}){
final _that = this;
switch (_that) {
case EditStep_Text() when text != null:
return text(_that);case EditStep_Create() when create != null:
return create(_that);case EditStep_Rename() when rename != null:
return rename(_that);case EditStep_Delete() when delete != null:
return delete(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( String path,  Base base,  List<Change> changes)?  text,TResult Function( String path,  bool overwrite,  bool ignoreIfExists)?  create,TResult Function( String from,  String to,  bool overwrite,  bool ignoreIfExists)?  rename,TResult Function( String path,  bool recursive,  bool ignoreIfNotExists)?  delete,required TResult orElse(),}) {final _that = this;
switch (_that) {
case EditStep_Text() when text != null:
return text(_that.path,_that.base,_that.changes);case EditStep_Create() when create != null:
return create(_that.path,_that.overwrite,_that.ignoreIfExists);case EditStep_Rename() when rename != null:
return rename(_that.from,_that.to,_that.overwrite,_that.ignoreIfExists);case EditStep_Delete() when delete != null:
return delete(_that.path,_that.recursive,_that.ignoreIfNotExists);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( String path,  Base base,  List<Change> changes)  text,required TResult Function( String path,  bool overwrite,  bool ignoreIfExists)  create,required TResult Function( String from,  String to,  bool overwrite,  bool ignoreIfExists)  rename,required TResult Function( String path,  bool recursive,  bool ignoreIfNotExists)  delete,}) {final _that = this;
switch (_that) {
case EditStep_Text():
return text(_that.path,_that.base,_that.changes);case EditStep_Create():
return create(_that.path,_that.overwrite,_that.ignoreIfExists);case EditStep_Rename():
return rename(_that.from,_that.to,_that.overwrite,_that.ignoreIfExists);case EditStep_Delete():
return delete(_that.path,_that.recursive,_that.ignoreIfNotExists);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( String path,  Base base,  List<Change> changes)?  text,TResult? Function( String path,  bool overwrite,  bool ignoreIfExists)?  create,TResult? Function( String from,  String to,  bool overwrite,  bool ignoreIfExists)?  rename,TResult? Function( String path,  bool recursive,  bool ignoreIfNotExists)?  delete,}) {final _that = this;
switch (_that) {
case EditStep_Text() when text != null:
return text(_that.path,_that.base,_that.changes);case EditStep_Create() when create != null:
return create(_that.path,_that.overwrite,_that.ignoreIfExists);case EditStep_Rename() when rename != null:
return rename(_that.from,_that.to,_that.overwrite,_that.ignoreIfExists);case EditStep_Delete() when delete != null:
return delete(_that.path,_that.recursive,_that.ignoreIfNotExists);case _:
  return null;

}
}

}

/// @nodoc


class EditStep_Text extends EditStep {
  const EditStep_Text({required this.path, required this.base, required  List<Change> changes}): _changes = changes,super._();


/// Absolute document path.
 final  String path;
/// Expected version or hash before the change.
 final  Base base;
/// Document changes in application order.
 final  List<Change> _changes;
/// Document changes in application order.
 List<Change> get changes {
  if (_changes is EqualUnmodifiableListView) return _changes;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableListView(_changes);
}


/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$EditStep_TextCopyWith<EditStep_Text> get copyWith => _$EditStep_TextCopyWithImpl<EditStep_Text>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is EditStep_Text&&(identical(other.path, path) || other.path == path)&&(identical(other.base, base) || other.base == base)&&const DeepCollectionEquality().equals(other.changes, _changes));
}


@override
int get hashCode {
    return Object.hash(runtimeType,path,base,const DeepCollectionEquality().hash(_changes));
}

@override
String toString() {
    return 'EditStep.text(path: $path, base: $base, changes: $changes)';
}


}

/// @nodoc
abstract mixin class $EditStep_TextCopyWith<$Res> implements $EditStepCopyWith<$Res> {
  factory $EditStep_TextCopyWith(EditStep_Text value, $Res Function(EditStep_Text) _then) = _$EditStep_TextCopyWithImpl;
@useResult
$Res call({
 String path, Base base, List<Change> changes
});


$BaseCopyWith<$Res> get base;

}
/// @nodoc
class _$EditStep_TextCopyWithImpl<$Res>
    implements $EditStep_TextCopyWith<$Res> {
  _$EditStep_TextCopyWithImpl(this._self, this._then);

  final EditStep_Text _self;
  final $Res Function(EditStep_Text) _then;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? path = null,Object? base = null,Object? changes = null,}) {
  return _then(EditStep_Text(
path: null == path ? _self.path : path // ignore: cast_nullable_to_non_nullable
as String,base: null == base ? _self.base : base // ignore: cast_nullable_to_non_nullable
as Base,changes: null == changes ? _self._changes : changes // ignore: cast_nullable_to_non_nullable
as List<Change>,
  ));
}

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@override
@pragma('vm:prefer-inline')
$BaseCopyWith<$Res> get base {

  return $BaseCopyWith<$Res>(_self.base, (value) {
    return _then(_self.copyWith(base: value));
  });
}
}

/// @nodoc


class EditStep_Create extends EditStep {
  const EditStep_Create({required this.path, required this.overwrite, required this.ignoreIfExists}): super._();


/// Absolute destination path.
 final  String path;
/// Whether an existing destination can be overwritten.
 final  bool overwrite;
/// Whether to ignore an existing destination.
 final  bool ignoreIfExists;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$EditStep_CreateCopyWith<EditStep_Create> get copyWith => _$EditStep_CreateCopyWithImpl<EditStep_Create>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is EditStep_Create&&(identical(other.path, path) || other.path == path)&&(identical(other.overwrite, overwrite) || other.overwrite == overwrite)&&(identical(other.ignoreIfExists, ignoreIfExists) || other.ignoreIfExists == ignoreIfExists));
}


@override
int get hashCode {
    return Object.hash(runtimeType,path,overwrite,ignoreIfExists);
}

@override
String toString() {
    return 'EditStep.create(path: $path, overwrite: $overwrite, ignoreIfExists: $ignoreIfExists)';
}


}

/// @nodoc
abstract mixin class $EditStep_CreateCopyWith<$Res> implements $EditStepCopyWith<$Res> {
  factory $EditStep_CreateCopyWith(EditStep_Create value, $Res Function(EditStep_Create) _then) = _$EditStep_CreateCopyWithImpl;
@useResult
$Res call({
 String path, bool overwrite, bool ignoreIfExists
});




}
/// @nodoc
class _$EditStep_CreateCopyWithImpl<$Res>
    implements $EditStep_CreateCopyWith<$Res> {
  _$EditStep_CreateCopyWithImpl(this._self, this._then);

  final EditStep_Create _self;
  final $Res Function(EditStep_Create) _then;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? path = null,Object? overwrite = null,Object? ignoreIfExists = null,}) {
  return _then(EditStep_Create(
path: null == path ? _self.path : path // ignore: cast_nullable_to_non_nullable
as String,overwrite: null == overwrite ? _self.overwrite : overwrite // ignore: cast_nullable_to_non_nullable
as bool,ignoreIfExists: null == ignoreIfExists ? _self.ignoreIfExists : ignoreIfExists // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}


}

/// @nodoc


class EditStep_Rename extends EditStep {
  const EditStep_Rename({required this.from, required this.to, required this.overwrite, required this.ignoreIfExists}): super._();


/// Absolute source path.
 final  String from;
/// Absolute destination path.
 final  String to;
/// Whether an existing destination can be overwritten.
 final  bool overwrite;
/// Whether to ignore an existing destination.
 final  bool ignoreIfExists;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$EditStep_RenameCopyWith<EditStep_Rename> get copyWith => _$EditStep_RenameCopyWithImpl<EditStep_Rename>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is EditStep_Rename&&(identical(other.from, from) || other.from == from)&&(identical(other.to, to) || other.to == to)&&(identical(other.overwrite, overwrite) || other.overwrite == overwrite)&&(identical(other.ignoreIfExists, ignoreIfExists) || other.ignoreIfExists == ignoreIfExists));
}


@override
int get hashCode {
    return Object.hash(runtimeType,from,to,overwrite,ignoreIfExists);
}

@override
String toString() {
    return 'EditStep.rename(from: $from, to: $to, overwrite: $overwrite, ignoreIfExists: $ignoreIfExists)';
}


}

/// @nodoc
abstract mixin class $EditStep_RenameCopyWith<$Res> implements $EditStepCopyWith<$Res> {
  factory $EditStep_RenameCopyWith(EditStep_Rename value, $Res Function(EditStep_Rename) _then) = _$EditStep_RenameCopyWithImpl;
@useResult
$Res call({
 String from, String to, bool overwrite, bool ignoreIfExists
});




}
/// @nodoc
class _$EditStep_RenameCopyWithImpl<$Res>
    implements $EditStep_RenameCopyWith<$Res> {
  _$EditStep_RenameCopyWithImpl(this._self, this._then);

  final EditStep_Rename _self;
  final $Res Function(EditStep_Rename) _then;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? from = null,Object? to = null,Object? overwrite = null,Object? ignoreIfExists = null,}) {
  return _then(EditStep_Rename(
from: null == from ? _self.from : from // ignore: cast_nullable_to_non_nullable
as String,to: null == to ? _self.to : to // ignore: cast_nullable_to_non_nullable
as String,overwrite: null == overwrite ? _self.overwrite : overwrite // ignore: cast_nullable_to_non_nullable
as bool,ignoreIfExists: null == ignoreIfExists ? _self.ignoreIfExists : ignoreIfExists // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}


}

/// @nodoc


class EditStep_Delete extends EditStep {
  const EditStep_Delete({required this.path, required this.recursive, required this.ignoreIfNotExists}): super._();


/// Absolute file or directory path.
 final  String path;
/// Whether to remove directory descendants.
 final  bool recursive;
/// Whether to ignore a missing path.
 final  bool ignoreIfNotExists;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$EditStep_DeleteCopyWith<EditStep_Delete> get copyWith => _$EditStep_DeleteCopyWithImpl<EditStep_Delete>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is EditStep_Delete&&(identical(other.path, path) || other.path == path)&&(identical(other.recursive, recursive) || other.recursive == recursive)&&(identical(other.ignoreIfNotExists, ignoreIfNotExists) || other.ignoreIfNotExists == ignoreIfNotExists));
}


@override
int get hashCode {
    return Object.hash(runtimeType,path,recursive,ignoreIfNotExists);
}

@override
String toString() {
    return 'EditStep.delete(path: $path, recursive: $recursive, ignoreIfNotExists: $ignoreIfNotExists)';
}


}

/// @nodoc
abstract mixin class $EditStep_DeleteCopyWith<$Res> implements $EditStepCopyWith<$Res> {
  factory $EditStep_DeleteCopyWith(EditStep_Delete value, $Res Function(EditStep_Delete) _then) = _$EditStep_DeleteCopyWithImpl;
@useResult
$Res call({
 String path, bool recursive, bool ignoreIfNotExists
});




}
/// @nodoc
class _$EditStep_DeleteCopyWithImpl<$Res>
    implements $EditStep_DeleteCopyWith<$Res> {
  _$EditStep_DeleteCopyWithImpl(this._self, this._then);

  final EditStep_Delete _self;
  final $Res Function(EditStep_Delete) _then;

/// Create a copy of EditStep
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? path = null,Object? recursive = null,Object? ignoreIfNotExists = null,}) {
  return _then(EditStep_Delete(
path: null == path ? _self.path : path // ignore: cast_nullable_to_non_nullable
as String,recursive: null == recursive ? _self.recursive : recursive // ignore: cast_nullable_to_non_nullable
as bool,ignoreIfNotExists: null == ignoreIfNotExists ? _self.ignoreIfNotExists : ignoreIfNotExists // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}


}

// dart format on
