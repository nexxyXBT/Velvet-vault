import type { VercelRequest, VercelResponse } from '@vercel/node';
import { ethers } from 'ethers';

const DRIP_AMOUNT = ethers.parseEther('0.02'); // ~$50 worth of Sepolia ETH
const MAX_BALANCE = ethers.parseEther('0.02'); // prevent repeat drains

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { address } = req.body ?? {};
  if (!address || !ethers.isAddress(address)) {
    return res.status(400).json({ error: 'Invalid wallet address' });
  }

  const rpc = process.env.SEPOLIA_RPC_URL;
  const privateKey = process.env.FAUCET_PRIVATE_KEY;
  if (!rpc || !privateKey) {
    return res.status(500).json({ error: 'Faucet is not configured on the server.' });
  }

  try {
    const provider = new ethers.JsonRpcProvider(rpc);
    const wallet = new ethers.Wallet(privateKey, provider);

    const balance = await provider.getBalance(address);
    if (balance >= MAX_BALANCE) {
      return res.status(429).json({ error: 'Wallet already has enough Sepolia ETH to play.' });
    }

    const faucetBalance = await provider.getBalance(wallet.address);
    if (faucetBalance < DRIP_AMOUNT) {
      return res.status(503).json({ error: 'Faucet pool is empty.' });
    }

    const tx = await wallet.sendTransaction({
      to: address,
      value: DRIP_AMOUNT,
    });

    return res.status(200).json({ hash: tx.hash, amount: '0.02' });
  } catch (err: any) {
    return res.status(500).json({ error: err?.shortMessage || 'Faucet transfer failed' });
  }
}
