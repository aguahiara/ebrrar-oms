import PublicOrderClient from "./public-order-client";

// Public customer ordering page. No login required (see proxy.ts). The token is
// the only credential; all validation, pricing and persistence happen through
// the server-only /api/public/* endpoints.
export default async function PublicOrderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <main className="min-h-screen bg-zinc-50 dark:bg-zinc-950 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <PublicOrderClient token={token} />
      </div>
    </main>
  );
}
