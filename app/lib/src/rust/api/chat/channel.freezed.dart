// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'channel.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$ChatUpdateView {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatUpdateView);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'ChatUpdateView()';
}


}

/// @nodoc
class $ChatUpdateViewCopyWith<$Res>  {
$ChatUpdateViewCopyWith(ChatUpdateView _, $Res Function(ChatUpdateView) __);
}


/// Adds pattern-matching-related methods to [ChatUpdateView].
extension ChatUpdateViewPatterns on ChatUpdateView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( ChatUpdateView_Entry value)?  entry,TResult Function( ChatUpdateView_Reset value)?  reset,TResult Function( ChatUpdateView_CaughtUp value)?  caughtUp,TResult Function( ChatUpdateView_Skipped value)?  skipped,required TResult orElse(),}){
final _that = this;
switch (_that) {
case ChatUpdateView_Entry() when entry != null:
return entry(_that);case ChatUpdateView_Reset() when reset != null:
return reset(_that);case ChatUpdateView_CaughtUp() when caughtUp != null:
return caughtUp(_that);case ChatUpdateView_Skipped() when skipped != null:
return skipped(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( ChatUpdateView_Entry value)  entry,required TResult Function( ChatUpdateView_Reset value)  reset,required TResult Function( ChatUpdateView_CaughtUp value)  caughtUp,required TResult Function( ChatUpdateView_Skipped value)  skipped,}){
final _that = this;
switch (_that) {
case ChatUpdateView_Entry():
return entry(_that);case ChatUpdateView_Reset():
return reset(_that);case ChatUpdateView_CaughtUp():
return caughtUp(_that);case ChatUpdateView_Skipped():
return skipped(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( ChatUpdateView_Entry value)?  entry,TResult? Function( ChatUpdateView_Reset value)?  reset,TResult? Function( ChatUpdateView_CaughtUp value)?  caughtUp,TResult? Function( ChatUpdateView_Skipped value)?  skipped,}){
final _that = this;
switch (_that) {
case ChatUpdateView_Entry() when entry != null:
return entry(_that);case ChatUpdateView_Reset() when reset != null:
return reset(_that);case ChatUpdateView_CaughtUp() when caughtUp != null:
return caughtUp(_that);case ChatUpdateView_Skipped() when skipped != null:
return skipped(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( ChatRowView field0)?  entry,TResult Function()?  reset,TResult Function()?  caughtUp,TResult Function( String reason)?  skipped,required TResult orElse(),}) {final _that = this;
switch (_that) {
case ChatUpdateView_Entry() when entry != null:
return entry(_that.field0);case ChatUpdateView_Reset() when reset != null:
return reset();case ChatUpdateView_CaughtUp() when caughtUp != null:
return caughtUp();case ChatUpdateView_Skipped() when skipped != null:
return skipped(_that.reason);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( ChatRowView field0)  entry,required TResult Function()  reset,required TResult Function()  caughtUp,required TResult Function( String reason)  skipped,}) {final _that = this;
switch (_that) {
case ChatUpdateView_Entry():
return entry(_that.field0);case ChatUpdateView_Reset():
return reset();case ChatUpdateView_CaughtUp():
return caughtUp();case ChatUpdateView_Skipped():
return skipped(_that.reason);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( ChatRowView field0)?  entry,TResult? Function()?  reset,TResult? Function()?  caughtUp,TResult? Function( String reason)?  skipped,}) {final _that = this;
switch (_that) {
case ChatUpdateView_Entry() when entry != null:
return entry(_that.field0);case ChatUpdateView_Reset() when reset != null:
return reset();case ChatUpdateView_CaughtUp() when caughtUp != null:
return caughtUp();case ChatUpdateView_Skipped() when skipped != null:
return skipped(_that.reason);case _:
  return null;

}
}

}

/// @nodoc


class ChatUpdateView_Entry extends ChatUpdateView {
  const ChatUpdateView_Entry(this.field0): super._();


 final  ChatRowView field0;

/// Create a copy of ChatUpdateView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatUpdateView_EntryCopyWith<ChatUpdateView_Entry> get copyWith => _$ChatUpdateView_EntryCopyWithImpl<ChatUpdateView_Entry>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatUpdateView_Entry&&(identical(other.field0, field0) || other.field0 == field0));
}


@override
int get hashCode {
    return Object.hash(runtimeType,field0);
}

@override
String toString() {
    return 'ChatUpdateView.entry(field0: $field0)';
}


}

/// @nodoc
abstract mixin class $ChatUpdateView_EntryCopyWith<$Res> implements $ChatUpdateViewCopyWith<$Res> {
  factory $ChatUpdateView_EntryCopyWith(ChatUpdateView_Entry value, $Res Function(ChatUpdateView_Entry) _then) = _$ChatUpdateView_EntryCopyWithImpl;
@useResult
$Res call({
 ChatRowView field0
});




}
/// @nodoc
class _$ChatUpdateView_EntryCopyWithImpl<$Res>
    implements $ChatUpdateView_EntryCopyWith<$Res> {
  _$ChatUpdateView_EntryCopyWithImpl(this._self, this._then);

  final ChatUpdateView_Entry _self;
  final $Res Function(ChatUpdateView_Entry) _then;

/// Create a copy of ChatUpdateView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? field0 = null,}) {
  return _then(ChatUpdateView_Entry(
null == field0 ? _self.field0 : field0 // ignore: cast_nullable_to_non_nullable
as ChatRowView,
  ));
}


}

/// @nodoc


class ChatUpdateView_Reset extends ChatUpdateView {
  const ChatUpdateView_Reset(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatUpdateView_Reset);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'ChatUpdateView.reset()';
}


}




/// @nodoc


class ChatUpdateView_CaughtUp extends ChatUpdateView {
  const ChatUpdateView_CaughtUp(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatUpdateView_CaughtUp);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'ChatUpdateView.caughtUp()';
}


}




/// @nodoc


class ChatUpdateView_Skipped extends ChatUpdateView {
  const ChatUpdateView_Skipped({required this.reason}): super._();


/// Why the line was unreadable (`decode:` or `range:` text).
 final  String reason;

/// Create a copy of ChatUpdateView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatUpdateView_SkippedCopyWith<ChatUpdateView_Skipped> get copyWith => _$ChatUpdateView_SkippedCopyWithImpl<ChatUpdateView_Skipped>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatUpdateView_Skipped&&(identical(other.reason, reason) || other.reason == reason));
}


@override
int get hashCode {
    return Object.hash(runtimeType,reason);
}

@override
String toString() {
    return 'ChatUpdateView.skipped(reason: $reason)';
}


}

/// @nodoc
abstract mixin class $ChatUpdateView_SkippedCopyWith<$Res> implements $ChatUpdateViewCopyWith<$Res> {
  factory $ChatUpdateView_SkippedCopyWith(ChatUpdateView_Skipped value, $Res Function(ChatUpdateView_Skipped) _then) = _$ChatUpdateView_SkippedCopyWithImpl;
@useResult
$Res call({
 String reason
});




}
/// @nodoc
class _$ChatUpdateView_SkippedCopyWithImpl<$Res>
    implements $ChatUpdateView_SkippedCopyWith<$Res> {
  _$ChatUpdateView_SkippedCopyWithImpl(this._self, this._then);

  final ChatUpdateView_Skipped _self;
  final $Res Function(ChatUpdateView_Skipped) _then;

/// Create a copy of ChatUpdateView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? reason = null,}) {
  return _then(ChatUpdateView_Skipped(
reason: null == reason ? _self.reason : reason // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
