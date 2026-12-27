/**
 * Oddly backend — leaderboard.
 * Routes: GET /leaderboard?tab=pnl|active|accuracy&period=all|1M&page=N&pageSize=20
 *         GET /leaderboard/me (current user rank)
 */

import { Ctx, now, getRow, allRows, paginate, pageEnvelope, clampInt } from "../_lib/core.ts";
import { ok } from "../_lib/http.ts";
import { requireUser } from "../_lib/auth.ts";
import { get } from "../_lib/router.ts";

function rank(rows: any[]): any[] {
  return rows.map((r, i) => ({
    rank: (i + 1),
    user_id: r.user_id,
    display_name: r.display_name,
    username: r.username,
    avatar_url: r.avatar_url,
    value: r.value,
    markets: r.markets,
  }));
}

get("/leaderboard", async (ctx: Ctx) => {
  const tab = (ctx.url.searchParams.get("tab") || "pnl").toLowerCase();
  const period = (ctx.url.searchParams.get("period") || "all").toLowerCase();
  const page = clampInt(parseInt(ctx.url.searchParams.get("page") || "1", 10), 1, 1000);
  const pageSize = clampInt(parseInt(ctx.url.searchParams.get("pageSize") || "20", 10), 1, 50);
  const { page: p, pageSize: ps, offset } = paginate({ page, pageSize, max: 50 });

  let rows: any[] = [];
  let total = 0;
  let valueLabel = "realized";

  if (tab === "active") {
    // Most active: markets participated (open+resolved), 24h windowed activity proxy.
    const since = period === "1M" ? now() - 2592000 : 0;
    const totalRow = await getRow(
      ctx.env.DB,
      `SELECT COUNT(DISTINCT u.user_id) AS n
         FROM users u
         JOIN positions p ON p.user_id = u.user_id
         JOIN markets m ON m.id = p.market_id
        WHERE u.status = 'active' AND (? = 0 OR p.updated_at >= ?)`,
      [since, since]
    );
    total = totalRow?.n || 0;
    rows = await allRows(
      ctx.env.DB,
      `SELECT u.user_id, p_user.display_name, p_user.username, p_user.avatar_url AS avatar_url,
              COUNT(DISTINCT p.market_id) AS value,
              COUNT(DISTINCT p.market_id) AS markets
         FROM users u
         JOIN user_profiles p_user ON p_user.user_id = u.user_id
         JOIN positions p ON p.user_id = u.user_id
        WHERE u.status = 'active' AND (? = 0 OR p.updated_at >= ?)
        GROUP BY u.user_id
        ORDER BY COUNT(DISTINCT p.market_id) DESC
        LIMIT ? OFFSET ?`,
      [since, since, ps, offset]
    );
    valueLabel = "markets_participated";
  } else if (tab === "accuracy") {
    // Most accurate: win rate across resolved positions.
    const winRate = `SELECT u.user_id, p_user.display_name, p_user.username, p_user.avatar_url AS avatar_url,
              COUNT(*) AS markets,
              ROUND(100.0 * COUNT(CASE WHEN m.outcome = p.side THEN 1 END) / COUNT(*), 1) AS value
         FROM users u
         JOIN user_profiles p_user ON p_user.user_id = u.user_id
         JOIN positions p ON p.user_id = u.user_id
         JOIN markets m ON m.id = p.market_id
        WHERE u.status = 'active' AND p.status = 'resolved' AND m.outcome IN ('YES','NO')
        GROUP BY u.user_id
        HAVING COUNT(*) >= 3
        ORDER BY value DESC, markets DESC
        LIMIT ? OFFSET ?`;
    const totalRow = await getRow(
      ctx.env.DB,
      `SELECT COUNT(*) AS n FROM (
         SELECT u.user_id FROM users u
         JOIN positions p ON p.user_id = u.user_id
         JOIN markets m ON m.id = p.market_id
        WHERE u.status = 'active' AND p.status = 'resolved' AND m.outcome IN ('YES','NO')
        GROUP BY u.user_id HAVING COUNT(*) >= 3
       ) t`
    );
    total = totalRow?.n || 0;
    rows = await allRows(ctx.env.DB, winRate, [ps, offset]);
    valueLabel = "win_rate_pct";
  } else {
    // Default: top realized P&L (resolved positions).
    const since = period === "1M" ? now() - 2592000 : 0;
    if (since) {
      rows = await allRows(
        ctx.env.DB,
        `SELECT u.user_id, p_user.display_name, p_user.username, p_user.avatar_url AS avatar_url,
                SUM(p.realized_credits) AS value,
                COUNT(DISTINCT p.market_id) AS markets
           FROM users u
           JOIN user_profiles p_user ON p_user.user_id = u.user_id
           JOIN positions p ON p.user_id = u.user_id
           JOIN markets m ON m.id = p.market_id
          WHERE u.status = 'active' AND p.status = 'resolved' AND p.updated_at >= ?
          GROUP BY u.user_id
          ORDER BY SUM(p.realized_credits) DESC
          LIMIT ? OFFSET ?`,
        [since, ps, offset]
      );
    } else {
      rows = await allRows(
        ctx.env.DB,
        `SELECT u.user_id, p_user.display_name, p_user.username, p_user.avatar_url AS avatar_url,
                SUM(p.realized_credits) AS value,
                COUNT(DISTINCT p.market_id) AS markets
           FROM users u
           JOIN user_profiles p_user ON p_user.user_id = u.user_id
           JOIN positions p ON p.user_id = u.user_id
          WHERE u.status = 'active' AND p.status = 'resolved'
          GROUP BY u.user_id
          ORDER BY SUM(p.realized_credits) DESC
          LIMIT ? OFFSET ?`,
        [ps, offset]
      );
    }
    const totalRow = await getRow(ctx.env.DB, "SELECT COUNT(DISTINCT user_id) AS n FROM positions WHERE status = 'resolved'");
    total = totalRow?.n || 0;
    valueLabel = "realized_credits";
  }

  return ok({ ...pageEnvelope(rank(rows), p, ps, total), tab, period, valueLabel });
});

get("/leaderboard/me", async (ctx: Ctx) => {
  const u = requireUser(ctx);
  // Rank by realized P&L.
  const row = await getRow(
    ctx.env.DB,
    `SELECT SUM(realized_credits) AS value FROM positions WHERE user_id = ? AND status = 'resolved'`,
    [u.user_id]
  );
  const value = (row as any)?.value || 0;
  const above = await getRow(
    ctx.env.DB,
    `SELECT COUNT(DISTINCT user_id) AS n FROM positions WHERE status = 'resolved' AND realized_credits > ?`,
    [value]
  );
  const markets = await getRow(ctx.env.DB, "SELECT COUNT(DISTINCT market_id) AS n FROM positions WHERE user_id = ?", [u.user_id]);
  return ok({ user_id: u.user_id, realized_credits: value, rank: (above?.n ?? 0) + 1, markets: markets?.n ?? 0 });
}, "user");
