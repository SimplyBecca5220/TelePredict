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
  | 'CONFIRMED'
  | 'CREATE_QUESTION'
  | 'CREATE_UNDERLYING'
  | 'CREATE_EXPIRY'
  | 'CREATE_STRIKE'
  | 'CREATE_CONFIRM';

export interface UserSession {
  chatId: number;
  step: SessionStep;
  selectedMarketId?: string;
  selectedDirection?: 'YES' | 'NO';
  selectedLeverage?: number; // 1, 2, 5
  riskCapital?: number; // USDC amount
  lastMessageId?: number;
  createQuestion?: string;
  createUnderlying?: string;
  createExpiry?: string;
  createStrike?: string;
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
  miniAppUrl: string;
}
