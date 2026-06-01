import { useState, useEffect } from 'react';
import { ConnectButton, useCurrentAccount, useSignAndExecuteTransaction } from '@mysten/dapp-kit';
import { Transaction } from '@mysten/sui/transactions';
import './App.css';

export default function App() {
  const currentAccount = useCurrentAccount();
  const connected = !!currentAccount;
  const { mutateAsync: signAndExecuteTransaction } = useSignAndExecuteTransaction();

  const [params, setParams] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'signing' | 'success' | 'error'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [txDigest, setTxDigest] = useState('');

  useEffect(() => {
    // Parse query parameters
    const query = new URLSearchParams(window.location.search);
    const parsedParams: Record<string, string> = {};
    query.forEach((value, key) => {
      parsedParams[key] = value;
    });
    setParams(parsedParams);
  }, []);

  const fetchCompiledTransaction = async (): Promise<string> => {
    const isBet = params.action !== 'create';
    let url = '';
    
    if (isBet) {
      url = `/api/compile?marketId=${params.marketId}&direction=${params.direction}&leverage=${params.leverage}&amount=${params.amount}`;
    } else {
      url = `/api/compile-create?question=${encodeURIComponent(params.question || '')}&underlying=${params.underlying}&expiry=${params.expiry}&strike=${params.strike}`;
    }

    const res = await fetch(url);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to compile transaction on the backend');
    }
    
    const data = await res.json();
    return data.compiled.base64Payload;
  };

  const handleSignTransaction = async () => {
    if (!connected) return;

    setStatus('signing');
    setStatusMessage('Compiling transaction and requesting wallet approval...');

    try {
      const base64Payload = await fetchCompiledTransaction();
      
      let decodedTx: Transaction | null = null;
      let isMockPayload = false;

      // Detect if payload is a JSON mock payload or standard BCS
      try {
        const decodedString = atob(base64Payload);
        if (decodedString.trim().startsWith('{')) {
          isMockPayload = true;
        } else {
          const rawBytes = Uint8Array.from(decodedString, (c) => c.charCodeAt(0));
          decodedTx = Transaction.from(rawBytes);
        }
      } catch (e) {
        console.warn('Payload is not a valid BCS transaction. Falling back to simulation logic.');
        isMockPayload = true;
      }

      if (isMockPayload) {
        // Simulation flow for demo/hackathon
        console.log('Executing simulated transaction signing block...');
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const mockDigest = '3nCgU7f8k5P7ZmWz9UqBvL2mY1aWd4S8xJt6R3bFh9Vq';
        setTxDigest(mockDigest);
        setStatus('success');
        setStatusMessage('Transaction successfully simulated for Hackathon Demo!');
      } else if (decodedTx) {
        // Real on-chain signing flow
        const result = await signAndExecuteTransaction({
          transaction: decodedTx,
        });

        setTxDigest(result.digest);
        setStatus('success');
        setStatusMessage('Transaction successfully executed on Sui Network!');
      }
    } catch (error: any) {
      console.error('Signing failed:', error);
      setStatus('error');
      setStatusMessage(error.message || 'Signature request rejected or transaction failed.');
    }
  };

  const actionType = params.action || 'bet';
  const isBet = actionType === 'bet';
  const hasRequiredParams = isBet 
    ? (params.marketId && params.direction && params.leverage && params.amount)
    : (params.question && params.underlying && params.expiry && params.strike);

  return (
    <div className="app-container">
      <header>
        <h1 className="logo-glow">TelePredict</h1>
        <p className="tagline">Leveraged Binary Options & Prediction Markets on Sui</p>
      </header>

      <div className="card">
        <div className="wallet-section">
          <ConnectButton />
          {connected && currentAccount && (
            <span className="wallet-status">
              Connected: <code>{currentAccount.address.substring(0, 6)}...{currentAccount.address.slice(-4)}</code>
            </span>
          )}
        </div>

        {hasRequiredParams ? (
          <div className="order-details">
            <div className="detail-row">
              <span className="detail-label">Action:</span>
              <span className={`badge ${!isBet ? 'action-create' : ''}`}>
                {isBet ? '🎰 Leveraged Bet' : '🛠️ Market Deploy'}
              </span>
            </div>

            {isBet ? (
              // Bet Review Details
              <>
                <div className="detail-row">
                  <span className="detail-label">Market ID:</span>
                  <span className="detail-value">{params.marketId || 'N/A'}</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Prediction:</span>
                  <span className={`detail-value ${params.direction === 'YES' ? 'yes' : 'no'}`}>
                    BET {params.direction || 'YES'}
                  </span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Leverage Multiplier:</span>
                  <span className="detail-value">{params.leverage || '1'}x</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Your Collateral:</span>
                  <span className="detail-value">{params.amount || '0'} USDC</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Total Bet Position:</span>
                  <span className="detail-value">
                    {(Number(params.amount || 0) * Number(params.leverage || 1)).toFixed(2)} USDC
                  </span>
                </div>
              </>
            ) : (
              // Market Creation Details
              <>
                <div className="detail-row">
                  <span className="detail-label">Question:</span>
                  <span className="detail-value">{decodeURIComponent(params.question || 'N/A')}</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Underlying Asset:</span>
                  <span className="detail-value">{params.underlying || 'N/A'}</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Strike Price:</span>
                  <span className="detail-value">{params.strike || 'N/A'}</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Expiry Date:</span>
                  <span className="detail-value">{params.expiry || 'N/A'}</span>
                </div>
                <div className="detail-row">
                  <span className="detail-label">Initial Liquidity:</span>
                  <span className="detail-value">50 SUI</span>
                </div>
              </>
            )}

            {connected ? (
              <button
                className="sign-button"
                onClick={handleSignTransaction}
                disabled={status === 'signing'}
              >
                {status === 'signing' ? '✍️ Signing...' : '🔒 Approve & Sign Order'}
              </button>
            ) : (
              <div className="status-alert info">
                🔑 Please connect your Sui Wallet above to sign and deploy this transaction.
              </div>
            )}
          </div>
        ) : (
          <div className="status-alert error">
            ⚠️ Missing transaction parameters. Please open this Mini App directly from the TelePredict bot.
          </div>
        )}

        {status === 'success' && (
          <div className="status-alert success">
            🎉 {statusMessage}
            <br />
            {txDigest && (
              <a
                href={`https://suiscan.xyz/testnet/tx/${txDigest}`}
                target="_blank"
                rel="noreferrer"
                className="explorer-link"
              >
                🔍 View on Suiscan Explorer
              </a>
            )}
          </div>
        )}

        {status === 'error' && (
          <div className="status-alert error">
            ❌ {statusMessage}
          </div>
        )}
      </div>
    </div>
  );
}
