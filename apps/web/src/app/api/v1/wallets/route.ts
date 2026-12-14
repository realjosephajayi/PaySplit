import { createWallet, getUserBalances, listWallets } from "@paysplit/db";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { walletSchema } from "@/lib/schemas";

/** GET /api/v1/wallets: wallets with balances derived from the ledger (FR-09, FR-10). */
export function GET() {
  return handle("GET /wallets", async () => {
    const user = await currentUser();
    const db = getDb();
    const [rows, balances] = await Promise.all([listWallets(db, user.id), getUserBalances(db, user.id)]);
    const byId = new Map(balances.wallets.map((w) => [w.walletId, w.balanceKobo]));
    return ok(rows.map((w) => ({ ...w, balanceKobo: byId.get(w.id) ?? 0n })));
  });
}

/** POST /api/v1/wallets: allowed before KYC (FR-06). */
export function POST(request: Request) {
  return handle("POST /wallets", async () => {
    const user = await currentUser();
    const input = await readJson(request, walletSchema);
    return ok(await createWallet(getDb(), user.id, { name: input.name, category: input.category, targetKobo: input.target, description: input.description }), 201);
  });
}
