import { Boxes, HandCoins } from "lucide-react";

export function InventorySettingsTab({ inventorySettings, saving, canEdit, onSaveInventorySettings, canManageCommission = false }) {
  return (
    <>
    <section className="card acc-side-card">
      <header className="acc-side-card-head">
        <span className="acc-settings-icon" aria-hidden="true"><Boxes size={18} /></span>
        <div><h3>Stock rules</h3><p className="small">How Accounts treats stock that would go below zero.</p></div>
      </header>
      {!inventorySettings.available && <p className="notice small">Run migration 080 to enable stock settings and opening rates.</p>}
      <label className="settings-switch-row acc-settings-switch">
        <span>
          <strong>Allow negative stock</strong>
          <span className="small">Off (recommended): a sale, purchase return or adjustment is blocked when the quantity is more than the stock on hand. Turn on to allow stock to go below zero. Counter bills are not blocked by this setting: the till shows a warning instead.</span>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="ft-switch"
          checked={Boolean(inventorySettings.allowNegativeStock)}
          disabled={saving || !canEdit || !inventorySettings.available}
          onChange={event => onSaveInventorySettings({ allowNegativeStock: event.target.checked })}
        />
      </label>
    </section>
    {canManageCommission ? (
      <section className="card acc-side-card spacer">
        <header className="acc-side-card-head">
          <span className="acc-settings-icon" aria-hidden="true"><HandCoins size={18} /></span>
          <div><h3>Cashier commission</h3><p className="small">Optional. Reward the person billing at the Counter for what they sell.</p></div>
        </header>
        {inventorySettings.available && !inventorySettings.commissionAvailable
          ? <p className="notice small">Run migration 161 to enable cashier commission.</p>
          : null}
        <label className="settings-switch-row acc-settings-switch">
          <span>
            <strong>Pay cashiers commission per item</strong>
            <span className="small">
              On: set a commission on each item (% of sale value or fixed ₹ per unit) under Items › Edit, and see each
              cashier's commission in Reports › Sales. Off: commission is hidden; rates already set are kept.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="ft-switch"
            checked={Boolean(inventorySettings.cashierCommission)}
            disabled={saving || !inventorySettings.commissionAvailable}
            onChange={event => onSaveInventorySettings({ cashierCommission: event.target.checked })}
          />
        </label>
      </section>
    ) : null}
    </>
  );
}
