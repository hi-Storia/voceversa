<p align="center">
  <img src="../custom/assets/voceversa-mark.svg" width="136" alt="">
</p>
<h1 align="center">VoceVersa</h1>
<p align="center"><strong>Write a story. Give it a voice. Listen back and rewrite.</strong></p>
<p align="center">
  English · <a href="README.it.md">Italiano</a> &nbsp; / &nbsp;
  <a href="#try-it-in-class">Try it in class</a> · <a href="#run-locally">Run locally</a> · <a href="#architecture">Architecture</a>
</p>

VoceVersa is a writing and audio studio that runs in your browser. Use it to draft a story, create a museum audio guide, record a podcast or stage a radio play. Your script, takes and multitrack edit stay together in one project.

**English and Italian** · No account required · Editor available offline after the first visit

![The score for A Morning in the Square. Passage B has cues for footsteps on stone, tone of voice and a pause.](images/partitura.en.png)

## Do we hear the footsteps before the narrator mentions them?

> Around noon, footsteps came from the far end of the street. Many feet, heavy, all keeping the same beat. Voices fell to a murmur.

If we hear the footsteps first, we already know something is about to change. If they come later, the narrator gives us a moment to imagine them. Listening back, do we still need the word *heavy*?

VoceVersa grew out of [Hi-Storia](https://www.hi-storia.it/) workshops on cultural heritage, in collaboration with [Schola Fabra](https://www.scholafabra.com/). Students writing an audio guide decide where to draw a visitor’s attention. Sometimes a sound is enough to make someone turn around. Going back to the page after listening is part of writing.

## Try it in class

1. In **Writing**, choose **Score → Open a three-passage example**. Open passage B of *A Morning in the Square*. The score places voice directions and sound cues alongside the words.
2. In **Recording**, read the passage twice. On the second take, hold the pause after “Voices fell to a murmur” a little longer. You perform the pause yourself. Keep both takes and choose one for the mix.
3. In **Editing**, listen to the footsteps before the voice, then drag them under the sentence. Play both versions for someone who hasn’t read the script. **When did they first sense that something in the square was changing?**

| The script as you read | Voice, effects and ambience |
|:---:|:---:|
| [![Recording passage B with notes in the margin](images/registrazione.en.png)](images/registrazione.en.png) | [![Three tracks with footsteps before the voice and a bell at the end](images/montaggio.en.png)](images/montaggio.en.png) |

*The scene is fictional. The editing screenshot uses synthetic test voices.*

**Planning to work offline?** Play the library sounds you need while connected. The browser caches each sound on first use.

## What to take home

| To… | Choose under **Export** |
|---|---|
| Continue on another computer | **Project (.vove)** includes text, score, recordings, sounds and edits. Use **Open** to reopen it or an older `.hsproject.zip` archive. |
| Collect a class’s work | **Project collection (.vove)** bundles several projects. Choose which ones to add when opening it. |
| Share the finished piece | **Narration MP3** for the mix, **Voice MP3** for voice only or **WAV master**. Check the credits for the sounds you used. |
| Read on paper | **Printable narrative score** for the annotated script, or export the document alone. |

**Use the journal** to record your choices with text, images and voice notes. Turn on guided questions in Settings. When exporting a project or collection, uncheck **Include the journal** to share a copy without those details. The journal stays in your browser.

**If you open several tabs**, only one at a time can use the local library, even for different documents. Wait for the save confirmation and close the active tab. The next tab will automatically load the latest data.

**On a shared computer**, anyone using the same browser profile can reopen your work. Before leaving, export your project, check the copy and manage local data under **Your data**. Autosave stays in the browser.

## Run locally

You’ll need Git and Node.js with npm. We recommend Node.js 24 for development and testing.

```sh
git clone --recurse-submodules https://github.com/hi-Storia/voceversa.git
cd voceversa
npm ci
npm start
```

Open [localhost:8080/scrittura/](http://localhost:8080/scrittura/). If you cloned without the submodule, run `git submodule update --init` before starting.

- **Tests** — Run `npx playwright install chromium`, then `npm test`. The suite includes a simulated microphone. For audio tests a separate Node process generates Italian speech locally using [eSpeak NG](https://github.com/echogarden-project/espeak-ng-emscripten) (GPL-3.0). The app contains neither the synthesizer nor the test recordings.
- **Hosting** — `npm run build` generates `dist/`. Serve its contents over HTTPS for microphone access and offline use. Include `.htaccess` on Apache.

## Architecture

**Languages.** VoceVersa opens in English when your browser prefers English, otherwise in Italian. In **Menu → Settings**, choose the interface and spellcheck languages separately. Changing the interface reloads the app and clears undo history. Your text, cues and recordings stay as you made them. The original English editor has an [Italian dictionary](../custom/i18n/it.json). The score, recorder, timeline and examples use a [separate English dictionary](../custom/i18n/en.json).

| Design choice | How it works |
|---|---|
| Text and directions stay separate | Documents live in `localStorage`. [Passages and cues](../custom/studio/anchors.js) refer to ranges in the text. [Project data](../custom/studio/store.js) and recordings live in IndexedDB. Exported HTML stays clean. |
| One engine for playback and export | [Web Audio](../custom/studio/audio.js) schedules the same sequence of clips for both. The editor lets you fine-tune the timing of a sound against a spoken word by ear. |
| Static web app | The [build](../scripts/build.mjs) combines Typewriter with [local extensions](../custom/studio/), checks [integration points](../custom/compat.json) and bundles fonts and libraries. Your work stays in your browser. |

<details>
<summary>Updating Typewriter</summary>

The `upstream/` submodule pins the editor version. Keep customizations in `custom/`.
Run `npm run upstream:status` to see available changes. Try the new revision in a working copy, run `npm test` and review any changes to markup, translations or APIs before updating the pin. Missing integration points stop the build.

</details>

## Credits and licenses

Developed by [Stefano Colarelli](https://github.com/colarelli) with Schola Fabra, based on [Typewriter Web](https://github.com/tasmon/Typewriter) by Tasmon Islam. The [MIT license](../LICENSE) covers the original code. See the [brand policy](../TRADEMARKS.md) for names and artwork.

Both example scripts and the six synthesized sounds are CC0. The classroom activity and original teaching guides are CC BY 4.0. The three field and effects recordings have [individual credits and terms](../LICENSING.md). In Editing, open **Composition → Sound credits** to check what you used before sharing your work.

After building, see `dist/LICENSE.txt` for third-party notices and license texts.
