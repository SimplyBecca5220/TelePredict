import { activeMarkets } from './markets.js';
import { compilePredictionTransaction } from './sui.js';

async function runTests() {
  console.log('🧪 Starting TelePredict Sui PTB Compiler Tests...\n');

  // Test Case 1: 1x Leverage (No borrowing, only minting binary)
  console.log('--- Test Case 1: 1x Leverage (No Borrowing) ---');
  const market1 = activeMarkets[0];
  console.log(`Market: ${market1.title}`);
  console.log(`Asset Type: ${market1.quoteType}`);
  
  try {
    const result1 = await compilePredictionTransaction(market1, 'YES', 1, 100);
    console.log('✅ Compiled successfully!');
    console.log(`- Collateral (USDC/SUI): 100`);
    console.log(`- Borrowed (USDC/SUI): ${result1.borrowAmount}`);
    console.log(`- Raw Collateral (u64): ${result1.collateralAmountRaw}`);
    console.log(`- Raw Borrowed (u64): ${result1.borrowAmountRaw}`);
    console.log(`- Payload Size (Base64 chars): ${result1.base64Payload.length}`);
    console.log(`- Deep Link: ${result1.deepLink.substring(0, 100)}...`);
    console.log(`- Execution Mode: ${result1.isMock ? 'Offline Mock' : 'On-chain Built'}`);
  } catch (err: any) {
    console.error('❌ Test Case 1 failed:', err.message || err);
  }

  console.log('\n');

  // Test Case 2: 5x Leverage (Borrowing 4x collateral value)
  console.log('--- Test Case 2: 5x Leverage (Borrowing 4x Collateral) ---');
  const market2 = activeMarkets[1];
  console.log(`Market: ${market2.title}`);
  console.log(`Asset Type: ${market2.quoteType}`);
  
  try {
    const result2 = await compilePredictionTransaction(market2, 'NO', 5, 250);
    console.log('✅ Compiled successfully!');
    console.log(`- Collateral (USDC/SUI): 250`);
    console.log(`- Borrowed (USDC/SUI): ${result2.borrowAmount} (Expect 1000)`);
    console.log(`- Raw Collateral (u64): ${result2.collateralAmountRaw}`);
    console.log(`- Raw Borrowed (u64): ${result2.borrowAmountRaw}`);
    console.log(`- Payload Size (Base64 chars): ${result2.base64Payload.length}`);
    console.log(`- Deep Link: ${result2.deepLink.substring(0, 100)}...`);
    console.log(`- Execution Mode: ${result2.isMock ? 'Offline Mock' : 'On-chain Built'}`);
  } catch (err: any) {
    console.error('❌ Test Case 2 failed:', err.message || err);
  }

  console.log('\n🧪 Testing complete.');
}

runTests().catch(console.error);
