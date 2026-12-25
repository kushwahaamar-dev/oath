/**
 * A Wallet Standard wallet for tests, backed by a key we hold. It is added to
 * the page before any script runs, the way a browser extension would be.
 */
export function walletScript(secretKey: number[]): string {
  return `(() => {
    const secret = new Uint8Array(${JSON.stringify(secretKey)});
    const publicKey = secret.slice(32);
    const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    const base58 = (bytes) => {
      let n = 0n;
      for (const b of bytes) n = n * 256n + BigInt(b);
      let out = "";
      while (n > 0n) { out = alphabet[Number(n % 58n)] + out; n /= 58n; }
      for (const b of bytes) { if (b === 0) out = "1" + out; else break; }
      return out;
    };
    const account = {
      address: base58(publicKey),
      publicKey,
      chains: ["solana:devnet"],
      features: ["solana:signTransaction"],
    };
    const pkcs8 = new Uint8Array([0x30,0x2e,0x02,0x01,0x00,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x04,0x22,0x04,0x20, ...secret.slice(0, 32)]);
    const keyPromise = crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
    const wallet = {
      version: "1.0.0",
      name: "Test wallet",
      icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
      chains: ["solana:devnet"],
      accounts: [],
      features: {
        "standard:connect": {
          version: "1.0.0",
          connect: async () => { wallet.accounts = [account]; return { accounts: [account] }; },
        },
        "standard:events": { version: "1.0.0", on: () => () => {} },
        "solana:signTransaction": {
          version: "1.0.0",
          supportedTransactionVersions: ["legacy", 0],
          signTransaction: async (...inputs) => Promise.all(inputs.map(async ({ transaction }) => {
            const tx = new Uint8Array(transaction);
            // One signer, the wallet itself: [1][signature][message].
            const message = tx.slice(1 + 64);
            const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", await keyPromise, message));
            tx.set(signature, 1);
            return { signedTransaction: tx };
          })),
        },
      },
    };
    const register = (api) => api.register(wallet);
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
    window.addEventListener("wallet-standard:app-ready", (event) => register(event.detail));
  })();`;
}
