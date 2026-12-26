# Browser phone screen and Needs you (stage 4) results

- Date: 2026-12-20
- Design: [krill browser design](../superpowers/specs/2026-12-19-krill-browser-design.md) sections 5.2, 8 and 9, plan: [stage 4 plan](../superpowers/plans/2026-12-20-krill-browser-4-phone.md)
- Checked on: the local Mac, Electron 45.8.2, phone-size Chromium, Safari in the iOS 27.2 simulator. Test pages and a temporary user data folder were used.

## What was built

- **Screen streaming:** the page of a space is sent as JPEG to phones and other browsers. It runs only while a screen is viewing, and slow screens keep only the latest picture. The space view on the Mac also uses this instead of the picture taken every 0.5 seconds.
- **Phone control:** taking over changes the page to the size of the phone pane, with touch, scrolling, typing, paste, back and reload. Handing back returns it to 1280×800.
- **Answering on the phone:** alert windows, dropdowns, and date, time and color pickers are asked on the phone instead of appearing on the Mac.
- **One screen at a time:** if another screen is in control, you can only watch, and take over with `여기서 조작` ("Control here").
- **Needs you:** spaces that need an answer were added to the header count, the mobile Teams and Spaces screens, and phone notifications. Tapping the notification opens that space.
- **Not on the phone:** addresses, titles, screens and control of my tabs are all rejected on the remote access port.

## Confirmed

| Item | Result |
| --- | --- |
| Completion criterion: finish a handed-over sign-in on the phone and hand back | Using only the buttons on a 390×844 screen: take over → type Korean and a password → dropdown, date and confirm window → sign in → hand back. The agent's `wait` ended and it read the signed-in page |
| Dropdown in a cross-origin iframe, popup, dragging down, file field | Work. For files it says to upload from the Mac |
| The Mac while controlling from the phone | No new windows, the transparent window unchanged, sound off, no permission to write the clipboard |
| Taking over from the Mac while in control | Input from the phone no longer goes in after that |
| Removing the device | It returns to the registration screen and later requests get 401 |
| iOS Safari | Registration, opening from a notification address, taking over, touch, focus and Korean input work |

## Found and fixed in testing

| Problem | Fix |
| --- | --- |
| The first picture of a still page did not arrive about half the time | If there is no picture of the right size within 0.15 seconds, it is made to paint again (up to 5 times). After the fix it arrived in all 14 tries. The cause inside Chromium was not established |
| In iOS Safari, Korean broke into separate letters (`ㅎㅏㄴ`) | iOS rewrites the previous character without composition events. Deletions and characters are sent for whatever changed in the field. This applies to the device screen too |
| Pressing a dropdown did not ask on the phone | `Runtime.enable` is on only while controlling remotely |
| If a sign-in popup came or the Mac took over with the keyboard open, the phone buttons disappeared | When the input field disappears, the keyboard counts as closed too. Checked in Chromium and WebKit |
| When a popup closed, a page that had not opened it could be shown (since stage 3) | It returns to the page that opened the popup |
| A late reload or hand-back from the phone went in after the Mac took over | They are accepted only while the phone is in control; otherwise it answers that another screen is in control |
| If a system gesture on the phone interrupted a press, that spot was pressed | The press is cancelled |
| Reopening an unloaded page right away made the new page disappear (since stage 3) | It checks whether the page that closed late is the old one |

## Limits to know

- Android could not be checked. This Mac has no Android SDK. A real iPhone and real push delivery were not checked either.
- The iOS simulator types with the hardware keyboard, so the on-screen keyboard covering the page was not seen. Code that shrinks by the covered height is in place.
- Screen streaming while the Mac screen is locked or off was not checked.
- While controlling from the phone, if the page asks for a permission such as the camera, it is refused without a notice.
- With several pages, the site name in an alert window may differ from the page that actually asked.
- Uploading files, pinch zoom and `prompt` windows that take text do not work from the phone.
- While controlling remotely, a page has one more clue for detecting automation tools (`Runtime.enable`). Whether Google sign-in works from the phone was not checked.
