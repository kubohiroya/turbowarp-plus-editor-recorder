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
