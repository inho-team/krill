// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'chat.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$ChatItemView {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatItemView);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'ChatItemView()';
}


}

/// @nodoc
class $ChatItemViewCopyWith<$Res>  {
$ChatItemViewCopyWith(ChatItemView _, $Res Function(ChatItemView) __);
}


/// Adds pattern-matching-related methods to [ChatItemView].
extension ChatItemViewPatterns on ChatItemView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( ChatItemView_Message value)?  message,TResult Function( ChatItemView_ToolCall value)?  toolCall,TResult Function( ChatItemView_ToolResult value)?  toolResult,TResult Function( ChatItemView_Unknown value)?  unknown,required TResult orElse(),}){
final _that = this;
switch (_that) {
case ChatItemView_Message() when message != null:
return message(_that);case ChatItemView_ToolCall() when toolCall != null:
return toolCall(_that);case ChatItemView_ToolResult() when toolResult != null:
return toolResult(_that);case ChatItemView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( ChatItemView_Message value)  message,required TResult Function( ChatItemView_ToolCall value)  toolCall,required TResult Function( ChatItemView_ToolResult value)  toolResult,required TResult Function( ChatItemView_Unknown value)  unknown,}){
final _that = this;
switch (_that) {
case ChatItemView_Message():
return message(_that);case ChatItemView_ToolCall():
return toolCall(_that);case ChatItemView_ToolResult():
return toolResult(_that);case ChatItemView_Unknown():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( ChatItemView_Message value)?  message,TResult? Function( ChatItemView_ToolCall value)?  toolCall,TResult? Function( ChatItemView_ToolResult value)?  toolResult,TResult? Function( ChatItemView_Unknown value)?  unknown,}){
final _that = this;
switch (_that) {
case ChatItemView_Message() when message != null:
return message(_that);case ChatItemView_ToolCall() when toolCall != null:
return toolCall(_that);case ChatItemView_ToolResult() when toolResult != null:
return toolResult(_that);case ChatItemView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( ChatRoleView role,  String text)?  message,TResult Function( String name,  String summary)?  toolCall,TResult Function( String? name,  String summary)?  toolResult,TResult Function( String kind)?  unknown,required TResult orElse(),}) {final _that = this;
switch (_that) {
case ChatItemView_Message() when message != null:
return message(_that.role,_that.text);case ChatItemView_ToolCall() when toolCall != null:
return toolCall(_that.name,_that.summary);case ChatItemView_ToolResult() when toolResult != null:
return toolResult(_that.name,_that.summary);case ChatItemView_Unknown() when unknown != null:
return unknown(_that.kind);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( ChatRoleView role,  String text)  message,required TResult Function( String name,  String summary)  toolCall,required TResult Function( String? name,  String summary)  toolResult,required TResult Function( String kind)  unknown,}) {final _that = this;
switch (_that) {
case ChatItemView_Message():
return message(_that.role,_that.text);case ChatItemView_ToolCall():
return toolCall(_that.name,_that.summary);case ChatItemView_ToolResult():
return toolResult(_that.name,_that.summary);case ChatItemView_Unknown():
return unknown(_that.kind);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( ChatRoleView role,  String text)?  message,TResult? Function( String name,  String summary)?  toolCall,TResult? Function( String? name,  String summary)?  toolResult,TResult? Function( String kind)?  unknown,}) {final _that = this;
switch (_that) {
case ChatItemView_Message() when message != null:
return message(_that.role,_that.text);case ChatItemView_ToolCall() when toolCall != null:
return toolCall(_that.name,_that.summary);case ChatItemView_ToolResult() when toolResult != null:
return toolResult(_that.name,_that.summary);case ChatItemView_Unknown() when unknown != null:
return unknown(_that.kind);case _:
  return null;

}
}

}

/// @nodoc


class ChatItemView_Message extends ChatItemView {
  const ChatItemView_Message({required this.role, required this.text}): super._();


/// Who wrote the message.
 final  ChatRoleView role;
/// Bounded message text.
 final  String text;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatItemView_MessageCopyWith<ChatItemView_Message> get copyWith => _$ChatItemView_MessageCopyWithImpl<ChatItemView_Message>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatItemView_Message&&(identical(other.role, role) || other.role == role)&&(identical(other.text, text) || other.text == text));
}


@override
int get hashCode {
    return Object.hash(runtimeType,role,text);
}

@override
String toString() {
    return 'ChatItemView.message(role: $role, text: $text)';
}


}

/// @nodoc
abstract mixin class $ChatItemView_MessageCopyWith<$Res> implements $ChatItemViewCopyWith<$Res> {
  factory $ChatItemView_MessageCopyWith(ChatItemView_Message value, $Res Function(ChatItemView_Message) _then) = _$ChatItemView_MessageCopyWithImpl;
@useResult
$Res call({
 ChatRoleView role, String text
});




}
/// @nodoc
class _$ChatItemView_MessageCopyWithImpl<$Res>
    implements $ChatItemView_MessageCopyWith<$Res> {
  _$ChatItemView_MessageCopyWithImpl(this._self, this._then);

  final ChatItemView_Message _self;
  final $Res Function(ChatItemView_Message) _then;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? role = null,Object? text = null,}) {
  return _then(ChatItemView_Message(
role: null == role ? _self.role : role // ignore: cast_nullable_to_non_nullable
as ChatRoleView,text: null == text ? _self.text : text // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class ChatItemView_ToolCall extends ChatItemView {
  const ChatItemView_ToolCall({required this.name, required this.summary}): super._();


/// Tool name reported by the agent.
 final  String name;
/// Bounded description of the call.
 final  String summary;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatItemView_ToolCallCopyWith<ChatItemView_ToolCall> get copyWith => _$ChatItemView_ToolCallCopyWithImpl<ChatItemView_ToolCall>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatItemView_ToolCall&&(identical(other.name, name) || other.name == name)&&(identical(other.summary, summary) || other.summary == summary));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name,summary);
}

@override
String toString() {
    return 'ChatItemView.toolCall(name: $name, summary: $summary)';
}


}

/// @nodoc
abstract mixin class $ChatItemView_ToolCallCopyWith<$Res> implements $ChatItemViewCopyWith<$Res> {
  factory $ChatItemView_ToolCallCopyWith(ChatItemView_ToolCall value, $Res Function(ChatItemView_ToolCall) _then) = _$ChatItemView_ToolCallCopyWithImpl;
@useResult
$Res call({
 String name, String summary
});




}
/// @nodoc
class _$ChatItemView_ToolCallCopyWithImpl<$Res>
    implements $ChatItemView_ToolCallCopyWith<$Res> {
  _$ChatItemView_ToolCallCopyWithImpl(this._self, this._then);

  final ChatItemView_ToolCall _self;
  final $Res Function(ChatItemView_ToolCall) _then;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? name = null,Object? summary = null,}) {
  return _then(ChatItemView_ToolCall(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,summary: null == summary ? _self.summary : summary // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class ChatItemView_ToolResult extends ChatItemView {
  const ChatItemView_ToolResult({this.name, required this.summary}): super._();


/// Tool name, if included in the result.
 final  String? name;
/// Bounded result text.
 final  String summary;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatItemView_ToolResultCopyWith<ChatItemView_ToolResult> get copyWith => _$ChatItemView_ToolResultCopyWithImpl<ChatItemView_ToolResult>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatItemView_ToolResult&&(identical(other.name, name) || other.name == name)&&(identical(other.summary, summary) || other.summary == summary));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name,summary);
}

@override
String toString() {
    return 'ChatItemView.toolResult(name: $name, summary: $summary)';
}


}

/// @nodoc
abstract mixin class $ChatItemView_ToolResultCopyWith<$Res> implements $ChatItemViewCopyWith<$Res> {
  factory $ChatItemView_ToolResultCopyWith(ChatItemView_ToolResult value, $Res Function(ChatItemView_ToolResult) _then) = _$ChatItemView_ToolResultCopyWithImpl;
@useResult
$Res call({
 String? name, String summary
});




}
/// @nodoc
class _$ChatItemView_ToolResultCopyWithImpl<$Res>
    implements $ChatItemView_ToolResultCopyWith<$Res> {
  _$ChatItemView_ToolResultCopyWithImpl(this._self, this._then);

  final ChatItemView_ToolResult _self;
  final $Res Function(ChatItemView_ToolResult) _then;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? name = freezed,Object? summary = null,}) {
  return _then(ChatItemView_ToolResult(
name: freezed == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String?,summary: null == summary ? _self.summary : summary // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class ChatItemView_Unknown extends ChatItemView {
  const ChatItemView_Unknown({required this.kind}): super._();


/// The `type` tag the daemon sent.
 final  String kind;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ChatItemView_UnknownCopyWith<ChatItemView_Unknown> get copyWith => _$ChatItemView_UnknownCopyWithImpl<ChatItemView_Unknown>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is ChatItemView_Unknown&&(identical(other.kind, kind) || other.kind == kind));
}


@override
int get hashCode {
    return Object.hash(runtimeType,kind);
}

@override
String toString() {
    return 'ChatItemView.unknown(kind: $kind)';
}


}

/// @nodoc
abstract mixin class $ChatItemView_UnknownCopyWith<$Res> implements $ChatItemViewCopyWith<$Res> {
  factory $ChatItemView_UnknownCopyWith(ChatItemView_Unknown value, $Res Function(ChatItemView_Unknown) _then) = _$ChatItemView_UnknownCopyWithImpl;
@useResult
$Res call({
 String kind
});




}
/// @nodoc
class _$ChatItemView_UnknownCopyWithImpl<$Res>
    implements $ChatItemView_UnknownCopyWith<$Res> {
  _$ChatItemView_UnknownCopyWithImpl(this._self, this._then);

  final ChatItemView_Unknown _self;
  final $Res Function(ChatItemView_Unknown) _then;

/// Create a copy of ChatItemView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? kind = null,}) {
  return _then(ChatItemView_Unknown(
kind: null == kind ? _self.kind : kind // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
