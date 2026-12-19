# Garmin Watch (USB)

Imports resting heart rate, steps, stress, VO2 max and workouts from a Garmin
watch's own FIT files. No Garmin account or cloud is involved. Tested with a
vívoactive 4; other Garmin watches that connect over USB as a portable (MTP)
device store the same files.

## How it works

1. On the **Goals** page, choose the user and press **Sync Garmin Data**. The
   button opens a `yow-garmin:` link, which runs `sync_watch.ps1` once.
2. The script finds the watch over USB and copies new files from
   `GARMIN\Monitor`, `Metrics`, `Activity` and `Sleep` into the watch inbox.
   It never changes anything on the watch, and it exits when done: nothing
   runs in the background.
3. The server (`YOW_WATCH_INBOX`) works out which watch it was from the serial
   number in its files, and imports. The page shows the result and reloads.

Whose data it is comes from the watch, not from who pressed the button:

- The first sync links an unlinked watch to the user who pressed it.
- A watch linked to another user is refused, and nothing is imported for the
  user who pressed.
- Only files of linked watches are ever imported. **Unlink** on the owner's
  Goals page releases a watch, and its next sync links it again.

Imports are idempotent: today's monitoring file grows all day and is simply
imported again. The inbox is also the archive: the watch deletes its own files
after a few weeks, while the inbox keeps them, so the database can be rebuilt
from it. Watch data is not part of household backups.

## Setup (Windows, local Docker)

The local compose file already mounts `docker/local-windows/watch-inbox`. Then,
once, in PowerShell from the repository root:

```powershell
.\connectors\Garmin\install_sync_button.ps1
```

This registers the `yow-garmin:` link for your Windows account (no admin
rights). The first time the button is pressed, the browser asks to open it;
tick "always allow" to skip the question next time. Remove the link with
`install_sync_button.ps1 -Remove`. The script can also be run by hand,
`.\connectors\Garmin\sync_watch.ps1`, which copies files but links nothing.
It logs to `watch-inbox\sync.log` and writes its result to
`watch-inbox\sync-status.json`.

## Notes

- Days follow the watch's clock. A watch that has not synced with a phone for a
  long time may still be on an old time zone.
- Steps and resting heart rate for a day are the watch's own totals; the
  current day's steps are left out of averages until the day is over.
- Sleep files are copied but not imported yet: the vívoactive 4's sleep stages
  do not decode reliably.
