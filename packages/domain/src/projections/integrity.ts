// Integrity checks (data-schema.md §7): what a quarterly verification reports.
// References the projection already rejects are not repeated here (table
// "reference → where it is checked"); `dangling_reference` covers the one
// nobody checked: `reference_etf_id`.

import { Quantity } from "../money/quantity.js";
import type { AssetId } from "../schema/events.js";
import { cashBalances } from "./cash.js";
import { sharedIsins } from "./isin.js";
import { openQuantity } from "./lots.js";
import type { LedgerState } from "./state.js";
import { splitPositionKey } from "./state.js";

export interface IntegrityFinding {
  severity: "error" | "warning";
  code: string;
  message: string;
  event_ids: string[];
  /**
   * The facts of the finding, for an interface to say them in its own words
   * (the findings of the ECB carry the field, the rates and the
   * dates, so the console and the web can say them in Spanish). Optional: the
   * older findings say all they have to say with their code.
   */
  details?: Readonly<Record<string, string>>;
}

export const integrity = (state: LedgerState): IntegrityFinding[] => {
  const findings: IntegrityFinding[] = [];
  const physicalByAsset = new Map<AssetId, Quantity>();
  for (const [key, quantity] of state.positions) {
    const [, assetId] = splitPositionKey(key);
    physicalByAsset.set(assetId, (physicalByAsset.get(assetId) ?? Quantity.ZERO).add(quantity));
    if (quantity.isNegative()) {
      findings.push({
        severity: "error",
        code: "negative_position",
        message: `${key} is ${quantity.toString()}`,
        event_ids: [],
      });
    }
  }
  // An inactive account that still holds something: the flag says it is done with, and the
  // ledger says otherwise. Recording on it is allowed, so this is how it is noticed afterwards.
  const holding = new Set<string>();
  for (const [key, quantity] of state.positions) {
    if (!quantity.isZero()) {
      holding.add(splitPositionKey(key)[0]);
    }
  }
  for (const { account_id } of cashBalances(state)) {
    holding.add(account_id);
  }
  for (const accountId of [...state.accounts.keys()].sort()) {
    if (state.accounts.get(accountId)?.active === false && holding.has(accountId)) {
      findings.push({
        severity: "warning",
        code: "inactive_account_holds",
        message: `account ${accountId} is inactive and still holds cash or positions`,
        event_ids: [],
        details: { account_id: accountId },
      });
    }
  }
  const assetIds = new Set<AssetId>([...physicalByAsset.keys(), ...state.lots.keys()]);
  for (const assetId of assetIds) {
    const physical = physicalByAsset.get(assetId) ?? Quantity.ZERO;
    const lots = openQuantity(state, assetId);
    if (!physical.eq(lots)) {
      findings.push({
        severity: "error",
        code: "lots_mismatch",
        message: `${assetId}: open lots ${lots.toString()} differ from physical positions ${physical.toString()}`,
        event_ids: [],
      });
    }
  }
  for (const [fingerprint, ids] of state.fingerprints) {
    if (ids.length > 1) {
      findings.push({
        severity: "warning",
        code: "duplicate_fingerprint",
        message: `${ids.length} events share fingerprint ${fingerprint}`,
        event_ids: ids,
      });
    }
  }
  for (const asset of state.assets.values()) {
    if (asset.reference_etf_id !== undefined && !state.assets.has(asset.reference_etf_id)) {
      findings.push({
        severity: "error",
        code: "dangling_reference",
        message: `asset ${asset.asset_id} references unknown reference_etf_id ${asset.reference_etf_id}`,
        event_ids: [],
      });
    }
  }
  // One ISIN, one asset (ADR-0009): two assets sharing it are one security to
  // the tax agency and two to FIFO and the wash-sale rule. Recording refuses
  // it; a ledger written before is told here, never refused. Compared as the
  // tax agency reads it: `ie00…` and `IE00…` are one security.
  for (const [isin, assets] of sharedIsins(state.assets.values())) {
    findings.push({
      severity: "error",
      code: "duplicate_isin",
      message: `ISIN ${isin} is shared by ${assets.join(", ")}: FIFO and the wash-sale rule treat them as different securities`,
      event_ids: [],
    });
  }
  // The fingerprint of a filing says how many lines of the file it covers, and
  // that has to be exactly the lines before it. Comparing two numbers is
  // cheap and catches a line inserted before a filing by hand; whether the
  // **content** of those lines still hashes the same needs re-reading the
  // file, and that is the deep check's job.
  for (const filing of state.filings.values()) {
    if (filing.fingerprint.lines !== filing.position) {
      findings.push({
        severity: "error",
        code: "filing_fingerprint_lines",
        message: `filing ${filing.event_id} says its fingerprint covers ${filing.fingerprint.lines} lines and it is line ${filing.position}`,
        event_ids: [filing.event_id],
      });
    }
  }
  // **An explicit way out records the fact; it does not erase it** (ADR-0025).
  // It never expires and never hides: without it, after `resealFilings` had
  // written the fingerprints again over the rewritten prefix, nothing in the
  // file would say that one of them was never checked — and the way out would
  // have become a way of cleaning the record.
  for (const waiver of state.fingerprintWaivers.values()) {
    findings.push({
      severity: "warning",
      code: "filing_fingerprint_waived",
      message: `the fingerprint of filing ${waiver.filing_id} was never verified (${waiver.reason}) and you accepted it on ${waiver.accepted_on}`,
      event_ids: [waiver.waiver_id, waiver.filing_id],
    });
  }
  for (const { event, error } of state.invalid) {
    findings.push({
      severity: "error",
      code: error.code,
      message: error.message,
      event_ids: [event.id],
    });
  }
  return findings;
};
