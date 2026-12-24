# Devpost submission text

**Title:** NeuroPhase

**Tagline:** An in-browser laboratory that maps where a spiking neural network changes state, and searches for the way back.

**Tracks:** Computational Biology, Applied Mathematics, Scientific AI, Scientific Data Visualization

## Inspiration

Networks of neurons can shift abruptly between irregular firing and synchronized bursts when the balance of excitation and inhibition changes. The idea is central to neuroscience, but students usually meet it as a static figure. Seeing it for yourself means installing a simulator and writing code. We wanted a lab where you could cause the transition, map it and try to reverse it, in a browser tab.

## What it does

- **Neural Lab** simulates 100 to 1,000 leaky integrate-and-fire neurons and replays every spike in 3D, with synchronized recordings and defined measurements.
- **Phase Explorer** runs a grid of full simulations over excitatory and inhibitory strength and marks where the activity regime flips. Any cell opens as a working experiment.
- **Optimizer** uses differential evolution to restore a chosen regime with the smallest change, then tests the answer on five networks it never saw.
- **Experiment Comparison** plays two networks side by side and measures whether a pulse crosses from one lobe to the other.
- **Scientific Methodology** documents every equation, metric, assumption, test and limitation.

## The scientific principles

Each neuron follows the leaky integrate-and-fire equation, tau_m dV/dt = -(V - Vrest) + Rm I. Spikes travel sparse, delayed connections and add decaying excitatory or inhibitory currents. A spike-triggered adaptation current, a standard extension, lets bursts end; setting it to zero recovers the plain model.

## What we found

- Cutting inhibition to a third, with no other change, moves the network from irregular firing (synchrony about 0.01) to synchronized bursts (about 0.81). It did so on 20 of 20 seeds.
- Severing every link between the two lobes leaves the mean firing rate at 5.2 Hz, but a pulse in one lobe no longer reaches the other. Firing rate alone would miss the disconnection.
- The optimizer brought the bursting network back to irregular firing, and its settings held on 40 of 40 unseen-seed runs across eight searches. Random search with the same budget also succeeded; differential evolution averaged a lower loss, though eight searches are too few to call that advantage reliable.

## How we built it

React, TypeScript, three.js, Zustand and Web Workers, with no backend. The engine solves the equations exactly between spikes on a 0.1 ms grid. All neurons are one GPU draw call and all travelling pulses another. Charts are drawn directly so their data mapping can be tested.

## How we checked it

- An independent NumPy simulator that shares no code with the app reproduced 2,326 of 2,326 spikes exactly.
- Constant-current firing rates match the closed-form solution within 0.3%.
- Noise-driven rates approach the Siegert formula as the time step shrinks. At the default step they read 4 to 12% low, and we report that.
- 28 unit tests and 7 browser tests cover the model, metrics, optimizer, charts and every view.

## Challenges

Plain integrate-and-fire neurons gave us silence, irregular firing or runaway activity, but almost no bursting. Adding adaptation opened a real bursting region on the map. Dense activity also washed the 3D view out to white until we changed how overlapping light is combined.

## Impact

NeuroPhase gives neuroscience and biomedical engineering students, educators and early-stage researchers a zero-install place to run controlled, repeatable experiments. A link is enough for a class. Each configuration carries its seed, so a result can be shared and reproduced.

It is an educational and exploratory prototype. It is not a diagnostic system, a clinical digital twin or a validated treatment platform.

## What's next

Conductance-based synapses, replication in NEST or Brian 2, larger networks and guided classroom experiments.

## Built with

react, typescript, three.js, zustand, web-workers, vite, vitest, playwright, python, numpy

## AI disclosure

NeuroPhase was built with substantial help from an AI assistant, Claude by Anthropic, for code, tests, text and the demo video. The video narration is a synthetic voice made with ElevenLabs (elevenlabs.io). We reviewed the work and can explain how it operates. **[Edit this so it is true for your team before submitting.]**

## Credits

Brunel (2000), Burkitt (2006), Vogels and Abbott (2005), van Vreeswijk and Hansel (2001), Rotter and Diesmann (1999), Storn and Price (1997); full references in docs/VALIDATION.md. Typeface: B612. Random numbers: xoshiro128** by Blackman and Vigna.
