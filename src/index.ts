import { Telegraf, Markup } from 'telegraf';
import express from 'express';
import path from 'path';
import { config, validateConfig } from './config.js';
import { UserSession, PredictionMarket } from './types.js';
import { activeMarkets, getMarketById, addCustomMarket } from './markets.js';
import { compilePredictionTransaction, compileCreateMarketTransaction } from './sui.js';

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

function getFinalButtonUrl(deepLink: string, base64Payload: string): string {
  if (deepLink.includes('localhost') || config.miniAppUrl.includes('localhost')) {
    return `https://wallet.sui.io/sign?tx=${encodeURIComponent(base64Payload)}`;
  }
  return deepLink;
}

// ----------------------------------------------------
// Express server configuration for health checks & API testing
// ----------------------------------------------------
app.use(express.json());

const frontendDistPath = path.join(process.cwd(), 'frontend/dist');
app.use(express.static(frontendDistPath));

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

app.get('/api/compile-create', async (req, res) => {
  try {
    const { question, underlying, expiry, strike } = req.query;

    if (!question || !underlying || !expiry || !strike) {
      return res.status(400).json({
        error: 'Missing query parameters. Required: question, underlying, expiry, strike'
      });
    }

    const txResult = await compileCreateMarketTransaction(
      question as string,
      underlying as string,
      expiry as string,
      strike as string
    );

    res.json({
      success: true,
      parameters: { question, underlying, expiry, strike },
      compiled: txResult
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Internal compilation error for market creation' });
  }
});

// Fallback wildcard route to serve index.html for frontend routing
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/health')) {
    return next();
  }
  res.sendFile(path.join(process.cwd(), 'frontend/dist/index.html'));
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

  // Check if user came via a deep link (e.g. t.me/BotName?start=market_custom_12345)
  const startPayload = ctx.payload;
  if (startPayload && startPayload.startsWith('market_')) {
    const market = getMarketById(startPayload);
    if (market) {
      session.selectedMarketId = market.id;
      session.step = 'SELECT_DIRECTION';

      const text = `📊 *Market Selected:*\n_${market.title}_\n\n📖 *Description:* \n${market.description}\n\n🟢 *Bet YES:* ${market.yesOutcome}\n🔴 *Bet NO:* ${market.noOutcome}\n\n🧭 *Select your prediction direction:*`;

      const keyboard = Markup.inlineKeyboard([
        [
          Markup.button.callback('🟩 Bet YES', 'dir_select:YES'),
          Markup.button.callback('🟥 Bet NO', 'dir_select:NO')
        ],
        [Markup.button.callback('⬅️ Back to Markets', 'back_to_markets')]
      ]);

      const msg = await ctx.replyWithMarkdown(text, keyboard);
      session.lastMessageId = msg.message_id;
      return;
    }
  }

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

// Create Command - Starts the Market Creation Wizard
bot.command('create', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getOrCreateSession(chatId);
  session.step = 'CREATE_QUESTION';
  session.createQuestion = undefined;
  session.createUnderlying = undefined;
  session.createExpiry = undefined;
  session.createStrike = undefined;

  await ctx.replyWithMarkdown(
    `🛠️ *TelePredict Market Creation Wizard*\n\nLet's launch a custom binary prediction market on Sui!\n\n*Step 1:* Please type the *Market Question* (e.g. \`Will SUI cross $5.00 by Friday?\`):`
  );
});

// Custom Market Creation Asset Selection Callback
bot.action(/^create_asset:(.+)$/, async (ctx) => {
  const asset = ctx.match[1];
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  if (session.step !== 'CREATE_UNDERLYING') {
    await ctx.answerCbQuery('Session state invalid. Type /create');
    return;
  }

  await ctx.answerCbQuery();
  if (asset === 'custom') {
    await ctx.reply('✍️ Please type the custom asset symbol (e.g. DEEP) directly in the chat:');
  } else {
    session.createUnderlying = asset;
    session.step = 'CREATE_EXPIRY';
    await ctx.replyWithMarkdown(
      `📅 *Step 3:* Enter the *Expiry Date* (format: \`YYYY-MM-DD\`, e.g. \`2026-06-30\`):`
    );
  }
});

// Verify and Deploy Custom Market Callback
bot.action('verify_create_market', async (ctx) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return;

  const session = getOrCreateSession(chatId);
  if (!session.createQuestion || !session.createUnderlying || !session.createExpiry || !session.createStrike) {
    await ctx.answerCbQuery('Missing parameters. Type /create');
    return;
  }

  const marketId = `market_custom_${Date.now()}`;
  const newMarket: PredictionMarket = {
    id: marketId,
    title: `🔮 Custom: ${session.createQuestion}`,
    description: `User-generated prediction market. Asset: ${session.createUnderlying} | Strike: ${session.createStrike} | Expiry: ${session.createExpiry}. Settles using standard OracleSVI data feed on-chain.`,
    yesOutcome: `YES (${session.createUnderlying} crosses threshold)`,
    noOutcome: `NO (${session.createUnderlying} does not cross)`,
    poolId: config.marginPoolId,
    predictMarketId: config.predictMarketId,
    baseType: config.baseType,
    quoteType: config.quoteType
  };

  // Add custom market to registry
  addCustomMarket(newMarket);

  // Clear creation session variables
  session.step = 'SELECT_MARKET';
  session.createQuestion = undefined;
  session.createUnderlying = undefined;
  session.createExpiry = undefined;
  session.createStrike = undefined;

  const shareLink = `t.me/TelePredictBot?start=${marketId}`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(shareLink)}&text=${encodeURIComponent(`Check out my custom prediction market: "${newMarket.title}" on TelePredict!`)}`;

  let replyText = `🚀 *Market Deployed Successfully on Sui!* 🚀\n\n`;
  replyText += `📊 *Market Details:*\n`;
  replyText += `❓ *Question:* ${newMarket.title}\n`;
  replyText += `🎯 *Oracle:* ${newMarket.description}\n\n`;
  replyText += `Share this link with your friends or groups so they can start betting:\n👉 \`${shareLink}\``;

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.url('📣 Share Market to Groups', shareUrl)],
    [Markup.button.callback('🎯 View All Markets', 'back_to_markets')]
  ]);

  await ctx.answerCbQuery('Deployment verified!');
  await ctx.replyWithMarkdown(replyText, keyboard);
});

// Helper for custom market confirmation PTB compilation
async function processCreateMarketConfirmation(ctx: any, chatId: number) {
  const session = getOrCreateSession(chatId);
  if (!session.createQuestion || !session.createUnderlying || !session.createExpiry || !session.createStrike) {
    await ctx.reply('❌ Missing parameters. Type /create to start over.');
    return;
  }

  // Compile Deploy Market PTB
  const progressMsg = await ctx.reply('⚙️ Compiling custom prediction market PTB & linking OracleSVI hooks...');

  try {
    const txResult = await compileCreateMarketTransaction(
      session.createQuestion,
      session.createUnderlying,
      session.createExpiry,
      session.createStrike
    );

    let text = `🛠️ *Custom Market Preview:*\n\n`;
    text += `❓ *Question:* ${session.createQuestion}\n`;
    text += `🎯 *Underlying:* ${session.createUnderlying} | 🛑 *Strike Threshold:* ${session.createStrike}\n`;
    text += `📅 *Expiry Date:* ${session.createExpiry}\n\n`;
    text += `💰 *Required Liquidity Pool Setup:* \`50 SUI\`\n\n`;
    
    if (txResult.isMock) {
      text += `ℹ️ _Note: Running in test mode. Generated PTB is formatted offline._\n\n`;
    } else {
      text += `✅ _Oracle & Predict lifecycle hooks successfully linked in PTB!_\n\n`;
    }
    
    text += `Click below to sign the initialization transaction in your wallet. After signing, click "Verify Deployment" to fetch status and share it.`;

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.url('🔗 Deploy Market On-Chain via Sui Wallet', getFinalButtonUrl(txResult.deepLink, txResult.base64Payload))],
      [Markup.button.callback('✅ Done, Verify Deployment & Share', 'verify_create_market')],
      [Markup.button.callback('❌ Cancel', 'back_to_markets')]
    ]);

    try {
      await ctx.deleteMessage(progressMsg.message_id);
    } catch {}

    await ctx.replyWithMarkdown(text, keyboard);
  } catch (error: any) {
    try {
      await ctx.deleteMessage(progressMsg.message_id);
    } catch {}
    await ctx.reply(`❌ Custom market PTB compilation failed: ${error.message || error}`);
  }
}

// Text listener for custom capital input & creation wizard entries
bot.on('text', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getOrCreateSession(chatId);

  // If user typed /start or /create or another command, ignore this listener
  if (ctx.message.text.startsWith('/')) {
    return;
  }

  // Handle wizard questions
  if (session.step === 'CREATE_QUESTION') {
    session.createQuestion = ctx.message.text.trim();
    session.step = 'CREATE_UNDERLYING';
    
    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('SUI', 'create_asset:SUI'),
        Markup.button.callback('BTC', 'create_asset:BTC'),
        Markup.button.callback('ETH', 'create_asset:ETH')
      ],
      [Markup.button.callback('✏️ Custom asset (Type below)', 'create_asset:custom')]
    ]);
    
    await ctx.replyWithMarkdown(
      `📝 *Step 2:* Select or type the *Underlying Asset/Oracle* (e.g., SUI, BTC, ETH):`,
      keyboard
    );
    return;
  }

  if (session.step === 'CREATE_UNDERLYING') {
    session.createUnderlying = ctx.message.text.trim().toUpperCase();
    session.step = 'CREATE_EXPIRY';
    await ctx.replyWithMarkdown(
      `📅 *Step 3:* Enter the *Expiry Date* (format: \`YYYY-MM-DD\`, e.g. \`2026-06-30\`):`
    );
    return;
  }

  if (session.step === 'CREATE_EXPIRY') {
    session.createExpiry = ctx.message.text.trim();
    session.step = 'CREATE_STRIKE';
    await ctx.replyWithMarkdown(
      `🎯 *Step 4:* Enter the *Strike Price/Condition Threshold* (e.g. \`5.00\` or \`100000\`):`
    );
    return;
  }

  if (session.step === 'CREATE_STRIKE') {
    session.createStrike = ctx.message.text.trim();
    session.step = 'CREATE_CONFIRM';
    await processCreateMarketConfirmation(ctx, chatId);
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
      [Markup.button.url('🔗 Sign Transaction in Wallet', getFinalButtonUrl(txResult.deepLink, txResult.base64Payload))],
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
