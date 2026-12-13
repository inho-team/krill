// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'views.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$WikiBranch {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiBranch);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WikiBranch()';
}


}

/// @nodoc
class $WikiBranchCopyWith<$Res>  {
$WikiBranchCopyWith(WikiBranch _, $Res Function(WikiBranch) __);
}


/// Adds pattern-matching-related methods to [WikiBranch].
extension WikiBranchPatterns on WikiBranch {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( WikiBranch_Shared value)?  shared,TResult Function( WikiBranch_Host value)?  host,TResult Function( WikiBranch_Unknown value)?  unknown,required TResult orElse(),}){
final _that = this;
switch (_that) {
case WikiBranch_Shared() when shared != null:
return shared(_that);case WikiBranch_Host() when host != null:
return host(_that);case WikiBranch_Unknown() when unknown != null:
return unknown(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( WikiBranch_Shared value)  shared,required TResult Function( WikiBranch_Host value)  host,required TResult Function( WikiBranch_Unknown value)  unknown,}){
final _that = this;
switch (_that) {
case WikiBranch_Shared():
return shared(_that);case WikiBranch_Host():
return host(_that);case WikiBranch_Unknown():
return unknown(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( WikiBranch_Shared value)?  shared,TResult? Function( WikiBranch_Host value)?  host,TResult? Function( WikiBranch_Unknown value)?  unknown,}){
final _that = this;
switch (_that) {
case WikiBranch_Shared() when shared != null:
return shared(_that);case WikiBranch_Host() when host != null:
return host(_that);case WikiBranch_Unknown() when unknown != null:
return unknown(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  shared,TResult Function( String name)?  host,TResult Function()?  unknown,required TResult orElse(),}) {final _that = this;
switch (_that) {
case WikiBranch_Shared() when shared != null:
return shared();case WikiBranch_Host() when host != null:
return host(_that.name);case WikiBranch_Unknown() when unknown != null:
return unknown();case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  shared,required TResult Function( String name)  host,required TResult Function()  unknown,}) {final _that = this;
switch (_that) {
case WikiBranch_Shared():
return shared();case WikiBranch_Host():
return host(_that.name);case WikiBranch_Unknown():
return unknown();}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  shared,TResult? Function( String name)?  host,TResult? Function()?  unknown,}) {final _that = this;
switch (_that) {
case WikiBranch_Shared() when shared != null:
return shared();case WikiBranch_Host() when host != null:
return host(_that.name);case WikiBranch_Unknown() when unknown != null:
return unknown();case _:
  return null;

}
}

}

/// @nodoc


class WikiBranch_Shared extends WikiBranch {
  const WikiBranch_Shared(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiBranch_Shared);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WikiBranch.shared()';
}


}




/// @nodoc


class WikiBranch_Host extends WikiBranch {
  const WikiBranch_Host({required this.name}): super._();


/// Name of the host whose pages are selected.
 final  String name;

/// Create a copy of WikiBranch
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WikiBranch_HostCopyWith<WikiBranch_Host> get copyWith => _$WikiBranch_HostCopyWithImpl<WikiBranch_Host>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiBranch_Host&&(identical(other.name, name) || other.name == name));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name);
}

@override
String toString() {
    return 'WikiBranch.host(name: $name)';
}


}

/// @nodoc
abstract mixin class $WikiBranch_HostCopyWith<$Res> implements $WikiBranchCopyWith<$Res> {
  factory $WikiBranch_HostCopyWith(WikiBranch_Host value, $Res Function(WikiBranch_Host) _then) = _$WikiBranch_HostCopyWithImpl;
@useResult
$Res call({
 String name
});




}
/// @nodoc
class _$WikiBranch_HostCopyWithImpl<$Res>
    implements $WikiBranch_HostCopyWith<$Res> {
  _$WikiBranch_HostCopyWithImpl(this._self, this._then);

  final WikiBranch_Host _self;
  final $Res Function(WikiBranch_Host) _then;

/// Create a copy of WikiBranch
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? name = null,}) {
  return _then(WikiBranch_Host(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class WikiBranch_Unknown extends WikiBranch {
  const WikiBranch_Unknown(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiBranch_Unknown);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WikiBranch.unknown()';
}


}




// dart format on
