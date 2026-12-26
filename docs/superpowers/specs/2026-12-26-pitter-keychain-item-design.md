# Moving the keychain item

- Date: 2026-12-26
- Status: approved by the user (2026-12-26) and implemented with option A. Notarization of a public build is not checked yet
- Related: "Keychain protection" in the [remaining work ledger](../plans/2026-12-24-pitter-remaining-work.md), [internal rename](2026-12-24-pitter-internal-rename-design.md)
- Basis: `origin/main` at `ac794b66`, and measurements with test programs and test items (macOS 27.2, 2026-12-26)

## Intent

Since #242, the new app does not run code from other programs as Pitter. The published v0.5.0 is still out there, though, and it opens the same keychain item. A program with a copy of v0.5.0 could read the key of passwords saved by the new app.

Move the key to an item that older releases cannot open silently, and delete the old item.

## Goals and non-goals

**Goals**

- A program that carries the signature of an older release cannot read the new item without a confirmation prompt.
- Saved logins, passwords, Google Calendar, and connection secrets still open after the update.
- The next update does not cause a prompt.
- The same steps work again if a similar problem appears later.

**Non-goals**

- Stopping programs with administrator rights, or programs that can control the screen and keyboard
- The Chromium debugging arguments accepted at launch (a separate line in the ledger)
- The Windows app. It is a remote window and has no keychain item

## Facts

The app seals four things, all through the one `cipher` in `main.ts`.

| Content | Where |
| --- | --- |
| Logins of the user's browser | `browser-login` in the data folder, one per profile |
| Saved passwords | `browser-passwords` in the data folder, one per profile |
| Google Calendar | `google-calendar.enc` |
| Connection passwords and keys | Connection secrets in `pitter.db` |

- Electron 45 `safeStorage` picks the item by the app name. Its type definitions have no setting for an access group.
- The folder and the keychain item from the time the app was called `krill` still exist. The folder may hold the same kinds of sealed files.

macOS has two keychain implementations. `safeStorage` uses the file-based one, where each item remembers the signing requirement of the apps it allows. The data protection keychain separates apps by an access group entitlement, which a provisioning profile must authorize ([TN3137](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains), [TN3125](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles)).

Measured with prompts turned off. "Old" is a test app signed with the default requirement, like v0.5.0. "New" is signed with a requirement that also checks a generation value in `Info.plist`. Both had the same version number.

| Action | Result |
| --- | --- |
| New reads an item created by old | Works |
| New and the release after it read an item created by new | Works |
| Old reads an item created by new | Refused (-25293) |
| Old overwrites the value of an item created by new | **Works** |
| New deletes an item created by old, from another path | Refused (-25244). Works for an app replaced in the same place |
| The macOS `security` command deletes the same item | Works |
| An app without an access group adds to the data protection keychain | Refused (-34018) |
| An app claims an access group without a profile | macOS kills it at launch |

## Options

| | A. Signing requirement | B. Access group |
| --- | --- | --- |
| How | Put a generation value in the signing requirement and create an item with a new name | Keep the key in the data protection keychain and do the encryption ourselves |
| Older release reads it | macOS asks. It is readable if the user allows it | Not possible |
| Older release overwrites or deletes it | Not prevented. Saved secrets do not leak but may stop opening | Prevented |
| Apple account | Nothing to do | Needs an App ID and a Developer ID profile |
| New code | One signing step and the move | Native module, encryption code, and the move |
| When it goes wrong | A prompt appears | The app does not start |
| Builds without a certificate | Same as before | Need another way to store the key |

**The user chose A.** The goal is to stop programs from reading passwords without the user knowing, and A does that with few changes.

A leaves two gaps. An older release can still cause a prompt, and it can overwrite the item. A password saved after an overwrite is sealed with the replaced key. If that has to be stopped too, go to B. The code that moves the data works for B as well.

## Behavior

### Signing

1. `Info.plist` has `PitterKeyGeneration`, starting at `2`.
2. The signing requirement of the outer app is the default one (identifier and team) plus `PitterKeyGeneration` of at least 2. The helper apps keep their own.
3. `sign-outer.sh` applies it after everything inside is signed, and before notarizing. `sign-local.sh` and `dist-mac.sh` both call it.
4. `check-signed.sh` stops the build if the requirement, the value, or the number in the app's key name do not match.

The version number is not used, because the app installed locally and a public release can have the same one.

### Moving

The new item is `Pitter 2 Safe Storage`. `app.setName` decides the name, so a packaged Mac app is called `Pitter 2` internally. Menus, notifications, and the data folder are set separately and keep the name `Pitter`.

Data sealed with the new key starts with `pitter-key-2:`. Data with the mark is opened only with the new key, and data without it only with the old keys.

Before, the app decided whether a key was right by checking that the text was JSON. Connection passwords are not JSON, so saved SSH passwords could not be opened again (since v0.5.0). The mark fixes this too.

After the server starts, the app does the following in the background.

1. Stop if no old item exists. No separate record of completion is needed.
2. Find every sealed file, including those of profiles that were not opened, and the secrets in the database.
3. Open each with an old key by starting the same app once under the old name.
4. Seal it with the new key, open it again to compare, and then replace the file.
5. When everything is done, delete `Pitter Safe Storage` and `krill Safe Storage` with the `security` command.

| What happens meanwhile | Result |
| --- | --- |
| The app quits | Moved data opens with the new key and the rest with the old one. The next launch continues |
| The user does not allow a keychain prompt | No old item is deleted. The next launch tries again |
| A file was already broken | It stays as it is. The exit code of the process with the old name tells "could not open the key" from "the data does not fit" |
| Nothing is sealed | Only the old items are deleted, so copies in the `krill` folder cannot be read either |
| The app saves or deletes a file | The file is compared with what was read right before replacing it. What the app saved is kept |

## What cannot be undone

Once the old items are deleted, these cannot open saved secrets. Other data is unaffected.

- The app rolled back to v0.5.0 or earlier
- Older backups of the data folder, and the copy in the `krill` folder

Logins and passwords have to be entered again after a rollback. The user accepted this, because keeping the old items would let older releases read the passwords in old copies.

Old items inside backups made outside the app, such as Time Machine, cannot be deleted.

## Checks

A packaged and signed app was started with an isolated data folder. The items were named `Pitter Test`, and test Electron apps signed with the same identifier played the older and the next release.

- All four kinds of data sealed by the older release were moved, including the login of an unopened profile, and the old item was gone.
- The next release (generation 3) opened all of them without a prompt, with the same content.
- The signature of the older release could not read the new item (-25293 with prompts turned off).
- The app took as long to quit as before the change.

Not checked: the signing requirement after notarization, notarization of an app that contains the official Node, and an update straight from the public v0.5.0 DMG.
