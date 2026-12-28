# BuildrCalls

A desktop app from BuildrLab that records the calls you can't sit through, then turns them into a transcript, a summary and a to-do list you can search and ask questions about. For Mac and Windows.

![A recorded call with its write-up beside the video](docs/recording.png)

## What it does

- **Knows your calls.** Add them by hand, paste an invitation, import an `.ics` file, or connect a Google or Outlook calendar. Calls can repeat.
- **Joins and records by itself.** It opens each call a few minutes early and records on time, with the window hidden if you like. Calls that open inside BuildrCalls are recorded one window at a time, so two can overlap and nothing else on your screen is captured.
- **Handles things going wrong.** It keeps the computer awake for a call that is due, carries on if a call runs over, stops when the call goes quiet, and rescues the recording if the app or computer is cut off.
- **Writes the transcript on your computer.** Nothing is uploaded, and there is nothing else to install. You download one speech model from Settings.
- **Writes it up with Claude, if you want.** Summary, main points, to-do list and chapters, each linked to the moment in the video. Ask questions about one call or all of them.
- **Keeps the slides.** Each new slide is saved as a picture you can click to jump to that moment.
- **Finds anything.** Search every word said in every call, turn on captions, bookmark moments, keep notes, and save copies as Markdown, text or subtitles.
- **Tidies up.** If you ask it to, it moves old videos to the bin and keeps their transcripts, write-ups and slides.

## Install

Get the file for your computer from [the latest release](https://github.com/buildrlab/buildrcalls/releases/latest).

| Computer | File |
| --- | --- |
| Mac with Apple silicon (M1 or newer) | the `.dmg` with `arm64` in its name |
| Mac with an Intel processor | the `.dmg` without `arm64` |
| Windows 10 or newer | the `.zip` |

It needs macOS 13 or newer. The downloads are not signed with a paid Apple or Microsoft certificate, so the first launch takes one extra step:

- **Mac:** drag BuildrCalls to Applications and open it. When macOS says it cannot check the app, open System Settings, Privacy & Security, scroll down and choose **Open Anyway**.
- **Windows:** unzip the whole folder and open `BuildrCalls.exe`. If Windows shows a blue warning, choose **More info**, then **Run anyway**.

### Or run it from the code

You need [Node.js 22](https://nodejs.org/) and Git.

```sh
git clone https://github.com/buildrlab/buildrcalls.git
cd buildrcalls
npm install
npm start
```

## Set it up

The app shows these steps when they apply, with instructions beside each box.

1. **Press Test a call** in Settings, under Recording. It records a pretend call for four seconds and tells you whether the picture and sound work. Then add your first call.
2. **Turn on transcripts** in Settings by downloading the speech model once (672 MB). It understands English and 24 other European languages.
3. **Add a Claude API key** in Settings if you want write-ups and answers. It is paid for by use. An hour's call usually costs 5 to 20 cents.
4. **Connect a calendar** in Settings, using the private address your calendar gives you.
5. **On a Mac,** allow Screen & System Audio Recording only if you record calls in the Zoom, Meet or Teams apps.

To keep recordings in Google Drive, choose a folder inside Google Drive for desktop in Settings.

## Two ways to record

| | Open it in BuildrCalls | Record my main screen |
| --- | --- | --- |
| Suggested for | WebinarJam, YouTube, StreamYard and most web pages | Zoom, Google Meet, Teams, Webex and GoTo |
| What is recorded | That call's window and sound only | Everything on the main screen, and the computer's sound |
| While you work | Runs hidden behind other apps | You need to leave the call on screen |
| More than one at once | Yes | No |

## What to know first

- The computer must be on, awake and signed in, with BuildrCalls running. A closed laptop lid usually puts it to sleep.
- A host may have to let you in, and a page may need you to sign in, tick a box or prove you are a person. BuildrCalls does not get around any of that. Open the call early if it might.
- Call services change their pages. Try a new one before you depend on it.
- Get permission from the host, and from the people on the call where the law asks for it, before you record.
- Transcripts and write-ups contain mistakes. Check anything important against the video.

## Privacy

Recordings, transcripts, write-ups and your calendar stay on your computer, in the folder you choose. There is no account and no tracking. The app connects only to:

- the calls you add, and the calendars you connect
- Hugging Face, once, to download the speech model
- Anthropic, if you add a Claude API key. It receives the transcript, your notes, and the call's name and date, never the video or sound
- GitHub, to see if there is a newer version. You can turn this off

The Claude key is encrypted with the computer's own secure storage. Join links and private calendar addresses are kept in the app's data folder without encryption, like your browser's bookmarks, so don't share that folder.

## Working on the code

```sh
npm test          # quick checks
npm run test:e2e  # drives the real app: overlapping calls, playback, write-ups, crash recovery
npm run dist:mac  # or dist:win, on that kind of computer
```

| Folder | What is in it |
| --- | --- |
| `src/main` | Schedule, call windows, recording files, transcripts, Claude, calendars |
| `src/recorder` | The hidden page that captures one call |
| `src/renderer` | What you see. Plain JavaScript with no build step |
| `test` | Quick checks in `unit`, the running app in `e2e` |

Pull requests go into `dev`. GitHub builds and starts the real Mac and Windows apps on each one. To release, set the version in `package.json`, merge to `main` and push a matching tag such as `v1.0.0`.

## Credits

Speech recognition uses [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (CC BY 4.0), converted for and run by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache 2.0).
