# Connect Google Calendar to Pitter

On the Mac that runs the Pitter server, you can connect the primary calendar of one Google account. Once connected, devices paired with this server can also see that calendar and edit its events. Check your registered devices before you connect.

## First connection

1. In the [Google Cloud console](https://console.cloud.google.com/), choose the project to use and enable the Google Calendar API.
2. In Google Auth Platform, set up the app's consent screen and audience. If you are testing an external app, add the account you will connect as a test user.
3. Create a [desktop app OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app) and download its JSON file. A web application client or a service account key file does not work. Do not commit the JSON file to a repository or send it to anyone.
4. In Pitter on the Mac, choose **Tickets → Schedule → Google Calendar → Connect Google account**. Select the downloaded file and approve access in your default browser. Finish the approval within 3 minutes, in a browser on the Mac that runs the app.
5. Go back to Pitter and check that the events in your primary calendar appear. If another device already had the schedule open, return to that window or reopen the screen.

Of the [Google Calendar scopes](https://developers.google.com/workspace/calendar/api/auth), Pitter requests `calendar.events.owned`, which reads and writes events on calendars you own. It only reads from and saves to the primary calendar. The installed app encrypts the connection details with Electron's safeStorage. In a development build you must reconnect after closing the app. In a development environment, set `PITTER_GOOGLE_CLIENT_FILE` to the path of the desktop client JSON to skip choosing the file.

## Manage events

- Choose **+ Google**, or select **Google primary calendar** as the save location in the new event editor. The title, notes, date, time and repeat rule are saved to Google. For an all-day event, leave both the start and end time empty.
- Events changed in Google are read again every minute while the calendar screen is open and you are not editing. Changing the month or focusing the window again fetches them right away. You can also use **Google Calendar → Refresh**.
- For repeating Google events, only the selected occurrence is edited or deleted. Edit events with guests, events that span several days, locked events and special event types in Google.
- An event that was changed elsewhere first is not overwritten. If you see a conflict notice, cancel the edit, check the latest version and edit again. If the internet connection dropped, refresh to see whether the change was saved before you try again.
- Events, tickets, tags, reminders and AI schedules saved in Pitter are not sent to Google automatically. Google events do not start Pitter AI tasks either.

## Disconnect

On the Mac, choose **Google Calendar → Disconnect** to delete the connection details Pitter saved. The original events in Google and Pitter's own events stay. To also revoke the access you granted, remove the app under [Google Account connections](https://myaccount.google.com/connections).
