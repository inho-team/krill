// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'push.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$PushScreenView {

/// Terminal identifier.
 PlatformInt64 get id;
/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PushScreenViewCopyWith<PushScreenView> get copyWith => _$PushScreenViewCopyWithImpl<PushScreenView>(this as PushScreenView, _$identity);



@override
bool operator ==(Object other) {
  final _this = this as PushScreenView;
  return identical(this, other) || (other.runtimeType == runtimeType&&other is PushScreenView&&(identical(other.id, _this.id) || other.id == _this.id));
}


@override
int get hashCode {
  final _this = this as PushScreenView;
  return Object.hash(runtimeType,_this.id);
}

@override
String toString() {
  final _this = this as PushScreenView;
  return 'PushScreenView(id: ${_this.id})';
}


}

/// @nodoc
abstract mixin class $PushScreenViewCopyWith<$Res>  {
  factory $PushScreenViewCopyWith(PushScreenView value, $Res Function(PushScreenView) _then) = _$PushScreenViewCopyWithImpl;
@useResult
$Res call({
 PlatformInt64 id
});




}
/// @nodoc
class _$PushScreenViewCopyWithImpl<$Res>
    implements $PushScreenViewCopyWith<$Res> {
  _$PushScreenViewCopyWithImpl(this._self, this._then);

  final PushScreenView _self;
  final $Res Function(PushScreenView) _then;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? id = null,}) {
  return _then(_self.copyWith(
id: null == id ? _self.id : id // ignore: cast_nullable_to_non_nullable
as PlatformInt64,
  ));
}

}


/// Adds pattern-matching-related methods to [PushScreenView].
extension PushScreenViewPatterns on PushScreenView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( PushScreenView_Terminal value)?  terminal,TResult Function( PushScreenView_Inbox value)?  inbox,TResult Function( PushScreenView_Decision value)?  decision,required TResult orElse(),}){
final _that = this;
switch (_that) {
case PushScreenView_Terminal() when terminal != null:
return terminal(_that);case PushScreenView_Inbox() when inbox != null:
return inbox(_that);case PushScreenView_Decision() when decision != null:
return decision(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( PushScreenView_Terminal value)  terminal,required TResult Function( PushScreenView_Inbox value)  inbox,required TResult Function( PushScreenView_Decision value)  decision,}){
final _that = this;
switch (_that) {
case PushScreenView_Terminal():
return terminal(_that);case PushScreenView_Inbox():
return inbox(_that);case PushScreenView_Decision():
return decision(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( PushScreenView_Terminal value)?  terminal,TResult? Function( PushScreenView_Inbox value)?  inbox,TResult? Function( PushScreenView_Decision value)?  decision,}){
final _that = this;
switch (_that) {
case PushScreenView_Terminal() when terminal != null:
return terminal(_that);case PushScreenView_Inbox() when inbox != null:
return inbox(_that);case PushScreenView_Decision() when decision != null:
return decision(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( int id)?  terminal,TResult Function( PlatformInt64 id)?  inbox,TResult Function( PlatformInt64 id)?  decision,required TResult orElse(),}) {final _that = this;
switch (_that) {
case PushScreenView_Terminal() when terminal != null:
return terminal(_that.id);case PushScreenView_Inbox() when inbox != null:
return inbox(_that.id);case PushScreenView_Decision() when decision != null:
return decision(_that.id);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( int id)  terminal,required TResult Function( PlatformInt64 id)  inbox,required TResult Function( PlatformInt64 id)  decision,}) {final _that = this;
switch (_that) {
case PushScreenView_Terminal():
return terminal(_that.id);case PushScreenView_Inbox():
return inbox(_that.id);case PushScreenView_Decision():
return decision(_that.id);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( int id)?  terminal,TResult? Function( PlatformInt64 id)?  inbox,TResult? Function( PlatformInt64 id)?  decision,}) {final _that = this;
switch (_that) {
case PushScreenView_Terminal() when terminal != null:
return terminal(_that.id);case PushScreenView_Inbox() when inbox != null:
return inbox(_that.id);case PushScreenView_Decision() when decision != null:
return decision(_that.id);case _:
  return null;

}
}

}

/// @nodoc


class PushScreenView_Terminal extends PushScreenView {
  const PushScreenView_Terminal({required this.id}): super._();


/// Terminal identifier.
@override final  int id;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PushScreenView_TerminalCopyWith<PushScreenView_Terminal> get copyWith => _$PushScreenView_TerminalCopyWithImpl<PushScreenView_Terminal>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PushScreenView_Terminal&&(identical(other.id, id) || other.id == id));
}


@override
int get hashCode {
    return Object.hash(runtimeType,id);
}

@override
String toString() {
    return 'PushScreenView.terminal(id: $id)';
}


}

/// @nodoc
abstract mixin class $PushScreenView_TerminalCopyWith<$Res> implements $PushScreenViewCopyWith<$Res> {
  factory $PushScreenView_TerminalCopyWith(PushScreenView_Terminal value, $Res Function(PushScreenView_Terminal) _then) = _$PushScreenView_TerminalCopyWithImpl;
@override @useResult
$Res call({
 int id
});




}
/// @nodoc
class _$PushScreenView_TerminalCopyWithImpl<$Res>
    implements $PushScreenView_TerminalCopyWith<$Res> {
  _$PushScreenView_TerminalCopyWithImpl(this._self, this._then);

  final PushScreenView_Terminal _self;
  final $Res Function(PushScreenView_Terminal) _then;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? id = null,}) {
  return _then(PushScreenView_Terminal(
id: null == id ? _self.id : id // ignore: cast_nullable_to_non_nullable
as int,
  ));
}


}

/// @nodoc


class PushScreenView_Inbox extends PushScreenView {
  const PushScreenView_Inbox({required this.id}): super._();


/// Inbox item identifier.
@override final  PlatformInt64 id;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PushScreenView_InboxCopyWith<PushScreenView_Inbox> get copyWith => _$PushScreenView_InboxCopyWithImpl<PushScreenView_Inbox>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PushScreenView_Inbox&&(identical(other.id, id) || other.id == id));
}


@override
int get hashCode {
    return Object.hash(runtimeType,id);
}

@override
String toString() {
    return 'PushScreenView.inbox(id: $id)';
}


}

/// @nodoc
abstract mixin class $PushScreenView_InboxCopyWith<$Res> implements $PushScreenViewCopyWith<$Res> {
  factory $PushScreenView_InboxCopyWith(PushScreenView_Inbox value, $Res Function(PushScreenView_Inbox) _then) = _$PushScreenView_InboxCopyWithImpl;
@override @useResult
$Res call({
 PlatformInt64 id
});




}
/// @nodoc
class _$PushScreenView_InboxCopyWithImpl<$Res>
    implements $PushScreenView_InboxCopyWith<$Res> {
  _$PushScreenView_InboxCopyWithImpl(this._self, this._then);

  final PushScreenView_Inbox _self;
  final $Res Function(PushScreenView_Inbox) _then;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? id = null,}) {
  return _then(PushScreenView_Inbox(
id: null == id ? _self.id : id // ignore: cast_nullable_to_non_nullable
as PlatformInt64,
  ));
}


}

/// @nodoc


class PushScreenView_Decision extends PushScreenView {
  const PushScreenView_Decision({required this.id}): super._();


/// Decision identifier.
@override final  PlatformInt64 id;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PushScreenView_DecisionCopyWith<PushScreenView_Decision> get copyWith => _$PushScreenView_DecisionCopyWithImpl<PushScreenView_Decision>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PushScreenView_Decision&&(identical(other.id, id) || other.id == id));
}


@override
int get hashCode {
    return Object.hash(runtimeType,id);
}

@override
String toString() {
    return 'PushScreenView.decision(id: $id)';
}


}

/// @nodoc
abstract mixin class $PushScreenView_DecisionCopyWith<$Res> implements $PushScreenViewCopyWith<$Res> {
  factory $PushScreenView_DecisionCopyWith(PushScreenView_Decision value, $Res Function(PushScreenView_Decision) _then) = _$PushScreenView_DecisionCopyWithImpl;
@override @useResult
$Res call({
 PlatformInt64 id
});




}
/// @nodoc
class _$PushScreenView_DecisionCopyWithImpl<$Res>
    implements $PushScreenView_DecisionCopyWith<$Res> {
  _$PushScreenView_DecisionCopyWithImpl(this._self, this._then);

  final PushScreenView_Decision _self;
  final $Res Function(PushScreenView_Decision) _then;

/// Create a copy of PushScreenView
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? id = null,}) {
  return _then(PushScreenView_Decision(
id: null == id ? _self.id : id // ignore: cast_nullable_to_non_nullable
as PlatformInt64,
  ));
}


}

// dart format on
