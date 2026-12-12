import { describe, expect, it } from "vitest";
import { integrity } from "../../src/projections/integrity.js";
import { projectLedger } from "../../src/projections/project-ledger.js";
import { catalogue, LedgerBuilder } from "../ledger-builder.js";

const account = {
  name: "x",
  platform: "test",
  book: "core",
  base_currency: "EUR",
  country: "ES",
} as const;

const warned = (b: LedgerBuilder): string[] =>
  projectLedger(b.build())
    .warnings.filter((warning) => warning.code === "operation_on_inactive_account")
    .map((warning) => warning.event_id);

describe("an operation on an inactive account", () => {
  it("is allowed and warned, and only when it was recorded after the account was marked inactive", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    const before = b.deposit({ account_id: "acc_fund" });
    expect(warned(b)).toEqual([]);
    b.accountUpdated({ account_id: "acc_fund", ...account, active: false });
    // Dated before the first deposit, recorded after the flag: what counts is the recording.
    const after = b.deposit({ account_id: "acc_fund", value_date: "2026-01-02" });
    expect(warned(b)).toEqual([after.id]);
    expect(warned(b)).not.toContain(before.id);
  });

  it("warns a movement and not a valuation", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.accountUpdated({
      account_id: "acc_etf",
      ...account,
      book: "core",
      country: "IE",
      active: false,
    });
    const valuation = b.valuation({ account_id: "acc_etf", asset_id: "ast_gold" });
    const fee = b.fee({ account_id: "acc_etf" });
    expect(warned(b)).toEqual([fee.id]);
    expect(warned(b)).not.toContain(valuation.id);
  });

  it("does not warn a corporate action, which the user did not record on that account", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.buy({ account_id: "acc_fund", asset_id: "ast_world", quantity: "2", unit_price: "10" });
    b.accountUpdated({ account_id: "acc_fund", ...account, active: false });
    b.corporateAction({
      kind: "issuer_liquidation",
      asset_id: "ast_world",
      effects: [
        {
          op: "forced_sale",
          per_account: [{ account_id: "acc_fund", quantity: "all" }],
          unit_price: "0",
          currency: "EUR",
          fx_rate: "1",
          fx_rate_date: "2027-03-01",
        },
      ],
      effective_date: "2027-03-01",
    });
    expect(warned(b)).toEqual([]);
  });

  it("stops warning once the account is active again, and warns an account created inactive", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.account("acc_new", { active: false });
    const first = b.deposit({ account_id: "acc_new" });
    b.accountUpdated({ account_id: "acc_new", ...account, active: true });
    b.deposit({ account_id: "acc_new", value_date: "2026-09-01" });
    expect(warned(b)).toEqual([first.id]);
  });

  it("counts the stretch from the first line that marked the account inactive", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.accountUpdated({ account_id: "acc_fund", ...account, active: false });
    b.accountUpdated({ account_id: "acc_fund", ...account, name: "renamed", active: false });
    const during = b.deposit({ account_id: "acc_fund" });
    expect(warned(b)).toEqual([during.id]);
  });
});

describe("integrity: an inactive account that still holds something", () => {
  it("is a warning for the cash and for the positions, and silent once it is empty or active", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.deposit({ account_id: "acc_fund", amount: "100" });
    expect(integrity(projectLedger(b.build()))).toEqual([]);
    b.accountUpdated({ account_id: "acc_fund", ...account, active: false });
    expect(integrity(projectLedger(b.build()))).toEqual([
      {
        severity: "warning",
        code: "inactive_account_holds",
        message: "account acc_fund is inactive and still holds cash or positions",
        event_ids: [],
        details: { account_id: "acc_fund" },
      },
    ]);
    b.withdrawal({ account_id: "acc_fund", amount: "100", value_date: "2026-09-10" });
    expect(integrity(projectLedger(b.build()))).toEqual([]);
  });

  it("sees a position with no cash", () => {
    const b = new LedgerBuilder();
    catalogue(b);
    b.buy({ account_id: "acc_fund", asset_id: "ast_world", quantity: "2", unit_price: "10" });
    b.accountUpdated({ account_id: "acc_fund", ...account, active: false });
    expect(integrity(projectLedger(b.build())).map((finding) => finding.code)).toEqual([
      "inactive_account_holds",
    ]);
  });
});
