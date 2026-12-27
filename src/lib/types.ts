export interface User {
  user_id: string;
  email: string;
  email_verified: boolean;
  status: string;
  role: string | null;
}

export interface Profile {
  displayName: string;
  username: string;
  bio: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  location: string | null;
  website: string | null;
  privacyProfile: string;
  privacyActivity: string;
}

export interface MeData {
  user: User;
  profile: Profile;
  balance: { available: number; totalEarned: number; totalSpent: number; lifetimeVolume: number };
  notifications: {
    inapp: boolean;
    emailOrderExecuted: boolean;
    emailMarketResolved: boolean;
    emailCommentReply: boolean;
    emailTransferReceived: boolean;
    emailAnnouncements: boolean;
    emailMarketing: boolean;
  };
  role: string | null;
}

export interface MarketSlim {
  id: string;
  question: string;
  shortDescription: string | null;
  description: string | null;
  category: { slug: string; name: string; color: string } | null;
  status: string;
  jurisdiction: string | null;
  complianceStatus: string;
  yesPriceBps: number;
  noPriceBps: number;
  yesPct: number;
  noPct: number;
  volumeTotal: number;
  volumeYes: number;
  volumeNo: number;
  participants: number;
  liquidity: number;
  closesAt: number | null;
  openedAt: number | null;
  resolvedAt: number | null;
  resolution: { outcome: string | null; resolved_by: string | null; explanation: string | null; evidence_url: string | null; created_at: number | null } | null;
  change24hBps: number;
  createdAt: number;
  comments: number;
  resolutionCriteria: string | null;
  resolutionSource: string | null;
  imageUrl: string | null;
  bannerUrl: string | null;
  marketStatusNote?: string;
}

export interface MarketDetail extends MarketSlim {
  myPositions: Array<{
    side: "YES" | "NO";
    shares: number;
    avgPriceBps: number;
    realizedCredits: number;
    status: string;
  }>;
  myOrders: Array<{
    id: string;
    side: "YES" | "NO";
    action: "BUY" | "SELL";
    type: string;
    status: string;
    quantity: number;
    filledQuantity: number;
    filledCredits: number;
    limitPriceBps: number | null;
    createdAt: number;
  }>;
}

export interface Transaction {
  id: string;
  type: string;
  amount: number;
  description: string | null;
  prev_balance: number | null;
  new_balance: number | null;
  created_at: number;
  market_id: string | null;
  order_id: string | null;
}

export interface PortfolioOverview {
  available: number;
  lifetimeVolume: number;
  totalEarned: number;
  totalSpent: number;
  portfolioValue: number;
  positionsValue: number;
  resolvedValue: number;
  openPositions: number;
  openOrders: number;
  openOrderRemaining: number;
  totalInvested: number;
  realizedPnl: number;
  unrealizedPnl: number;
}

export interface Position {
  id: string;
  market_id: string;
  side: "YES" | "NO";
  shares: number;
  avg_price_bps: number;
  realized_credits: number;
  status: string;
  marketStatus: string;
  question: string;
  priceYes: number | null;
  priceNo: number | null;
  value: number | null;
  costBasis: number | null;
  unrealizedPnl: number | null;
}

export interface OrderRow {
  id: string;
  market_id: string;
  side: "YES" | "NO";
  action: "BUY" | "SELL";
  type: string;
  status: string;
  quantity: number;
  filled_quantity: number;
  filled_credits: number;
  limit_price_bps: number | null;
  idempotency_key: string | null;
  created_at: number;
  updated_at: number;
}

export interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: number;
}

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  pnl: number | null;
  volume: number | null;
  accuracy: number | null;
  markets: number;
}

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  code: string | null;
  credits: number;
  status: string;
  maxPerUser: number;
  totalBudget: number;
  distributed: number;
  startsAt: number | null;
  endsAt: number | null;
  claimedBy: number;
  claimed: boolean;
}

export interface AdminDashboard {
  users: { total: number; verified: number; active: number; suspended: number; deleted: number };
  markets: { total: number; open: number; closed: number; resolved: number; cancelled: number; pendingApproval: number };
  volume: { total: number };
  credits: { outstanding: number; promotionalDistributed: number };
  community: { pendingReports: number; openOrders: number };
  recentUsers: Array<{ user_id: string; email: string; created_at: number }>;
}

export type Role = "super_admin" | "admin" | "moderator" | null;
