import type { PortfolioState } from './risk.js';

export const COINSTATS_BASE_URL = 'https://openapiv1.coinstats.app';

export interface CoinStatsCoin {
  id: string;
  symbol: string;
  name: string;
  rank: number;
  price: number;
  priceChange1h: number;
  priceChange1d: number;
  priceChange1w: number;
  marketCap: number;
  volume: number;
}

export interface CoinStatsWalletBalance {
  coinId: string;
  symbol: string;
  name: string;
  amount: number;
  price: number;
  chain: string;
}

export interface CoinStatsTransaction {
  id: string;
  hash: string;
  type: 'deposit' | 'withdrawal' | 'swap';
  symbol: string;
  amount: number;
  usdValue: number;
  timestamp: string;
}

export interface CoinStatsMarketOverview {
  marketCap: number;
  volume: number;
  btcDominance: number;
  marketCapChange24h: number;
}

export interface CoinStatsFiatRate {
  name: string;
  rate: number;
  symbol: string;
}

export interface OfflineFixtures {
  coins: CoinStatsCoin[];
  walletBalance: CoinStatsWalletBalance[];
  walletTransactions: CoinStatsTransaction[];
  markets: CoinStatsMarketOverview;
  fiats: CoinStatsFiatRate[];
}

export const OFFLINE_FIXTURES: OfflineFixtures = {
  coins: [
    {
      id: 'bitcoin',
      symbol: 'BTC',
      name: 'Bitcoin',
      rank: 1,
      price: 94250.0,
      priceChange1h: 0.42,
      priceChange1d: 2.15,
      priceChange1w: 5.8,
      marketCap: 1865000000000,
      volume: 42100000000,
    },
    {
      id: 'ethereum',
      symbol: 'ETH',
      name: 'Ethereum',
      rank: 2,
      price: 3420.0,
      priceChange1h: -0.18,
      priceChange1d: 1.4,
      priceChange1w: 4.1,
      marketCap: 412000000000,
      volume: 19800000000,
    },
    {
      id: 'solana',
      symbol: 'SOL',
      name: 'Solana',
      rank: 4,
      price: 198.5,
      priceChange1h: 0.95,
      priceChange1d: 3.7,
      priceChange1w: 9.2,
      marketCap: 94800000000,
      volume: 5900000000,
    },
    {
      id: 'usd-coin',
      symbol: 'USDC',
      name: 'USD Coin',
      rank: 7,
      price: 1.0,
      priceChange1h: 0.0,
      priceChange1d: 0.01,
      priceChange1w: 0.0,
      marketCap: 43200000000,
      volume: 6400000000,
    },
    {
      id: 'chainlink',
      symbol: 'LINK',
      name: 'Chainlink',
      rank: 12,
      price: 23.4,
      priceChange1h: -0.35,
      priceChange1d: -1.1,
      priceChange1w: 2.6,
      marketCap: 14700000000,
      volume: 980000000,
    },
  ],
  walletBalance: [
    { coinId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', amount: 0.037135, price: 94250.0, chain: 'ethereum' },
    { coinId: 'ethereum', symbol: 'ETH', name: 'Ethereum', amount: 0.877193, price: 3420.0, chain: 'ethereum' },
    { coinId: 'solana', symbol: 'SOL', name: 'Solana', amount: 10.075567, price: 198.5, chain: 'solana' },
    { coinId: 'usd-coin', symbol: 'USDC', name: 'USD Coin', amount: 1500.0, price: 1.0, chain: 'ethereum' },
  ],
  walletTransactions: [
    {
      id: 'tx-offline-01',
      hash: '0x9b7a000000000000000000000000000000000000000000000000000000000101',
      type: 'deposit',
      symbol: 'USDC',
      amount: 1500,
      usdValue: 1500,
      timestamp: '2026-12-27T09:30:00.000Z',
    },
    {
      id: 'tx-offline-02',
      hash: '0x9b7a000000000000000000000000000000000000000000000000000000000102',
      type: 'swap',
      symbol: 'ETH',
      amount: 0.5,
      usdValue: 1710,
      timestamp: '2026-12-27T10:15:00.000Z',
    },
  ],
  markets: {
    marketCap: 3340000000000,
    volume: 132000000000,
    btcDominance: 55.84,
    marketCapChange24h: 1.62,
  },
  fiats: [
    { name: 'USD', rate: 1, symbol: '$' },
    { name: 'EUR', rate: 0.92, symbol: '€' },
    { name: 'GBP', rate: 0.79, symbol: '£' },
  ],
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CoinStatsClientOptions {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  offline?: boolean;
}

export class CoinStatsApiError extends Error {
  readonly status: number;
  readonly endpoint: string;

  constructor(endpoint: string, status: number, message: string) {
    super(`CoinStats API error (${status}) at ${endpoint}: ${message}`);
    this.name = 'CoinStatsApiError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

export class CoinStatsClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly offline: boolean;

  constructor(options: CoinStatsClientOptions = {}) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? COINSTATS_BASE_URL).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.offline = options.offline ?? false;
  }

  isOffline(): boolean {
    return this.offline;
  }

  private async requestJson<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    if (this.offline) {
      throw new Error(`requestJson(${path}) cannot be called when offline=true`);
    }
    if (!this.fetchImpl) {
      throw new Error('No fetch implementation available for live CoinStats request');
    }

    const search = new URLSearchParams();
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== '') {
          search.set(k, String(v));
        }
      }
    }
    const qs = search.toString();
    const url = `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['X-API-KEY'] = this.apiKey;
    }

    const response = await this.fetchImpl(url, {
      method: 'GET',
      headers,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new CoinStatsApiError(path, response.status, body || response.statusText || 'Request failed');
    }

    return (await response.json()) as T;
  }

  async getCoins(params: { limit?: number; currency?: string } = {}): Promise<CoinStatsCoin[]> {
    if (this.offline) {
      const limit = params.limit ?? OFFLINE_FIXTURES.coins.length;
      return structuredClone(OFFLINE_FIXTURES.coins.slice(0, limit));
    }
    const payload = await this.requestJson<{ result?: CoinStatsCoin[] } | CoinStatsCoin[]>('/coins', {
      limit: params.limit,
      currency: params.currency,
    });
    return Array.isArray(payload) ? payload : (payload.result ?? []);
  }

  async getWalletBalance(params: { address: string; connectionId?: string }): Promise<CoinStatsWalletBalance[]> {
    if (!params.address) {
      throw new Error('address is required for getWalletBalance');
    }
    if (this.offline) {
      return structuredClone(OFFLINE_FIXTURES.walletBalance);
    }
    const payload = await this.requestJson<CoinStatsWalletBalance[] | { result?: CoinStatsWalletBalance[] }>(
      '/wallet/balance',
      {
        address: params.address,
        connectionId: params.connectionId,
      },
    );
    return Array.isArray(payload) ? payload : (payload.result ?? []);
  }

  async getWalletTransactions(params: {
    address: string;
    connectionId?: string;
    limit?: number;
  }): Promise<CoinStatsTransaction[]> {
    if (!params.address) {
      throw new Error('address is required for getWalletTransactions');
    }
    if (this.offline) {
      const limit = params.limit ?? OFFLINE_FIXTURES.walletTransactions.length;
      return structuredClone(OFFLINE_FIXTURES.walletTransactions.slice(0, limit));
    }
    const payload = await this.requestJson<{ result?: CoinStatsTransaction[] } | CoinStatsTransaction[]>(
      '/wallet/transactions',
      {
        address: params.address,
        connectionId: params.connectionId,
        limit: params.limit,
      },
    );
    return Array.isArray(payload) ? payload : (payload.result ?? []);
  }

  async getMarkets(): Promise<CoinStatsMarketOverview> {
    if (this.offline) {
      return structuredClone(OFFLINE_FIXTURES.markets);
    }
    return this.requestJson<CoinStatsMarketOverview>('/markets');
  }

  async getFiats(): Promise<CoinStatsFiatRate[]> {
    if (this.offline) {
      return structuredClone(OFFLINE_FIXTURES.fiats);
    }
    const payload = await this.requestJson<CoinStatsFiatRate[] | { result?: CoinStatsFiatRate[] }>('/fiats');
    return Array.isArray(payload) ? payload : (payload.result ?? []);
  }
}

export function createOfflineCoinStatsClient(): CoinStatsClient {
  return new CoinStatsClient({ offline: true });
}

export interface PortfolioSnapshotResult {
  symbols: string[];
  state: PortfolioState;
}

export function buildPortfolioFromBalances(
  balances: readonly CoinStatsWalletBalance[],
  options: {
    peakValueCents?: number;
    debtCents?: number;
    liqThresholdBps?: number;
  } = {},
): PortfolioSnapshotResult {
  const symbols: string[] = [];
  const assets: number[] = [];
  let sumCents = 0;

  for (const item of balances) {
    const usd = Math.max(0, Number(item.amount) * Number(item.price));
    const cents = Math.round(usd * 100);
    symbols.push(item.symbol || item.coinId);
    assets.push(cents);
    sumCents += cents;
  }

  return {
    symbols,
    state: {
      assets,
      peakValueCents: options.peakValueCents ?? sumCents,
      debtCents: options.debtCents ?? 0,
      liqThresholdBps: options.liqThresholdBps ?? 8000,
    },
  };
}
