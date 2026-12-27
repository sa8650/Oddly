import { useAuth } from "../lib/auth";
import { EmptyState, Notice, Panel } from "../lib/ui";

export function Payments() {
  const { wallet } = useAuth();
  const enabled = !!wallet?.paymentOperationsEnabled;
  return (
    <div className="flex flex-col gap-3 max-w-3xl">
      <h1 className="text-xl font-semibold">Funding and withdrawals</h1>
      {!enabled && (
        <Notice>
          Funding and withdrawals are not active. No real money is accepted or paid out on this platform. Credits are platform units with no cash value.
        </Notice>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Fund account">
          <EmptyState title={enabled ? "No funding methods configured" : "Locked"} body={enabled ? "An administrator has not enabled a funding method yet." : "Funding requests are disabled by platform configuration."} />
        </Panel>
        <Panel title="Withdraw">
          <EmptyState title={enabled ? "No withdrawal methods configured" : "Locked"} body={enabled ? "Withdrawals require a verified payout method and administrator review." : "Withdrawals are disabled by platform configuration."} />
        </Panel>
      </div>
    </div>
  );
}
