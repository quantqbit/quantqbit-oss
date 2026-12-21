// Made-up price series, produced by libs/patterns/spec/make_samples.py with the Python finder.
// Each file holds the candles and the finder's report for them. No market data is used.
import channel from '@samples/channel.json';
import cupHandle from '@samples/cup_handle.json';
import curve from '@samples/curve.json';
import diamond from '@samples/diamond.json';
import harmonic from '@samples/harmonic.json';
import island from '@samples/island.json';
import pivots from '@samples/pivots.json';
import randomWalk from '@samples/random-walk.json';

export const SAMPLES = [
  { id: 'channel', title: 'Triangle', data: channel },
  { id: 'pivots', title: 'Double top and flag', data: pivots },
  { id: 'harmonic', title: 'Harmonic (Gartley)', data: harmonic },
  { id: 'diamond', title: 'Diamond', data: diamond },
  { id: 'cup_handle', title: 'Cup and handle', data: cupHandle },
  { id: 'curve', title: 'Scallop', data: curve },
  { id: 'island', title: 'Island', data: island },
  { id: 'random-walk', title: 'Random walk (400 candles)', data: randomWalk },
];
