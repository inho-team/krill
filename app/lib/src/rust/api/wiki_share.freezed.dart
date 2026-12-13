// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint, type=warning, deprecated_member_use, deprecated_member_use_from_same_package
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'wiki_share.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// GENERATED CODE - DO NOT MODIFY BY HAND
// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$BannerState {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'BannerState()';
}


}

/// @nodoc
class $BannerStateCopyWith<$Res>  {
$BannerStateCopyWith(BannerState _, $Res Function(BannerState) __);
}


/// Adds pattern-matching-related methods to [BannerState].
extension BannerStatePatterns on BannerState {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( BannerState_None value)?  none,TResult Function( BannerState_CuratorHere value)?  curatorHere,TResult Function( BannerState_ReviewOnCurator value)?  reviewOnCurator,TResult Function( BannerState_CuratorAsleep value)?  curatorAsleep,TResult Function( BannerState_PairCurator value)?  pairCurator,required TResult orElse(),}){
final _that = this;
switch (_that) {
case BannerState_None() when none != null:
return none(_that);case BannerState_CuratorHere() when curatorHere != null:
return curatorHere(_that);case BannerState_ReviewOnCurator() when reviewOnCurator != null:
return reviewOnCurator(_that);case BannerState_CuratorAsleep() when curatorAsleep != null:
return curatorAsleep(_that);case BannerState_PairCurator() when pairCurator != null:
return pairCurator(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( BannerState_None value)  none,required TResult Function( BannerState_CuratorHere value)  curatorHere,required TResult Function( BannerState_ReviewOnCurator value)  reviewOnCurator,required TResult Function( BannerState_CuratorAsleep value)  curatorAsleep,required TResult Function( BannerState_PairCurator value)  pairCurator,}){
final _that = this;
switch (_that) {
case BannerState_None():
return none(_that);case BannerState_CuratorHere():
return curatorHere(_that);case BannerState_ReviewOnCurator():
return reviewOnCurator(_that);case BannerState_CuratorAsleep():
return curatorAsleep(_that);case BannerState_PairCurator():
return pairCurator(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( BannerState_None value)?  none,TResult? Function( BannerState_CuratorHere value)?  curatorHere,TResult? Function( BannerState_ReviewOnCurator value)?  reviewOnCurator,TResult? Function( BannerState_CuratorAsleep value)?  curatorAsleep,TResult? Function( BannerState_PairCurator value)?  pairCurator,}){
final _that = this;
switch (_that) {
case BannerState_None() when none != null:
return none(_that);case BannerState_CuratorHere() when curatorHere != null:
return curatorHere(_that);case BannerState_ReviewOnCurator() when reviewOnCurator != null:
return reviewOnCurator(_that);case BannerState_CuratorAsleep() when curatorAsleep != null:
return curatorAsleep(_that);case BannerState_PairCurator() when pairCurator != null:
return pairCurator(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  none,TResult Function( PlatformInt64 batch)?  curatorHere,TResult Function( String curatorName,  PlatformInt64 asOfHours,  String? machineId)?  reviewOnCurator,TResult Function( String curatorName)?  curatorAsleep,TResult Function( String curatorName)?  pairCurator,required TResult orElse(),}) {final _that = this;
switch (_that) {
case BannerState_None() when none != null:
return none();case BannerState_CuratorHere() when curatorHere != null:
return curatorHere(_that.batch);case BannerState_ReviewOnCurator() when reviewOnCurator != null:
return reviewOnCurator(_that.curatorName,_that.asOfHours,_that.machineId);case BannerState_CuratorAsleep() when curatorAsleep != null:
return curatorAsleep(_that.curatorName);case BannerState_PairCurator() when pairCurator != null:
return pairCurator(_that.curatorName);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  none,required TResult Function( PlatformInt64 batch)  curatorHere,required TResult Function( String curatorName,  PlatformInt64 asOfHours,  String? machineId)  reviewOnCurator,required TResult Function( String curatorName)  curatorAsleep,required TResult Function( String curatorName)  pairCurator,}) {final _that = this;
switch (_that) {
case BannerState_None():
return none();case BannerState_CuratorHere():
return curatorHere(_that.batch);case BannerState_ReviewOnCurator():
return reviewOnCurator(_that.curatorName,_that.asOfHours,_that.machineId);case BannerState_CuratorAsleep():
return curatorAsleep(_that.curatorName);case BannerState_PairCurator():
return pairCurator(_that.curatorName);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  none,TResult? Function( PlatformInt64 batch)?  curatorHere,TResult? Function( String curatorName,  PlatformInt64 asOfHours,  String? machineId)?  reviewOnCurator,TResult? Function( String curatorName)?  curatorAsleep,TResult? Function( String curatorName)?  pairCurator,}) {final _that = this;
switch (_that) {
case BannerState_None() when none != null:
return none();case BannerState_CuratorHere() when curatorHere != null:
return curatorHere(_that.batch);case BannerState_ReviewOnCurator() when reviewOnCurator != null:
return reviewOnCurator(_that.curatorName,_that.asOfHours,_that.machineId);case BannerState_CuratorAsleep() when curatorAsleep != null:
return curatorAsleep(_that.curatorName);case BannerState_PairCurator() when pairCurator != null:
return pairCurator(_that.curatorName);case _:
  return null;

}
}

}

/// @nodoc


class BannerState_None extends BannerState {
  const BannerState_None(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState_None);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'BannerState.none()';
}


}




/// @nodoc


class BannerState_CuratorHere extends BannerState {
  const BannerState_CuratorHere({required this.batch}): super._();


/// Batch ID on the current daemon.
 final  PlatformInt64 batch;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$BannerState_CuratorHereCopyWith<BannerState_CuratorHere> get copyWith => _$BannerState_CuratorHereCopyWithImpl<BannerState_CuratorHere>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState_CuratorHere&&(identical(other.batch, batch) || other.batch == batch));
}


@override
int get hashCode {
    return Object.hash(runtimeType,batch);
}

@override
String toString() {
    return 'BannerState.curatorHere(batch: $batch)';
}


}

/// @nodoc
abstract mixin class $BannerState_CuratorHereCopyWith<$Res> implements $BannerStateCopyWith<$Res> {
  factory $BannerState_CuratorHereCopyWith(BannerState_CuratorHere value, $Res Function(BannerState_CuratorHere) _then) = _$BannerState_CuratorHereCopyWithImpl;
@useResult
$Res call({
 PlatformInt64 batch
});




}
/// @nodoc
class _$BannerState_CuratorHereCopyWithImpl<$Res>
    implements $BannerState_CuratorHereCopyWith<$Res> {
  _$BannerState_CuratorHereCopyWithImpl(this._self, this._then);

  final BannerState_CuratorHere _self;
  final $Res Function(BannerState_CuratorHere) _then;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? batch = null,}) {
  return _then(BannerState_CuratorHere(
batch: null == batch ? _self.batch : batch // ignore: cast_nullable_to_non_nullable
as PlatformInt64,
  ));
}


}

/// @nodoc


class BannerState_ReviewOnCurator extends BannerState {
  const BannerState_ReviewOnCurator({required this.curatorName, required this.asOfHours, this.machineId}): super._();


/// Published host name.
 final  String curatorName;
/// Age of the observed batch in whole hours.
 final  PlatformInt64 asOfHours;
/// Machine registry ID to use for the review.
 final  String? machineId;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$BannerState_ReviewOnCuratorCopyWith<BannerState_ReviewOnCurator> get copyWith => _$BannerState_ReviewOnCuratorCopyWithImpl<BannerState_ReviewOnCurator>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState_ReviewOnCurator&&(identical(other.curatorName, curatorName) || other.curatorName == curatorName)&&(identical(other.asOfHours, asOfHours) || other.asOfHours == asOfHours)&&(identical(other.machineId, machineId) || other.machineId == machineId));
}


@override
int get hashCode {
    return Object.hash(runtimeType,curatorName,asOfHours,machineId);
}

@override
String toString() {
    return 'BannerState.reviewOnCurator(curatorName: $curatorName, asOfHours: $asOfHours, machineId: $machineId)';
}


}

/// @nodoc
abstract mixin class $BannerState_ReviewOnCuratorCopyWith<$Res> implements $BannerStateCopyWith<$Res> {
  factory $BannerState_ReviewOnCuratorCopyWith(BannerState_ReviewOnCurator value, $Res Function(BannerState_ReviewOnCurator) _then) = _$BannerState_ReviewOnCuratorCopyWithImpl;
@useResult
$Res call({
 String curatorName, PlatformInt64 asOfHours, String? machineId
});




}
/// @nodoc
class _$BannerState_ReviewOnCuratorCopyWithImpl<$Res>
    implements $BannerState_ReviewOnCuratorCopyWith<$Res> {
  _$BannerState_ReviewOnCuratorCopyWithImpl(this._self, this._then);

  final BannerState_ReviewOnCurator _self;
  final $Res Function(BannerState_ReviewOnCurator) _then;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? curatorName = null,Object? asOfHours = null,Object? machineId = freezed,}) {
  return _then(BannerState_ReviewOnCurator(
curatorName: null == curatorName ? _self.curatorName : curatorName // ignore: cast_nullable_to_non_nullable
as String,asOfHours: null == asOfHours ? _self.asOfHours : asOfHours // ignore: cast_nullable_to_non_nullable
as PlatformInt64,machineId: freezed == machineId ? _self.machineId : machineId // ignore: cast_nullable_to_non_nullable
as String?,
  ));
}


}

/// @nodoc


class BannerState_CuratorAsleep extends BannerState {
  const BannerState_CuratorAsleep({required this.curatorName}): super._();


/// Published host name.
 final  String curatorName;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$BannerState_CuratorAsleepCopyWith<BannerState_CuratorAsleep> get copyWith => _$BannerState_CuratorAsleepCopyWithImpl<BannerState_CuratorAsleep>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState_CuratorAsleep&&(identical(other.curatorName, curatorName) || other.curatorName == curatorName));
}


@override
int get hashCode {
    return Object.hash(runtimeType,curatorName);
}

@override
String toString() {
    return 'BannerState.curatorAsleep(curatorName: $curatorName)';
}


}

/// @nodoc
abstract mixin class $BannerState_CuratorAsleepCopyWith<$Res> implements $BannerStateCopyWith<$Res> {
  factory $BannerState_CuratorAsleepCopyWith(BannerState_CuratorAsleep value, $Res Function(BannerState_CuratorAsleep) _then) = _$BannerState_CuratorAsleepCopyWithImpl;
@useResult
$Res call({
 String curatorName
});




}
/// @nodoc
class _$BannerState_CuratorAsleepCopyWithImpl<$Res>
    implements $BannerState_CuratorAsleepCopyWith<$Res> {
  _$BannerState_CuratorAsleepCopyWithImpl(this._self, this._then);

  final BannerState_CuratorAsleep _self;
  final $Res Function(BannerState_CuratorAsleep) _then;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? curatorName = null,}) {
  return _then(BannerState_CuratorAsleep(
curatorName: null == curatorName ? _self.curatorName : curatorName // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class BannerState_PairCurator extends BannerState {
  const BannerState_PairCurator({required this.curatorName}): super._();


/// Published host name.
 final  String curatorName;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$BannerState_PairCuratorCopyWith<BannerState_PairCurator> get copyWith => _$BannerState_PairCuratorCopyWithImpl<BannerState_PairCurator>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is BannerState_PairCurator&&(identical(other.curatorName, curatorName) || other.curatorName == curatorName));
}


@override
int get hashCode {
    return Object.hash(runtimeType,curatorName);
}

@override
String toString() {
    return 'BannerState.pairCurator(curatorName: $curatorName)';
}


}

/// @nodoc
abstract mixin class $BannerState_PairCuratorCopyWith<$Res> implements $BannerStateCopyWith<$Res> {
  factory $BannerState_PairCuratorCopyWith(BannerState_PairCurator value, $Res Function(BannerState_PairCurator) _then) = _$BannerState_PairCuratorCopyWithImpl;
@useResult
$Res call({
 String curatorName
});




}
/// @nodoc
class _$BannerState_PairCuratorCopyWithImpl<$Res>
    implements $BannerState_PairCuratorCopyWith<$Res> {
  _$BannerState_PairCuratorCopyWithImpl(this._self, this._then);

  final BannerState_PairCurator _self;
  final $Res Function(BannerState_PairCurator) _then;

/// Create a copy of BannerState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? curatorName = null,}) {
  return _then(BannerState_PairCurator(
curatorName: null == curatorName ? _self.curatorName : curatorName // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
