# NeuroPhase

An in-browser laboratory for spiking neural networks. Simulate a few hundred interconnected neurons, watch each spike travel, map where the network changes state, and search for settings that bring it back.

![The Neural Lab during a synchronized burst](docs/images/lab.jpg)

NeuroPhase is an educational and exploratory prototype. It is not a diagnostic system, a clinical digital twin or a validated treatment platform.

Built for the Computational Science Challenge 2026. Tracks: Computational Biology, Applied Mathematics, Scientific AI, Scientific Data Visualization.

## What you can do

| View | Use it to |
|---|---|
| Neural Lab | Change synapses, drive and neuron properties; watch the result in 3D; read the raster, rates, membrane potential and measurements |
| Phase Explorer | Run a grid of simulations over excitatory and inhibitory strength, and see where the activity regime flips |
| Optimizer | Pick a target regime; differential evolution searches for it with the least change, then re-tests on unseen seeds |
| Experiment Comparison | Play two networks side by side and test whether a pulse crosses from one lobe to the other |
| Scientific Methodology | Read the equations, definitions, validation results and limitations |

**A result to try.** In Experiment Comparison, open *Balanced and disconnected*. The mean firing rate barely changes when every link between the lobes is cut. Run the propagation test to see what was lost.

## Run it

Needs Node 22.18 or later.

```bash
npm install
npm run dev          # local development
npm run build        # type-check and build to dist/
npm test             # engine, metrics, optimizer and chart tests
npx playwright install chromium && npm run build && npm run test:e2e   # browser tests
```

Regenerate the validation data (about 20 minutes, one core), then the report:

```bash
npm run validate
python3 validation/crosscheck.py   # needs numpy
npm run report
```

### Deploy

The build is a static site with no backend, keys or accounts. On Vercel, import the repository and accept the detected settings, or run `npx vercel --prod`.

## How it is built

```
src/engine/    simulation, metrics, regimes, sweep, optimizer (no browser code)
src/engine/worker.ts   runs engine tasks in Web Workers
src/ui/        React views, three.js scene, canvas and SVG charts
tests/         unit tests          e2e/   browser tests
scripts/       validation runs     validation/   results and the NumPy simulator
docs/          validation report and submission text
```

- **Model:** leaky integrate-and-fire neurons, 80% excitatory and 20% inhibitory, with sparse distance-dependent wiring, transmission delays, decaying synaptic currents, seeded noise and optional spike adaptation.
- **Integration:** exact exponential propagators between spikes on a 0.1 ms grid.
- **Rendering:** three.js, one draw call for all neurons and one for all travelling pulses. Every flash and pulse comes from a recorded spike and that synapse's own delay.
- **Charts:** drawn directly on canvas and SVG, so the data-to-pixel mapping can be unit tested and thousands of spikes stay responsive.

See [docs/VALIDATION.md](docs/VALIDATION.md) for equations, parameters, test results and limitations.

## Credits

Model and methods follow published work, listed with DOIs in the validation report. Software: React, three.js, Zustand, Vite, Vitest and Playwright. Typeface: B612 (SIL Open Font License). Random numbers: xoshiro128** by David Blackman and Sebastiano Vigna. No external datasets are used.

**AI disclosure.** NeuroPhase was built with substantial help from an AI assistant, Claude by Anthropic, for code, tests, text and the demo video. The video narration is a synthetic voice made with ElevenLabs (elevenlabs.io).

MIT License.
