# Send notifications to the phone app

Pitter on your computer sends notifications directly to Apple (APNs) and Google (FCM). There is no other server in between, so you have to issue the sending keys yourself and keep them on the computer. You only need the ones for the phones you use.

Do not send the keys to anyone or commit them to a repository. Anyone who has a key can send notifications to this app.

## Where to put the keys

Create a `push-keys` folder inside the data folder of the computer that runs Pitter. On macOS this is `~/Library/Application Support/Pitter/push-keys`.

| File | Contents |
| --- | --- |
| `AuthKey_<key ID>.p8` | The file from Apple, as is. Do not rename it |
| `apple-team.txt` | One line with the 10-character ID of the Apple team that signed the app |
| `firebase.json` | The Firebase service account key. Rename the file you downloaded |

The next notification uses them. You do not need to restart the server.

## iPhone and iPad

1. In [Keys on Apple Developer](https://developer.apple.com/account/resources/authkeys/list), create a new key and turn on **Apple Push Notifications service (APNs)**. Select both the Sandbox and Production environments.
2. Download the `.p8` file. You can only download it once, so create a new key if you lose it.
3. Put the file in `push-keys` and write the team ID in `apple-team.txt` in the same folder. The team ID is under Membership details in your developer account.

The team that signed the app and the team that created the key must be the same.

## Android

1. In the [Firebase console](https://console.firebase.google.com/), create a project and add an Android app with the package name `dev.pitter.mobile`.
2. Download `google-services.json`, put it in `apps/mobile` in the repository, then rebuild and install the app. An app built without this file cannot receive notifications.
3. Under **Service accounts** in the project settings, create a new private key and save it as `push-keys/firebase.json`.

## Turn it on and check

On the phone, turn on **More → Settings → Notifications** and choose **Send a test notification**. Which events to announce and the quiet hours are shared with the computer's settings. If a notification could not be sent, the reason is in the Pitter log on the computer.

## What Apple and Google can see

The title and body of a notification pass through both companies' servers and appear on the lock screen. So Pitter sends only the kind of notification, the bot name and the internal ID of the screen the app should open. It does not send conversation titles, questions, commands, file names or site addresses.
