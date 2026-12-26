#!/bin/bash
# Re-signs the outer app with a stricter signing requirement: sign-outer.sh <app path> <identity hash> <timestamp argument>
# The keychain remembers the requirement of the app that created an item. Older releases have no PitterKeyGeneration,
# so they cannot silently open the items this app creates. Run it after everything inside is signed and before notarizing.
set -euo pipefail
app=${1:?app path required}
identity=${2:?identity hash required}
stamp=${3:?timestamp argument required}
here=$(cd "$(dirname "$0")/.." && pwd)
need=$(/usr/libexec/PlistBuddy -c 'Print :PitterKeyGeneration' "$app/Contents/Info.plist")
[[ "$need" =~ ^[0-9]+$ ]] || { echo 'PitterKeyGeneration must be a number' >&2; exit 1; }
# Extends the default requirement (identifier and team). Running it again does not add the condition twice.
now=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^\(# \)\{0,1\}designated => //p')
[[ "$now" == *'certificate leaf[subject.OU]'* ]] || { echo 'the signing requirement does not check the team' >&2; exit 1; }
[[ "$now" == *PitterKeyGeneration* ]] || now="$now and info[PitterKeyGeneration] >= \"$need\""
codesign --force "$stamp" --options runtime --entitlements "$here/build/entitlements.mac.plist" \
  --sign "$identity" -r="designated => $now" "$app"
