# Stage 6-1: chat visuals and Markdown results

Design: [chat visuals and Markdown](../superpowers/specs/2026-12-20-krill-chat-visuals-design.md) · Plan: [implementation plan](../superpowers/plans/2026-12-20-krill-chat-visuals.md)

## Checking the assumptions (2026-12-20)

### Reading visuals

A test Claude chat made with krill receives a visuals folder, and the HTML and PNG written there are read over the krill connection.

| Device | Visual HTML | Image inside the visual | Earlier visual after `/clear` |
| --- | --- | --- | --- |
| Local Mac | Yes | Yes | Readable |
| Remote Mac | Yes | Yes | Readable |

The Windows host was not checked because its agents are signed out.

### `/clear` (fixed after stage 6-1)

During stage 6-1, sending `/clear` in a krill chat left it working for more than 5 minutes on the remote Mac. orca sends `/clear` as a conversation command (`agentSession.conversationCommand`), not as text (`agentSession.send`), but krill sent it as text. The two ways were compared in the same chat.

| Sent as | Local Mac | Remote Mac |
| --- | --- | --- |
| Text | The turn ends, but without `Context cleared` | Stays working, and times out after 30 seconds |
| Conversation command | Ends in about 1 second | Ends in about 1 second |

`/clear` sent from the screen now goes out as a conversation command. The session ID and the text on screen stay the same, and the agent forgets the earlier content. After clearing, both earlier and new visuals appear. If the agent is working, it says why and does not clear, and if other text follows `/clear` it is not sent. `/compact` ends normally on both devices even as text, so it was left alone.

`/clear` sent as the first message of a new chat, and `/clear` sent with the `krill` command, were neither changed nor checked.

### Frame isolation

Checked with `spikes/c8-visual-frame/server.mjs`. A page with `frame-src 'none'` in a meta tag opens a `sandbox="allow-scripts"` frame, and the frame tries to change its own address, go to a `data:` URL, use meta refresh and press a link.

| Environment | The isolated frame appears | Requests that got out |
| --- | --- | --- |
| Chromium 161 | Yes | 0 |
| WebKit (Safari 27.2) | Yes | 0 |
| Electron 45.8 | Yes | 0 |
| iOS simulator Safari | Yes | 0 |
| Android emulator Chrome 133 | Yes | 0 |

Without `frame-src`, all three requests get out in Chromium, WebKit and Electron. What blocks them is `frame-src`, not `sandbox`. In Chromium-based browsers a blocked frame turns into an error page, and in WebKit the visual stays.

## Screen bundle size

| | Raw | gzip |
| --- | --- | --- |
| Before starting | 1,071.08 kB | 298.02 kB |
| After Markdown | 1,258.60 kB | 356.33 kB |
| After adding the visual frame (merged with remote main) | 1,284.94 kB | 365.45 kB |

## Confirmed in practice (2026-12-20, development run before installing)

In a test worktree, a real Claude chat was instructed only in everyday language (`apps/web/e2e/visual.spec.ts`).

| Checked | Local Mac | Remote Mac |
| --- | --- | --- |
| Saying only "show it as a chart" makes it appear in place | Yes (see below) | Yes |
| Changing the theme, enlarging, refreshing after editing the file | Yes | Yes |
| A visual with a local image, tables, nested lists, code, bold text followed by a Korean particle | Yes | Yes |
| The same chart appears on a phone-size (390px) screen without scrolling sideways | Yes | Yes |

- On the local Mac, in two of ten chart requests Claude drew a text chart instead of a visual. In the one whose screen record remains, it answered that this was because of a user rule to get permission before creating files. The record of the other was overwritten, so the reason could not be confirmed.
- iOS simulator Safari 27.2 (402px) and Android emulator Chrome 133 (320px) were checked with a fake conversation. Sideways scrolling 0, gap at the bottom 0, movement of the line being read 0. On these two devices no real agent chat was opened and no link in a visual was pressed.
- After clicking inside a visual in the enlarged view, Esc does not work, because keys go into the isolated frame.

## Confirmed with the installed build (2026-12-20)

The app was replaced with a build merged with remote main (title bar removed, element picking fixed) and checked with new Claude chats on the screen of the installed app. The local Mac and the remote Mac gave the same results.

- Saying only "show it as a chart" makes it appear in place, and the visual marker does not remain as text.
- Visuals follow theme changes. The enlarged view opens and closes. Refreshing after editing the file shows the new content.
- Tables appear, `3~5분, 많으면 10~15분` ("3–5 minutes, 10–15 at most") has no strikethrough, and the link in `https://example.com/report에` does not include the Korean particle.
- It does not scroll sideways. Measured in a chat on the remote Mac, the gap at the bottom stays 0 when a new visual appears while at the bottom.

All four charts requested in the installed build (one on the local Mac, three on the remote Mac) appeared as visuals. An exception was added to the global rules on the local Mac: the temporary folder for chat visuals may be written without asking. Since then it was checked only once on the local Mac, so how much text charts decreased is not known yet.

## Fixed in review

A new reviewer reviewed the whole branch once. For every fix, a failing test was written first.

| Problem | After the fix |
| --- | --- |
| The tildes in `3~5분, 많으면 10~15분` became a strikethrough | Only double tildes count as strikethrough |
| `https://a.test에서` was read as an address including the Korean particle and opened another domain | Hangul attached to Latin letters or digits is left out of the link |
| If orca answered with an error for one image, the whole visual disappeared | The reason is written only in place of that image |
| When a visual cut off at the top appeared late, the text being read shifted | The first line visible up to its top edge is used as the anchor |
| The web build command used `/dev/null`, which Windows does not have | It is no longer used |

Left as is: an image with a link opens the image address. Expanding long thoughts or tool output at the bottom scrolls to the end. There is no indicator while a visual is read again, and if a refresh fails, the visual on screen changes to the reason text.
