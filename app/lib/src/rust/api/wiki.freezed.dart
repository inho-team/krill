// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'wiki.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$WikiAddInput {

/// Display name of the source.
 String get name;
/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WikiAddInputCopyWith<WikiAddInput> get copyWith => _$WikiAddInputCopyWithImpl<WikiAddInput>(this as WikiAddInput, _$identity);



@override
bool operator ==(Object other) {
  final _this = this as WikiAddInput;
  return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiAddInput&&(identical(other.name, _this.name) || other.name == _this.name));
}


@override
int get hashCode {
  final _this = this as WikiAddInput;
  return Object.hash(runtimeType,_this.name);
}

@override
String toString() {
  final _this = this as WikiAddInput;
  return 'WikiAddInput(name: ${_this.name})';
}


}

/// @nodoc
abstract mixin class $WikiAddInputCopyWith<$Res>  {
  factory $WikiAddInputCopyWith(WikiAddInput value, $Res Function(WikiAddInput) _then) = _$WikiAddInputCopyWithImpl;
@useResult
$Res call({
 String name
});




}
/// @nodoc
class _$WikiAddInputCopyWithImpl<$Res>
    implements $WikiAddInputCopyWith<$Res> {
  _$WikiAddInputCopyWithImpl(this._self, this._then);

  final WikiAddInput _self;
  final $Res Function(WikiAddInput) _then;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? name = null,}) {
  return _then(_self.copyWith(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,
  ));
}

}


/// Adds pattern-matching-related methods to [WikiAddInput].
extension WikiAddInputPatterns on WikiAddInput {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( WikiAddInput_File value)?  file,TResult Function( WikiAddInput_Url value)?  url,TResult Function( WikiAddInput_Text value)?  text,required TResult orElse(),}){
final _that = this;
switch (_that) {
case WikiAddInput_File() when file != null:
return file(_that);case WikiAddInput_Url() when url != null:
return url(_that);case WikiAddInput_Text() when text != null:
return text(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( WikiAddInput_File value)  file,required TResult Function( WikiAddInput_Url value)  url,required TResult Function( WikiAddInput_Text value)  text,}){
final _that = this;
switch (_that) {
case WikiAddInput_File():
return file(_that);case WikiAddInput_Url():
return url(_that);case WikiAddInput_Text():
return text(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( WikiAddInput_File value)?  file,TResult? Function( WikiAddInput_Url value)?  url,TResult? Function( WikiAddInput_Text value)?  text,}){
final _that = this;
switch (_that) {
case WikiAddInput_File() when file != null:
return file(_that);case WikiAddInput_Url() when url != null:
return url(_that);case WikiAddInput_Text() when text != null:
return text(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( String name,  Uint8List content)?  file,TResult Function( String name,  String url)?  url,TResult Function( String name,  String text)?  text,required TResult orElse(),}) {final _that = this;
switch (_that) {
case WikiAddInput_File() when file != null:
return file(_that.name,_that.content);case WikiAddInput_Url() when url != null:
return url(_that.name,_that.url);case WikiAddInput_Text() when text != null:
return text(_that.name,_that.text);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( String name,  Uint8List content)  file,required TResult Function( String name,  String url)  url,required TResult Function( String name,  String text)  text,}) {final _that = this;
switch (_that) {
case WikiAddInput_File():
return file(_that.name,_that.content);case WikiAddInput_Url():
return url(_that.name,_that.url);case WikiAddInput_Text():
return text(_that.name,_that.text);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( String name,  Uint8List content)?  file,TResult? Function( String name,  String url)?  url,TResult? Function( String name,  String text)?  text,}) {final _that = this;
switch (_that) {
case WikiAddInput_File() when file != null:
return file(_that.name,_that.content);case WikiAddInput_Url() when url != null:
return url(_that.name,_that.url);case WikiAddInput_Text() when text != null:
return text(_that.name,_that.text);case _:
  return null;

}
}

}

/// @nodoc


class WikiAddInput_File extends WikiAddInput {
  const WikiAddInput_File({required this.name, required this.content}): super._();


/// Display name of the source.
@override final  String name;
/// File contents.
 final  Uint8List content;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WikiAddInput_FileCopyWith<WikiAddInput_File> get copyWith => _$WikiAddInput_FileCopyWithImpl<WikiAddInput_File>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiAddInput_File&&(identical(other.name, name) || other.name == name)&&const DeepCollectionEquality().equals(other.content, content));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name,const DeepCollectionEquality().hash(content));
}

@override
String toString() {
    return 'WikiAddInput.file(name: $name, content: $content)';
}


}

/// @nodoc
abstract mixin class $WikiAddInput_FileCopyWith<$Res> implements $WikiAddInputCopyWith<$Res> {
  factory $WikiAddInput_FileCopyWith(WikiAddInput_File value, $Res Function(WikiAddInput_File) _then) = _$WikiAddInput_FileCopyWithImpl;
@override @useResult
$Res call({
 String name, Uint8List content
});




}
/// @nodoc
class _$WikiAddInput_FileCopyWithImpl<$Res>
    implements $WikiAddInput_FileCopyWith<$Res> {
  _$WikiAddInput_FileCopyWithImpl(this._self, this._then);

  final WikiAddInput_File _self;
  final $Res Function(WikiAddInput_File) _then;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? name = null,Object? content = null,}) {
  return _then(WikiAddInput_File(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,content: null == content ? _self.content : content // ignore: cast_nullable_to_non_nullable
as Uint8List,
  ));
}


}

/// @nodoc


class WikiAddInput_Url extends WikiAddInput {
  const WikiAddInput_Url({required this.name, required this.url}): super._();


/// Display name of the source.
@override final  String name;
/// Address to fetch.
 final  String url;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WikiAddInput_UrlCopyWith<WikiAddInput_Url> get copyWith => _$WikiAddInput_UrlCopyWithImpl<WikiAddInput_Url>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiAddInput_Url&&(identical(other.name, name) || other.name == name)&&(identical(other.url, url) || other.url == url));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name,url);
}

@override
String toString() {
    return 'WikiAddInput.url(name: $name, url: $url)';
}


}

/// @nodoc
abstract mixin class $WikiAddInput_UrlCopyWith<$Res> implements $WikiAddInputCopyWith<$Res> {
  factory $WikiAddInput_UrlCopyWith(WikiAddInput_Url value, $Res Function(WikiAddInput_Url) _then) = _$WikiAddInput_UrlCopyWithImpl;
@override @useResult
$Res call({
 String name, String url
});




}
/// @nodoc
class _$WikiAddInput_UrlCopyWithImpl<$Res>
    implements $WikiAddInput_UrlCopyWith<$Res> {
  _$WikiAddInput_UrlCopyWithImpl(this._self, this._then);

  final WikiAddInput_Url _self;
  final $Res Function(WikiAddInput_Url) _then;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? name = null,Object? url = null,}) {
  return _then(WikiAddInput_Url(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,url: null == url ? _self.url : url // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class WikiAddInput_Text extends WikiAddInput {
  const WikiAddInput_Text({required this.name, required this.text}): super._();


/// Display name of the source.
@override final  String name;
/// The text.
 final  String text;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$WikiAddInput_TextCopyWith<WikiAddInput_Text> get copyWith => _$WikiAddInput_TextCopyWithImpl<WikiAddInput_Text>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is WikiAddInput_Text&&(identical(other.name, name) || other.name == name)&&(identical(other.text, text) || other.text == text));
}


@override
int get hashCode {
    return Object.hash(runtimeType,name,text);
}

@override
String toString() {
    return 'WikiAddInput.text(name: $name, text: $text)';
}


}

/// @nodoc
abstract mixin class $WikiAddInput_TextCopyWith<$Res> implements $WikiAddInputCopyWith<$Res> {
  factory $WikiAddInput_TextCopyWith(WikiAddInput_Text value, $Res Function(WikiAddInput_Text) _then) = _$WikiAddInput_TextCopyWithImpl;
@override @useResult
$Res call({
 String name, String text
});




}
/// @nodoc
class _$WikiAddInput_TextCopyWithImpl<$Res>
    implements $WikiAddInput_TextCopyWith<$Res> {
  _$WikiAddInput_TextCopyWithImpl(this._self, this._then);

  final WikiAddInput_Text _self;
  final $Res Function(WikiAddInput_Text) _then;

/// Create a copy of WikiAddInput
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? name = null,Object? text = null,}) {
  return _then(WikiAddInput_Text(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,text: null == text ? _self.text : text // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
