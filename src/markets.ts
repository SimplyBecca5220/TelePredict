import { PredictionMarket } from './types.js';
import { config } from './config.js';

export const activeMarkets: PredictionMarket[] = [
  {
    id: 'sui_price_5usd',
    title: '📈 Will SUI cross $5.00 USD by December 31, 2026?',
    description: 'Based on SUI/USDT price data feed. Settles YES if SUI trades at or above $5.0000 at any point before expiration.',
    yesOutcome: 'YES ($5.00 or higher)',
    noOutcome: 'NO (Below $5.00)',
    poolId: config.marginPoolId,
    predictMarketId: config.predictMarketId,
    baseType: config.baseType,
    quoteType: config.quoteType
  },
  {
    id: 'deepbook_tvl_150m',
    title: '💧 Will DeepBook V3 TVL exceed $150 Million USD?',
    description: 'Settles YES if the total value locked (TVL) on DeepBook V3 crosses $150,000,000 as reported by DeFiLlama before the target date.',
    yesOutcome: 'YES (> $150M)',
    noOutcome: 'NO (≤ $150M)',
    poolId: config.marginPoolId,
    predictMarketId: '0xabcde12345678901234567890123456789012345678901234567890123456789',
    baseType: '0xabcde12345678901234567890123456789012345678901234567890123456789::predict::DEEPBOOK_TVL',
    quoteType: config.quoteType
  },
  {
    id: 'sui_tps_100k',
    title: '⚡ Will Sui Network peak TPS surpass 100,000?',
    description: 'Measured via Sui official explorer analytics. Peaks must be sustained for at least 10 consecutive seconds.',
    yesOutcome: 'YES (TPS > 100k)',
    noOutcome: 'NO (TPS ≤ 100k)',
    poolId: config.marginPoolId,
    predictMarketId: '0xfedcba098765432109876543210987654321098765432109876543210987654',
    baseType: '0xfedcba098765432109876543210987654321098765432109876543210987654::predict::SUI_PEAK_TPS',
    quoteType: config.quoteType
  }
];

export function getMarketById(id: string): PredictionMarket | undefined {
  return activeMarkets.find(m => m.id === id);
}

export function addCustomMarket(market: PredictionMarket) {
  activeMarkets.push(market);
}
