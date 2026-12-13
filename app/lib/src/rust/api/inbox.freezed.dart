// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'inbox.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$DecisionAnswerInput {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionAnswerInput);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'DecisionAnswerInput()';
}


}

/// @nodoc
class $DecisionAnswerInputCopyWith<$Res>  {
$DecisionAnswerInputCopyWith(DecisionAnswerInput _, $Res Function(DecisionAnswerInput) __);
}


/// Adds pattern-matching-related methods to [DecisionAnswerInput].
extension DecisionAnswerInputPatterns on DecisionAnswerInput {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( DecisionAnswerInput_Recommended value)?  recommended,TResult Function( DecisionAnswerInput_RecommendedItems value)?  recommendedItems,TResult Function( DecisionAnswerInput_Picks value)?  picks,required TResult orElse(),}){
final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended() when recommended != null:
return recommended(_that);case DecisionAnswerInput_RecommendedItems() when recommendedItems != null:
return recommendedItems(_that);case DecisionAnswerInput_Picks() when picks != null:
return picks(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( DecisionAnswerInput_Recommended value)  recommended,required TResult Function( DecisionAnswerInput_RecommendedItems value)  recommendedItems,required TResult Function( DecisionAnswerInput_Picks value)  picks,}){
final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended():
return recommended(_that);case DecisionAnswerInput_RecommendedItems():
return recommendedItems(_that);case DecisionAnswerInput_Picks():
return picks(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( DecisionAnswerInput_Recommended value)?  recommended,TResult? Function( DecisionAnswerInput_RecommendedItems value)?  recommendedItems,TResult? Function( DecisionAnswerInput_Picks value)?  picks,}){
final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended() when recommended != null:
return recommended(_that);case DecisionAnswerInput_RecommendedItems() when recommendedItems != null:
return recommendedItems(_that);case DecisionAnswerInput_Picks() when picks != null:
return picks(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  recommended,TResult Function( Uint32List items)?  recommendedItems,TResult Function( List<DecisionPickView> picks)?  picks,required TResult orElse(),}) {final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended() when recommended != null:
return recommended();case DecisionAnswerInput_RecommendedItems() when recommendedItems != null:
return recommendedItems(_that.items);case DecisionAnswerInput_Picks() when picks != null:
return picks(_that.picks);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  recommended,required TResult Function( Uint32List items)  recommendedItems,required TResult Function( List<DecisionPickView> picks)  picks,}) {final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended():
return recommended();case DecisionAnswerInput_RecommendedItems():
return recommendedItems(_that.items);case DecisionAnswerInput_Picks():
return picks(_that.picks);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  recommended,TResult? Function( Uint32List items)?  recommendedItems,TResult? Function( List<DecisionPickView> picks)?  picks,}) {final _that = this;
switch (_that) {
case DecisionAnswerInput_Recommended() when recommended != null:
return recommended();case DecisionAnswerInput_RecommendedItems() when recommendedItems != null:
return recommendedItems(_that.items);case DecisionAnswerInput_Picks() when picks != null:
return picks(_that.picks);case _:
  return null;

}
}

}

/// @nodoc


class DecisionAnswerInput_Recommended extends DecisionAnswerInput {
  const DecisionAnswerInput_Recommended(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionAnswerInput_Recommended);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'DecisionAnswerInput.recommended()';
}


}




/// @nodoc


class DecisionAnswerInput_RecommendedItems extends DecisionAnswerInput {
  const DecisionAnswerInput_RecommendedItems({required this.items}): super._();


/// One-based item numbers.
 final  Uint32List items;

/// Create a copy of DecisionAnswerInput
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$DecisionAnswerInput_RecommendedItemsCopyWith<DecisionAnswerInput_RecommendedItems> get copyWith => _$DecisionAnswerInput_RecommendedItemsCopyWithImpl<DecisionAnswerInput_RecommendedItems>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionAnswerInput_RecommendedItems&&const DeepCollectionEquality().equals(other.items, items));
}


@override
int get hashCode {
    return Object.hash(runtimeType,const DeepCollectionEquality().hash(items));
}

@override
String toString() {
    return 'DecisionAnswerInput.recommendedItems(items: $items)';
}


}

/// @nodoc
abstract mixin class $DecisionAnswerInput_RecommendedItemsCopyWith<$Res> implements $DecisionAnswerInputCopyWith<$Res> {
  factory $DecisionAnswerInput_RecommendedItemsCopyWith(DecisionAnswerInput_RecommendedItems value, $Res Function(DecisionAnswerInput_RecommendedItems) _then) = _$DecisionAnswerInput_RecommendedItemsCopyWithImpl;
@useResult
$Res call({
 Uint32List items
});




}
/// @nodoc
class _$DecisionAnswerInput_RecommendedItemsCopyWithImpl<$Res>
    implements $DecisionAnswerInput_RecommendedItemsCopyWith<$Res> {
  _$DecisionAnswerInput_RecommendedItemsCopyWithImpl(this._self, this._then);

  final DecisionAnswerInput_RecommendedItems _self;
  final $Res Function(DecisionAnswerInput_RecommendedItems) _then;

/// Create a copy of DecisionAnswerInput
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? items = null,}) {
  return _then(DecisionAnswerInput_RecommendedItems(
items: null == items ? _self.items : items // ignore: cast_nullable_to_non_nullable
as Uint32List,
  ));
}


}

/// @nodoc


class DecisionAnswerInput_Picks extends DecisionAnswerInput {
  const DecisionAnswerInput_Picks({required  List<DecisionPickView> picks}): _picks = picks,super._();


/// The user's answers.
 final  List<DecisionPickView> _picks;
/// The user's answers.
 List<DecisionPickView> get picks {
  if (_picks is EqualUnmodifiableListView) return _picks;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableListView(_picks);
}


/// Create a copy of DecisionAnswerInput
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$DecisionAnswerInput_PicksCopyWith<DecisionAnswerInput_Picks> get copyWith => _$DecisionAnswerInput_PicksCopyWithImpl<DecisionAnswerInput_Picks>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionAnswerInput_Picks&&const DeepCollectionEquality().equals(other.picks, _picks));
}


@override
int get hashCode {
    return Object.hash(runtimeType,const DeepCollectionEquality().hash(_picks));
}

@override
String toString() {
    return 'DecisionAnswerInput.picks(picks: $picks)';
}


}

/// @nodoc
abstract mixin class $DecisionAnswerInput_PicksCopyWith<$Res> implements $DecisionAnswerInputCopyWith<$Res> {
  factory $DecisionAnswerInput_PicksCopyWith(DecisionAnswerInput_Picks value, $Res Function(DecisionAnswerInput_Picks) _then) = _$DecisionAnswerInput_PicksCopyWithImpl;
@useResult
$Res call({
 List<DecisionPickView> picks
});




}
/// @nodoc
class _$DecisionAnswerInput_PicksCopyWithImpl<$Res>
    implements $DecisionAnswerInput_PicksCopyWith<$Res> {
  _$DecisionAnswerInput_PicksCopyWithImpl(this._self, this._then);

  final DecisionAnswerInput_Picks _self;
  final $Res Function(DecisionAnswerInput_Picks) _then;

/// Create a copy of DecisionAnswerInput
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? picks = null,}) {
  return _then(DecisionAnswerInput_Picks(
picks: null == picks ? _self._picks : picks // ignore: cast_nullable_to_non_nullable
as List<DecisionPickView>,
  ));
}


}

/// @nodoc
mixin _$DecisionPickView {

/// One-based item number.
 int get item;
/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$DecisionPickViewCopyWith<DecisionPickView> get copyWith => _$DecisionPickViewCopyWithImpl<DecisionPickView>(this as DecisionPickView, _$identity);



@override
bool operator ==(Object other) {
  final _this = this as DecisionPickView;
  return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionPickView&&(identical(other.item, _this.item) || other.item == _this.item));
}


@override
int get hashCode {
  final _this = this as DecisionPickView;
  return Object.hash(runtimeType,_this.item);
}

@override
String toString() {
  final _this = this as DecisionPickView;
  return 'DecisionPickView(item: ${_this.item})';
}


}

/// @nodoc
abstract mixin class $DecisionPickViewCopyWith<$Res>  {
  factory $DecisionPickViewCopyWith(DecisionPickView value, $Res Function(DecisionPickView) _then) = _$DecisionPickViewCopyWithImpl;
@useResult
$Res call({
 int item
});




}
/// @nodoc
class _$DecisionPickViewCopyWithImpl<$Res>
    implements $DecisionPickViewCopyWith<$Res> {
  _$DecisionPickViewCopyWithImpl(this._self, this._then);

  final DecisionPickView _self;
  final $Res Function(DecisionPickView) _then;

/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? item = null,}) {
  return _then(_self.copyWith(
item: null == item ? _self.item : item // ignore: cast_nullable_to_non_nullable
as int,
  ));
}

}


/// Adds pattern-matching-related methods to [DecisionPickView].
extension DecisionPickViewPatterns on DecisionPickView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( DecisionPickView_Choice value)?  choice,TResult Function( DecisionPickView_Text value)?  text,required TResult orElse(),}){
final _that = this;
switch (_that) {
case DecisionPickView_Choice() when choice != null:
return choice(_that);case DecisionPickView_Text() when text != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( DecisionPickView_Choice value)  choice,required TResult Function( DecisionPickView_Text value)  text,}){
final _that = this;
switch (_that) {
case DecisionPickView_Choice():
return choice(_that);case DecisionPickView_Text():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( DecisionPickView_Choice value)?  choice,TResult? Function( DecisionPickView_Text value)?  text,}){
final _that = this;
switch (_that) {
case DecisionPickView_Choice() when choice != null:
return choice(_that);case DecisionPickView_Text() when text != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( int item,  String key)?  choice,TResult Function( int item,  String text)?  text,required TResult orElse(),}) {final _that = this;
switch (_that) {
case DecisionPickView_Choice() when choice != null:
return choice(_that.item,_that.key);case DecisionPickView_Text() when text != null:
return text(_that.item,_that.text);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( int item,  String key)  choice,required TResult Function( int item,  String text)  text,}) {final _that = this;
switch (_that) {
case DecisionPickView_Choice():
return choice(_that.item,_that.key);case DecisionPickView_Text():
return text(_that.item,_that.text);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( int item,  String key)?  choice,TResult? Function( int item,  String text)?  text,}) {final _that = this;
switch (_that) {
case DecisionPickView_Choice() when choice != null:
return choice(_that.item,_that.key);case DecisionPickView_Text() when text != null:
return text(_that.item,_that.text);case _:
  return null;

}
}

}

/// @nodoc


class DecisionPickView_Choice extends DecisionPickView {
  const DecisionPickView_Choice({required this.item, required this.key}): super._();


/// One-based item number.
@override final  int item;
/// Selected option key.
 final  String key;

/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$DecisionPickView_ChoiceCopyWith<DecisionPickView_Choice> get copyWith => _$DecisionPickView_ChoiceCopyWithImpl<DecisionPickView_Choice>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionPickView_Choice&&(identical(other.item, item) || other.item == item)&&(identical(other.key, key) || other.key == key));
}


@override
int get hashCode {
    return Object.hash(runtimeType,item,key);
}

@override
String toString() {
    return 'DecisionPickView.choice(item: $item, key: $key)';
}


}

/// @nodoc
abstract mixin class $DecisionPickView_ChoiceCopyWith<$Res> implements $DecisionPickViewCopyWith<$Res> {
  factory $DecisionPickView_ChoiceCopyWith(DecisionPickView_Choice value, $Res Function(DecisionPickView_Choice) _then) = _$DecisionPickView_ChoiceCopyWithImpl;
@override @useResult
$Res call({
 int item, String key
});




}
/// @nodoc
class _$DecisionPickView_ChoiceCopyWithImpl<$Res>
    implements $DecisionPickView_ChoiceCopyWith<$Res> {
  _$DecisionPickView_ChoiceCopyWithImpl(this._self, this._then);

  final DecisionPickView_Choice _self;
  final $Res Function(DecisionPickView_Choice) _then;

/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? item = null,Object? key = null,}) {
  return _then(DecisionPickView_Choice(
item: null == item ? _self.item : item // ignore: cast_nullable_to_non_nullable
as int,key: null == key ? _self.key : key // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class DecisionPickView_Text extends DecisionPickView {
  const DecisionPickView_Text({required this.item, required this.text}): super._();


/// One-based item number.
@override final  int item;
/// The user's answer.
 final  String text;

/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$DecisionPickView_TextCopyWith<DecisionPickView_Text> get copyWith => _$DecisionPickView_TextCopyWithImpl<DecisionPickView_Text>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is DecisionPickView_Text&&(identical(other.item, item) || other.item == item)&&(identical(other.text, text) || other.text == text));
}


@override
int get hashCode {
    return Object.hash(runtimeType,item,text);
}

@override
String toString() {
    return 'DecisionPickView.text(item: $item, text: $text)';
}


}

/// @nodoc
abstract mixin class $DecisionPickView_TextCopyWith<$Res> implements $DecisionPickViewCopyWith<$Res> {
  factory $DecisionPickView_TextCopyWith(DecisionPickView_Text value, $Res Function(DecisionPickView_Text) _then) = _$DecisionPickView_TextCopyWithImpl;
@override @useResult
$Res call({
 int item, String text
});




}
/// @nodoc
class _$DecisionPickView_TextCopyWithImpl<$Res>
    implements $DecisionPickView_TextCopyWith<$Res> {
  _$DecisionPickView_TextCopyWithImpl(this._self, this._then);

  final DecisionPickView_Text _self;
  final $Res Function(DecisionPickView_Text) _then;

/// Create a copy of DecisionPickView
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? item = null,Object? text = null,}) {
  return _then(DecisionPickView_Text(
item: null == item ? _self.item : item // ignore: cast_nullable_to_non_nullable
as int,text: null == text ? _self.text : text // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
