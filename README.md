# turbowarp-plus-editor-recorder

[日本語](README.ja.md)

Records only the framed part of TurboWarp Plus Editor and saves it as a video or an animated GIF.

## Use

1. Press “Record part of the screen” on the menu bar.
2. Move the red frame, or choose “Stage”, “Code” or “Whole page”. The handles also follow the arrow keys.
3. Choose the format and how it ends (the Stop button or a number of seconds), then press “Start recording”.
4. Allow sharing “This Tab” when the browser asks.
5. Look at the result and press “Save”.

- The recording stays on the computer and is not sent anywhere.
- A page cannot start a recording by itself. Every recording needs a click and the browser's permission.
- Nothing is recorded when another tab, window or screen is chosen.
- A video lasts at most 10 minutes and its longer side at most 1280 pixels. It is an MP4 where the browser can write one, otherwise a WebM.
- An animated GIF lasts at most 60 seconds, its longer side is at most 640 pixels, it has about 10 frames a second and no sound.

It needs Region Capture, which Chrome and Edge on a computer have. Other browsers do not get the button.

## Recording links

These parameters on the editor's URL open the recorder with its settings filled in. They do not start a recording.

| Parameter | Meaning |
| --- | --- |
| `record=video`, `record=gif` | Open the recorder and choose the format |
| `record_seconds=8` | End 8 seconds after the start |
| `record_from=mark`, `record_until=mark` | Record from or until a mark in the tour script |
| `record_area=left,top,width,height` | The area in CSS pixels |

On a link with a tour (`tour`, `tour_url`), the tour waits until the recording is ready and is recorded from its start to its end. Closing the recorder just plays the tour.

## Embedding

```ts
import {attachRecorder} from '@kubohiroya/turbowarp-plus-editor-recorder';

const recorder = attachRecorder({document, locale: 'en', controls: stageControls.api, vm});
recorder.dispose();
```

Attach it before the guide when both are used. They meet only through events on `document` (`tw-plus-tour-ready` and `tw-plus-tour`) and do not depend on each other.

## Recording with project chat

Names and messages inside the frame appear in both video and GIF files. Tell participants before recording. Keep invitations and admission controls in a separate window. Region Capture includes everything visible in the framed part of the tab.

Read `recorder.recording.active()` for the current state. `recorder.recording.subscribe(listener)` reports subsequent starts and stops and returns an unsubscribe function. Waiting for permission or a tour mark, or denying permission, sends no start. Stopping, failing during capture or disposing ends the notice once. Cleanup proceeds independently of message delivery.

Pass `recording: recorder.recording` to a project chat host that supports recording notices. The relay and participants receive a boolean. Media, frames and save locations stay local. Unsubscribe on disconnection and remove the chat option before reverting to an earlier release.

The browser tests open a separate invitation window, put a name and a message on stage, then decode both formats to check text and the invitation window's marker color. They use a local fixture by default. To run with an unpacked Chat UI distribution, set its directory as follows.

```sh
CHAT_UI_DIR=/path/to/turbowarp-chat-ui npm run test:browser
```

## Development

```sh
npm ci --ignore-scripts
npm run typecheck && npm test && npm run build
npm run test:browser
```

The license is MPL-2.0. GIF files are written with [gifenc](https://github.com/mattdesl/gifenc) (MIT).

## Project recording segments

Call `registerProjectRecorder(vm, offer, getLocale)` before loading extensions, then `attachRecorder({vm, document, locale, controls})` with the same VM. The first registers `twplusrecorder` and the second supplies the stage prompt, sharing indicator, stop button and local preview. Custom hosts can replace the prompt with a trusted `ProjectRecordingHost` in `project`. Manual and tour recording remain available. A project receives `BUSY` if the same document is already in use. Checking support never requests permission. Show the run view and choose **Allow stage recording** when prompted by a prepare block. Pass the registration’s `recording` port to project chat. A packaged player can register `createRecorderExtensionClass(getLocale)` without a host. Its status is `idle` and preparation returns `UNAVAILABLE`, so the project can continue.

Choose command, elapsed seconds, named marks or general symbols for recording. Symbols and events must be visible to the stage. Start, completion and failure hats retain their own results. Binding an event never starts recording.

- Return the current stage frame from `stage()`. In `confirm(request)`, show the target and `notice`. If requested, show `soundNotice` and obtain separate consent for tab audio. Call `request.approve(event, audioConfirmed)` in the user's click handler. Call `request.stop()` to decline or stop. Keep a sharing indicator and Stop button outside the frame until `request.signal` aborts. The permission and start waits each expire after 120 seconds.
- Only the host receives `preview(file, close)`. Let the user save or discard the recording. Revoke any object URLs and call `close()` when the preview closes. Projects receive only the format, width, height and duration.
- Pass the owner's event port as `events` for `bindRecording` to report started, ready and failed transitions. A mark is a trimmed name of 1–100 characters or a general symbol reference `{symbolId}`. A string matching a symbol ID remains a separate mark.
- Supply the VM to release bindings and active recordings on stop, restart, load or disposal. Dispose the handle when removing its surface.

The scene runs even when the viewer declines recording.

```ts
const recorder = handle.project;
await recorder?.prepare({
    format: 'gif', start: {on: 'mark', name: 'departure'}, end: {on: 'mark', name: 'arrival'}
}, signal);
recorder?.mark('departure');
await playScene();
recorder?.mark('arrival');
```

To roll back, dispose both handles, remove registration and reconnect without the `project` option.
