export interface PredictionMarket {
  id: string;
  title: string;
  description: string;
  yesOutcome: string;
  noOutcome: string;
  poolId: string;
  predictMarketId: string;
  baseType: string;
  quoteType: string;
}

export type SessionStep =
  | 'SELECT_MARKET'
  | 'SELECT_DIRECTION'
  | 'SELECT_LEVERAGE'
  | 'ENTER_CAPITAL'
  | 'AWAITING_CUSTOM_AMOUNT'
  | 'CONFIRMED';

export interface UserSession {
  chatId: number;
  step: SessionStep;
  selectedMarketId?: string;
  selectedDirection?: 'YES' | 'NO';
  selectedLeverage?: number; // 1, 2, 5
  riskCapital?: number; // USDC amount
  lastMessageId?: number;
}

export interface BotConfig {
  telegramToken: string;
  suiRpcUrl: string;
  marginPackageId: string;
  predictPackageId: string;
  marginPoolId: string;
  predictMarketId: string;
  quoteType: string;
  baseType: string;
  isMockBot: boolean;
}
