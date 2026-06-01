import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { BotConfig } from './types.js';

// Resolve current directory for ESM module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });

const botToken = process.env.TELEGRAM_BOT_TOKEN || '';
const isMockBot = !botToken || botToken.includes('mock') || botToken.startsWith('123456789:');

// Resolve a secure HTTPS URL for the Telegram Web App to satisfy Telegram's strict API requirements
const rawAppUrl = process.env.NEXT_PUBLIC_APP_URL || 
                   process.env.WEBAPP_URL || 
                   process.env.APP_URL || 
                   process.env.MINI_APP_URL || 
                   'https://localhost:3000';

const secureAppUrl = rawAppUrl.startsWith('http://') 
  ? rawAppUrl.replace('http://', 'https://') 
  : (rawAppUrl.startsWith('https://') ? rawAppUrl : `https://${rawAppUrl}`);

export const config: BotConfig = {
  telegramToken: botToken,
  suiRpcUrl: process.env.SUI_RPC_URL || 'https://fullnode.testnet.sui.io:443',
  marginPackageId: process.env.MARGIN_PACKAGE_ID || '0x3456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef012',
  predictPackageId: process.env.PREDICT_PACKAGE_ID || '0x456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123',
  marginPoolId: process.env.MARGIN_POOL_ID || '0x56789abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234',
  predictMarketId: process.env.PREDICT_MARKET_ID || '0x6789abcdef0123456789abcdef0123456789abcdef0123456789abcdef012345',
  quoteType: process.env.QUOTE_TYPE || '0x2::sui::SUI',
  baseType: process.env.BASE_TYPE || '0x789abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567::predict::PREDICT_YES_NO',
  isMockBot,
  miniAppUrl: secureAppUrl
};

export function validateConfig() {
  if (isMockBot) {
    console.warn('\x1b[33m%s\x1b[0m', '⚠️ WARNING: Using mock or placeholder Telegram Bot Token.');
    console.warn('\x1b[33m%s\x1b[0m', 'The bot will run in compilation-only mock mode or simulate Telegram events.');
  }
}
