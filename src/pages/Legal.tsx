import { Link } from "react-router-dom";

const CONTENT: Record<"terms" | "privacy" | "rules", { title: string; sections: { h: string; p: string[] }[] }> = {
  terms: {
    title: "Terms of use",
    sections: [
      { h: "Credits", p: ["Credits are platform units used to trade on markets. Credits have no cash value and cannot be redeemed for money unless a payout feature is explicitly enabled by the operator."] },
      { h: "Accounts", p: ["You must provide a valid email address and verify it before trading. You are responsible for activity on your account. Keep your password private."] },
      { h: "Trading", p: ["Orders are matched by price and time priority. Once a trade executes it cannot be reversed except where the operator cancels a market under its rules."] },
      { h: "Suspension", p: ["The operator may restrict or suspend accounts that break these terms, manipulate markets, or abuse the platform."] },
    ],
  },
  privacy: {
    title: "Privacy",
    sections: [
      { h: "What we store", p: ["We store your email address, profile fields you choose to provide, login history, orders, trades, and ledger entries required to operate the platform."] },
      { h: "Your public information", p: ["Your public User ID and any username, display name, bio, and avatar you set are visible to other users. Your email address is never shown publicly."] },
      { h: "Email", p: ["Email is used for verification, password resets, and security notices. Optional notification emails can be turned off in your account settings."] },
    ],
  },
  rules: {
    title: "Market rules",
    sections: [
      { h: "Contracts", p: ["Each market is a YES/NO question. A YES share pays 100 units (1 Credit) if the market resolves YES; a NO share pays 100 units if it resolves NO. Otherwise it pays 0."] },
      { h: "Prices", p: ["Prices are whole cents from 1 to 99 and represent the implied probability of the outcome."] },
      { h: "Resolution", p: ["Each market states its resolution criteria and source. An administrator records the outcome with an explanation and evidence. Users may file a dispute on a resolved market."] },
      { h: "Cancellation", p: ["If a market is cancelled, every share is refunded at 50 units so that the escrow reconciles."] },
      { h: "Fees", p: ["A trading fee in basis points may apply to fills. The current fee is shown in the order quote before you confirm."] },
    ],
  },
};

export function Legal({ kind }: { kind: "terms" | "privacy" | "rules" }) {
  const c = CONTENT[kind];
  return (
    <article className="max-w-2xl flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{c.title}</h1>
      {c.sections.map((s) => (
        <section key={s.h} className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">{s.h}</h2>
          {s.p.map((p) => (
            <p key={p} className="text-base text-ink-2">{p}</p>
          ))}
        </section>
      ))}
      <div className="text-xs text-ink-3 flex gap-3">
        <Link to="/terms" className="hover:text-ink-2">Terms</Link>
        <Link to="/privacy" className="hover:text-ink-2">Privacy</Link>
        <Link to="/rules" className="hover:text-ink-2">Market rules</Link>
      </div>
    </article>
  );
}
