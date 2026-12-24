import { DEFAULTS, type Params } from './params.ts';

export interface Preset { id: string; name: string; change: string; about: string; params: Params }

export const PRESETS: Preset[] = [
  {
    id: 'balanced', name: 'Balanced', change: 'Reference settings',
    about: 'Inhibition keeps recurrent excitation in check, so neurons fire at low rates and scattered times. Irregular, weakly correlated firing of this kind is a standard reference state in cortical network theory.',
    params: { ...DEFAULTS },
  },
  {
    id: 'hyperexcitable', name: 'Hyperexcitable', change: 'Inhibition 180 to 60 pA',
    about: 'With weak inhibition, a chance cluster of spikes recruits the whole population. Adaptation then ends the burst and the cycle repeats. Loss of inhibition is widely used to provoke synchronized bursts in brain-slice experiments; this preset is a simplified analogue, not a model of epilepsy.',
    params: { ...DEFAULTS, JI: 60 },
  },
  {
    id: 'suppressed', name: 'Suppressed', change: 'Inhibition 180 to 300 pA, excitation 90 to 40 pA, stimulation 140 to 110 pA',
    about: 'Less drive and stronger inhibition hold most neurons below threshold. Only occasional noise-driven spikes remain.',
    params: { ...DEFAULTS, JE: 40, JI: 300, Iext: 110 },
  },
  {
    id: 'disconnected', name: 'Disconnected', change: 'All links between the lobes severed',
    about: 'Each lobe keeps its own wiring, but nothing crosses between them. Ongoing firing looks almost unchanged; the propagation test shows what was lost. Structural disconnection is studied in stroke and white-matter research, which this toy network does not reproduce.',
    params: { ...DEFAULTS, cut: 1 },
  },
];
