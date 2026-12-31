# FinTrack Desktop

An offline money tracker for students and people on their first income. It answers one question as you go: **how much can I still spend today?** Built with Electron and TypeScript; your data stays on your computer. It grew out of my [FinTrack web app](https://github.com/AnandPandey/Fin--Track).

## Why use it
- **Two-second entry:** press **Ctrl+Shift+E** (Cmd+Shift+E on macOS) anywhere and type `250 chai`, `+15000 stipend` or `90 auto yesterday`. The category is picked for you, using your own past entries first.
- **Safe to spend each day:** what is left this month, after bills still to come, divided by the days left. Also shown on the tray icon.
- **Budget alerts:** a system notification when a budget passes 80% and 100%.
- **Reminders:** a daily nudge (9 pm by default) if you have not logged anything, and a heads-up the day before a bill is due. Click the daily one to open quick add. FinTrack has to be running, in the window or the tray.
- **Monthly bills:** rent, fees and subscriptions are recorded on their day, including days the app was closed.

Also: charts, date filter, your own categories, CSV import and export, light and dark mode, and an option to start when you sign in. No account and no internet needed.

The daily amount uses your monthly budget if you set one, and this month's recorded income if you have not.
Closing the window keeps FinTrack in the tray. Choose **Quit** from the tray menu to exit.
Importing adds rows, so importing the same file twice creates duplicates.

## Run it
Needs Node.js 22 or newer.

    npm install
    npm start

`npm test` runs the data tests. `npm run dist` builds an installer for the system you are on.

The Windows installer is not code-signed, so Windows SmartScreen may warn before it runs.

## How it is put together
| Part | Job |
|---|---|
| `src/main` | Window, tray, shortcut, file dialogs and the SQLite database (`node:sqlite`, no native module to compile) |
| `src/main/preload.ts` | The short list of actions the window is allowed to call |
| `src/renderer` | The interface, with no access to Node or the file system |

Security choices: context isolation and sandbox on, Node integration off, a content security policy, navigation blocked, every request checked for its sender and input, amounts stored as whole paise or cents, and CSV cells guarded against spreadsheet formulas.
