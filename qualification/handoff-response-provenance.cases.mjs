import assert from 'node:assert/strict';
import { recordedResultFixture } from './api-credit-recorded-result.fixture.mjs';

const freeze = Object.freeze;

export function checkHandoffResponses(check) {
  check('handoff-response-foreign-grant-cannot-consult-an-empty-reader', async () => {
    // Do not rely on the native reader or the outer purchased grant gate
    // to refuse the wrong grant at this inner boundary.
    let calls = 0;
    const r = recordedResultFixture({ wrapDeclaredReadState(s, read) {
      return freeze(key => {
        calls++;
        return key.grantId === s.h.grant.grantId ? read(key) : null;
      });
    } });
    try {
      await r.start();
      const input = r.request('original');
      await assert.rejects(r.root.submitOriginal(r.request(input.requestId, { grantId: 'other.grant' })),
        { code: 'INPUT_OR_UNAVAILABLE' });
      assert.deepEqual([calls, r.submissions, r.reserves], [0, 0, 0]);
      assert.equal(r.root.inspect().held, false);
      assert.equal((await r.root.submitOriginal(input)).replayed, false);
      assert.equal((await r.root.submitOriginal(input)).replayed, true);
      assert.deepEqual([calls, r.submissions, r.reserves, r.completes], [3, 1, 1, 1]);
    } finally { await r.cleanup(); }
  });

  for (const mode of ['empty-read', 'replay', 'conflict']) {
    check('handoff-response-binding-drift-during-' + mode, async () => {
      const present = mode !== 'empty-read';
      let armed = false, changed = false;
      const r = recordedResultFixture({ nonDp: true,
        onRead(row) { changed = armed; return row; },
        wrapDeclaredApplication(_s, app) {
          return freeze({ ...app, inspect: freeze(() => {
            const view = app.inspect();
            if (!changed) return view;
            const serviceHandoff = freeze({ ...view.serviceHandoff, paymentDigest: 'sha256:' + 'f'.repeat(64) });
            return freeze({ ...view, serviceHandoff });
          }) });
        } });
      try {
        await r.start();
        const input = r.request();
        if (present) await r.root.submitOriginal(input);
        const before = r.h.model.exportState(), reads = r.reads;
        armed = true;
        const selected = mode === 'conflict' ? r.request(input.requestId, { maxCostUnits: 2 }) : input;
        await assert.rejects(r.root.submitOriginal(selected), { code: 'UNKNOWN' });
        assert.equal(r.root.inspect().held, true);
        assert.equal(r.root.inspect().recordedServiceResults.replaysReturned, 0);
        await assert.rejects(r.root.submitOriginal(input), { code: 'INPUT_OR_UNAVAILABLE' });
        assert.equal(r.reads, reads + 1);
        assert.equal(r.submissions, present ? 1 : 0);
        assert.deepEqual(r.h.model.exportState(), before);
      } finally { await r.cleanup(); }
    });
  }

  check('handoff-response-accessor-binding-withholds-first-lookup', async () => {
    let hooks = 0;
    const r = recordedResultFixture({ wrapDeclaredApplication(_s, app) {
      return freeze({ ...app, inspect: freeze(() => {
        const view = app.inspect();
        if (view.phase !== 'SERVICE') return view;
        const serviceHandoff = freeze({ ...view.serviceHandoff, get paymentDigest() { hooks++; throw Error(); } });
        return freeze({ ...view, serviceHandoff });
      }) });
    } });
    try {
      await r.start();
      await assert.rejects(r.root.submitOriginal(r.request()), { code: 'INPUT_OR_UNAVAILABLE' });
      assert.equal(r.root.inspect().held, true);
      assert.deepEqual([hooks, r.reads, r.submissions], [0, 0, 0]);
    } finally { await r.cleanup(); }
  });

  check('handoff-response-failed-restoration-cannot-supply-a-binding', async () => {
    const r = recordedResultFixture({ nonDp: true });
    try {
      await r.root.prepareOriginalFunding(r.h.f.input);
      await r.root.commitOriginalFunding({ expectedPins: r.h.packet.expectedPins });
      await r.root.submitOriginalFunding({ expectedPins: r.h.packet.expectedPins });
      const handoff = r.h.handoff();
      handoff.selectedGrantId = 'grant.rejected.by.child';
      // The declared service refuses this grant after the wallet closes.
      await assert.rejects(r.root.handoffToService(handoff));
      assert.deepEqual([r.h.counts.handoffs, r.h.counts.walletStops], [1, 1]);
      assert.equal(Object.hasOwn(r.base.inspect(), 'serviceHandoff'), false);
      await assert.rejects(r.root.submitOriginal(r.request()));
      assert.deepEqual([r.reads, r.submissions], [0, 0]);
    } finally { await r.cleanup(); }
  });

  check('handoff-response-retains-the-detached-selection-without-exposing-it', async () => {
    const r = recordedResultFixture();
    try {
      await r.root.prepareOriginalFunding(r.h.f.input);
      await r.root.commitOriginalFunding({ expectedPins: r.h.packet.expectedPins });
      await r.root.submitOriginalFunding({ expectedPins: r.h.packet.expectedPins });
      const handoff = r.h.handoff();
      const pending = r.root.handoffToService(handoff);
      assert.equal(Object.hasOwn(r.base.inspect(), 'serviceHandoff'), false);
      handoff.selectedGrantId = 'changed.grant';
      handoff.originalPayment.serializedCheckpoint = 'changed';
      handoff.originalPayment.expectedPins.digests.paymentPayload = 'f'.repeat(64);
      await pending;
      const binding = r.base.inspect().serviceHandoff;
      assert.deepEqual(Object.keys(binding).sort(), ['challengeDigest', 'grantDigest', 'paymentDigest', 'paymentHash']);
      assert.equal(Object.isFrozen(binding), true);
      assert.equal(binding.paymentHash, r.h.packet.expectedPins.binding.paymentHash);
      const input = r.request();
      const result = await r.root.submitOriginal(input);
      assert.equal(result.grantId, r.h.grant.grantId);
      assert.equal(Object.hasOwn(r.root.inspect(), 'serviceHandoff'), false);
      assert.equal(Object.hasOwn(result, 'serviceHandoff'), false);
      const visible = JSON.stringify({ view: r.root.inspect().recordedServiceResults, result });
      for (const digest of Object.values(binding)) assert.equal(visible.includes(digest), false);
      assert.equal((await r.root.submitOriginal(input)).replayed, true);
      assert.deepEqual([r.h.counts.handoffs, r.submissions, r.completes], [1, 1, 1]);
    } finally { await r.cleanup(); }
  });
}
