# Stored expiry obligation in original-grant inspection

The [original 17 history cases](../qualification/expired-funding-history.actual-local-result.json)
describe the earlier memory fixture. The current offline driver checks the
[history suite](../qualification/expired-funding-history.behavior.mjs) and
[intake adapter](../test/zenon-funding-intake-official-read.test.mjs) on the
selected source. Native persistence and physical release remain open.

The existing local `READ_ORIGINAL_GRANT` operation previously returned only its
original grant history. For a retained version-two official-outcome record it
now returns a closed `originalFundingHistoryVersion: 1` result containing both
`grantHistory` and `expiredFundingHistory`. Version-one originals keep their
existing closed grant-history bytes and do not receive this envelope. No new
command, HTTP route, verifier, payment, service or compensation port is added.

Independent BOUND-row and outcome digests are checked before historical record
interpretation. A retained receipt additionally requires the original challenge
from that pinned BOUND row. Its funding commitment must match the original
payment identity, and the stored receipt expiry must match the challenge's
absolute expiry. Missing or conflicting challenge data is refused before the
grant lookup. A V1 digest cannot silently become a digest for a V2 record.

The grant can be absent, so recovery obtains the authority profile from
the original issue. It checks the canonical record against its digest and
derives the Zenon source settlement ID from that profile and the bound
transaction. Matching the row and outcome digests alone cannot establish
this relationship. A receipt for a different transaction or authority
generation stops inspection and both service admission modes before the
first ledger lookup. The intake adapter also checks the relationship
before replacing a settled outcome or returning a joined snapshot.

This comparison only reads the public record encoding. It creates no
verifier authority. The full authority parser still requires the public
key check. The intake tests supply the file, database and observer key
ports in memory. Their rollback and commit traces describe the adapter's
decisions. They do not measure SQLite persistence or authenticate a payment.

The same full BOUND row, exact record and live provider must survive the existing
synchronous lookup before either history is returned. Reentry, close, changed
rows, changed records and opaque lookup results keep the owner HELD. The
existing shared sixteen-attempt limit and command output bounds remain intact.
An output loss cannot authorize automatic reading, grant admission or payment.

The two histories answer separate questions. `NOT_RECORDED` grant history is
not proof of no payment or no liability. An existing or revoked grant does not
erase the retained `RECONCILIATION_REQUIRED` obligation. Original grant units,
ledger counters, settlement identity, absolute expiries and stored observation
time are preserved. No clock observation or fresh funding authentication occurs.

The outer result reports `STORED_HISTORY_NOT_REVALIDATED`, authority NONE and
false payment, signing, grant, service and compensation flags. The stored receipt
retains its original verification label as historical data. Neither history
repairs a HELD operation, proves delivery/refund, transfers external ownership,
or substitutes for a separately authorized admission of an existing grant.

The [buyer comparison](API_CREDIT_FUNDING_INSPECTION.md#compare-a-providers-stored-expiry-obligation)
can use the complete operator read and independent outcome digest when a buyer
has no funding acknowledgement. The memory controls pair the actual control
reply with a separately inspected buyer checkpoint. They include both a missing
grant and a revoked grant. The comparison never queries or activates a grant.

The native provider routes this operation to the same admission owner.
That binding remains source-only. Run `npm run test:linux-data` for the
history cases and `npm run test:recovery` for the memory intake cases.
The hosted 108-control profile and its 22 inputs remain unchanged and
exclude these local checks.
