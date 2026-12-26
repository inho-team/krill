#!/bin/bash
# Checks that a signed app is set up so other programs' code cannot run as Pitter: check-signed.sh <app path>
set -euo pipefail
app=$(cd "${1:?app path required}" && pwd)
here=$(cd "$(dirname "$0")/.." && pwd)
fail() {
  echo "signature check failed: $1" >&2
  exit 1
}
info() { codesign -dv --verbose=2 "$1" 2>&1; }
team=$(info "$app" | sed -n 's/^TeamIdentifier=//p')
while IFS= read -r file; do
  [[ "$(file -b "$file")" == Mach-O* ]] || continue
  [[ "$(info "$file")" == *'(runtime)'* ]] || fail "no hardened runtime: $file"
  case $file in
    */Resources/node/node)
      # The publisher's signature must be intact, so code run with this file does not look like Pitter.
      codesign --verify --strict -R='certificate leaf[subject.OU] = "HX7739G8FX"' "$file" || fail 'the signature of Node changed'
      ;;
    *)
      [[ "$(info "$file")" == *"TeamIdentifier=$team"* ]] || fail "the team differs from the app: $file"
      [[ "$file" == */Resources/video/vengine ]] && continue
      rights=$(codesign -d --entitlements - --xml "$file" 2>/dev/null)
      [[ "$rights" != *disable-library-validation* && "$rights" != *allow-dyld-environment-variables* ]] ||
        fail "has an entitlement that allows loading other code: $file"
      ;;
  esac
done < <(find "$app/Contents" -path '*/Resources/web' -prune -o -type f \( -perm +111 -o -name '*.dylib' -o -name '*.node' \) -print)
# Without this requirement, older releases could open the keychain items of this app. The number must match keyName in the app.
want=$(sed -n "s/.*: 'Pitter \([0-9]*\)').*/\1/p" "$here/src/old-key.ts")
[[ "$want" =~ ^[0-9]+$ ]] || fail 'could not read the number in keyName'
[[ "$(/usr/libexec/PlistBuddy -c 'Print :PitterKeyGeneration' "$app/Contents/Info.plist")" == "$want" ]] ||
  fail 'PitterKeyGeneration differs from the number in keyName'
[[ "$(codesign -d -r- "$app" 2>/dev/null)" == *"info[PitterKeyGeneration] >= \"$want\""* ]] ||
  fail 'the signing requirement does not check PitterKeyGeneration'
codesign --verify --strict "$app" || fail 'the app does not satisfy its own signing requirement'
fuses=$(pnpm --dir "$here" exec electron-fuses read --app "$app")
for want in 'RunAsNode is Disabled' 'EnableNodeOptionsEnvironmentVariable is Disabled' \
  'EnableNodeCliInspectArguments is Disabled' 'EnableEmbeddedAsarIntegrityValidation is Enabled' \
  'OnlyLoadAppFromAsar is Enabled'; do
  [[ "$fuses" == *"$want"* ]] || fail "must be $want"
done
echo 'signature check passed'
