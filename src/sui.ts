import { Transaction } from '@mysten/sui/transactions';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { getFullnodeUrl, SuiClient } from '@mysten/sui.js/client';
import { PredictionMarket } from './types.js';
import { config } from './config.js';

// Configure legacy JSON-RPC Client explicitly for general query/testnet operations
export const suiClient = new SuiClient({ url: getFullnodeUrl('testnet') });

// Setup Sui GraphQL Client for compilation
const isMainnet = config.suiRpcUrl.includes('mainnet') || config.suiRpcUrl.includes('graphql.mainnet');
const network = isMainnet ? 'mainnet' : 'testnet';
const graphqlUrl = isMainnet ? 'https://graphql.mainnet.sui.io/graphql' : 'https://graphql.testnet.sui.io/graphql';

const client = new SuiGraphQLClient({ url: graphqlUrl, network });

/**
 * Calculates decimals and raw amounts for Sui/USDC assets
 */
export function getDecimalsAndAmount(quoteType: string, amount: number): { decimals: number; rawAmount: bigint } {
  // SUI has 9 decimals, standard USDC/stablecoins on Sui typically have 6 decimals
  const decimals = quoteType.endsWith('::SUI') || quoteType === '0x2::sui::SUI' ? 9 : 6;
  const rawAmount = BigInt(Math.floor(amount * Math.pow(10, decimals)));
  return { decimals, rawAmount };
}

interface CompilationResult {
  borrowAmount: number;
  borrowAmountRaw: bigint;
  collateralAmountRaw: bigint;
  totalCapitalRaw: bigint;
  base64Payload: string;
  deepLink: string;
  isMock: boolean;
}

/**
 * Compiles a leveraged binary market prediction bet into a Sui Programmable Transaction Block
 */
export async function compilePredictionTransaction(
  market: PredictionMarket,
  direction: 'YES' | 'NO',
  leverage: number,
  riskCapital: number
): Promise<CompilationResult> {
  const isYes = direction === 'YES';
  
  // 1. Calculate borrow amounts
  const borrowMultiplier = leverage - 1;
  const borrowAmount = riskCapital * borrowMultiplier;
  
  const { rawAmount: collateralAmountRaw } = getDecimalsAndAmount(market.quoteType, riskCapital);
  const { rawAmount: borrowAmountRaw } = getDecimalsAndAmount(market.quoteType, borrowAmount);
  const { rawAmount: totalCapitalRaw } = getDecimalsAndAmount(market.quoteType, riskCapital * leverage);

  // 2. Build the Transaction block
  const tx = new Transaction();
  
  // Set gas budget if needed (optional, Sui wallets will override this)
  tx.setGasBudget(50_000_000); // 0.05 SUI

  // Split collateral coin from gas or user's wallet balances.
  // In a real PTB, we split the required collateral amount from the user's SUI/USDC coin input.
  // For the sake of the PTB execution, we split it from the gas payment object (if quote asset is SUI) 
  // or use a placeholder/input argument.
  let collateralCoin;
  if (market.quoteType === '0x2::sui::SUI') {
    collateralCoin = tx.splitCoins(tx.gas, [tx.pure.u64(collateralAmountRaw)]);
  } else {
    // If not SUI (e.g. USDC), we expect the wallet/caller to pass a list of coins or we split from an input object.
    // For the PTB structure, we split from a mock/placeholder object parameter.
    const usdcCoinInput = tx.object('0x0000000000000000000000000000000000000000000000000000000000000002');
    collateralCoin = tx.splitCoins(usdcCoinInput, [tx.pure.u64(collateralAmountRaw)]);
  }

  // If leverage is greater than 1x, call the DeepBook margin contract to borrow the extra capital
  if (leverage > 1) {
    // Call DeepBook Margin borrow
    const borrowedCoin = tx.moveCall({
      target: `${config.marginPackageId}::margin::borrow`,
      arguments: [
        tx.object(market.poolId), // Margin/Spot Pool
        tx.pure.u64(borrowAmountRaw), // Borrow amount
      ],
      typeArguments: [market.baseType, market.quoteType],
    });

    // Merge borrowed coins with the user's collateral coin
    tx.mergeCoins(collateralCoin, [borrowedCoin]);
  }

  // Call the DeepBook Predict contract to mint binary prediction options
  tx.moveCall({
    target: `${config.predictPackageId}::predict::mint_binary`,
    arguments: [
      tx.object(market.predictMarketId), // Predict Market Object ID
      collateralCoin, // The combined leveraged coin object
      tx.pure.bool(isYes), // Bet direction (YES: true, NO: false)
    ],
    typeArguments: [market.baseType, market.quoteType],
  });

  let base64Payload = '';
  let isMock = false;

  try {
    // Try compiling the transaction using the RPC client to generate real BCS bytes
    // Note: building a transaction requires fetching reference gas prices and object metadata.
    // In a hackathon demo, if the objects are mocks, this might fail, so we catch and use a fallback.
    const txBytes = await tx.build({ client });
    base64Payload = Buffer.from(txBytes).toString('base64');
  } catch (error: any) {
    console.warn('⚠️ Sui SDK build failed (expected if using mock IDs or offline). Falling back to offline mock serialization...');
    isMock = true;
    
    // Fallback: Serialize the transaction using the offline transaction builder structure representation
    try {
      const offlineSerialized = tx.serialize();
      base64Payload = Buffer.from(offlineSerialized).toString('base64');
    } catch (offlineError) {
      // Direct base64 mockup payload representing the bet parameter mapping
      const mockTxData = {
        app: 'TelePredict',
        marketId: market.id,
        direction,
        leverage,
        riskCapital,
        borrowAmount,
        timestamp: Date.now()
      };
      base64Payload = Buffer.from(JSON.stringify(mockTxData)).toString('base64');
    }
  }

  // Construct deep link pointing to our custom Telegram Mini App Webview
  const deepLink = `${config.miniAppUrl}/?action=bet&marketId=${market.id}&direction=${direction}&leverage=${leverage}&amount=${riskCapital}`;

  return {
    borrowAmount,
    borrowAmountRaw,
    collateralAmountRaw,
    totalCapitalRaw,
    base64Payload,
    deepLink,
    isMock
  };
}

/**
 * Compiles a transaction block to deploy/initialize a custom prediction market
 */
export async function compileCreateMarketTransaction(
  question: string,
  underlying: string,
  expiry: string,
  strike: string
): Promise<{ base64Payload: string; deepLink: string; isMock: boolean }> {
  const tx = new Transaction();
  tx.setGasBudget(100_000_000); // 0.1 SUI gas budget

  // 1. Link or instantiate the asset's OracleSVI state
  tx.moveCall({
    target: `${config.predictPackageId}::oracle::initialize_oracle_state`,
    arguments: [
      tx.pure.string(underlying),
      tx.pure.string(expiry),
      tx.pure.string(strike)
    ]
  });

  // 2. Initialize option lifecycle hooks with the DeepBook Predict core object
  tx.moveCall({
    target: `${config.predictPackageId}::predict::initialize_option_hooks`,
    arguments: [
      tx.object(config.predictMarketId),
      tx.pure.string(question)
    ]
  });

  let base64Payload = '';
  let isMock = false;

  try {
    const txBytes = await tx.build({ client });
    base64Payload = Buffer.from(txBytes).toString('base64');
  } catch (error) {
    console.warn('⚠️ Sui SDK build failed for custom market creation. Falling back to offline mock serialization...');
    isMock = true;
    try {
      const offlineSerialized = tx.serialize();
      base64Payload = Buffer.from(offlineSerialized).toString('base64');
    } catch (offlineError) {
      const mockTxData = {
        app: 'TelePredict',
        action: 'create_market',
        question,
        underlying,
        expiry,
        strike,
        timestamp: Date.now()
      };
      base64Payload = Buffer.from(JSON.stringify(mockTxData)).toString('base64');
    }
  }

  const deepLink = `${config.miniAppUrl}/?action=create&question=${encodeURIComponent(question)}&underlying=${underlying}&expiry=${expiry}&strike=${strike}`;

  return {
    base64Payload,
    deepLink,
    isMock
  };
}
