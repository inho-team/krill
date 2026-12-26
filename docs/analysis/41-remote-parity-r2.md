# Remote parity R2 (extra lock and remote management) results

- Date: 2026-12-20
- Design: [remote parity design](../superpowers/specs/2026-12-20-krill-remote-parity-design.md) section 7, plan: [R2 plan](../superpowers/plans/2026-12-20-krill-remote-parity-r2.md)
- Checked on: the local Mac, Safari in the iOS 27.2 simulator (iPhone 16, iPad Air 11), the Chromium virtual authenticator. The orca in real use and Tailscale were not used.

## What was built

- **Remote management:** phones and tablets can add devices, connect and update daemons, install the command, turn screen viewing on and off, set up phone access and Cloudflare, and register and remove phones. They use the same screen code and API as the Mac window.
- **Extra lock:** unlocked with a PIN (6–12 digits) or a passkey (Face ID or fingerprint). Unlocking lasts 10 minutes on that device. The PIN is set only in phone access in the Mac window, and after 5 wrong tries it stays locked until unlocked in the Mac window. Without a PIN, remote management is off.
- **Automatic locking:** the Mac window and phones share one function that attaches the management routes, and on the phone port all of those routes sit behind the lock.
- **Confirming a disconnect:** turning off the access you are using or removing your own device asks first, and disconnects after the answer is sent.

## Confirmed on the simulator

| Item | iPhone | iPad |
| --- | --- | --- |
| Unlocking with a PIN and opening the management screen | Yes | Yes |
| Registering a passkey (simulated Face ID) | Yes. Passed server verification | Up to the prompt. iOS refused because no Touch ID is enrolled in the simulator |
| Unlocking with a passkey in a new window | Yes | Not looked at |
| Staying unlocked after cancelling the registration | Tests only | Yes |
| Confirmation window for removing your own device, cancelling | Yes | Not looked at |
| Add device window | Shown. No device was actually added | Not looked at |

The on-screen keyboard did not appear because a hardware keyboard was attached. A screen test checks that the bottom edge of the lock window is above the keyboard area.

## Found and fixed in checks and review

| Problem | Fix |
| --- | --- |
| The Face ID prompt did not appear in iOS Safari, because the old check function answered no | `getClientCapabilities` is checked too |
| The round accent color buttons in tablet settings were stretched vertically | Their size is set separately |
| A page on another origin could enter wrong PINs on purpose and lock it | The lock API accepts only allowed origins |
| Cancelling a disconnect confirmation or the lock left an error | Something the user cancelled is not shown as an error |
| If it locked while waiting for a command install, it said that the time had passed even after the install finished. The Cloudflare connection status stopped too | An `Unlock to check again` button is shown |
| The routes for adding and deleting devices were outside automatic locking and could be missed later | They were moved into the management group |
| Nothing said that a registered passkey still works after changing the PIN | It is written in the section for changing the PIN |

## Limits to know

- A real iPhone or iPad, the app added to the home screen, and real Tailscale and Cloudflare addresses were not checked. Even if passkeys do not work, everything can be managed with the PIN.
- Passkeys are registered separately for each access address.
- A registered phone can use terminals without the lock. If you lose the phone, remove that device in the Mac window.
- The Mac window has no button for deleting orca devices either. Only the API exists.
