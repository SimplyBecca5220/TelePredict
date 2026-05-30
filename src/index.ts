import { Telegraf, Markup } from 'telegraf';
import express from 'express';
import { config, validateConfig } from './config.js';
import { UserSession, PredictionMarket } from './types.js';
import { activeMarkets, getMarketById } from './markets.js';
import { compilePredictionTransaction } from './sui.js';

validateConfig();

const app = express();
const PORT = process.env.PORT || 3000;

// Memory storage for user sessions
const sessions = new Map<number, UserSession>();

function getOrCreateSession(chatId: number): UserSession {
  let session = sessions.get(chatId);
  if (!session) {
    session = { chatId, step: 'SELECT_MARKET' };
    sessions.set(chatId, session);
  }
  return session;
}

// ----------------------------------------------------
// Express server configuration for health checks & API testing
// ----------------------------------------------------
app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    status: 'online',
    app: 'TelePredict Bot Backend',
    isMockBot: config.isMockBot,
    endpoints: {
      health: '/health',
      markets: '/api/markets',
      compile: '/api/compile?marketId=sui_price_5usd&direction=YES&leverage=5&amount=100'
    }
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.get('/api/markets', (req, res) => {
  res.json(activeMarkets);
});

// Compile API for direct testing & verification
app.get('/api/compile', async (req, res) => {
  try {
    const { marketId, direction, leverage, amount } = req.query;
    
    if (!marketId || !direction || !leverage || !amount) {
      return res.status(400).json({ 
        error: 'Missing query parameters. Required: marketId, direction (YES/NO), leverage (1/2/5), amount (positive number)' 
      });
    }

    const market = getMarketById(marketId as string);
    if (!market) {
      return res.status(404).json({ error: `Market with ID ${marketId} not found.` });
    }

    const levNum = parseInt(leverage as string, 10);
    const amtNum = parseFloat(amount as string);

    if (![1, 2, 5].includes(levNum)) {
      return res.status(400).json({ error: 'Leverage must be 1, 2, or 5' });
    }

    if (isNaN(amtNum) || amtNum <= 0) {
      return res.status(400).json({ error: 'Amount must be a positive number' });
    }

    const txResult = await compilePredictionTransaction(market, direction as 'YES' | 'NO', levNum, amtNum);
    
    // Convert BigInts to strings for JSON serialization compatibility
    const serializedResult = {
      ...txResult,
      borrowAmountRaw: txResult.borrowAmountRaw.toString(),
      collateralAmountRaw: txResult.collateralAmountRaw.toString(),
      totalCapitalRaw: txResult.totalCapitalRaw.toString(),
    };

    res.json({
      success: true,
      parameters: { marketId, direction, leverage: levNum, amount: amtNum },
      compiled: serializedResult
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Internal compilation error' });
  }
});

// Start Express API server
app.listen(PORT, () => {
  console.log(`📡 TelePredict API Server is running on port ${PORT}`);
});

// ----------------------------------------------------
// Telegram Bot configuration with Telegraf
// ----------------------------------------------------
const bot = new Telegraf(config.telegramToken);

// Create Start Inline Keyboard
function buildMarketsKeyboard() {
  const buttons = activeMarkets.map(market => 
    Markup.button.callback(market.title, `market_select:${market.id}`)
  );
  // Stack buttons vertically
  return Markup.inlineKeyboard(buttons, { columns: 1 });
}

// Start Command
bot.command('start', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getOrCreateSession(chatId);
  session.step = 'SELECT_MARKET';
  session.selectedMarketId = undefined;
  session.selectedDirection = undefined;
  session.selectedLeverage = undefined;
  session.riskCapital = undefined;

  const msg = await ctx.replyWithMarkdown(
    `👋 *Welcome to TelePredict!*\n\nThe first leveraged binary prediction trading bot on the *Sui Network*, natively powered by *DeepBook V3* Spot, Margin, and Predict primitives.\n\n🎯 *Select a prediction market to trade:*`,
    buildMarketsKeyboard()
  );
  session.lastMessageId = msg.message_id;
});

// Market Selection Callback
bot.action(/^market_select:(.+)$/, async (ctx) => {
  const marketId = ctx.match[1];
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  const market = getMarketById(marketId);

  if (!market) {
    await ctx.answerCbQuery('Market not found.');
    return;
  }

  session.selectedMarketId = marketId;
  session.step = 'SELECT_DIRECTION';

  const text = `📊 *Market Selected:*\n_${market.title}_\n\n📖 *Description:* \n${market.description}\n\n🟢 *Bet YES:* ${market.yesOutcome}\n🔴 *Bet NO:* ${market.noOutcome}\n\n🧭 *Select your prediction direction:*`;
  
  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('🟩 Bet YES', 'dir_select:YES'),
      Markup.button.callback('🟥 Bet NO', 'dir_select:NO')
    ],
    [Markup.button.callback('⬅️ Back to Markets', 'back_to_markets')]
  ]);

  await ctx.answerCbQuery();
  try {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
  } catch (e) {
    // If edit fails, reply instead
    const msg = await ctx.replyWithMarkdown(text, keyboard);
    session.lastMessageId = msg.message_id;
  }
});

// Direction Selection Callback
bot.action(/^dir_select:(YES|NO)$/, async (ctx) => {
  const direction = ctx.match[1] as 'YES' | 'NO';
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  if (!session.selectedMarketId) {
    await ctx.answerCbQuery('Session expired. Please type /start');
    return;
  }

  const market = getMarketById(session.selectedMarketId);
  if (!market) return;

  session.selectedDirection = direction;
  session.step = 'SELECT_LEVERAGE';

  const text = `📊 *Market:* _${market.title}_\n🧭 *Direction:* Bet *${direction}*\n\n⚖️ *Select your Leverage Multiplier:*\n_Leveraged predictions use DeepBook V3 margin to multiply prediction power._`;

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('1x (No Leverage)', 'lev_select:1'),
      Markup.button.callback('2x Leverage', 'lev_select:2'),
      Markup.button.callback('5x Leverage', 'lev_select:5')
    ],
    [Markup.button.callback('⬅️ Back', `market_select:${market.id}`)]
  ]);

  await ctx.answerCbQuery();
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
});

// Leverage Selection Callback
bot.action(/^lev_select:(\d+)$/, async (ctx) => {
  const leverage = parseInt(ctx.match[1], 10);
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  if (!session.selectedMarketId || !session.selectedDirection) {
    await ctx.answerCbQuery('Session expired. Please type /start');
    return;
  }

  const market = getMarketById(session.selectedMarketId);
  if (!market) return;

  session.selectedLeverage = leverage;
  session.step = 'ENTER_CAPITAL';

  const text = `📊 *Market:* _${market.title}_\n🧭 *Direction:* Bet *${session.selectedDirection}* (${session.selectedDirection === 'YES' ? market.yesOutcome : market.noOutcome})\n⚖️ *Leverage:* *${leverage}x*\n\n💰 *Specify Risk Capital Amount:*\n_Click one of the presets or type your custom amount directly in the chat input (USDC)_:`;

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('50 USDC', 'cap_select:50'),
      Markup.button.callback('100 USDC', 'cap_select:100'),
      Markup.button.callback('500 USDC', 'cap_select:500')
    ],
    [
      Markup.button.callback('✏️ Custom Amount', 'cap_select:custom')
    ],
    [Markup.button.callback('⬅️ Back', `dir_select:${session.selectedDirection}`)]
  ]);

  await ctx.answerCbQuery();
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
});

// Custom Amount Callback
bot.action('cap_select:custom', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  session.step = 'AWAITING_CUSTOM_AMOUNT';

  const text = '✍️ Please type your custom risk capital amount in USDC directly into the chat box (e.g., 250):';
  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('⬅️ Back to Presets', 'back_to_presets')]
  ]);

  await ctx.answerCbQuery();
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
});

// Back to Presets Callback
bot.action('back_to_presets', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  if (!session.selectedMarketId || !session.selectedDirection || !session.selectedLeverage) {
    await ctx.answerCbQuery('Session expired. Please type /start');
    return;
  }

  const market = getMarketById(session.selectedMarketId);
  if (!market) return;

  session.step = 'ENTER_CAPITAL';

  const text = `📊 *Market:* _${market.title}_\n🧭 *Direction:* Bet *${session.selectedDirection}* (${session.selectedDirection === 'YES' ? market.yesOutcome : market.noOutcome})\n⚖️ *Leverage:* *${session.selectedLeverage}x*\n\n💰 *Specify Risk Capital Amount:*\n_Click one of the presets or type your custom amount directly in the chat input (USDC)_:`;

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('50 USDC', 'cap_select:50'),
      Markup.button.callback('100 USDC', 'cap_select:100'),
      Markup.button.callback('500 USDC', 'cap_select:500')
    ],
    [
      Markup.button.callback('✏️ Custom Amount', 'cap_select:custom')
    ],
    [Markup.button.callback('⬅️ Back', `dir_select:${session.selectedDirection}`)]
  ]);

  await ctx.answerCbQuery();
  await ctx.editMessageText(text, { parse_mode: 'Markdown', ...keyboard });
});

// Capital Preset Selection Callback
bot.action(/^cap_select:(\d+)$/, async (ctx) => {
  const amount = parseFloat(ctx.match[1]);
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  await ctx.answerCbQuery();
  await handleCapitalInput(ctx, chatId, amount);
});

// Handle Back actions
bot.action('back_to_markets', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  const session = getOrCreateSession(chatId);
  session.step = 'SELECT_MARKET';
  
  await ctx.answerCbQuery();
  await ctx.editMessageText(
    `👋 *Welcome to TelePredict!*\n\n🎯 *Select a prediction market to trade:*`,
    { parse_mode: 'Markdown', ...buildMarketsKeyboard() }
  );
});

// Text listener for custom capital input
bot.on('text', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getOrCreateSession(chatId);

  // If user typed /start or another command, ignore this listener
  if (ctx.message.text.startsWith('/')) {
    return;
  }

  if (session.step !== 'ENTER_CAPITAL' && session.step !== 'AWAITING_CUSTOM_AMOUNT') {
    return;
  }

  const amount = parseFloat(ctx.message.text.trim());
  if (isNaN(amount) || amount <= 0) {
    await ctx.reply('❌ Invalid amount. Please enter a valid positive number for risk capital (e.g., 250) and try again:');
    return;
  }

  await handleCapitalInput(ctx, chatId, amount);
});

// General handler for processing the completed input and generating transaction
async function handleCapitalInput(ctx: any, chatId: number, amount: number) {
  const session = getOrCreateSession(chatId);
  if (!session.selectedMarketId || !session.selectedDirection || !session.selectedLeverage) {
    await ctx.reply('❌ Order flow incomplete. Type /start to start over.');
    return;
  }

  const market = getMarketById(session.selectedMarketId);
  if (!market) return;

  session.riskCapital = amount;
  session.step = 'CONFIRMED';

  // Inform user compilation is happening
  const progressMsg = await ctx.reply('⚙️ Compiling transaction block & generating wallet link...');

  try {
    const txResult = await compilePredictionTransaction(
      market,
      session.selectedDirection,
      session.selectedLeverage,
      amount
    );

    const positionSize = amount * session.selectedLeverage;
    const borrowAmount = txResult.borrowAmount;

    let reviewText = `⚡ *TelePredict Leveraged Bet Review* ⚡\n\n`;
    reviewText += `🎯 *Prediction:* ${market.title}\n`;
    reviewText += `🧭 *Direction:* Bet *${session.selectedDirection}* (${session.selectedDirection === 'YES' ? market.yesOutcome : market.noOutcome})\n`;
    reviewText += `⚖️ *Leverage Multiplier:* *${session.selectedLeverage}x*\n\n`;
    reviewText += `💰 *Collateral (USDC):* \`${amount.toFixed(2)}\`\n`;
    reviewText += `🏦 *Borrowed Margin (USDC):* \`${borrowAmount.toFixed(2)}\`\n`;
    reviewText += `🔥 *Total Size (USDC):* \`${positionSize.toFixed(2)}\`\n\n`;
    
    if (txResult.isMock) {
      reviewText += `ℹ️ _Note: Running in test mode. Generated PTB is formatted offline._\n\n`;
    } else {
      reviewText += `✅ _PTB Compiled successfully!_\n\n`;
    }
    
    reviewText += `Please click the button below to approve and sign the Programmable Transaction Block using your Sui Wallet:`;

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.url('🔗 Sign Transaction in Wallet', txResult.deepLink)],
      [Markup.button.callback('🔄 Start Over / New Bet', 'back_to_markets')]
    ]);

    // Delete progress message
    try {
      await ctx.deleteMessage(progressMsg.message_id);
    } catch {}

    await ctx.replyWithMarkdown(reviewText, keyboard);
  } catch (error: any) {
    // Delete progress message
    try {
      await ctx.deleteMessage(progressMsg.message_id);
    } catch {}

    await ctx.reply(`❌ Transaction compilation failed: ${error.message || error}`);
  }
}

// Bot polling initialization
if (config.isMockBot) {
  console.log('🤖 Bot is initialized with a Mock Bot Token. Real Telegram updates will not be pulled.');
  console.log('Use the API endpoint `/api/compile` to inspect the transaction generator output.');
} else {
  bot.launch()
    .then(() => {
      console.log('🤖 Telegram bot listener successfully launched.');
    })
    .catch((err) => {
      console.error('❌ Failed to launch Telegram Bot polling:', err.message);
      console.log('👉 Server will continue running in REST API-only mode.');
    });
}

// Enable graceful stop
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
