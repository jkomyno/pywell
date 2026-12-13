# Playground

The playground pairs the SDK with a CodeMirror 6 editor. [Start it locally](../../CONTRIBUTING.md#set-up), then open the URL that Vite prints.

## Explore the editor

The type checker starts when you first hover over, focus or check the editor, or switch examples.

| Try this                                            | What happens                                                      |
| --------------------------------------------------- | ----------------------------------------------------------------- |
| Hover over `temperatures`                           | Shows its inferred type                                           |
| Select **Type error** and open the diagnostic       | Shows its quick fixes                                             |
| Type a name                                         | Suggests completions, which can add imports                       |
| Type a call, or press Ctrl/⌘ Shift Space inside one | Shows its signature                                               |
| Press F12 on a symbol                               | Jumps to a definition in `main.py` or previews one from a library |
| Select **Inline dependencies** and run the example  | Installs a pinned wheel and rechecks its imports                  |
| Reset the session                                   | Clears packages and Python globals                                |

NumPy, Matplotlib and Torch have [preview types](./editor.md#preview-types-before-installation) before you run anything. Diagnostics for other well-known missing packages offer to install the pinned version.

## Follow a live training run

Open [the live training example](http://localhost:5173/?run=autograd) with the dev server running on port 5173. [One PyTorch neuron](../../apps/playground/src/autograd.py) learns from nine points. Hover over the loss curve to read the mean squared error at any step. Drag to zoom and double-click to reset the axes.

Drag the slider or press **Pause view** to inspect a step while training continues. **Follow live** jumps to the latest step. After training finishes or you press **Stop**, replay the available steps without running Python again. Change `lr` and press **Run** to try another learning rate. Remove the short `time.sleep` to train at full speed.

The example prints `@loss`, the current step, total steps and loss on one line per step. The playground loads Plotly.js Basic for the chart. Python needs only Torch. The `run` query parameter accepts only a bundled example ID. An unknown ID leaves the default editor idle.

## Serve a production build

```sh
pnpm build
```

Serve `apps/playground/dist` at the root of its origin over HTTPS or localhost, and send `sw.js` with `Cache-Control: no-cache`. The production playground registers a service worker that stores runtime and package files as you use them. After a run, the same build can reload and run the same imports offline. `pnpm dev` does not register it. The [offline guide](./offline.md) covers the scope and limits.
