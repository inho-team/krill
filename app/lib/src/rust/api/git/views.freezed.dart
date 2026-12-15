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
mixin _$GitOperationView {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'GitOperationView()';
}


}

/// @nodoc
class $GitOperationViewCopyWith<$Res>  {
$GitOperationViewCopyWith(GitOperationView _, $Res Function(GitOperationView) __);
}


/// Adds pattern-matching-related methods to [GitOperationView].
extension GitOperationViewPatterns on GitOperationView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( GitOperationView_CherryPick value)?  cherryPick,TResult Function( GitOperationView_Revert value)?  revert,TResult Function( GitOperationView_Merge value)?  merge,TResult Function( GitOperationView_Rebase value)?  rebase,TResult Function( GitOperationView_Unknown value)?  unknown,required TResult orElse(),}){
final _that = this;
switch (_that) {
case GitOperationView_CherryPick() when cherryPick != null:
return cherryPick(_that);case GitOperationView_Revert() when revert != null:
return revert(_that);case GitOperationView_Merge() when merge != null:
return merge(_that);case GitOperationView_Rebase() when rebase != null:
return rebase(_that);case GitOperationView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( GitOperationView_CherryPick value)  cherryPick,required TResult Function( GitOperationView_Revert value)  revert,required TResult Function( GitOperationView_Merge value)  merge,required TResult Function( GitOperationView_Rebase value)  rebase,required TResult Function( GitOperationView_Unknown value)  unknown,}){
final _that = this;
switch (_that) {
case GitOperationView_CherryPick():
return cherryPick(_that);case GitOperationView_Revert():
return revert(_that);case GitOperationView_Merge():
return merge(_that);case GitOperationView_Rebase():
return rebase(_that);case GitOperationView_Unknown():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( GitOperationView_CherryPick value)?  cherryPick,TResult? Function( GitOperationView_Revert value)?  revert,TResult? Function( GitOperationView_Merge value)?  merge,TResult? Function( GitOperationView_Rebase value)?  rebase,TResult? Function( GitOperationView_Unknown value)?  unknown,}){
final _that = this;
switch (_that) {
case GitOperationView_CherryPick() when cherryPick != null:
return cherryPick(_that);case GitOperationView_Revert() when revert != null:
return revert(_that);case GitOperationView_Merge() when merge != null:
return merge(_that);case GitOperationView_Rebase() when rebase != null:
return rebase(_that);case GitOperationView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  cherryPick,TResult Function()?  revert,TResult Function()?  merge,TResult Function()?  rebase,TResult Function( String kind)?  unknown,required TResult orElse(),}) {final _that = this;
switch (_that) {
case GitOperationView_CherryPick() when cherryPick != null:
return cherryPick();case GitOperationView_Revert() when revert != null:
return revert();case GitOperationView_Merge() when merge != null:
return merge();case GitOperationView_Rebase() when rebase != null:
return rebase();case GitOperationView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  cherryPick,required TResult Function()  revert,required TResult Function()  merge,required TResult Function()  rebase,required TResult Function( String kind)  unknown,}) {final _that = this;
switch (_that) {
case GitOperationView_CherryPick():
return cherryPick();case GitOperationView_Revert():
return revert();case GitOperationView_Merge():
return merge();case GitOperationView_Rebase():
return rebase();case GitOperationView_Unknown():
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  cherryPick,TResult? Function()?  revert,TResult? Function()?  merge,TResult? Function()?  rebase,TResult? Function( String kind)?  unknown,}) {final _that = this;
switch (_that) {
case GitOperationView_CherryPick() when cherryPick != null:
return cherryPick();case GitOperationView_Revert() when revert != null:
return revert();case GitOperationView_Merge() when merge != null:
return merge();case GitOperationView_Rebase() when rebase != null:
return rebase();case GitOperationView_Unknown() when unknown != null:
return unknown(_that.kind);case _:
  return null;

}
}

}

/// @nodoc


class GitOperationView_CherryPick extends GitOperationView {
  const GitOperationView_CherryPick(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView_CherryPick);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'GitOperationView.cherryPick()';
}


}




/// @nodoc


class GitOperationView_Revert extends GitOperationView {
  const GitOperationView_Revert(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView_Revert);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'GitOperationView.revert()';
}


}




/// @nodoc


class GitOperationView_Merge extends GitOperationView {
  const GitOperationView_Merge(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView_Merge);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'GitOperationView.merge()';
}


}




/// @nodoc


class GitOperationView_Rebase extends GitOperationView {
  const GitOperationView_Rebase(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView_Rebase);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'GitOperationView.rebase()';
}


}




/// @nodoc


class GitOperationView_Unknown extends GitOperationView {
  const GitOperationView_Unknown({required this.kind}): super._();


/// Raw operation name from the daemon.
 final  String kind;

/// Create a copy of GitOperationView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$GitOperationView_UnknownCopyWith<GitOperationView_Unknown> get copyWith => _$GitOperationView_UnknownCopyWithImpl<GitOperationView_Unknown>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is GitOperationView_Unknown&&(identical(other.kind, kind) || other.kind == kind));
}


@override
int get hashCode {
    return Object.hash(runtimeType,kind);
}

@override
String toString() {
    return 'GitOperationView.unknown(kind: $kind)';
}


}

/// @nodoc
abstract mixin class $GitOperationView_UnknownCopyWith<$Res> implements $GitOperationViewCopyWith<$Res> {
  factory $GitOperationView_UnknownCopyWith(GitOperationView_Unknown value, $Res Function(GitOperationView_Unknown) _then) = _$GitOperationView_UnknownCopyWithImpl;
@useResult
$Res call({
 String kind
});




}
/// @nodoc
class _$GitOperationView_UnknownCopyWithImpl<$Res>
    implements $GitOperationView_UnknownCopyWith<$Res> {
  _$GitOperationView_UnknownCopyWithImpl(this._self, this._then);

  final GitOperationView_Unknown _self;
  final $Res Function(GitOperationView_Unknown) _then;

/// Create a copy of GitOperationView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? kind = null,}) {
  return _then(GitOperationView_Unknown(
kind: null == kind ? _self.kind : kind // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc
mixin _$JobOutcomeView {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'JobOutcomeView()';
}


}

/// @nodoc
class $JobOutcomeViewCopyWith<$Res>  {
$JobOutcomeViewCopyWith(JobOutcomeView _, $Res Function(JobOutcomeView) __);
}


/// Adds pattern-matching-related methods to [JobOutcomeView].
extension JobOutcomeViewPatterns on JobOutcomeView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( JobOutcomeView_Commit value)?  commit,TResult Function( JobOutcomeView_Push value)?  push,TResult Function( JobOutcomeView_PrCreate value)?  prCreate,TResult Function( JobOutcomeView_Failed value)?  failed,TResult Function( JobOutcomeView_Unknown value)?  unknown,required TResult orElse(),}){
final _that = this;
switch (_that) {
case JobOutcomeView_Commit() when commit != null:
return commit(_that);case JobOutcomeView_Push() when push != null:
return push(_that);case JobOutcomeView_PrCreate() when prCreate != null:
return prCreate(_that);case JobOutcomeView_Failed() when failed != null:
return failed(_that);case JobOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( JobOutcomeView_Commit value)  commit,required TResult Function( JobOutcomeView_Push value)  push,required TResult Function( JobOutcomeView_PrCreate value)  prCreate,required TResult Function( JobOutcomeView_Failed value)  failed,required TResult Function( JobOutcomeView_Unknown value)  unknown,}){
final _that = this;
switch (_that) {
case JobOutcomeView_Commit():
return commit(_that);case JobOutcomeView_Push():
return push(_that);case JobOutcomeView_PrCreate():
return prCreate(_that);case JobOutcomeView_Failed():
return failed(_that);case JobOutcomeView_Unknown():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( JobOutcomeView_Commit value)?  commit,TResult? Function( JobOutcomeView_Push value)?  push,TResult? Function( JobOutcomeView_PrCreate value)?  prCreate,TResult? Function( JobOutcomeView_Failed value)?  failed,TResult? Function( JobOutcomeView_Unknown value)?  unknown,}){
final _that = this;
switch (_that) {
case JobOutcomeView_Commit() when commit != null:
return commit(_that);case JobOutcomeView_Push() when push != null:
return push(_that);case JobOutcomeView_PrCreate() when prCreate != null:
return prCreate(_that);case JobOutcomeView_Failed() when failed != null:
return failed(_that);case JobOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( JobCommitView commit,  String? warning)?  commit,TResult Function( String remote,  String branch,  String? oldId,  String newId,  bool created)?  push,TResult Function( PullRequestView pr)?  prCreate,TResult Function( String code,  String message)?  failed,TResult Function( String kind)?  unknown,required TResult orElse(),}) {final _that = this;
switch (_that) {
case JobOutcomeView_Commit() when commit != null:
return commit(_that.commit,_that.warning);case JobOutcomeView_Push() when push != null:
return push(_that.remote,_that.branch,_that.oldId,_that.newId,_that.created);case JobOutcomeView_PrCreate() when prCreate != null:
return prCreate(_that.pr);case JobOutcomeView_Failed() when failed != null:
return failed(_that.code,_that.message);case JobOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( JobCommitView commit,  String? warning)  commit,required TResult Function( String remote,  String branch,  String? oldId,  String newId,  bool created)  push,required TResult Function( PullRequestView pr)  prCreate,required TResult Function( String code,  String message)  failed,required TResult Function( String kind)  unknown,}) {final _that = this;
switch (_that) {
case JobOutcomeView_Commit():
return commit(_that.commit,_that.warning);case JobOutcomeView_Push():
return push(_that.remote,_that.branch,_that.oldId,_that.newId,_that.created);case JobOutcomeView_PrCreate():
return prCreate(_that.pr);case JobOutcomeView_Failed():
return failed(_that.code,_that.message);case JobOutcomeView_Unknown():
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( JobCommitView commit,  String? warning)?  commit,TResult? Function( String remote,  String branch,  String? oldId,  String newId,  bool created)?  push,TResult? Function( PullRequestView pr)?  prCreate,TResult? Function( String code,  String message)?  failed,TResult? Function( String kind)?  unknown,}) {final _that = this;
switch (_that) {
case JobOutcomeView_Commit() when commit != null:
return commit(_that.commit,_that.warning);case JobOutcomeView_Push() when push != null:
return push(_that.remote,_that.branch,_that.oldId,_that.newId,_that.created);case JobOutcomeView_PrCreate() when prCreate != null:
return prCreate(_that.pr);case JobOutcomeView_Failed() when failed != null:
return failed(_that.code,_that.message);case JobOutcomeView_Unknown() when unknown != null:
return unknown(_that.kind);case _:
  return null;

}
}

}

/// @nodoc


class JobOutcomeView_Commit extends JobOutcomeView {
  const JobOutcomeView_Commit({required this.commit, this.warning}): super._();


/// New commit.
 final  JobCommitView commit;
/// Git reported an error after the commit had already been recorded.
 final  String? warning;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$JobOutcomeView_CommitCopyWith<JobOutcomeView_Commit> get copyWith => _$JobOutcomeView_CommitCopyWithImpl<JobOutcomeView_Commit>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView_Commit&&(identical(other.commit, commit) || other.commit == commit)&&(identical(other.warning, warning) || other.warning == warning));
}


@override
int get hashCode {
    return Object.hash(runtimeType,commit,warning);
}

@override
String toString() {
    return 'JobOutcomeView.commit(commit: $commit, warning: $warning)';
}


}

/// @nodoc
abstract mixin class $JobOutcomeView_CommitCopyWith<$Res> implements $JobOutcomeViewCopyWith<$Res> {
  factory $JobOutcomeView_CommitCopyWith(JobOutcomeView_Commit value, $Res Function(JobOutcomeView_Commit) _then) = _$JobOutcomeView_CommitCopyWithImpl;
@useResult
$Res call({
 JobCommitView commit, String? warning
});




}
/// @nodoc
class _$JobOutcomeView_CommitCopyWithImpl<$Res>
    implements $JobOutcomeView_CommitCopyWith<$Res> {
  _$JobOutcomeView_CommitCopyWithImpl(this._self, this._then);

  final JobOutcomeView_Commit _self;
  final $Res Function(JobOutcomeView_Commit) _then;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? commit = null,Object? warning = freezed,}) {
  return _then(JobOutcomeView_Commit(
commit: null == commit ? _self.commit : commit // ignore: cast_nullable_to_non_nullable
as JobCommitView,warning: freezed == warning ? _self.warning : warning // ignore: cast_nullable_to_non_nullable
as String?,
  ));
}


}

/// @nodoc


class JobOutcomeView_Push extends JobOutcomeView {
  const JobOutcomeView_Push({required this.remote, required this.branch, this.oldId, required this.newId, required this.created}): super._();


/// Remote pushed to, or empty when missing.
 final  String remote;
/// Remote branch updated, or empty when missing.
 final  String branch;
/// Previous remote object name; none when the branch was created.
 final  String? oldId;
/// New remote object name, or empty when missing.
 final  String newId;
/// Whether the remote branch was created.
 final  bool created;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$JobOutcomeView_PushCopyWith<JobOutcomeView_Push> get copyWith => _$JobOutcomeView_PushCopyWithImpl<JobOutcomeView_Push>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView_Push&&(identical(other.remote, remote) || other.remote == remote)&&(identical(other.branch, branch) || other.branch == branch)&&(identical(other.oldId, oldId) || other.oldId == oldId)&&(identical(other.newId, newId) || other.newId == newId)&&(identical(other.created, created) || other.created == created));
}


@override
int get hashCode {
    return Object.hash(runtimeType,remote,branch,oldId,newId,created);
}

@override
String toString() {
    return 'JobOutcomeView.push(remote: $remote, branch: $branch, oldId: $oldId, newId: $newId, created: $created)';
}


}

/// @nodoc
abstract mixin class $JobOutcomeView_PushCopyWith<$Res> implements $JobOutcomeViewCopyWith<$Res> {
  factory $JobOutcomeView_PushCopyWith(JobOutcomeView_Push value, $Res Function(JobOutcomeView_Push) _then) = _$JobOutcomeView_PushCopyWithImpl;
@useResult
$Res call({
 String remote, String branch, String? oldId, String newId, bool created
});




}
/// @nodoc
class _$JobOutcomeView_PushCopyWithImpl<$Res>
    implements $JobOutcomeView_PushCopyWith<$Res> {
  _$JobOutcomeView_PushCopyWithImpl(this._self, this._then);

  final JobOutcomeView_Push _self;
  final $Res Function(JobOutcomeView_Push) _then;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? remote = null,Object? branch = null,Object? oldId = freezed,Object? newId = null,Object? created = null,}) {
  return _then(JobOutcomeView_Push(
remote: null == remote ? _self.remote : remote // ignore: cast_nullable_to_non_nullable
as String,branch: null == branch ? _self.branch : branch // ignore: cast_nullable_to_non_nullable
as String,oldId: freezed == oldId ? _self.oldId : oldId // ignore: cast_nullable_to_non_nullable
as String?,newId: null == newId ? _self.newId : newId // ignore: cast_nullable_to_non_nullable
as String,created: null == created ? _self.created : created // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}


}

/// @nodoc


class JobOutcomeView_PrCreate extends JobOutcomeView {
  const JobOutcomeView_PrCreate({required this.pr}): super._();


/// New pull request.
 final  PullRequestView pr;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$JobOutcomeView_PrCreateCopyWith<JobOutcomeView_PrCreate> get copyWith => _$JobOutcomeView_PrCreateCopyWithImpl<JobOutcomeView_PrCreate>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView_PrCreate&&(identical(other.pr, pr) || other.pr == pr));
}


@override
int get hashCode {
    return Object.hash(runtimeType,pr);
}

@override
String toString() {
    return 'JobOutcomeView.prCreate(pr: $pr)';
}


}

/// @nodoc
abstract mixin class $JobOutcomeView_PrCreateCopyWith<$Res> implements $JobOutcomeViewCopyWith<$Res> {
  factory $JobOutcomeView_PrCreateCopyWith(JobOutcomeView_PrCreate value, $Res Function(JobOutcomeView_PrCreate) _then) = _$JobOutcomeView_PrCreateCopyWithImpl;
@useResult
$Res call({
 PullRequestView pr
});




}
/// @nodoc
class _$JobOutcomeView_PrCreateCopyWithImpl<$Res>
    implements $JobOutcomeView_PrCreateCopyWith<$Res> {
  _$JobOutcomeView_PrCreateCopyWithImpl(this._self, this._then);

  final JobOutcomeView_PrCreate _self;
  final $Res Function(JobOutcomeView_PrCreate) _then;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? pr = null,}) {
  return _then(JobOutcomeView_PrCreate(
pr: null == pr ? _self.pr : pr // ignore: cast_nullable_to_non_nullable
as PullRequestView,
  ));
}


}

/// @nodoc


class JobOutcomeView_Failed extends JobOutcomeView {
  const JobOutcomeView_Failed({required this.code, required this.message}): super._();


/// Stable error code, such as `git_failed`.
 final  String code;
/// Git's or gh's reason.
 final  String message;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$JobOutcomeView_FailedCopyWith<JobOutcomeView_Failed> get copyWith => _$JobOutcomeView_FailedCopyWithImpl<JobOutcomeView_Failed>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView_Failed&&(identical(other.code, code) || other.code == code)&&(identical(other.message, message) || other.message == message));
}


@override
int get hashCode {
    return Object.hash(runtimeType,code,message);
}

@override
String toString() {
    return 'JobOutcomeView.failed(code: $code, message: $message)';
}


}

/// @nodoc
abstract mixin class $JobOutcomeView_FailedCopyWith<$Res> implements $JobOutcomeViewCopyWith<$Res> {
  factory $JobOutcomeView_FailedCopyWith(JobOutcomeView_Failed value, $Res Function(JobOutcomeView_Failed) _then) = _$JobOutcomeView_FailedCopyWithImpl;
@useResult
$Res call({
 String code, String message
});




}
/// @nodoc
class _$JobOutcomeView_FailedCopyWithImpl<$Res>
    implements $JobOutcomeView_FailedCopyWith<$Res> {
  _$JobOutcomeView_FailedCopyWithImpl(this._self, this._then);

  final JobOutcomeView_Failed _self;
  final $Res Function(JobOutcomeView_Failed) _then;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? code = null,Object? message = null,}) {
  return _then(JobOutcomeView_Failed(
code: null == code ? _self.code : code // ignore: cast_nullable_to_non_nullable
as String,message: null == message ? _self.message : message // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class JobOutcomeView_Unknown extends JobOutcomeView {
  const JobOutcomeView_Unknown({required this.kind}): super._();


/// Raw kind from the daemon, empty when absent.
 final  String kind;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$JobOutcomeView_UnknownCopyWith<JobOutcomeView_Unknown> get copyWith => _$JobOutcomeView_UnknownCopyWithImpl<JobOutcomeView_Unknown>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is JobOutcomeView_Unknown&&(identical(other.kind, kind) || other.kind == kind));
}


@override
int get hashCode {
    return Object.hash(runtimeType,kind);
}

@override
String toString() {
    return 'JobOutcomeView.unknown(kind: $kind)';
}


}

/// @nodoc
abstract mixin class $JobOutcomeView_UnknownCopyWith<$Res> implements $JobOutcomeViewCopyWith<$Res> {
  factory $JobOutcomeView_UnknownCopyWith(JobOutcomeView_Unknown value, $Res Function(JobOutcomeView_Unknown) _then) = _$JobOutcomeView_UnknownCopyWithImpl;
@useResult
$Res call({
 String kind
});




}
/// @nodoc
class _$JobOutcomeView_UnknownCopyWithImpl<$Res>
    implements $JobOutcomeView_UnknownCopyWith<$Res> {
  _$JobOutcomeView_UnknownCopyWithImpl(this._self, this._then);

  final JobOutcomeView_Unknown _self;
  final $Res Function(JobOutcomeView_Unknown) _then;

/// Create a copy of JobOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? kind = null,}) {
  return _then(JobOutcomeView_Unknown(
kind: null == kind ? _self.kind : kind // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc
mixin _$PickOutcomeView {





@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PickOutcomeView);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'PickOutcomeView()';
}


}

/// @nodoc
class $PickOutcomeViewCopyWith<$Res>  {
$PickOutcomeViewCopyWith(PickOutcomeView _, $Res Function(PickOutcomeView) __);
}


/// Adds pattern-matching-related methods to [PickOutcomeView].
extension PickOutcomeViewPatterns on PickOutcomeView {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( PickOutcomeView_Done value)?  done,TResult Function( PickOutcomeView_Conflict value)?  conflict,TResult Function( PickOutcomeView_Aborted value)?  aborted,TResult Function( PickOutcomeView_Unknown value)?  unknown,required TResult orElse(),}){
final _that = this;
switch (_that) {
case PickOutcomeView_Done() when done != null:
return done(_that);case PickOutcomeView_Conflict() when conflict != null:
return conflict(_that);case PickOutcomeView_Aborted() when aborted != null:
return aborted(_that);case PickOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( PickOutcomeView_Done value)  done,required TResult Function( PickOutcomeView_Conflict value)  conflict,required TResult Function( PickOutcomeView_Aborted value)  aborted,required TResult Function( PickOutcomeView_Unknown value)  unknown,}){
final _that = this;
switch (_that) {
case PickOutcomeView_Done():
return done(_that);case PickOutcomeView_Conflict():
return conflict(_that);case PickOutcomeView_Aborted():
return aborted(_that);case PickOutcomeView_Unknown():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( PickOutcomeView_Done value)?  done,TResult? Function( PickOutcomeView_Conflict value)?  conflict,TResult? Function( PickOutcomeView_Aborted value)?  aborted,TResult? Function( PickOutcomeView_Unknown value)?  unknown,}){
final _that = this;
switch (_that) {
case PickOutcomeView_Done() when done != null:
return done(_that);case PickOutcomeView_Conflict() when conflict != null:
return conflict(_that);case PickOutcomeView_Aborted() when aborted != null:
return aborted(_that);case PickOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function( String head)?  done,TResult Function( List<String> files,  String? current)?  conflict,TResult Function()?  aborted,TResult Function( String kind)?  unknown,required TResult orElse(),}) {final _that = this;
switch (_that) {
case PickOutcomeView_Done() when done != null:
return done(_that.head);case PickOutcomeView_Conflict() when conflict != null:
return conflict(_that.files,_that.current);case PickOutcomeView_Aborted() when aborted != null:
return aborted();case PickOutcomeView_Unknown() when unknown != null:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function( String head)  done,required TResult Function( List<String> files,  String? current)  conflict,required TResult Function()  aborted,required TResult Function( String kind)  unknown,}) {final _that = this;
switch (_that) {
case PickOutcomeView_Done():
return done(_that.head);case PickOutcomeView_Conflict():
return conflict(_that.files,_that.current);case PickOutcomeView_Aborted():
return aborted();case PickOutcomeView_Unknown():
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function( String head)?  done,TResult? Function( List<String> files,  String? current)?  conflict,TResult? Function()?  aborted,TResult? Function( String kind)?  unknown,}) {final _that = this;
switch (_that) {
case PickOutcomeView_Done() when done != null:
return done(_that.head);case PickOutcomeView_Conflict() when conflict != null:
return conflict(_that.files,_that.current);case PickOutcomeView_Aborted() when aborted != null:
return aborted();case PickOutcomeView_Unknown() when unknown != null:
return unknown(_that.kind);case _:
  return null;

}
}

}

/// @nodoc


class PickOutcomeView_Done extends PickOutcomeView {
  const PickOutcomeView_Done({required this.head}): super._();


/// Full object name of HEAD, or empty when missing.
 final  String head;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PickOutcomeView_DoneCopyWith<PickOutcomeView_Done> get copyWith => _$PickOutcomeView_DoneCopyWithImpl<PickOutcomeView_Done>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PickOutcomeView_Done&&(identical(other.head, head) || other.head == head));
}


@override
int get hashCode {
    return Object.hash(runtimeType,head);
}

@override
String toString() {
    return 'PickOutcomeView.done(head: $head)';
}


}

/// @nodoc
abstract mixin class $PickOutcomeView_DoneCopyWith<$Res> implements $PickOutcomeViewCopyWith<$Res> {
  factory $PickOutcomeView_DoneCopyWith(PickOutcomeView_Done value, $Res Function(PickOutcomeView_Done) _then) = _$PickOutcomeView_DoneCopyWithImpl;
@useResult
$Res call({
 String head
});




}
/// @nodoc
class _$PickOutcomeView_DoneCopyWithImpl<$Res>
    implements $PickOutcomeView_DoneCopyWith<$Res> {
  _$PickOutcomeView_DoneCopyWithImpl(this._self, this._then);

  final PickOutcomeView_Done _self;
  final $Res Function(PickOutcomeView_Done) _then;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? head = null,}) {
  return _then(PickOutcomeView_Done(
head: null == head ? _self.head : head // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

/// @nodoc


class PickOutcomeView_Conflict extends PickOutcomeView {
  const PickOutcomeView_Conflict({required  List<String> files, this.current}): _files = files,super._();


/// Paths with unresolved conflicts.
 final  List<String> _files;
/// Paths with unresolved conflicts.
 List<String> get files {
  if (_files is EqualUnmodifiableListView) return _files;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableListView(_files);
}

/// Commit being applied, when Git records it.
 final  String? current;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PickOutcomeView_ConflictCopyWith<PickOutcomeView_Conflict> get copyWith => _$PickOutcomeView_ConflictCopyWithImpl<PickOutcomeView_Conflict>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PickOutcomeView_Conflict&&const DeepCollectionEquality().equals(other.files, _files)&&(identical(other.current, current) || other.current == current));
}


@override
int get hashCode {
    return Object.hash(runtimeType,const DeepCollectionEquality().hash(_files),current);
}

@override
String toString() {
    return 'PickOutcomeView.conflict(files: $files, current: $current)';
}


}

/// @nodoc
abstract mixin class $PickOutcomeView_ConflictCopyWith<$Res> implements $PickOutcomeViewCopyWith<$Res> {
  factory $PickOutcomeView_ConflictCopyWith(PickOutcomeView_Conflict value, $Res Function(PickOutcomeView_Conflict) _then) = _$PickOutcomeView_ConflictCopyWithImpl;
@useResult
$Res call({
 List<String> files, String? current
});




}
/// @nodoc
class _$PickOutcomeView_ConflictCopyWithImpl<$Res>
    implements $PickOutcomeView_ConflictCopyWith<$Res> {
  _$PickOutcomeView_ConflictCopyWithImpl(this._self, this._then);

  final PickOutcomeView_Conflict _self;
  final $Res Function(PickOutcomeView_Conflict) _then;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? files = null,Object? current = freezed,}) {
  return _then(PickOutcomeView_Conflict(
files: null == files ? _self._files : files // ignore: cast_nullable_to_non_nullable
as List<String>,current: freezed == current ? _self.current : current // ignore: cast_nullable_to_non_nullable
as String?,
  ));
}


}

/// @nodoc


class PickOutcomeView_Aborted extends PickOutcomeView {
  const PickOutcomeView_Aborted(): super._();







@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PickOutcomeView_Aborted);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
    return 'PickOutcomeView.aborted()';
}


}




/// @nodoc


class PickOutcomeView_Unknown extends PickOutcomeView {
  const PickOutcomeView_Unknown({required this.kind}): super._();


/// Raw kind from the daemon, empty when absent.
 final  String kind;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$PickOutcomeView_UnknownCopyWith<PickOutcomeView_Unknown> get copyWith => _$PickOutcomeView_UnknownCopyWithImpl<PickOutcomeView_Unknown>(this, _$identity);



@override
bool operator ==(Object other) {
    return identical(this, other) || (other.runtimeType == runtimeType&&other is PickOutcomeView_Unknown&&(identical(other.kind, kind) || other.kind == kind));
}


@override
int get hashCode {
    return Object.hash(runtimeType,kind);
}

@override
String toString() {
    return 'PickOutcomeView.unknown(kind: $kind)';
}


}

/// @nodoc
abstract mixin class $PickOutcomeView_UnknownCopyWith<$Res> implements $PickOutcomeViewCopyWith<$Res> {
  factory $PickOutcomeView_UnknownCopyWith(PickOutcomeView_Unknown value, $Res Function(PickOutcomeView_Unknown) _then) = _$PickOutcomeView_UnknownCopyWithImpl;
@useResult
$Res call({
 String kind
});




}
/// @nodoc
class _$PickOutcomeView_UnknownCopyWithImpl<$Res>
    implements $PickOutcomeView_UnknownCopyWith<$Res> {
  _$PickOutcomeView_UnknownCopyWithImpl(this._self, this._then);

  final PickOutcomeView_Unknown _self;
  final $Res Function(PickOutcomeView_Unknown) _then;

/// Create a copy of PickOutcomeView
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? kind = null,}) {
  return _then(PickOutcomeView_Unknown(
kind: null == kind ? _self.kind : kind // ignore: cast_nullable_to_non_nullable
as String,
  ));
}


}

// dart format on
