import assert from 'node:assert/strict';
import { detectMayhemMode, inferMayhemQueueFromMode, leagueMode, MODE_QUEUES } from '../../src/logic/mayhem/mode';
import { createMayhemMonitorState, isMayhemDiscoverySignals, mayhemMonitorWantsScan } from '../../src/logic/mayhem/monitor';
import { referenceAugments } from '../../src/logic/mayhem/reference';

const lateQueue = createMayhemMonitorState();
lateQueue.discovery.latched = true;
for (const [mode, queues] of Object.entries(MODE_QUEUES)) {
  assert.equal(leagueMode({ gameMode: ` ${mode.toLowerCase()} ` }), mode);
  for (const queueId of queues) {
    const signals = { queueId, gameMode: 'KIWI', mapId: 12 };
    assert.equal(leagueMode(signals), mode);
    if (mode === 'KIWI' || mode === 'KIWI_JADE') assert.equal(detectMayhemMode(signals), 'mayhem');
    else {
      assert.equal(detectMayhemMode(signals), mode === 'ARAM' ? 'aram' : 'other');
      if (![450, 100].includes(queueId)) {
        assert.equal(isMayhemDiscoverySignals(signals), false);
        assert.equal(mayhemMonitorWantsScan(lateQueue, signals, 1000), 'none');
      }
    }
  }
}
assert.equal(inferMayhemQueueFromMode('kiwi_jade'), 2450);
assert.equal(inferMayhemQueueFromMode('KIWI_TEST'), null);
assert.equal(detectMayhemMode({ mapId: 12 }), 'mayhem-likely');
const data = { augments: [
  { id: 1, name: 'Shared', rarity: 'gold', playedIn: ['KIWI_JADE', 'CHERRY'] },
  { id: 2, name: 'Mayhem', rarity: 'silver', playedIn: ['KIWI'] },
  { id: 3, name: 'Invalid', rarity: 'gold', playedIn: 'KIWI_JADE' }, null,
] };
assert.deepEqual(referenceAugments(data, 'KIWI').map(a => a.id), [2]);
assert.deepEqual(referenceAugments(data, 'KIWI_JADE').map(a => a.id), [1]);
assert.deepEqual(referenceAugments(data, 'CHERRY').map(a => a.id), [1]);
assert.deepEqual(referenceAugments({}, 'CHERRY'), []);
console.log('Special modes: queue precedence, OCR gating and separate pools passed');
