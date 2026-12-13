// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'watch.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$WatchUpdate {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchUpdate);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WatchUpdate()';
}


}

/// @nodoc
class $WatchUpdateCopyWith<$Res>  {
$WatchUpdateCopyWith(WatchUpdate _, $Res Function(WatchUpdate) __);
}


/// Adds pattern-matching-related methods to [WatchUpdate].
extension WatchUpdatePatterns on WatchUpdate {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( WatchUpdate_State value)?  state,TResult Function( WatchUpdate_Event value)?  event,TResult Function( WatchUpdate_Reconnected value)?  reconnected,required TResult orElse(),}){
final _that = this;
switch (_that) {
case WatchUpdate_State() when state != null:
return state(_that);case WatchUpdate_Event() when event != null:
return event(_that);case WatchUpdate_Reconnected() when reconnected != null:
return reconnected(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( WatchUpdate_State value)  state,required TResult Function( WatchUpdate_Event value)  event,required TResult Function( WatchUpdate_Reconnected value)  reconnected,}){
final _that = this;
switch (_that) {
case WatchUpdate_State():
return state(_that);case WatchUpdate_Event():
return event(_that);case WatchUpdate_Reconnected():
return reconnected(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( WatchUpdate_State value)?  state,TResult? Function( WatchUpdate_Event value)?  event,TResult? Function( WatchUpdate_Reconnected value)?  reconnected,}){
final _that = this;
switch (_that) {
case WatchUpdate_State() when state != null:
return state(_that);case WatchUpdate_Event() when event != null:
return event(_that);case WatchUpdate_Reconnected() when reconnected != null:
return reconnected(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( WatchSnapshot field0)?  state,TResult Function( String raw,  WatchEvent? typed)?  event,TResult Function()?  reconnected,required TResult orElse(),}) {final _that = this;
switch (_that) {
case WatchUpdate_State() when state != null:
return state(_that.field0);case WatchUpdate_Event() when event != null:
return event(_that.raw,_that.typed);case WatchUpdate_Reconnected() when reconnected != null:
return reconnected();case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( WatchSnapshot field0)  state,required TResult Function( String raw,  WatchEvent? typed)  event,required TResult Function()  reconnected,}) {final _that = this;
switch (_that) {
case WatchUpdate_State():
return state(_that.field0);case WatchUpdate_Event():
return event(_that.raw,_that.typed);case WatchUpdate_Reconnected():
return reconnected();}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( WatchSnapshot field0)?  state,TResult? Function( String raw,  WatchEvent? typed)?  event,TResult? Function()?  reconnected,}) {final _that = this;
switch (_that) {
case WatchUpdate_State() when state != null:
return state(_that.field0);case WatchUpdate_Event() when event != null:
return event(_that.raw,_that.typed);case WatchUpdate_Reconnected() when reconnected != null:
return reconnected();case _:
  return null;

}
}

}

/// @nodoc


class WatchUpdate_State extends WatchUpdate {
  const WatchUpdate_State(this.field0): super._();


 final  WatchSnapshot field0;

/// Create a copy of WatchUpdate
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchUpdate_StateCopyWith<WatchUpdate_State> get copyWith => _$WatchUpdate_StateCopyWithImpl<WatchUpdate_State>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchUpdate_State&&(identical(other.field0, field0) || other.field0 == field0));
}


@override
int get hashCode {
    return Object.hash(runtimeType,field0);
}

@override
String toString() {
    return 'WatchUpdate.state(field0: $field0)';
}


}

/// @nodoc
abstract mixin class $WatchUpdate_StateCopyWith<$Res> implements $WatchUpdateCopyWith<$Res> {
  factory $WatchUpdate_StateCopyWith(WatchUpdate_State value, $Res Function(WatchUpdate_State) _then) = _$WatchUpdate_StateCopyWithImpl;
@useResult
$Res call({
 WatchSnapshot field0
});




}
/// @nodoc
class _$WatchUpdate_StateCopyWithImpl<$Res>
    implements $WatchUpdate_StateCopyWith<$Res> {
  _$WatchUpdate_StateCopyWithImpl(this._self, this._then);

  final WatchUpdate_State _self;
  final $Res Function(WatchUpdate_State) _then;

/// Create a copy of WatchUpdate
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? field0 = null,}) {
  return _then(WatchUpdate_State(
null == field0 ? _self.field0 : field0 // ignore: cast_nullable_to_non_nullable
as WatchSnapshot,
  ));
}


}

/// @nodoc


class WatchUpdate_Event extends WatchUpdate {
  const WatchUpdate_Event({required this.raw, this.typed}): super._();


/// The line exactly as the daemon sent it.
 final  String raw;
/// The decoded event, or none for kinds the app does not read and
/// for lines that do not decode.
 final  WatchEvent? typed;

/// Create a copy of WatchUpdate
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WatchUpdate_EventCopyWith<WatchUpdate_Event> get copyWith => _$WatchUpdate_EventCopyWithImpl<WatchUpdate_Event>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchUpdate_Event&&(identical(other.raw, raw) || other.raw == raw)&&(identical(other.typed, typed) || other.typed == typed));
}


@override
int get hashCode {
    return Object.hash(runtimeType,raw,typed);
}

@override
String toString() {
    return 'WatchUpdate.event(raw: $raw, typed: $typed)';
}


}

/// @nodoc
abstract mixin class $WatchUpdate_EventCopyWith<$Res> implements $WatchUpdateCopyWith<$Res> {
  factory $WatchUpdate_EventCopyWith(WatchUpdate_Event value, $Res Function(WatchUpdate_Event) _then) = _$WatchUpdate_EventCopyWithImpl;
@useResult
$Res call({
 String raw, WatchEvent? typed
});


$WatchEventCopyWith<$Res>? get typed;

}
/// @nodoc
class _$WatchUpdate_EventCopyWithImpl<$Res>
    implements $WatchUpdate_EventCopyWith<$Res> {
  _$WatchUpdate_EventCopyWithImpl(this._self, this._then);

  final WatchUpdate_Event _self;
  final $Res Function(WatchUpdate_Event) _then;

/// Create a copy of WatchUpdate
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? raw = null,Object? typed = freezed,}) {
  return _then(WatchUpdate_Event(
raw: null == raw ? _self.raw : raw // ignore: cast_nullable_to_non_nullable
as String,typed: freezed == typed ? _self.typed : typed // ignore: cast_nullable_to_non_nullable
as WatchEvent?,
  ));
}

/// Create a copy of WatchUpdate
/// with the given fields replaced by the non-null parameter values.
@override
@pragma('vm:prefer-inline')
$WatchEventCopyWith<$Res>? get typed {
    if (_self.typed == null) {
    return null;
  }

  return $WatchEventCopyWith<$Res>(_self.typed!, (value) {
    return _then(_self.copyWith(typed: value));
  });
}
}

/// @nodoc


class WatchUpdate_Reconnected extends WatchUpdate {
  const WatchUpdate_Reconnected(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WatchUpdate_Reconnected);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'WatchUpdate.reconnected()';
}


}




// dart format on
