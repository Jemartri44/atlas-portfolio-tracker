// Accounts and assets (data-schema.md §6.1). `*_updated` events carry the
// full resulting state; previous identifiers go to `identifier_history`.

import { ProjectionError } from "../errors.js";
import type { Ulid } from "../ids/ulid.js";
import type {
  AccountCreatedEvent,
  AccountId,
  AccountUpdatedEvent,
  AssetCreatedEvent,
  AssetId,
  AssetUpdatedEvent,
} from "../schema/events.js";
import { type Account, type Asset, addWarning, type LedgerState } from "./state.js";
import { allowsDeferral } from "./transfer-rule.js";

export const requireAccount = (state: LedgerState, id: AccountId, eventId: string): Account => {
  const account = state.accounts.get(id);
  if (account === undefined) {
    throw new ProjectionError("unknown_account", eventId, `account ${id} does not exist`, {
      account_id: id,
    });
  }
  return account;
};

export const requireAsset = (state: LedgerState, id: AssetId, eventId: string): Asset => {
  const asset = state.assets.get(id);
  if (asset === undefined) {
    throw new ProjectionError("unknown_asset", eventId, `asset ${id} does not exist`, {
      asset_id: id,
    });
  }
  return asset;
};

export const applyAccountCreated = (state: LedgerState, event: AccountCreatedEvent): void => {
  if (state.accounts.has(event.account_id)) {
    throw new ProjectionError(
      "duplicate_account",
      event.id,
      `account ${event.account_id} already exists`,
      { account_id: event.account_id },
    );
  }
  const { type: _type, id, recorded_at: _recordedAt, schema_version: _version, ...fields } = event;
  state.accounts.set(event.account_id, { ...fields, history: [id] });
  trackInactive(state, event);
};

const trackInactive = (
  state: LedgerState,
  event: AccountCreatedEvent | AccountUpdatedEvent,
): void => {
  const position = state.positionOf.get(event.id) as number;
  const spans = state.inactiveSpans.get(event.account_id) ?? [];
  const open = spans.find(([, to]) => to === Number.POSITIVE_INFINITY);
  if (!event.active && open === undefined) {
    spans.push([position, Number.POSITIVE_INFINITY]);
    state.inactiveSpans.set(event.account_id, spans);
  } else if (event.active && open !== undefined) {
    open[1] = position;
  }
};

export const applyAccountUpdated = (state: LedgerState, event: AccountUpdatedEvent): void => {
  const current = requireAccount(state, event.account_id, event.id);
  if (current.book !== event.book && state.usage.accounts.has(event.account_id)) {
    throw new ProjectionError(
      "account_book_change",
      event.id,
      `account ${event.account_id} has operations; its book cannot change`,
      { account_id: event.account_id, from: current.book, to: event.book },
    );
  }
  const { type: _type, id, recorded_at: _recordedAt, schema_version: _version, ...fields } = event;
  state.accounts.set(event.account_id, { ...fields, history: [...current.history, id] });
  trackInactive(state, event);
};

/** An operation recorded after its account was marked inactive: allowed, and said. */
export const warnInactiveAccounts = (
  state: LedgerState,
  eventId: Ulid,
  accountIds: readonly AccountId[],
  position: number,
): void => {
  for (const accountId of new Set(accountIds)) {
    const spans = state.inactiveSpans.get(accountId) ?? [];
    if (spans.some(([from, to]) => from < position && position < to)) {
      addWarning(
        state,
        "operation_on_inactive_account",
        eventId,
        `account ${accountId} is inactive; the operation was recorded anyway`,
        { account_id: accountId },
      );
    }
  }
};

export const applyAssetCreated = (state: LedgerState, event: AssetCreatedEvent): void => {
  if (state.assets.has(event.asset_id)) {
    throw new ProjectionError(
      "duplicate_asset",
      event.id,
      `asset ${event.asset_id} already exists`,
      {
        asset_id: event.asset_id,
      },
    );
  }
  const {
    type: _type,
    id: _id,
    recorded_at: _recordedAt,
    schema_version: _version,
    ...fields
  } = event;
  state.assets.set(event.asset_id, { ...fields, identifier_history: [] });
  warnTransferableType(state, event);
};

/** Kept loadable for old ledgers; the transfer itself is what gets rejected. */
const warnTransferableType = (
  state: LedgerState,
  event: AssetCreatedEvent | AssetUpdatedEvent,
): void => {
  if (event.transferable && !allowsDeferral(event.asset_type)) {
    addWarning(
      state,
      "transferable_not_fund",
      event.id,
      `asset ${event.asset_id} is ${event.asset_type}: transfers defer tax only between funds, so its transferable flag has no effect`,
      { asset_id: event.asset_id, asset_type: event.asset_type },
    );
  }
};

export const applyAssetUpdated = (state: LedgerState, event: AssetUpdatedEvent): void => {
  const current = requireAsset(state, event.asset_id, event.id);
  if (current.book !== event.book) {
    throw new ProjectionError(
      "asset_book_change",
      event.id,
      `asset ${event.asset_id} cannot move between books; create a new asset`,
      { asset_id: event.asset_id, from: current.book, to: event.book },
    );
  }
  if (current.asset_type !== event.asset_type) {
    throw new ProjectionError(
      "asset_type_change",
      event.id,
      `asset ${event.asset_id} cannot change its type; create a new asset and a corporate action`,
      { asset_id: event.asset_id, from: current.asset_type, to: event.asset_type },
    );
  }
  if (current.currency !== event.currency) {
    throw new ProjectionError(
      "asset_currency_change",
      event.id,
      `asset ${event.asset_id} cannot change its currency; create a new asset and a corporate action`,
      { asset_id: event.asset_id, from: current.currency, to: event.currency },
    );
  }
  const warnsAgain = event.transferable && !current.transferable;
  const history = [...current.identifier_history];
  if (current.isin !== event.isin || current.ticker !== event.ticker) {
    history.push({
      ...(current.isin === undefined ? {} : { isin: current.isin }),
      ...(current.ticker === undefined ? {} : { ticker: current.ticker }),
      until_event_id: event.id,
    });
  }
  const {
    type: _type,
    id: _id,
    recorded_at: _recordedAt,
    schema_version: _version,
    ...fields
  } = event;
  state.assets.set(event.asset_id, { ...fields, identifier_history: history });
  if (warnsAgain) {
    warnTransferableType(state, event);
  }
};

/** Core and bucket never mix (constitution III, ADR-0009). */
export const assertSameBook = (account: Account, asset: Asset, eventId: string): void => {
  if (account.book !== asset.book) {
    throw new ProjectionError(
      "book_mismatch",
      eventId,
      `account ${account.account_id} (${account.book}) and asset ${asset.asset_id} (${asset.book}) belong to different books`,
      { account_id: account.account_id, asset_id: asset.asset_id },
    );
  }
};

export const accounts = (state: LedgerState): Account[] => [...state.accounts.values()];

export const assets = (state: LedgerState): Asset[] => [...state.assets.values()];
