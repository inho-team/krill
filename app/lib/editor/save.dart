sealed class SaveResult {
  const SaveResult();
}

class Saved extends SaveResult {
  const Saved(this.hash);
  final String hash;
}

class SaveConflict extends SaveResult {
  const SaveConflict(this.diskText, this.diskHash);
  final String diskText;
  final String? diskHash;
}

class SaveFailed extends SaveResult {
  const SaveFailed(this.code);
  final String code;
}
